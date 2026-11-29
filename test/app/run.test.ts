import { unzipSync, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../../src/app/demo/demoWave";
import { fitsObjName, MAX_OBJ_NAME, STALE_RUN_MS } from "../../src/app/domain/inputs";
import { RUN_ERROR_ACTIONS } from "../../src/app/domain/messages";
import {
  EXCERPT_KEEP, fitForStorage, fitHeaderForStorage, jsonBytes, MAX_OBJECT_BYTES, MAX_STORED_BYTES, OMITTED_EXCERPT, READ_BUDGET_BYTES, READ_ESCAPE_FACTOR,
  requestBytes, TRUNCATION_SUFFIX,
} from "../../src/app/domain/storageFit";
import type { AuditHeader, Decision, ObjectResult } from "../../src/app/domain/types";
import { fakeJira, fakeQueue, makeDeps } from "../../src/app/testing/fakes";
import type { TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { gateForIssue, readCurrentRun } from "../../src/app/usecases/common";
import { decide } from "../../src/app/usecases/decide";
import { getPanelState } from "../../src/app/usecases/panel";
import { transitionCheck } from "../../src/app/usecases/transition";
import { executeRun } from "../../src/app/usecases/executeRun";
import { startDemoRun, startRun } from "../../src/app/usecases/startRun";
import {
  CATALOG_VERSION, defaultWaveConfig, ENGINE_VERSION, EngineInputError, runAudit, validateArchive,
} from "../../src/engine";
import type { ObjectAudit, WaveAudit, WaveConfig } from "../../src/engine";
import { behindDecl, buildZip, progFiles } from "../engine/helpers/fixtureBuilder";

// The brief's tests (plan 2, Task 6), with the changes the rulings force:
// - "a run that another worker holds ...": claimRun takes two arguments, and a stale running run is
//   failed as interrupted, never taken over (ruling F2); the test asserts that instead of "done".
// - "the demo run ...": makeDeps() keeps the bundled demo, because Deps.demo also carries the step-2
//   archive (ruling F4a; {old, new} alone no longer type-checks).
// - the storage test measures UTF-8 bytes against MAX_OBJECT_BYTES, not characters against
//   MAX_OBJECT_JSON (ruling F8).
// Every test after the brief's in each block comes from the rulings F1-F8, F13, F18, F22, F23, F29 and
// the ledger rulings P11/P12.

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
const alice = { accountId: "alice", canEdit: true, canTransition: true };
const OLD = buildZip(progFiles("ZDEMO", "REPORT zdemo.\nAUTHORITY-CHECK OBJECT 'Z' ID 'ACTVT' FIELD '03'.\nWRITE 'x'.\n"));
const NEW = buildZip(progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'x'.\n"));
const atts = [{ id: "1", filename: "old.zip", size: OLD.length, created: "T" }, { id: "2", filename: "new.zip", size: NEW.length, created: "T" }];

const input = (config: WaveConfig = defaultWaveConfig()) => ({ oldAttachmentId: "1", newAttachmentId: "2", config });
const utf8Bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const FRESH_LIMIT_PASSED = STALE_RUN_MS + 60_000;

/** Records every download of the deps' Jira. */
function countDownloads(deps: TestDeps): string[] {
  const downloads: string[] = [];
  const download = deps.jira.downloadAttachment;
  deps.jira.downloadAttachment = async (id) => {
    downloads.push(id);
    return download(id);
  };
  return downloads;
}

function engineError(fn: () => unknown): EngineInputError {
  try {
    fn();
  } catch (err) {
    if (err instanceof EngineInputError) return err;
    throw err;
  }
  throw new Error("no EngineInputError");
}

function headerOf(wave: WaveAudit): AuditHeader {
  return {
    wave_name: wave.wave_name, producer_declared: wave.producer_declared, wave_verdict: wave.wave_verdict,
    stats: wave.stats, policy_result: wave.policy_result, footer: wave.footer,
  };
}

/** A program with `n` SELECTs that each lose a WHERE condition: one DR-DB-002 finding per statement. */
function selectPair(name: string, n: number): { old: Uint8Array; new: Uint8Array } {
  const lines = (where: boolean) =>
    Array.from({ length: n }, (_, i) => `SELECT SINGLE * FROM mara INTO @DATA(ls_${i})${where ? ` WHERE matnr = '${i}'` : ""}.`).join("\n");
  const head = `REPORT ${name.toLowerCase()}.\n`;
  return { old: buildZip(progFiles(name, head + lines(true))), new: buildZip(progFiles(name, head + lines(false))) };
}

const zdemoAudit = (): ObjectAudit => runAudit(OLD, NEW, defaultWaveConfig()).objects.find((o) => o.obj_name === "ZDEMO")!;

describe("start", () => {
  test("creates a queued run and enqueues exactly one job", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const r = await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
    expect(r.ok).toBe(true);
    const run = await deps.store.latestRunForIssue("10001");
    expect(run).toMatchObject({ status: "queued", startedBy: "alice", isDemo: false, oldName: "old.zip", newName: "new.zip" });
    expect(deps.queue.runs).toEqual([run!.id]);
  });
  test("a second start while one is in progress is refused and enqueues nothing", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
    const again = await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
    expect(again).toEqual({ ok: false, reason: "run_in_progress" });
    expect(deps.queue.runs).toHaveLength(1);
  });
  test("a user who cannot transition cannot start, not even the demo", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, {}) });
    const viewer = { ...alice, canTransition: false };
    expect(await startRun(deps, viewer, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() })).toEqual({ ok: false, reason: "not_permitted" });
    expect(await startDemoRun(deps, viewer, issue)).toEqual({ ok: false, reason: "not_permitted" });
    expect(deps.queue.runs).toEqual([]);
  });

  test("a new run carries the issue, the attachments, the versions and nothing of a result yet", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const r = (await startRun(deps, alice, issue, input())) as { runId: string };
    expect(await deps.store.getRun(r.runId)).toEqual({
      id: r.runId, issueId: "10001", issueKey: "SAP-1", projectId: "10000", status: "queued", isDemo: false, demoStep: null,
      startedBy: "alice", startedAt: "2026-12-01T10:00:00.000Z", claimedAt: null, finishedAt: null, config: defaultWaveConfig(),
      oldAttachmentId: "1", newAttachmentId: "2", oldName: "old.zip", newName: "new.zip", sha256Old: "", sha256New: "", identicalInputs: false,
      catalogVersion: CATALOG_VERSION, engineVersion: ENGINE_VERSION, waveVerdict: null, auditHeader: null, objectsTotal: null,
      errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "",
    });
  });
  test("a start mirrors the gate as in progress (ruling F3)", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const r = (await startRun(deps, alice, issue, input())) as { runId: string };
    expect(deps.jira.mirrored).toEqual([
      {
        issueId: "10001", gate: { status: "blocked", reason: "run_in_progress", runId: r.runId, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 },
        marks: { isDemo: false, identicalInputs: false },
      },
    ]);
  });
  test("a user who may view but not edit is refused by the backend; nothing is stored, enqueued or mirrored", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    for (const actor of [{ accountId: "eve", canEdit: false, canTransition: false }, { ...alice, canEdit: false }]) {
      expect(await startRun(deps, actor, issue, input())).toEqual({ ok: false, reason: "not_permitted" });
      expect(await startDemoRun(deps, actor, issue)).toEqual({ ok: false, reason: "not_permitted" });
      expect(await startDemoRun(deps, actor, issue, 2)).toEqual({ ok: false, reason: "not_permitted" });
    }
    expect(await deps.store.latestRunForIssue("10001")).toBeNull();
    expect(deps.queue.runs).toEqual([]);
    expect(deps.jira.mirrored).toEqual([]);
  });
  test("the start refusals of the domain reach the caller and enqueue nothing", async () => {
    const deps = makeDeps({ jira: fakeJira([...atts, { id: "3", filename: "notes.txt", size: 3, created: "T" }], {}) });
    expect(await startRun(deps, alice, issue, { ...input(), newAttachmentId: "9" })).toEqual({ ok: false, reason: "attachment_not_on_issue" });
    expect(await startRun(deps, alice, issue, { ...input(), newAttachmentId: "3" })).toEqual({ ok: false, reason: "not_a_zip" });
    expect(deps.queue.runs).toEqual([]);
  });
  test("two simultaneous starts on one work item create exactly one run; the other is refused (ruling F13)", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const bob = { ...alice, accountId: "bob" };
    const results = await Promise.all([startRun(deps, alice, issue, input()), startRun(deps, bob, issue, input())]);
    const ok = results.filter((r) => r.ok);
    expect(ok).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "run_in_progress" }]);
    const latest = (await deps.store.latestRunForIssue("10001"))!;
    expect(latest.id).toBe((ok[0] as { runId: string }).runId);
    const both = await Promise.all([1, 2].map((n) => deps.store.getRun(n.toString(16).padStart(32, "0"))));
    expect(both.filter((r) => r !== null)).toHaveLength(1);
    expect(deps.queue.runs).toEqual([latest.id]);
    expect(deps.jira.mirrored.map((m) => m.gate.runId)).toEqual([latest.id]);
  });
  test("a demo start and a start at the same moment also create exactly one run (ruling F13)", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const results = await Promise.all([startDemoRun(deps, alice, issue), startRun(deps, alice, issue, input()), startDemoRun(deps, alice, issue, 2)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "run_in_progress" }, { ok: false, reason: "run_in_progress" }]);
    expect(deps.queue.runs).toHaveLength(1);
  });
  test("a start over a stale queued run fails that run as not started, then creates the new one (ledger P12)", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const first = (await startRun(deps, alice, issue, input())) as { runId: string };
    deps.clock.advance(STALE_RUN_MS);
    expect(await startRun(deps, alice, issue, input())).toEqual({ ok: false, reason: "run_in_progress" });
    expect((await deps.store.getRun(first.runId))!.status).toBe("queued");
    deps.clock.advance(1);
    const second = (await startRun(deps, alice, issue, input())) as { ok: true; runId: string };
    expect(second.ok).toBe(true);
    expect(await deps.store.getRun(first.runId)).toMatchObject({
      status: "failed", finishedAt: deps.clock.now(), errorCode: "run_not_started",
      errorEn: RUN_ERROR_ACTIONS.run_not_started.en, errorDe: RUN_ERROR_ACTIONS.run_not_started.de,
    });
    expect((await deps.store.latestRunForIssue("10001"))!.id).toBe(second.runId);
    expect(deps.queue.runs).toEqual([first.runId, second.runId]);
    expect(await executeRun(deps, first.runId)).toBe("skipped");
  });
  test("a start over a stale running run fails that run as interrupted", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const first = (await startRun(deps, alice, issue, input())) as { runId: string };
    expect(await deps.store.claimRun(first.runId, deps.clock.now())).toBe(true);
    deps.clock.advance(FRESH_LIMIT_PASSED);
    expect((await startRun(deps, alice, issue, input())).ok).toBe(true);
    expect(await deps.store.getRun(first.runId)).toMatchObject({
      status: "failed", errorCode: "run_interrupted", errorEn: RUN_ERROR_ACTIONS.run_interrupted.en, errorDe: RUN_ERROR_ACTIONS.run_interrupted.de,
    });
  });
  test("the stored configuration holds the engine's five fields only, whatever the caller's object carries (ruling F7)", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const config = { ...defaultWaveConfig(), wave_name: "Wave 7", producer: "joule_abap_ai", injected: "x" } as WaveConfig;
    const r = (await startRun(deps, alice, issue, input(config))) as { runId: string };
    expect((await deps.store.getRun(r.runId))!.config).toEqual({ ...defaultWaveConfig(), wave_name: "Wave 7", producer: "joule_abap_ai" });
  });
  test("a demo step other than 1 or 2 is a programming error, and nothing is stored", async () => {
    const deps = makeDeps();
    await expect(startDemoRun(deps, alice, issue, 3 as 2)).rejects.toThrow("no demo step 3");
    expect(await deps.store.latestRunForIssue("10001")).toBeNull();
  });
  test("a start whose job cannot be queued fails its run at once, is logged and rethrown, and a new start is possible", async () => {
    const queue = fakeQueue();
    const enqueue = queue.enqueueRun;
    let down = true;
    queue.enqueueRun = async (runId) => {
      if (down) throw new Error("queue unavailable");
      return enqueue(runId);
    };
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }), queue });
    await expect(startRun(deps, alice, issue, input())).rejects.toThrow("queue unavailable");
    const failed = (await deps.store.latestRunForIssue("10001"))!;
    expect(failed).toMatchObject({ status: "failed", errorCode: "run_not_started", errorEn: RUN_ERROR_ACTIONS.run_not_started.en });
    expect(deps.log.entries).toEqual([
      expect.objectContaining({ event: "enqueue_failed", fields: expect.objectContaining({ runId: failed.id, issueKey: "SAP-1", errorMessage: "queue unavailable" }) }),
    ]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "blocked", reason: "run_failed", runId: failed.id });
    down = false;
    expect((await startRun(deps, alice, issue, input())).ok).toBe(true);
  });
  test("a mirror that cannot be written does not change a start (ruling F3)", async () => {
    const jira = fakeJira(atts, { "1": OLD, "2": NEW });
    jira.mirrorGate = async () => {
      throw new Error("property write refused");
    };
    const deps = makeDeps({ jira });
    const r = (await startRun(deps, alice, issue, input())) as { ok: true; runId: string };
    expect(r.ok).toBe(true);
    expect(deps.queue.runs).toEqual([r.runId]);
    expect(deps.log.entries).toEqual([
      expect.objectContaining({ event: "mirror_failed", fields: expect.objectContaining({ issueKey: "SAP-1", runId: r.runId, errorMessage: "property write refused" }) }),
    ]);
  });
});

describe("execute", () => {
  async function started(files: Record<string, Uint8Array>, over: Partial<TestDeps> = {}) {
    const deps = makeDeps({ jira: fakeJira(atts, files), ...over });
    const r = await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
    return { deps, runId: (r as { runId: string }).runId };
  }
  test("stores what the engine returns and mirrors a blocked gate", async () => {
    const { deps, runId } = await started({ "1": OLD, "2": NEW });
    expect(await executeRun(deps, runId)).toBe("done");
    const want = runAudit(OLD, NEW, defaultWaveConfig());
    const run = (await deps.store.getRun(runId))!;
    expect(run).toMatchObject({ status: "done", waveVerdict: want.wave_verdict, sha256Old: want.footer.input_sha256_old, identicalInputs: false });
    const rows = await deps.store.listObjectRows(runId);
    expect(rows.map((o) => [o.objName, o.verdict])).toEqual(want.objects.map((o) => [o.obj_name, o.verdict]));
    expect(rows.find((o) => o.objName === "ZDEMO")!.fileHashOld).toMatch(/^[0-9a-f]{64}$/);
    expect(want.wave_verdict).not.toBe("pass");               // the pair must produce a finding; see Global Constraints
    expect(deps.jira.mirrored.at(-1)).toMatchObject({ issueId: "10001", gate: { status: "blocked" } });
  });
  test("a redelivered event changes nothing", async () => {
    const { deps, runId } = await started({ "1": OLD, "2": NEW });
    await executeRun(deps, runId);
    const before = JSON.stringify(await deps.store.listObjectRows(runId));
    expect(await executeRun(deps, runId)).toBe("skipped");
    expect(JSON.stringify(await deps.store.listObjectRows(runId))).toBe(before);
  });
  test("a run that another worker holds is skipped; a stale one is failed as interrupted and the engine is not called again (ruling F2)", async () => {
    const { deps, runId } = await started({ "1": OLD, "2": NEW });
    const downloads = countDownloads(deps);
    await deps.store.claimRun(runId, deps.clock.now());
    expect(await executeRun(deps, runId)).toBe("skipped");
    deps.clock.advance(FRESH_LIMIT_PASSED);
    expect(await executeRun(deps, runId)).toBe("failed");
    expect(await deps.store.getRun(runId)).toMatchObject({
      status: "failed", finishedAt: deps.clock.now(), waveVerdict: null, errorCode: "run_interrupted",
      errorEn: RUN_ERROR_ACTIONS.run_interrupted.en, errorDe: RUN_ERROR_ACTIONS.run_interrupted.de,
    });
    expect(downloads).toEqual([]);
    expect(await deps.store.listObjectRows(runId)).toEqual([]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "blocked", reason: "run_failed", runId });
    expect(await executeRun(deps, runId)).toBe("skipped");
  });
  test("an unreadable archive fails the run with the engine's bilingual message", async () => {
    const { deps, runId } = await started({ "1": new TextEncoder().encode("hello"), "2": NEW });
    expect(await executeRun(deps, runId)).toBe("failed");
    const run = (await deps.store.getRun(runId))!;
    expect(run.errorCode).toBe("invalid_zip");
    expect(run.errorEn).toContain("'old'");
    expect(run.errorDe).toContain("'old'");
  });
  test("a deleted attachment fails the run and a new start is possible", async () => {
    const { deps, runId } = await started({ "1": OLD });
    expect(await executeRun(deps, runId)).toBe("failed");
    expect((await deps.store.getRun(runId))!.errorCode).toBe("attachment_unavailable");
    const again = await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
    expect(again.ok).toBe(true);
  });
  test("identical inputs are flagged and pass", async () => {
    const { deps, runId } = await started({ "1": OLD, "2": OLD });
    await executeRun(deps, runId);
    expect(await deps.store.getRun(runId)).toMatchObject({ identicalInputs: true, waveVerdict: "pass" });
  });
  test("the demo run uses the bundled archives and is marked", async () => {
    const deps = makeDeps();
    const r = await startDemoRun(deps, alice, issue);
    await executeRun(deps, (r as { runId: string }).runId);
    const run = (await deps.store.latestRunForIssue("10001"))!;
    expect(run).toMatchObject({ isDemo: true, status: "done", oldAttachmentId: null });
    expect(run.waveVerdict).toBe(runAudit(DEMO_OLD, DEMO_NEW, defaultWaveConfig()).wave_verdict);
  });

  test("a run that does not exist is skipped", async () => {
    expect(await executeRun(makeDeps(), "f".repeat(32))).toBe("skipped");
  });
  test("an event that arrives after its run went stale in the queue fails the run as not started; the engine is not called (ledger P12)", async () => {
    const { deps, runId } = await started({ "1": OLD, "2": NEW });
    const downloads = countDownloads(deps);
    deps.clock.advance(FRESH_LIMIT_PASSED);
    expect(await executeRun(deps, runId)).toBe("failed");
    expect(await deps.store.getRun(runId)).toMatchObject({
      status: "failed", claimedAt: null, errorCode: "run_not_started", errorEn: RUN_ERROR_ACTIONS.run_not_started.en, errorDe: RUN_ERROR_ACTIONS.run_not_started.de,
    });
    expect(downloads).toEqual([]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ reason: "run_failed" });
  });
  test("every entry of the audit is stored in the engine's order, with counts, flags and file hashes (ruling F29)", async () => {
    const oldZip = buildZip({ ...progFiles("ZDEMO", "REPORT zdemo.\nAUTHORITY-CHECK OBJECT 'Z' ID 'ACTVT' FIELD '03'.\nWRITE 'x'.\n"), "readme.txt": enc("a\n") });
    const newZip = buildZip({ ...progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'x'.\n"), ...progFiles("ZADDED", "REPORT zadded.\n"), "readme.txt": enc("b\n") });
    const { deps, runId } = await started({ "1": oldZip, "2": newZip });
    expect(await executeRun(deps, runId)).toBe("done");
    const want = runAudit(oldZip, newZip, defaultWaveConfig());
    expect(want.objects.map((o) => o.obj_type).sort()).toEqual(["PROG", "PROG", "UNKNOWN"]);
    const count = (o: ObjectAudit, s: string) => o.findings.filter((f) => f.severity === s).length;
    const rows = await deps.store.listObjectRows(runId);
    expect(rows.map((r) => [r.seq, r.objType, r.objName, r.change, r.verdict, r.fails, r.reviews, r.infos, r.notAudited])).toEqual(
      want.objects.map((o, i) => [i, o.obj_type, o.obj_name, o.change, o.verdict, count(o, "fail"), count(o, "review"), count(o, "info"), o.not_audited_reason_en !== ""]),
    );
    const hex = /^[0-9a-f]{64}$/;
    const byName = new Map(rows.map((r) => [r.objName, r]));
    expect(byName.get("ZDEMO")).toMatchObject({ fileHashOld: expect.stringMatching(hex), fileHashNew: expect.stringMatching(hex) });
    expect(byName.get("ZADDED")).toMatchObject({ fileHashOld: "", fileHashNew: expect.stringMatching(hex) });
    expect(rows.find((r) => r.objType === "UNKNOWN")).toMatchObject({ notAudited: true, fileHashOld: "", fileHashNew: "" });
    for (const [i, o] of want.objects.entries()) {
      expect(await deps.store.getObjectResult(runId, o.obj_type, o.obj_name)).toMatchObject({ seq: i, audit: o, truncated: false });
    }
  });
  test("a pair with unknown files only finishes done, stores the inventory and blocks the gate as nothing audited (ruling F1)", async () => {
    const oldZip = buildZip({ "zfoo.tabl.xml": enc("<x/>\n"), "readme.txt": enc("notes\n") });
    const newZip = buildZip({ "zfoo.tabl.xml": enc("<y/>\n"), "readme.txt": enc("notes, revised\n") });
    const { deps, runId } = await started({ "1": oldZip, "2": newZip });
    expect(await executeRun(deps, runId)).toBe("done");
    const want = runAudit(oldZip, newZip, defaultWaveConfig());
    expect(want.objects.length).toBeGreaterThan(0);
    expect(want.objects.every((o) => o.obj_type === "UNKNOWN")).toBe(true);
    expect((await deps.store.listObjectRows(runId)).map((r) => [r.objType, r.objName])).toEqual(want.objects.map((o) => [o.obj_type, o.obj_name]));
    expect(await deps.store.getRun(runId)).toMatchObject({ status: "done", waveVerdict: "pass", identicalInputs: false });
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "blocked", reason: "nothing_audited", runId });
  });
  test("the stored header is the audit without its objects, its footer time the finish time (ruling F22)", async () => {
    const { deps, runId } = await started({ "1": OLD, "2": NEW });
    deps.clock.advance(5000);
    expect(await executeRun(deps, runId)).toBe("done");
    const run = (await deps.store.getRun(runId))!;
    const want = runAudit(OLD, NEW, defaultWaveConfig());
    expect(run).toMatchObject({ claimedAt: "2026-12-01T10:00:05.000Z", finishedAt: "2026-12-01T10:00:05.000Z", sha256New: want.footer.input_sha256_new });
    const header = await deps.store.getRunHeader(runId);
    expect(header).toEqual({ ...headerOf(want), footer: { ...want.footer, timestamp_utc: "2026-12-01T10:00:05.000Z" } });
    expect(header).not.toHaveProperty("objects");
    // the engine's object count in its own column (final fix wave, M16), and getRun never carries the header (I2)
    expect(run).toMatchObject({ objectsTotal: want.stats.objects_total, auditHeader: null });
  });
  test("an archive with a DOCTYPE fails the run with xml_doctype and a text that says what to do (ruling F6)", async () => {
    const files = progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'x'.\n");
    const doctype = buildZip({ ...files, "zdemo.prog.xml": behindDecl(files["zdemo.prog.xml"]!, "<!DOCTYPE abapGit>\n") });
    const { deps, runId } = await started({ "1": OLD, "2": doctype });
    expect(await executeRun(deps, runId)).toBe("failed");
    const err = engineError(() => validateArchive(doctype, "new"));
    expect(err.code).toBe("xml_doctype");
    const run = (await deps.store.getRun(runId))!;
    expect(run).toMatchObject({ status: "failed", errorCode: "xml_doctype", waveVerdict: null, auditHeader: null });
    expect(run.errorEn).toBe(`${err.message_en} ${RUN_ERROR_ACTIONS.xml_doctype.en}`);
    expect(run.errorDe).toBe(`${err.message_de} ${RUN_ERROR_ACTIONS.xml_doctype.de}`);
    expect(run.errorEn).toContain("Export the package again with abapGit, attach it and start a new run.");
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ reason: "run_failed" });
  });
  test("an unreadable archive's text is the engine's message followed by what to do (ruling F6)", async () => {
    const hello = enc("hello");
    const { deps, runId } = await started({ "1": hello, "2": NEW });
    await executeRun(deps, runId);
    const err = engineError(() => validateArchive(hello, "old"));
    expect(await deps.store.getRun(runId)).toMatchObject({
      errorEn: `${err.message_en} ${RUN_ERROR_ACTIONS.invalid_zip.en}`, errorDe: `${err.message_de} ${RUN_ERROR_ACTIONS.invalid_zip.de}`,
    });
  });
  test("an attachment that cannot be read is logged, and its text says what to do", async () => {
    const { deps, runId } = await started({ "1": OLD });
    expect(await executeRun(deps, runId)).toBe("failed");
    expect(await deps.store.getRun(runId)).toMatchObject({
      errorEn: RUN_ERROR_ACTIONS.attachment_unavailable.en, errorDe: RUN_ERROR_ACTIONS.attachment_unavailable.de, claimedAt: expect.any(String),
    });
    expect(deps.log.entries).toEqual([
      expect.objectContaining({ event: "attachment_unavailable", fields: expect.objectContaining({ runId, issueKey: "SAP-1", errorName: "Error" }) }),
    ]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ reason: "run_failed" });
  });
  test("demo step 1 is the default; step 2 audits the corrected wave: no FAIL, three open reviews (ruling F4a)", async () => {
    const deps = makeDeps();
    const one = (await startDemoRun(deps, alice, issue)) as { runId: string };
    expect(await deps.store.getRun(one.runId)).toMatchObject({ isDemo: true, demoStep: 1, config: defaultWaveConfig(), newAttachmentId: null });
    expect(await executeRun(deps, one.runId)).toBe("done");
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "blocked", reason: "fail_objects" });

    const two = (await startDemoRun(deps, alice, issue, 2)) as { runId: string };
    expect(await executeRun(deps, two.runId)).toBe("done");
    const want = runAudit(DEMO_OLD, DEMO_FIXED, defaultWaveConfig());
    expect(want.wave_verdict).toBe("review");
    expect(await deps.store.getRun(two.runId)).toMatchObject({
      isDemo: true, demoStep: 2, oldAttachmentId: null, newAttachmentId: null, config: defaultWaveConfig(),
      waveVerdict: want.wave_verdict, sha256Old: want.footer.input_sha256_old, sha256New: want.footer.input_sha256_new,
    });
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "blocked", reason: "reviews_open", runId: two.runId, fails: 0, openReviews: 3 });
  });
  test("an object over the storage limit in UTF-8 bytes, though not in characters, is stored with shortened excerpts (ruling F8)", async () => {
    const literal = String.fromCharCode(0xe4).repeat(300_000);
    const select = (where: string) => `REPORT zlong.\nSELECT SINGLE * FROM mara INTO @DATA(ls) WHERE matnr = '${literal}'${where}.\n`;
    const oldZip = buildZip(progFiles("ZLONG", select(" AND mtart = 'X'")));
    const newZip = buildZip(progFiles("ZLONG", select("")));
    const { deps, runId } = await started({ "1": oldZip, "2": newZip });
    expect(await executeRun(deps, runId)).toBe("done");
    const want = runAudit(oldZip, newZip, defaultWaveConfig()).objects[0]!;
    expect(JSON.stringify(want).length).toBeLessThan(MAX_OBJECT_BYTES);
    expect(utf8Bytes(want)).toBeGreaterThan(MAX_OBJECT_BYTES);
    const stored = (await deps.store.getObjectResult(runId, "PROG", "ZLONG"))!;
    expect(stored).toMatchObject({ verdict: want.verdict, truncated: true });
    expect(utf8Bytes(stored.audit)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    const where = (o: ObjectAudit) => o.findings.map((f) => [f.rule_id, f.severity, f.evidence.file, f.evidence.line_start, f.evidence.line_end]);
    expect(where(stored.audit)).toEqual(where(want));
    expect(stored.audit.findings[0]!.evidence.old_excerpt).toBe(want.findings[0]!.evidence.old_excerpt.slice(0, EXCERPT_KEEP) + TRUNCATION_SUFFIX);
  });
  test("an object within the limit as JSON but not in the request (quotes and backslashes escaped twice) is stored shortened (ruling P15)", async () => {
    // 200,000 backslashes in a literal: 0.8 MB of JSON in the column, 1.6 MB in the request Forge SQL refused on the site
    const literal = "\\".repeat(200_000);
    const select = (where: string) => `REPORT zslash.\nSELECT * FROM aufk INTO TABLE @DATA(lt) WHERE werks = '${literal}'${where}.\n`;
    const oldZip = buildZip(progFiles("ZSLASH", select(" AND auart = 1")));
    const newZip = buildZip(progFiles("ZSLASH", select("")));
    const { deps, runId } = await started({ "1": oldZip, "2": newZip });
    expect(await executeRun(deps, runId)).toBe("done");
    const want = runAudit(oldZip, newZip, defaultWaveConfig()).objects[0]!;
    expect(jsonBytes(want)).toBeLessThan(MAX_OBJECT_BYTES);
    expect(requestBytes(want)).toBeGreaterThan(1024 * 1024);
    const stored = (await deps.store.getObjectResult(runId, "PROG", "ZSLASH"))!;
    expect(stored).toMatchObject({ verdict: "fail", truncated: true });
    expect(requestBytes(stored.audit)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    expect(stored.audit.findings[0]!.evidence.old_excerpt).toBe(want.findings[0]!.evidence.old_excerpt.slice(0, EXCERPT_KEEP) + TRUNCATION_SUFFIX);
  });
  test("an object too large to store even without excerpts fails the run with result_too_large (ruling F8)", async () => {
    const pair = selectPair("ZBIG", 2_000);
    const { deps, runId } = await started({ "1": pair.old, "2": pair.new });
    expect(await executeRun(deps, runId)).toBe("failed");
    expect(await deps.store.getRun(runId)).toMatchObject({
      status: "failed", waveVerdict: null, auditHeader: null, objectsTotal: null, errorCode: "result_too_large",
      errorEn: `${RUN_ERROR_ACTIONS.result_too_large.en} Object: PROG ZBIG.`, errorDe: `${RUN_ERROR_ACTIONS.result_too_large.de} Objekt: PROG ZBIG.`,
    });
    expect(await deps.store.listObjectRows(runId)).toEqual([]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ reason: "run_failed" });
  });
  test("an object name longer than the store holds fails the run with object_name_too_long, not internal_error (plan 2, Task 10)", async () => {
    // an archive member's path names an UNKNOWN inventory entry ("src/" + the file name): 1,025 characters
    const pairWith = (fileName: string) => ({
      old: buildZip({ ...progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'x'.\n"), [fileName]: enc("n\n") }),
      new: buildZip({ ...progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'y'.\n"), [fileName]: enc("m\n") }),
    });
    const long = pairWith(`${"a".repeat(1017)}.txt`);
    const name = runAudit(long.old, long.new, defaultWaveConfig()).objects.find((o) => o.obj_type === "UNKNOWN")!.obj_name;
    expect(Array.from(name).length).toBe(MAX_OBJ_NAME + 1);
    const { deps, runId } = await started({ "1": long.old, "2": long.new });
    expect(await executeRun(deps, runId)).toBe("failed");
    const text = RUN_ERROR_ACTIONS.object_name_too_long;
    expect(await deps.store.getRun(runId)).toMatchObject({
      status: "failed", waveVerdict: null, auditHeader: null, objectsTotal: null, errorCode: "object_name_too_long",
      errorEn: `${text.en} Object: UNKNOWN src/${"a".repeat(76)}\u2026 (1025 characters, at most 1024).`,
      errorDe: `${text.de} Objekt: UNKNOWN src/${"a".repeat(76)}\u2026 (1025 Zeichen, h\u00f6chstens 1024).`,
    });
    expect(await deps.store.listObjectRows(runId)).toEqual([]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ reason: "run_failed" });
    expect(deps.log.entries).toEqual([]);
  });

  test("a name of exactly the store's limit, counted in code points, is stored", async () => {
    for (const fileName of [`${"a".repeat(1016)}.txt`, `${"\u{1F600}".repeat(1016)}.txt`]) {
      const old = buildZip({ ...progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'x'.\n"), [fileName]: enc("n\n") });
      const neu = buildZip({ ...progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'y'.\n"), [fileName]: enc("m\n") });
      const { deps, runId } = await started({ "1": old, "2": neu });
      expect(await executeRun(deps, runId)).toBe("done");
      const unknown = (await deps.store.listObjectRows(runId)).find((r) => r.objType === "UNKNOWN")!;
      expect(Array.from(unknown.objName).length).toBe(MAX_OBJ_NAME);
      expect(fitsObjName(unknown.objName)).toBe(true);
      expect(fitsObjName(`${unknown.objName}a`)).toBe(false);
    }
  });

  test("a worker whose run was failed meanwhile does not overwrite it (ruling F23)", async () => {
    class FailedMeanwhile extends MemoryStore {
      override async replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void> {
        await super.replaceObjectResults(runId, results);
        await this.failStaleRun(runId, "9999-12-31T23:59:59.999Z", { finishedAt: "2026-12-01T10:20:00.000Z", errorCode: "run_interrupted", errorEn: "interrupted", errorDe: "abgebrochen" });
      }
    }
    const { deps, runId } = await started({ "1": OLD, "2": NEW }, { store: new FailedMeanwhile() });
    expect(await executeRun(deps, runId)).toBe("failed");
    expect(await deps.store.getRun(runId)).toMatchObject({
      status: "failed", finishedAt: "2026-12-01T10:20:00.000Z", errorCode: "run_interrupted", errorEn: "interrupted", waveVerdict: null, auditHeader: null, objectsTotal: null,
    });
    expect(deps.log.entries.map((e) => [e.event, e.fields.runId])).toEqual([["run_ended_meanwhile", runId]]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ reason: "run_failed" });
  });
  test("an unexpected error fails the run with internal_error, is logged with the run and no archive content, and is not rethrown (ruling F18)", async () => {
    class Broken extends MemoryStore {
      override async replaceObjectResults(): Promise<void> {
        throw new TypeError("statement too large");
      }
    }
    const { deps, runId } = await started({ "1": OLD, "2": NEW }, { store: new Broken() });
    expect(await executeRun(deps, runId)).toBe("failed");
    expect(await deps.store.getRun(runId)).toMatchObject({
      status: "failed", errorCode: "internal_error", errorEn: RUN_ERROR_ACTIONS.internal_error.en, errorDe: RUN_ERROR_ACTIONS.internal_error.de,
    });
    expect(deps.log.entries).toHaveLength(1);
    const entry = deps.log.entries[0]!;
    expect(entry).toMatchObject({ event: "run_failed_unexpectedly", fields: { runId, issueKey: "SAP-1", errorName: "TypeError", errorMessage: "statement too large" } });
    expect(entry.fields.errorStack).toContain("statement too large");
    expect(JSON.stringify(deps.log.entries)).not.toMatch(/AUTHORITY|zdemo/i);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ reason: "run_failed" });
  });
  test("a mirror that cannot be written changes neither the run nor the result (ruling F3)", async () => {
    const jira = fakeJira(atts, { "1": OLD, "2": NEW });
    jira.mirrorGate = async () => {
      throw new Error("property write refused");
    };
    const deps = makeDeps({ jira });
    const r = (await startRun(deps, alice, issue, input())) as { runId: string };
    expect(await executeRun(deps, r.runId)).toBe("done");
    expect((await deps.store.getRun(r.runId))!.status).toBe("done");
    expect(deps.log.entries.map((e) => [e.event, e.fields.runId, e.fields.errorMessage])).toEqual([
      ["mirror_failed", r.runId, "property write refused"],
      ["mirror_failed", r.runId, "property write refused"],
    ]);
  });
});

describe("the gate of a work item as the store has it (usecases/common.ts, Task 7's gateForIssue)", () => {
  test("no run, a run in progress, a stale run that the store still holds as running, a done run", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    expect(await gateForIssue(deps, { id: "10001" })).toMatchObject({ status: "none", reason: "no_run" });
    const r = (await startRun(deps, alice, issue, input())) as { runId: string };
    expect(await gateForIssue(deps, { id: "10001" })).toMatchObject({ status: "blocked", reason: "run_in_progress", runId: r.runId });
    await deps.store.claimRun(r.runId, deps.clock.now());
    deps.clock.advance(FRESH_LIMIT_PASSED);
    expect((await deps.store.getRun(r.runId))!.status).toBe("running");
    expect(await gateForIssue(deps, { id: "10001" })).toMatchObject({ status: "blocked", reason: "run_failed", runId: r.runId });
    const again = (await startRun(deps, alice, issue, input())) as { runId: string };
    await executeRun(deps, again.runId);
    expect(await gateForIssue(deps, { id: "10001" })).toMatchObject({ status: "blocked", reason: "fail_objects", runId: again.runId, fails: 1 });
    expect(await gateForIssue(deps, { id: "10002" })).toMatchObject({ status: "none" });
  });
});

test("oversized audits are shortened without touching verdict or locations", () => {
  const audit = runAudit(OLD, NEW, defaultWaveConfig()).objects.find((o) => o.obj_name === "ZDEMO")!;
  audit.findings[0]!.evidence.old_excerpt = "x".repeat(MAX_OBJECT_BYTES + 10);
  const fitted = fitForStorage(audit, MAX_OBJECT_BYTES);
  expect(fitted.truncated).toBe(true);
  expect(new TextEncoder().encode(JSON.stringify(fitted.audit)).length).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
  expect(fitted.audit.verdict).toBe(audit.verdict);
  expect(fitted.audit.findings.map((f) => [f.rule_id, f.evidence.line_start])).toEqual(audit.findings.map((f) => [f.rule_id, f.evidence.line_start]));
  expect(fitForStorage(runAudit(OLD, NEW, defaultWaveConfig()).objects[0]!).truncated).toBe(false);
});

describe("storage fit (ruling F8)", () => {
  test("an audit within the limit comes back as it is", () => {
    const audit = zdemoAudit();
    expect(fitForStorage(audit, MAX_OBJECT_BYTES)).toEqual({ audit, truncated: false, fits: true });
    expect(MAX_OBJECT_BYTES).toBe(900_000);
    // the limit a stored value is fitted to: the request's, or less where its read-back would not fit (final fix wave, I2)
    expect(MAX_STORED_BYTES).toBe(Math.min(MAX_OBJECT_BYTES, Math.floor(READ_BUDGET_BYTES / READ_ESCAPE_FACTOR)));
  });
  test("the limit counts UTF-8 bytes, a cut never splits a character, and an excerpt of the kept length stays whole", () => {
    const audit = zdemoAudit();
    const ae = String.fromCharCode(0xe4);
    audit.findings[0]!.evidence.old_excerpt = ae.repeat(500_000);
    expect(JSON.stringify(audit).length).toBeLessThan(MAX_OBJECT_BYTES);
    const fitted = fitForStorage(audit, MAX_OBJECT_BYTES);
    expect(fitted).toMatchObject({ truncated: true, fits: true });
    expect(fitted.audit.findings[0]!.evidence.old_excerpt).toBe(ae.repeat(EXCERPT_KEEP) + TRUNCATION_SUFFIX);

    const emoji = String.fromCodePoint(0x1f600);
    audit.findings[0]!.evidence.old_excerpt = "a" + emoji.repeat(300_000);
    audit.findings[0]!.evidence.new_excerpt = emoji.repeat(EXCERPT_KEEP);
    const evidence = fitForStorage(audit, MAX_OBJECT_BYTES).audit.findings[0]!.evidence;
    expect(evidence.old_excerpt).toBe("a" + emoji.repeat(EXCERPT_KEEP - 1) + TRUNCATION_SUFFIX);
    expect(Buffer.from(evidence.old_excerpt, "utf8").toString("utf8")).toBe(evidence.old_excerpt);
    expect(evidence.new_excerpt).toBe(emoji.repeat(EXCERPT_KEEP));
  });
  test("when shortening is not enough every excerpt is omitted; empty excerpts stay empty", () => {
    const audit = zdemoAudit();
    const f = audit.findings[0]!;
    audit.findings = Array.from({ length: 600 }, (_, i) => ({ ...f, evidence: { ...f.evidence, old_excerpt: "y".repeat(1_900), new_excerpt: i === 0 ? "" : "z", line_start: i + 1 } }));
    expect(utf8Bytes(audit)).toBeGreaterThan(MAX_OBJECT_BYTES);
    const fitted = fitForStorage(audit, MAX_OBJECT_BYTES);
    expect(fitted).toMatchObject({ truncated: true, fits: true });
    expect(utf8Bytes(fitted.audit)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    expect(fitted.audit.findings.every((x) => x.evidence.old_excerpt === OMITTED_EXCERPT)).toBe(true);
    expect(fitted.audit.findings.map((x) => x.evidence.new_excerpt).slice(0, 2)).toEqual(["", OMITTED_EXCERPT]);
    expect(fitted.audit.findings.map((x) => x.evidence.line_start)).toEqual(audit.findings.map((x) => x.evidence.line_start));
  });
  test("many findings: an object that does not fit even with every excerpt omitted is reported, with its findings complete", () => {
    const audit = zdemoAudit();
    const f = audit.findings[0]!;
    audit.findings = Array.from({ length: 2_000 }, (_, i) => ({ ...f, evidence: { ...f.evidence, old_excerpt: "x".repeat(100), line_start: i + 1 } }));
    const fitted = fitForStorage(audit, MAX_OBJECT_BYTES);
    expect(fitted).toMatchObject({ truncated: true, fits: false });
    expect(fitted.audit.verdict).toBe(audit.verdict);
    expect(fitted.audit.findings).toHaveLength(2_000);
    expect(fitted.audit.findings.map((x) => [x.rule_id, x.detail_en, x.evidence.line_start])).toEqual(audit.findings.map((x) => [x.rule_id, x.detail_en, x.evidence.line_start]));
  });
  test("fitForStorage leaves its argument unchanged", () => {
    const audit = zdemoAudit();
    audit.findings[0]!.evidence.old_excerpt = "y".repeat(MAX_OBJECT_BYTES);
    const before = JSON.stringify(audit);
    fitForStorage(audit, MAX_OBJECT_BYTES);
    expect(JSON.stringify(audit)).toBe(before);
  });
  test("a header with many warnings and dropped findings keeps the first entries and a count line in each list", () => {
    const header = headerOf(runAudit(OLD, NEW, defaultWaveConfig()));
    expect(fitHeaderForStorage(header, MAX_OBJECT_BYTES)).toEqual({ header, truncated: false, fits: true });
    const many = structuredClone(header);
    const n = 20_000;
    many.footer.serializer_warnings_en = Array.from({ length: n }, (_, i) => `File src/zprog_${i}.prog.xml: unexpected serializer version.`);
    many.footer.serializer_warnings_de = Array.from({ length: n }, (_, i) => `Datei src/zprog_${i}.prog.xml: unerwartete Serializer-Version.`);
    many.policy_result.dropped = Array.from({ length: n }, (_, i) => ({ rule_id: "DR-SUP-001", tag: "sup:CI_NOORDER", obj_name: `ZCL_OBJECT_${i}` }));
    expect(utf8Bytes(many)).toBeGreaterThan(MAX_OBJECT_BYTES);
    const before = JSON.stringify(many);
    const fitted = fitHeaderForStorage(many, MAX_OBJECT_BYTES);
    expect(JSON.stringify(many)).toBe(before);
    expect(fitted).toMatchObject({ truncated: true, fits: true });
    expect(utf8Bytes(fitted.header)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    const f = fitted.header.footer;
    const kept = f.serializer_warnings_en.length - 1;
    expect(kept).toBeGreaterThan(0);
    expect(f.serializer_warnings_en.slice(0, kept)).toEqual(many.footer.serializer_warnings_en.slice(0, kept));
    expect(f.serializer_warnings_de.slice(0, kept)).toEqual(many.footer.serializer_warnings_de.slice(0, kept));
    expect(f.serializer_warnings_en.at(-1)).toContain(`${n - kept} more`);
    expect(f.serializer_warnings_en.at(-1)).toContain("left out for storage");
    expect(f.serializer_warnings_de.at(-1)).toContain(`${n - kept} weitere`);
    const dropped = fitted.header.policy_result.dropped;
    expect(dropped.slice(0, -1)).toEqual(many.policy_result.dropped.slice(0, dropped.length - 1));
    expect(dropped.at(-1)!.obj_name).toContain(`${n - (dropped.length - 1)} more`);
    expect(fitted.header.stats).toEqual(many.stats);
    expect(fitted.header.wave_verdict).toBe(many.wave_verdict);
    expect(fitted.header.footer.input_sha256_old).toBe(many.footer.input_sha256_old);
  });
  test("the request measure: the JSON text escaped once more, characters outside ASCII as UTF-8 (ruling P15)", () => {
    // what @forge/sql sends for a statement that binds the value's JSON text: JSON.stringify({query, params, method})
    const body = (v: unknown) => new TextEncoder().encode(JSON.stringify({ query: "q", params: [JSON.stringify(v)], method: "all" })).length;
    const values: unknown[] = [{}, { a: '"' }, { a: "\\" }, { a: "\n\t" }, { a: String.fromCharCode(0xe4).repeat(1000) }, { a: String.fromCharCode(0xd800) }, [1, "x"]];
    const overhead = new Set(values.map((v) => body(v) - requestBytes(v)));
    expect(overhead.size).toBe(1);
    // {"a":"\""}: the outer pair of quotes, a backslash for each of its five quotes and one for its backslash
    expect(requestBytes({ a: '"' }) - jsonBytes({ a: '"' })).toBe(8);
    const ae = String.fromCharCode(0xe4);
    expect(requestBytes({ a: ae.repeat(1000) }) - jsonBytes({ a: ae.repeat(1000) })).toBe(requestBytes({ a: "" }) - jsonBytes({ a: "" }));
  });
  test("audits heavy in quotes or backslashes that fit the old measure are shortened by the request measure (ruling P15)", () => {
    for (const ch of ['"', "\\"]) {
      const audit = zdemoAudit();
      audit.findings[0]!.evidence.old_excerpt = ch.repeat(300_000);
      expect(jsonBytes(audit)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
      expect(requestBytes(audit)).toBeGreaterThan(MAX_OBJECT_BYTES);
      const fitted = fitForStorage(audit, MAX_OBJECT_BYTES);
      expect(fitted).toMatchObject({ truncated: true, fits: true });
      expect(requestBytes(fitted.audit)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
      expect(fitted.audit.findings[0]!.evidence.old_excerpt).toBe(ch.repeat(EXCERPT_KEEP) + TRUNCATION_SUFFIX);
    }
  });
  test("an audit heavy in characters outside ASCII at the old limit is shortened: the request adds the JSON's own escapes (ruling P15)", () => {
    const ae = String.fromCharCode(0xe4);
    const withExcerpt = (n: number) => {
      const audit = zdemoAudit();
      audit.findings[0]!.evidence.old_excerpt = ae.repeat(n);
      return audit;
    };
    // the largest excerpt the old measure kept whole: two bytes per character in both measures
    const n = Math.floor((MAX_OBJECT_BYTES - jsonBytes(withExcerpt(0))) / 2);
    const audit = withExcerpt(n);
    expect(jsonBytes(audit)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    expect(requestBytes(audit)).toBeGreaterThan(MAX_OBJECT_BYTES);
    expect(requestBytes(audit) - jsonBytes(audit)).toBe(requestBytes(withExcerpt(0)) - jsonBytes(withExcerpt(0)));
    const fitted = fitForStorage(audit, MAX_OBJECT_BYTES);
    expect(fitted).toMatchObject({ truncated: true, fits: true });
    expect(requestBytes(fitted.audit)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    // one character fewer than the request allows is kept whole
    const kept = withExcerpt(Math.floor((MAX_OBJECT_BYTES - requestBytes(withExcerpt(0))) / 2));
    expect(fitForStorage(kept, MAX_OBJECT_BYTES)).toEqual({ audit: kept, truncated: false, fits: true });
  });
  test("a header heavy in quotes that fits the old measure is cut by the request measure (ruling P15)", () => {
    const header = headerOf(runAudit(OLD, NEW, defaultWaveConfig()));
    const quoted = structuredClone(header);
    quoted.footer.serializer_warnings_en = Array.from({ length: 4_000 }, (_, i) => `File "src/z${i}.prog.xml": "${'"'.repeat(50)}"`);
    expect(jsonBytes(quoted)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    expect(requestBytes(quoted)).toBeGreaterThan(MAX_OBJECT_BYTES);
    const fitted = fitHeaderForStorage(quoted, MAX_OBJECT_BYTES);
    expect(fitted).toMatchObject({ truncated: true, fits: true });
    expect(requestBytes(fitted.header)).toBeLessThanOrEqual(MAX_OBJECT_BYTES);
    expect(fitted.header.footer.serializer_warnings_en).toHaveLength(1_001);
  });
  test("a header that cannot fit is reported", () => {
    const header = headerOf(runAudit(OLD, NEW, defaultWaveConfig()));
    expect(fitHeaderForStorage({ ...header, wave_name: "w".repeat(MAX_OBJECT_BYTES) }).fits).toBe(false);
  });
});

// ---- the final fix wave --------------------------------------------------------------------------

describe("every finished run stays readable (final fix wave, I2)", () => {
  /** Archives of one program and `n` files of an unknown type with paths of about 900 characters, the same on both sides but the program. */
  function wide(n: number, side: "old" | "new"): Uint8Array {
    const files: Record<string, Uint8Array> = { ...progFiles("ZWIDE", side === "old" ? "REPORT zwide.\nWRITE 'a'.\n" : "REPORT zwide.\nWRITE 'b'.\n") };
    for (let i = 0; i < n; i += 1) files[`${"p".repeat(890)}${String(i).padStart(5, "0")}.txt`] = enc("x");
    return buildZip(files);
  }

  test("a pair whose rows would not read back ends failed with result_too_large, and the work item can start a new run", async () => {
    // enough unknown-type entries that the row listing exceeds the read budget (with the measured factor 1, about 3,200 of them)
    const n = Math.ceil(READ_BUDGET_BYTES / READ_ESCAPE_FACTOR / 1_000) + 50;
    const old = wide(n, "old");
    const neu = wide(n, "new");
    const many = [{ id: "1", filename: "old.zip", size: old.length, created: "T" }, { id: "2", filename: "new.zip", size: neu.length, created: "T" }];
    const deps = makeDeps({ jira: fakeJira([...many, { id: "3", filename: "o.zip", size: OLD.length, created: "T" }, { id: "4", filename: "n.zip", size: NEW.length, created: "T" }], { "1": old, "2": neu, "3": OLD, "4": NEW }) });
    expect(runAudit(old, neu, defaultWaveConfig()).objects.length).toBe(n + 1);
    const r = (await startRun(deps, alice, issue, input())) as { ok: true; runId: string };
    expect(await executeRun(deps, r.runId)).toBe("failed");
    expect(await deps.store.getRun(r.runId)).toMatchObject({
      status: "failed", errorCode: "result_too_large", errorEn: RUN_ERROR_ACTIONS.result_too_large.en, errorDe: RUN_ERROR_ACTIONS.result_too_large.de,
      waveVerdict: null, objectsTotal: null,
    });
    expect(await deps.store.listObjectRows(r.runId)).toEqual([]);
    expect(await deps.store.getRunHeader(r.runId)).toBeNull();
    // the work item stays usable: the panel and the validator read it, and a new run starts and finishes
    expect(await getPanelState(deps, alice, issue)).toMatchObject({ gate: { reason: "run_failed" }, can: { start: true } });
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, reason: "run_failed" });
    const again = (await startRun(deps, alice, issue, { oldAttachmentId: "3", newAttachmentId: "4", config: defaultWaveConfig() })) as { ok: true; runId: string };
    expect(again.ok).toBe(true);
    expect(await executeRun(deps, again.runId)).toBe("done");
    expect(await gateForIssue(deps, issue)).toMatchObject({ reason: "fail_objects", runId: again.runId });
  }, 60_000);

  test("a header that cannot be read blocks no start, no decision and not the validator: only the readers that show it read it", async () => {
    class HeavyHeader extends MemoryStore {
      headerReads = 0;
      override async getRunHeader(): Promise<never> {
        this.headerReads += 1;
        throw new Error("Forge SQL: the response is larger than 4 MiB");
      }
    }
    const store = new HeavyHeader();
    const deps = makeDeps({ store, demo: { old: DEMO_OLD, new: DEMO_NEW, fixed: DEMO_FIXED } });
    const first = (await startDemoRun(deps, alice, issue, 2)) as { runId: string };
    expect(await executeRun(deps, first.runId)).toBe("done");
    const bob = { accountId: "bob", canEdit: true, canTransition: true };
    const review = (await deps.store.listObjectRows(first.runId)).find((o) => o.verdict === "review")!;
    expect(await decide(deps, bob, issue, { runId: first.runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" })).toMatchObject({ ok: true });
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, reason: "reviews_open" });
    expect((await readCurrentRun(deps, issue)).gate).toMatchObject({ reason: "reviews_open" });
    expect(store.headerReads).toBe(0);
    // the panel shows the header's statistics, so it reads it (and fails like the read)
    await expect(getPanelState(deps, alice, issue)).rejects.toThrow(/larger than 4 MiB/);
    expect(store.headerReads).toBe(1);
    // a new start does not read it either
    expect(await startDemoRun(deps, alice, issue, 1)).toMatchObject({ ok: true });
    expect(store.headerReads).toBe(1);
  });

  test("a finished run stores the engine's object count, which the gate checks its rows against (M16)", async () => {
    const { deps, runId } = await (async () => {
      const d = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
      const r = (await startRun(d, alice, issue, input())) as { runId: string };
      return { deps: d, runId: r.runId };
    })();
    await executeRun(deps, runId);
    expect((await deps.store.getRun(runId))!.objectsTotal).toBe(runAudit(OLD, NEW, defaultWaveConfig()).stats.objects_total);
  });
});

describe("demo runs and the project's setting (final fix wave, I1)", () => {
  test("while demo runs are off, a demo start is refused and nothing is stored, queued or mirrored", async () => {
    const deps = makeDeps();
    await deps.store.updateSettings(issue.projectId, { allowDemoRuns: false });
    for (const step of [1, 2] as const) expect(await startDemoRun(deps, alice, issue, step)).toEqual({ ok: false, reason: "demo_disabled" });
    // the permission still comes first
    expect(await startDemoRun(deps, { ...alice, canEdit: false }, issue)).toEqual({ ok: false, reason: "not_permitted" });
    expect(await deps.store.latestRunForIssue(issue.id)).toBeNull();
    expect(deps.queue.runs).toEqual([]);
    expect(deps.jira.mirrored).toEqual([]);
    // another project is not affected
    expect(await startDemoRun(deps, alice, { ...issue, id: "10002", projectId: "20000" })).toMatchObject({ ok: true });
  });

  test("the mirror carries the run's marks: demo data, and identical archives (I1 (b))", async () => {
    const deps = makeDeps({ jira: fakeJira(atts, { "1": OLD, "2": NEW }) });
    const demo = (await startDemoRun(deps, alice, issue)) as { runId: string };
    await executeRun(deps, demo.runId);
    expect(deps.jira.mirrored.at(-1)).toMatchObject({ marks: { isDemo: true, identicalInputs: false }, gate: { reason: "fail_objects" } });
    const same = (await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "1", config: defaultWaveConfig() })) as { runId: string };
    expect(deps.jira.mirrored.at(-1)).toMatchObject({ marks: { isDemo: false, identicalInputs: false }, gate: { reason: "run_in_progress" } });
    await executeRun(deps, same.runId);
    expect(deps.jira.mirrored.at(-1)).toMatchObject({ marks: { isDemo: false, identicalInputs: true } });
  });
});

describe("attachment names (final fix wave, M8)", () => {
  test("a start on an attachment whose name is longer than 255 characters is refused, and nothing is stored, queued or mirrored", async () => {
    const long = `${"x".repeat(300)}.zip`;
    const deps = makeDeps({ jira: fakeJira([atts[0]!, { id: "2", filename: long, size: NEW.length, created: "T" }], { "1": OLD, "2": NEW }) });
    expect(await startRun(deps, alice, issue, input())).toEqual({ ok: false, reason: "attachment_name_too_long" });
    expect(await deps.store.latestRunForIssue(issue.id)).toBeNull();
    expect(deps.queue.runs).toEqual([]);
    expect(deps.jira.mirrored).toEqual([]);
  });
});

describe("decisions that survive a re-run (plan 3, Task 5)", () => {
  const bob = { accountId: "bob", canEdit: true, canTransition: true };
  // the demo's corrected wave, attached as a real pair: no FAIL, three REVIEW objects (ZCL_PM_AUTHCHECK, which is
  // new and so never carried, ZCL_PM_LOCK_MGR and ZCL_PM_UTIL)
  const reviewAtts = [{ id: "1", filename: "old.zip", size: DEMO_OLD.length, created: "T" }, { id: "2", filename: "new.zip", size: DEMO_FIXED.length, created: "T" }];
  const reviewFiles = { "1": DEMO_OLD, "2": DEMO_FIXED };
  const gateWithoutRun = (g: { runId: string | null }) => ({ ...g, runId: null });

  async function runOn(deps: TestDeps, by = alice): Promise<string> {
    deps.clock.advance(1000);
    const r = (await startRun(deps, by, issue, input())) as { runId: string };
    expect(await executeRun(deps, r.runId)).toBe("done");
    return r.runId;
  }
  async function demoOn(deps: TestDeps, step: 1 | 2, by = alice): Promise<string> {
    deps.clock.advance(1000);
    const r = (await startDemoRun(deps, by, issue, step)) as { runId: string };
    expect(await executeRun(deps, r.runId)).toBe("done");
    return r.runId;
  }
  async function approveReviews(deps: TestDeps, runId: string, by: typeof alice): Promise<string[]> {
    const reviews = (await deps.store.listObjectRows(runId)).filter((o) => o.verdict === "review");
    for (const o of reviews) {
      deps.clock.advance(1000);
      expect(await decide(deps, by, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: `ok ${o.objName}` })).toMatchObject({ ok: true });
    }
    return reviews.map((o) => o.objName);
  }

  test("a second run on the same two archives leaves the approved REVIEW object approved, carriedFrom set, and the gate equal to the first run's (the brief)", async () => {
    const deps = makeDeps({ jira: fakeJira(reviewAtts, reviewFiles) });
    const first = await runOn(deps);
    const lockMgr = (await deps.store.listObjectRows(first)).find((o) => o.verdict === "review" && o.objName === "ZCL_PM_LOCK_MGR");
    deps.clock.advance(1000);
    expect(await decide(deps, bob, issue, { runId: first, objType: lockMgr!.objType, objName: lockMgr!.objName, decision: "approved", comment: "checked" })).toMatchObject({ ok: true });
    const firstGate = await gateForIssue(deps, issue);
    expect(firstGate).toMatchObject({ status: "blocked", reason: "reviews_open", openReviews: 2 });
    const firstDecision = (await deps.store.listDecisions(first))[0]!;

    const second = await runOn(deps);
    expect(await deps.store.listDecisions(second)).toEqual([{
      ...firstDecision, id: expect.stringMatching(/^[0-9a-f]{32}$/), runId: second, carriedFrom: first,
    }]);
    expect((await deps.store.listDecisions(second))[0]!.id).not.toBe(firstDecision.id);
    expect(gateWithoutRun(await gateForIssue(deps, issue))).toEqual(gateWithoutRun(firstGate));
    // the run's first mirror already counts the carried decision: it is appended before the finish
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ runId: second, reason: "reviews_open", openReviews: 2 });
    const panel = await getPanelState(deps, bob, issue);
    expect(panel.objects.find((o) => o.objName === lockMgr!.objName)).toMatchObject({ decision: "approved", decidedBy: "bob", carriedFrom: first });
    expect(panel.objects.filter((o) => o.verdict === "review" && o.objName !== lockMgr!.objName)).toMatchObject([{ decision: null, carriedFrom: null }, { decision: null, carriedFrom: null }]);
    // and on to a third run: the origin stays the run the person decided in
    const third = await runOn(deps);
    expect(await deps.store.listDecisions(third)).toMatchObject([{ runId: third, accountId: "bob", carriedFrom: first, comment: "checked" }]);
    expect(deps.log.entries).toEqual([]);
  });

  test("the demo journey: approvals in step 1 reappear in step 2 marked as carried over; the new class is decided again, and the gate clears (ruling F13 (a))", async () => {
    const deps = makeDeps();
    const one = await demoOn(deps, 1);
    expect(await gateForIssue(deps, issue)).toMatchObject({ reason: "fail_objects", fails: 6, openReviews: 3 });
    const approved = await approveReviews(deps, one, alice);
    expect(approved.sort()).toEqual(["ZCL_PM_AUTHCHECK", "ZCL_PM_LOCK_MGR", "ZCL_PM_UTIL"]);
    expect(await gateForIssue(deps, issue)).toMatchObject({ reason: "fail_objects", fails: 6, openReviews: 0 });

    const two = await demoOn(deps, 2);
    const carried = await deps.store.listDecisions(two);
    // ZCL_PM_AUTHCHECK is new in the wave (DR-OBJ-002, catalog 2026-11-29.1): it has no old side, so its
    // old-side file hash is "" and the rule "both file hashes non-empty and equal" never carries its decision
    expect(carried.map((d) => [d.objName, d.decision, d.accountId, d.selfApproval, d.carriedFrom]).sort()).toEqual([
      ["ZCL_PM_LOCK_MGR", "approved", "alice", true, one], ["ZCL_PM_UTIL", "approved", "alice", true, one],
    ]);
    expect(await gateForIssue(deps, issue)).toMatchObject({ status: "blocked", reason: "reviews_open", runId: two, fails: 0, openReviews: 1 });
    deps.clock.advance(1000);
    expect(await decide(deps, alice, issue, { runId: two, objType: "CLAS", objName: "ZCL_PM_AUTHCHECK", decision: "approved", comment: "read again" })).toMatchObject({ ok: true });
    expect(await gateForIssue(deps, issue)).toMatchObject({ status: "cleared", reason: "cleared", runId: two, fails: 0, openReviews: 0 });
    const panel = await getPanelState(deps, alice, issue);
    expect(panel.objects.filter((o) => o.verdict === "review").map((o) => [o.objName, o.decision, o.selfApproval, o.carriedFrom]).sort()).toEqual([
      ["ZCL_PM_AUTHCHECK", "approved", true, null], ["ZCL_PM_LOCK_MGR", "approved", true, one], ["ZCL_PM_UTIL", "approved", true, one],
    ]);
    // without step-1 decisions, step 2 still waits for three (the tour's other path)
    const fresh = makeDeps();
    await demoOn(fresh, 1);
    await demoOn(fresh, 2);
    expect(await gateForIssue(fresh, issue)).toMatchObject({ reason: "reviews_open", openReviews: 3 });
  });

  test("never between a demo run and a real run, in either direction (ruling F13)", async () => {
    const deps = makeDeps({ jira: fakeJira(reviewAtts, reviewFiles) });
    const demo = await demoOn(deps, 2);
    await approveReviews(deps, demo, bob);
    const real = await runOn(deps);
    expect(await deps.store.listDecisions(real)).toEqual([]);
    await approveReviews(deps, real, bob);
    const demoAgain = await demoOn(deps, 2);
    expect(await deps.store.listDecisions(demoAgain)).toEqual([]);
    // the real run before the demo is not looked past: the previous done run is the demo run
    const realAgain = await runOn(deps);
    expect(await deps.store.listDecisions(realAgain)).toEqual([]);
  });

  test("a failed run in between is skipped: the decisions come from the last done run", async () => {
    const jira = fakeJira(reviewAtts, reviewFiles);
    const deps = makeDeps({ jira });
    const first = await runOn(deps);
    await approveReviews(deps, first, bob);
    // the attachments go away for one run, which fails, then come back
    const download = jira.downloadAttachment;
    jira.downloadAttachment = async () => {
      throw new Error("gone");
    };
    deps.clock.advance(1000);
    const broken = (await startRun(deps, alice, issue, input())) as { runId: string };
    expect(await executeRun(deps, broken.runId)).toBe("failed");
    jira.downloadAttachment = download;
    const third = await runOn(deps);
    expect((await deps.store.listDecisions(third)).map((d) => d.carriedFrom)).toEqual([first, first]);
    // the two objects with files on both sides are carried; the new class (no old side) waits for its decision
    expect(await gateForIssue(deps, issue)).toMatchObject({ status: "blocked", reason: "reviews_open", openReviews: 1 });
  });

  test("with independent approval on, the new run's starter's decisions and self-approvals stay behind", async () => {
    const deps = makeDeps({ jira: fakeJira(reviewAtts, reviewFiles) });
    const first = await runOn(deps, alice);
    await approveReviews(deps, first, bob);
    // bob starts the next run: his approvals are not carried onto his own run
    const second = await runOn(deps, bob);
    expect(await deps.store.listDecisions(second)).toEqual([]);
    expect(await gateForIssue(deps, issue)).toMatchObject({ reason: "reviews_open", openReviews: 3 });
    // alice approves bob's run with the rule off (self-approval is not hers: bob started it), then decides her own with the rule off
    await deps.store.updateSettings(issue.projectId, { independentApproval: false });
    const third = await runOn(deps, alice);
    await approveReviews(deps, third, alice);
    expect((await deps.store.listDecisions(third)).every((d) => d.selfApproval)).toBe(true);
    await deps.store.updateSettings(issue.projectId, { independentApproval: true });
    // carol starts the next run: alice's self-approvals, made while the rule was off, do not outlive it (C36)
    const fourth = await runOn(deps, { ...alice, accountId: "carol" });
    expect(await deps.store.listDecisions(fourth)).toEqual([]);
  });

  test("a changed object loses its decision; an unchanged one keeps it, even when the rest of the wave changed", async () => {
    const files: Record<string, Uint8Array> = { ...reviewFiles };
    const deps = makeDeps({ jira: fakeJira(reviewAtts, files) });
    const first = await runOn(deps);
    await approveReviews(deps, first, bob);
    // the next run's after-archive is the original AI change: the three REVIEW objects are the same files, the rest differs
    files["2"] = DEMO_NEW;
    const second = await runOn(deps);
    const stillReview = (await deps.store.listObjectRows(second)).filter((o) => o.verdict === "review").map((o) => o.objName).sort();
    expect(stillReview).toEqual(["ZCL_PM_AUTHCHECK", "ZCL_PM_LOCK_MGR", "ZCL_PM_UTIL"]);
    // the new class has no old side: its decision is never carried (see the demo journey above)
    expect((await deps.store.listDecisions(second)).map((d) => d.objName).sort()).toEqual(["ZCL_PM_LOCK_MGR", "ZCL_PM_UTIL"]);
    // then ZCL_PM_UTIL's source gains one line: still REVIEW, but its file changed, so only ZCL_PM_LOCK_MGR keeps its decision
    const entries = unzipSync(DEMO_FIXED);
    const util = Object.keys(entries).find((k) => k.endsWith("zcl_pm_util.clas.abap"))!;
    entries[util] = new Uint8Array([...entries[util]!, ...enc("* reviewed again\n")]);
    files["2"] = zipSync(entries);
    const third = await runOn(deps);
    expect((await deps.store.listObjectRows(third)).find((o) => o.objName === "ZCL_PM_UTIL")).toMatchObject({ verdict: "review" });
    expect((await deps.store.listDecisions(third)).map((d) => d.objName)).toEqual(["ZCL_PM_LOCK_MGR"]);
    expect(await gateForIssue(deps, issue)).toMatchObject({ reason: "reviews_open", openReviews: 2 });
  });

  test("rows stored before the findings hash existed never carry", async () => {
    class BeforeMigration extends MemoryStore {
      // the first run's rows as an installation before v014 stored them: the column's default ''
      override async replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void> {
        const first = this.results.size === 0;
        return super.replaceObjectResults(runId, first ? results.map((r) => ({ ...r, findingsHash: "" })) : results);
      }
    }
    const deps = makeDeps({ jira: fakeJira(reviewAtts, reviewFiles), store: new BeforeMigration() });
    const first = await runOn(deps);
    await approveReviews(deps, first, bob);
    const second = await runOn(deps);
    expect(await deps.store.listDecisions(second)).toEqual([]);
    expect((await deps.store.listObjectRows(second)).every((r) => /^[0-9a-f]{64}$/.test(r.findingsHash))).toBe(true);
  });

  test("the wave-level acknowledgement is not carried: a second run that audits nothing waits for its own", async () => {
    const oldZip = buildZip({ "zfoo.tabl.xml": enc("<x/>\n"), "readme.txt": enc("notes\n") });
    const newZip = buildZip({ "zfoo.tabl.xml": enc("<y/>\n"), "readme.txt": enc("notes, revised\n") });
    const deps = makeDeps({ jira: fakeJira(atts, { "1": oldZip, "2": newZip }) });
    const first = await runOn(deps);
    deps.clock.advance(1000);
    expect(await decide(deps, bob, issue, { runId: first, objType: "UNKNOWN", objName: "", decision: "approved", comment: "nothing expected" })).toMatchObject({ ok: true });
    expect(await gateForIssue(deps, issue)).toMatchObject({ status: "cleared" });
    const second = await runOn(deps);
    expect(await deps.store.listDecisions(second)).toEqual([]);
    expect(await gateForIssue(deps, issue)).toMatchObject({ status: "blocked", reason: "nothing_audited" });
  });

  test("a carry-over that fails is logged without names or text, and the run finishes done without the decisions", async () => {
    class ListFails extends MemoryStore {
      // the previous run's decisions cannot be read (the mirror's read of the new run's works)
      broken: string | null = null;
      override async listDecisions(runId: string) {
        if (runId === this.broken) throw Object.assign(new Error("Unknown column 'carried_from' near ZCL_PM_UTIL looks fine"), { code: "ER_BAD_FIELD_ERROR" });
        return super.listDecisions(runId);
      }
    }
    const store = new ListFails();
    const deps = makeDeps({ jira: fakeJira(reviewAtts, reviewFiles), store });
    const first = await runOn(deps);
    await approveReviews(deps, first, bob);
    store.broken = first;
    deps.clock.advance(1000);
    const r = (await startRun(deps, alice, issue, input())) as { runId: string };
    expect(await executeRun(deps, r.runId)).toBe("done");
    expect(await deps.store.getRun(r.runId)).toMatchObject({ status: "done", errorCode: null });
    expect(deps.log.entries).toEqual([
      { event: "carry_over_failed", fields: { runId: r.runId, issueKey: "SAP-1", errorName: "Error", status: "", errorCode: "ER_BAD_FIELD_ERROR" } },
    ]);
    expect(JSON.stringify(deps.log.entries)).not.toMatch(/ZCL|looks fine|carried_from/);
    expect(await deps.store.listDecisions(r.runId)).toEqual([]);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ runId: r.runId, reason: "reviews_open", openReviews: 3 });
  });

  test("an append that fails midway keeps the decisions appended before it; the rest are not carried", async () => {
    class SecondAppendFails extends MemoryStore {
      carried = 0;
      override async appendDecision(d: Decision): Promise<void> {
        if (d.carriedFrom !== null && (this.carried += 1) === 2) throw new Error("fetch failed");
        return super.appendDecision(d);
      }
    }
    const deps = makeDeps({ jira: fakeJira(reviewAtts, reviewFiles), store: new SecondAppendFails() });
    const first = await runOn(deps);
    await approveReviews(deps, first, bob);
    const second = await runOn(deps);
    expect(await deps.store.listDecisions(second)).toHaveLength(1);
    expect(deps.log.entries.map((e) => e.event)).toEqual(["carry_over_failed"]);
    expect(await gateForIssue(deps, issue)).toMatchObject({ reason: "reviews_open", openReviews: 2 });
  });
});
