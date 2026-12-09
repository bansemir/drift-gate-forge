import { zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../../src/app/demo/demoWave";
import { RUN_ERROR_ACTIONS } from "../../src/app/domain/messages";
import type { Actor, DecisionKind, IssueRef, ObjectResult } from "../../src/app/domain/types";
import type { HistoryEntry } from "../../src/app/ports";
import { fakeConfluence, fakeJira, makeDeps } from "../../src/app/testing/fakes";
import type { TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { decide, gateForIssue } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { HISTORY_LIMIT, listHistory, suggestedReviewer } from "../../src/app/usecases/history";
import { docLinks, getObjectDetail } from "../../src/app/usecases/objectDetail";
import { getPanelState } from "../../src/app/usecases/panel";
import { startDemoRun, startRun } from "../../src/app/usecases/startRun";
import { agentGateStatus } from "../../src/app/usecases/agent";
import { transitionCheck } from "../../src/app/usecases/transition";
import { exportRecord } from "../../src/app/usecases/record";
import { READ_BUDGET_BYTES, READ_ESCAPE_FACTOR, jsonBytes } from "../../src/app/domain/storageFit";
import type { Decision } from "../../src/app/domain/types";
import { defaultWaveConfig, DOC_REFERENCES, runAudit } from "../../src/engine";
import { buildZip, DOT_ABAPGIT, progFiles } from "../engine/helpers/fixtureBuilder";
import { STALE_RUN_MS } from "../../src/app/domain/inputs";

// The brief's tests (plan 2, Task 7) come first, with the changes the rulings force:
// - makeDeps() instead of makeDeps({demo: {old, new}}): Deps.demo also carries the step-2 archive
//   (ruling F4a), so {old, new} alone no longer type-checks; makeDeps() bundles all three.
// - "deciding every review object clears a wave without fails" runs on demo step 2 (DEMO_OLD against
//   DEMO_FIXED, the recorded extra:wave:demo_fixed: 0 FAIL, 3 REVIEW) and asserts `cleared`
//   unconditionally (rulings F17 and F4a); a step-1 variant asserts `blocked` with `fails > 0`.
// The demo wave has both kinds the brief's tests need (step 1: 6 FAIL and 3 REVIEW objects), so no
// fixture pair replaces it. The tests after the brief's come from the rulings F1, F2, F3, F25, F26 and
// F29, the Task 4 and Task 6 carries, and Review Focus 1 and 5 of the plan.

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
const other = { id: "10002", key: "SAP-2", projectId: "10000" };
const alice = { accountId: "alice", canEdit: true, canTransition: true };
const bob = { accountId: "bob", canEdit: true, canTransition: true };
const viewer = { accountId: "eve", canEdit: false, canTransition: false };

async function demoDone(deps = makeDeps(), on = issue, by = alice, step: 1 | 2 = 1) {
  const r = await startDemoRun(deps, by, on, step);
  await executeRun(deps, (r as { runId: string }).runId);
  return { deps, runId: (r as { runId: string }).runId };
}

test("before any run the panel offers a start to those who may", async () => {
  const deps = makeDeps();
  expect(await getPanelState(deps, alice, issue)).toMatchObject({ ready: true, gate: { status: "none" }, run: null, can: { start: true, decide: false } });
  expect((await getPanelState(deps, viewer, issue)).can).toEqual({ start: false, decide: false, record: false });
});

test("a store without schema yields a setting-up panel", async () => {
  const store = new MemoryStore(); store.ready = async () => false;
  expect(await getPanelState(makeDeps({ store }), alice, issue)).toMatchObject({ ready: false, notices: ["setting_up"] });
});

test("objects are listed FAIL, REVIEW, PASS and the demo is marked", async () => {
  const { deps } = await demoDone();
  const p = await getPanelState(deps, alice, issue);
  const order = p.objects.map((o) => ["fail", "review", "pass"].indexOf(o.verdict));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(p.notices).toContain("demo_data");
  expect(p.gate.status).toBe("blocked");
});

test("deciding every review object clears a wave without fails, and the gate is mirrored", async () => {
  // ruling F17 with F4a: demo step 2, the "corrected code" wave, has no FAIL object
  const { deps, runId } = await demoDone(makeDeps(), issue, alice, 2);
  const p = await getPanelState(deps, alice, issue);
  expect(p.objects.filter((o) => o.verdict === "fail")).toEqual([]);
  const reviews = p.objects.filter((x) => x.verdict === "review");
  expect(reviews.length).toBeGreaterThan(0);
  let last: Awaited<ReturnType<typeof decide>> | undefined;
  for (const o of reviews) {
    last = await decide(deps, alice, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "ok" });
    expect(last.ok).toBe(true);
  }
  const g = await gateForIssue(deps, { id: issue.id });
  expect(g).toEqual({ status: "cleared", reason: "cleared", runId, waveVerdict: "review", fails: 0, rejected: 0, openReviews: 0 });
  expect(last).toEqual({ ok: true, gate: g });
  expect(deps.jira.mirrored.at(-1)!.gate).toEqual(g);
  expect((await getPanelState(deps, alice, issue)).objects.find((o) => o.verdict === "review")).toMatchObject({ decision: "approved", decidedBy: "alice", selfApproval: true });
});

test("deciding every review object of the recorded demo leaves it blocked by its FAIL objects", async () => {
  const { deps, runId } = await demoDone();
  const p = await getPanelState(deps, alice, issue);
  for (const o of p.objects.filter((x) => x.verdict === "review")) {
    expect((await decide(deps, alice, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "ok" })).ok).toBe(true);
  }
  const g = await gateForIssue(deps, { id: issue.id });
  expect(g.openReviews).toBe(0);
  expect(g.fails).toBeGreaterThan(0);
  expect(g).toMatchObject({ status: "blocked", reason: "fail_objects", fails: p.objects.filter((o) => o.verdict === "fail").length });
  expect(deps.jira.mirrored.at(-1)!.gate).toEqual(g);
});

test("a FAIL object cannot be decided and a viewer cannot decide anything", async () => {
  const { deps, runId } = await demoDone();
  const p = await getPanelState(deps, alice, issue);
  const fail = p.objects.find((o) => o.verdict === "fail")!;
  const review = p.objects.find((o) => o.verdict === "review")!;
  expect(await decide(deps, bob, issue, { runId, objType: fail.objType, objName: fail.objName, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "not_a_review_object" });
  expect(await decide(deps, viewer, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "not_permitted" });
  expect(await deps.store.listDecisions(runId)).toEqual([]);
});

test("a run id from another issue opens nothing", async () => {
  const { deps, runId } = await demoDone();
  const o = (await getPanelState(deps, alice, issue)).objects[0]!;
  expect(await getObjectDetail(deps, alice, other, runId, o.objType, o.objName)).toBeNull();
  expect(await decide(deps, bob, other, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "unknown_run" });
});

// The brief's test; since the final fix wave (M3) the earlier acceptance is a run on attachments (the
// demo's archives attached), because a demo run's approval no longer suggests a reviewer.
test("history shows earlier acceptances of the same object and suggests the last approver", async () => {
  const atts = [{ id: "1", filename: "before.zip", size: DEMO_OLD.length, created: "T" }, { id: "2", filename: "after.zip", size: DEMO_NEW.length, created: "T" }];
  const deps = makeDeps({ jira: fakeJira(atts, { "1": DEMO_OLD, "2": DEMO_NEW }) });
  const started = await startRun(deps, alice, other, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
  if (!started.ok) throw new Error(started.reason);
  await executeRun(deps, started.runId);
  const review = (await getPanelState(deps, alice, other)).objects.find((o) => o.verdict === "review")!;
  await decide(deps, bob, other, { runId: started.runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" });
  const second = await demoDone(deps, issue, alice);
  const d = (await getObjectDetail(deps, alice, issue, second.runId, review.objType, review.objName))!;
  expect(d.history).toHaveLength(1);
  expect(d.history[0]).toMatchObject({ issueKey: "SAP-2", decision: "approved", decidedBy: "bob" });
  // ruling F25: each history item says whether it was the demo, and which step
  expect(d.history[0]).toMatchObject({ isDemo: false, demoStep: null });
  expect(d.suggestedReviewer).toBe("bob");
});

test("a long comment is stored trimmed", async () => {
  const { deps, runId } = await demoDone();
  const review = (await getPanelState(deps, alice, issue)).objects.find((o) => o.verdict === "review")!;
  await decide(deps, alice, issue, { runId, objType: review.objType, objName: review.objName, decision: "rejected", comment: "x".repeat(5000) });
  expect((await deps.store.listDecisions(runId))[0]!.comment.length).toBe(2000);
});

// ---------------------------------------------------------------------------------------------------
// Beyond the brief.

const carol = { accountId: "carol", canEdit: true, canTransition: true };
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
/** Past the stale limit (domain STALE_RUN_MS) by a minute. */
const PAST_STALE = STALE_RUN_MS + 60_000;
const ACK = { objType: "UNKNOWN", objName: "" } as const;

/** An archive with `src` in the starting folder /src/ and `elsewhere` in /abap/, outside it (the reader warns). */
function zipWith(src: Record<string, Uint8Array>, elsewhere: Record<string, Uint8Array> = {}): Uint8Array {
  const entries: Record<string, Uint8Array> = { ".abapgit.xml": DOT_ABAPGIT };
  for (const [name, bytes] of Object.entries(src)) entries[`src/${name}`] = bytes;
  for (const [name, bytes] of Object.entries(elsewhere)) entries[`abap/${name}`] = bytes;
  return zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1, 0, 0, 0) });
}

/** Files of unknown object types only: inventoried, nothing audited (ruling F1). */
const UNKNOWN_OLD = buildZip({ "zfoo.tabl.xml": enc("<x/>\n"), "readme.txt": enc("notes\n") });
const UNKNOWN_NEW = buildZip({ "zfoo.tabl.xml": enc("<y/>\n"), "readme.txt": enc("notes, revised\n") });
/** A program outside the starting folder: the reader warns and leaves it out, so nothing is audited and nothing inventoried. */
const OUTSIDE_OLD = buildZip(progFiles("ZOUT", "REPORT zout.\nWRITE 'a'.\n"), { startingFolder: "/abap/" });
const OUTSIDE_NEW = buildZip(progFiles("ZOUT", "REPORT zout.\nWRITE 'b'.\n"), { startingFolder: "/abap/" });
/** An audited program in the starting folder and another program outside it: something audited, with warnings. */
const MIXED_OLD = zipWith(progFiles("ZIN", "REPORT zin.\nWRITE 'a'.\n"), progFiles("ZOUT", "REPORT zout.\n"));
const MIXED_NEW = zipWith(progFiles("ZIN", "REPORT zin.\nWRITE 'b'.\n"), progFiles("ZOUT", "REPORT zout.\n"));

/** Deps whose work items carry the attachments "1" (before.zip) and "2" (after.zip) with these bytes. */
function pairDeps(oldZip: Uint8Array, newZip: Uint8Array): TestDeps {
  const atts = [
    { id: "1", filename: "before.zip", size: oldZip.length, created: "T" },
    { id: "2", filename: "after.zip", size: newZip.length, created: "T" },
  ];
  return makeDeps({ jira: fakeJira(atts, { "1": oldZip, "2": newZip }) });
}

/** A run on the attachments "1" and `newId` of `on`, started by `by` and executed to `done`. */
async function pairRun(deps: TestDeps, by: Actor = alice, on: IssueRef = issue, newId = "2"): Promise<string> {
  const r = await startRun(deps, by, on, { oldAttachmentId: "1", newAttachmentId: newId, config: defaultWaveConfig() });
  if (!r.ok) throw new Error(`pairRun: refused as ${r.reason}`);
  expect(await executeRun(deps, r.runId)).toBe("done");
  return r.runId;
}

async function pairDone(oldZip: Uint8Array, newZip: Uint8Array, by: Actor = alice): Promise<{ deps: TestDeps; runId: string }> {
  const deps = pairDeps(oldZip, newZip);
  return { deps, runId: await pairRun(deps, by) };
}

const reviewsOf = async (deps: TestDeps, runId: string) => (await deps.store.listObjectRows(runId)).filter((r) => r.verdict === "review");

describe("panel state", () => {
  test("the panel offers the work item's ZIP attachments and shows the project's approval setting", async () => {
    const atts = [
      { id: "1", filename: "before.zip", size: 10, created: "T" }, { id: "2", filename: "AFTER.ZIP", size: 20, created: "T" },
      { id: "3", filename: "notes.txt", size: 30, created: "T" }, { id: "4", filename: "zip", size: 40, created: "T" },
    ];
    const deps = makeDeps({ jira: fakeJira(atts) });
    const p = await getPanelState(deps, alice, issue);
    expect(p.attachments).toEqual([atts[0], atts[1]]);
    expect(p.independentApproval).toBe(true);
    await deps.store.updateSettings(issue.projectId, { independentApproval: false });
    expect((await getPanelState(deps, alice, issue)).independentApproval).toBe(false);
  });

  test("a setting-up panel reads nothing but whether the schema is there", async () => {
    class NotReady extends MemoryStore {
      override async ready(): Promise<boolean> { return false; }
      override async latestRunForIssue(): Promise<never> { throw new Error("read the latest run"); }
      override async getSettings(): Promise<never> { throw new Error("read the settings"); }
    }
    const deps = makeDeps({ store: new NotReady() });
    deps.jira.listAttachments = async () => { throw new Error("read the attachments"); };
    expect(await getPanelState(deps, alice, issue)).toEqual({
      ready: false, gate: { status: "none", reason: "no_run", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 },
      run: null, stats: null, objects: [], attachments: [], waveAck: null, serializerWarnings: { en: [], de: [] },
      can: { start: false, decide: false, record: false }, independentApproval: true, demoRunsAllowed: true, notices: ["setting_up"],
      confluence: "not_connected", confluenceSpace: false,
    });
  });

  test("a queued run is in progress: nobody may start or decide, and the demo is marked", async () => {
    const deps = makeDeps();
    const r = (await startDemoRun(deps, alice, issue)) as { runId: string };
    expect(await getPanelState(deps, alice, issue)).toMatchObject({
      gate: { status: "blocked", reason: "run_in_progress", runId: r.runId }, run: { id: r.runId, status: "queued", isDemo: true, demoStep: 1 },
      stats: null, objects: [], waveAck: null, can: { start: false, decide: false }, notices: ["demo_data"],
    });
  });

  test("a run that never reported back shows as failed and the panel offers a new start (ruling F2)", async () => {
    const queued = makeDeps();
    const q = (await startDemoRun(queued, alice, issue)) as { runId: string };
    queued.clock.advance(PAST_STALE);
    const pq = await getPanelState(queued, alice, issue);
    expect(pq.run).toMatchObject({
      id: q.runId, status: "failed", errorCode: "run_not_started", errorEn: RUN_ERROR_ACTIONS.run_not_started.en, errorDe: RUN_ERROR_ACTIONS.run_not_started.de,
    });
    expect(pq.gate).toMatchObject({ status: "blocked", reason: "run_failed", runId: q.runId });
    expect(pq.can.start).toBe(true);
    // the view changes nothing stored; the next start fails the run once (Task 6)
    expect((await queued.store.getRun(q.runId))!.status).toBe("queued");

    const running = makeDeps();
    const r = (await startDemoRun(running, alice, issue)) as { runId: string };
    expect(await running.store.claimRun(r.runId, running.clock.now())).toBe(true);
    running.clock.advance(PAST_STALE);
    const pr = await getPanelState(running, alice, issue);
    expect(pr.run).toMatchObject({ status: "failed", errorCode: "run_interrupted", errorEn: RUN_ERROR_ACTIONS.run_interrupted.en });
    expect(pr).toMatchObject({ gate: { reason: "run_failed" }, can: { start: true, decide: false } });
    expect(await decide(running, bob, issue, { runId: r.runId, ...ACK, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "run_not_done" });
  });

  test("a done run shows its statistics and exactly the run fields the panel needs", async () => {
    const { deps, runId } = await demoDone();
    const p = await getPanelState(deps, alice, issue);
    const stored = (await deps.store.getRun(runId))!;
    expect(p.stats).toEqual((await deps.store.getRunHeader(runId))!.stats);
    expect(Object.keys(p.run!).sort()).toEqual([
      "catalogVersion", "demoStep", "engineVersion", "errorCode", "errorDe", "errorEn", "finishedAt", "id", "isDemo", "newName", "oldName",
      "producer", "recordAttachmentId", "recordNotice", "recordPageId", "recordPageUrl", "startedAt", "startedBy", "status", "waveName", "waveVerdict",
    ]);
    expect(p.run).toMatchObject({ id: runId, status: "done", isDemo: true, demoStep: 1, startedBy: "alice", waveVerdict: "fail", finishedAt: stored.finishedAt });
    // the configuration's two typed values (plan 2, Task 10): the demo's are defaultWaveConfig()'s
    expect(p.run).toMatchObject({ waveName: defaultWaveConfig().wave_name, producer: defaultWaveConfig().producer });
    expect(p.objects.map((o) => o.objName).sort()).toEqual((await deps.store.listObjectRows(runId)).map((r) => r.objName).sort());
  });

  test("within a verdict the objects keep the engine's order, and each row shows its latest decision", async () => {
    const { deps, runId } = await demoDone();
    const p = await getPanelState(deps, alice, issue);
    for (const verdict of ["fail", "review", "pass"]) {
      const seqs = p.objects.filter((o) => o.verdict === verdict).map((o) => o.seq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    }
    expect(p.objects.every((o) => o.decision === null && o.decidedBy === null && o.decidedAt === null && !o.selfApproval)).toBe(true);
    const review = p.objects.find((o) => o.verdict === "review")!;
    await decide(deps, bob, issue, { runId, objType: review.objType, objName: review.objName, decision: "rejected", comment: "" });
    deps.clock.advance(1000);
    await decide(deps, carol, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" });
    const row = (await getPanelState(deps, alice, issue)).objects.find((o) => o.objName === review.objName)!;
    expect(row).toMatchObject({ decision: "approved", decidedBy: "carol", decidedAt: deps.clock.now(), selfApproval: false });
  });

  test("the rows of a run that failed meanwhile are neither shown nor opened (Task 6)", async () => {
    const deps = makeDeps();
    const { runId } = (await startDemoRun(deps, alice, issue)) as { runId: string };
    expect(await deps.store.claimRun(runId, deps.clock.now())).toBe(true);
    // a worker wrote its results, then its finish was refused (ruling F23): the rows stay
    const audit = runAudit(DEMO_OLD, DEMO_NEW, defaultWaveConfig()).objects.find((o) => o.verdict === "review")!;
    const left: ObjectResult = {
      runId, seq: 0, objType: audit.obj_type, objName: audit.obj_name, change: audit.change, verdict: audit.verdict,
      fails: 0, reviews: audit.findings.length, infos: 0, notAudited: false, fileHashOld: "", fileHashNew: "", findingsHash: "", audit, truncated: false,
    };
    await deps.store.replaceObjectResults(runId, [left]);
    expect(await deps.store.finishRun(runId, {
      status: "failed", finishedAt: deps.clock.now(), sha256Old: "", sha256New: "", identicalInputs: false, waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null,
      errorCode: "internal_error", errorEn: RUN_ERROR_ACTIONS.internal_error.en, errorDe: RUN_ERROR_ACTIONS.internal_error.de,
    })).toBe(true);
    expect(await getPanelState(deps, alice, issue)).toMatchObject({ run: { status: "failed" }, gate: { reason: "run_failed" }, objects: [], stats: null, waveAck: null });
    expect(await getObjectDetail(deps, alice, issue, runId, left.objType, left.objName)).toBeNull();
    expect(await decide(deps, bob, issue, { runId, objType: left.objType, objName: left.objName, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "run_not_done" });
    expect(await deps.store.listDecisions(runId)).toEqual([]);
  });

  test("identical archives carry their notice, and the verdict stands", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await pairRun(deps, alice, issue, "1");
    expect(await getPanelState(deps, alice, issue)).toMatchObject({ gate: { status: "cleared" }, notices: ["identical_inputs"], waveAck: null });
  });

  test("serializer warnings carry their notice and their texts in both languages (ruling F26); the reader's own need the acknowledgement (fix round of 2026-12, G1)", async () => {
    const { deps } = await pairDone(MIXED_OLD, MIXED_NEW);
    const footer = runAudit(MIXED_OLD, MIXED_NEW, defaultWaveConfig()).footer;
    expect(footer.serializer_warnings_en.length).toBeGreaterThan(0);
    const p = await getPanelState(deps, alice, issue);
    // something was audited, and the reader left a program out: the warnings are the reader's, so the run is blocked until acknowledged
    expect(p.notices).toEqual(["reader_warnings"]);
    expect(p.serializerWarnings).toEqual({ en: footer.serializer_warnings_en, de: footer.serializer_warnings_de });
    expect(p.gate).toMatchObject({ status: "blocked", reason: "reader_warnings" });
    expect(p.waveAck).toMatchObject({ kind: "reader_warnings", decision: null });
    // a run without warnings shows none
    const demo = await getPanelState((await demoDone()).deps, alice, issue);
    expect(demo.serializerWarnings).toEqual({ en: [], de: [] });
    expect(demo.notices).toEqual(["demo_data"]);
  });

  test("a run that audited nothing shows the reader's warnings under its own notice (rulings F1, F26)", async () => {
    const { deps } = await pairDone(OUTSIDE_OLD, OUTSIDE_NEW);
    const footer = runAudit(OUTSIDE_OLD, OUTSIDE_NEW, defaultWaveConfig()).footer;
    expect(footer.serializer_warnings_en.some((w) => w.includes("outside the starting folder"))).toBe(true);
    const p = await getPanelState(deps, bob, issue);
    expect(p).toMatchObject({ gate: { status: "blocked", reason: "nothing_audited" }, objects: [], notices: ["nothing_audited"] });
    // nothing was audited, so every warning is one of the archive reader's (README, "What the caller must do")
    expect(p.serializerWarnings).toEqual({ en: footer.serializer_warnings_en, de: footer.serializer_warnings_de });
    expect(p.waveAck).toMatchObject({ decision: null, decide: { ok: true } });
  });

  test("a run that audited nothing offers one acknowledgement, decided under the rules of a review object (ruling F1)", async () => {
    const { deps, runId } = await pairDone(UNKNOWN_OLD, UNKNOWN_NEW);
    const forAlice = await getPanelState(deps, alice, issue);
    expect(forAlice).toMatchObject({ gate: { status: "blocked", reason: "nothing_audited", runId }, notices: ["nothing_audited"] });
    expect(forAlice.objects.length).toBeGreaterThan(0);
    expect(forAlice.objects.every((o) => o.objType === "UNKNOWN" && o.notAudited)).toBe(true);
    // independent approval is on and this is no demo run: the person who started it may not acknowledge it
    expect(forAlice.waveAck).toEqual({
      kind: "nothing_audited", decision: null, decidedBy: null, decidedAt: null, selfApproval: false, approvalNotCounted: false,
      decide: { ok: false, reason: "independent_approval_required" },
    });
    expect(forAlice.can.decide).toBe(false);
    const forBob = await getPanelState(deps, bob, issue);
    expect(forBob.waveAck!.decide).toEqual({ ok: true });
    expect(forBob.can.decide).toBe(true);
    expect((await getPanelState(deps, viewer, issue)).waveAck!.decide).toEqual({ ok: false, reason: "not_permitted" });

    // the backend refuses what the panel does not offer; an inventory entry is no acknowledgement
    expect(await decide(deps, alice, issue, { runId, ...ACK, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "independent_approval_required" });
    const entry = forBob.objects[0]!;
    expect(await decide(deps, bob, issue, { runId, objType: entry.objType, objName: entry.objName, decision: "approved", comment: "" }))
      .toEqual({ ok: false, reason: "not_a_review_object" });
    expect(await deps.store.listDecisions(runId)).toEqual([]);

    const r = await decide(deps, bob, issue, { runId, ...ACK, decision: "approved", comment: "the archives hold no ABAP object; checked" });
    expect(r).toEqual({ ok: true, gate: { status: "cleared", reason: "cleared", runId, waveVerdict: "pass", fails: 0, rejected: 0, openReviews: 0 } });
    expect(deps.jira.mirrored.at(-1)!.gate).toEqual((r as { gate: unknown }).gate);
    expect(await deps.store.listDecisions(runId)).toMatchObject([{ runId, objType: "UNKNOWN", objName: "", decision: "approved", accountId: "bob", selfApproval: false }]);
    expect((await getPanelState(deps, alice, issue)).waveAck).toMatchObject({ decision: "approved", decidedBy: "bob", decidedAt: deps.clock.now(), selfApproval: false });

    // the latest decision counts, as for an object
    deps.clock.advance(1000);
    expect(await decide(deps, carol, issue, { runId, ...ACK, decision: "rejected", comment: "" }))
      .toMatchObject({ ok: true, gate: { status: "blocked", reason: "nothing_audited" } });
    expect((await getPanelState(deps, alice, issue)).waveAck).toMatchObject({ decision: "rejected", decidedBy: "carol" });
  });

  test("a run that audited something offers no acknowledgement, and the backend refuses one", async () => {
    const { deps, runId } = await demoDone();
    expect((await getPanelState(deps, bob, issue)).waveAck).toBeNull();
    expect(await decide(deps, bob, issue, { runId, ...ACK, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(await deps.store.listDecisions(runId)).toEqual([]);
  });

  test("the acknowledgement is judged on the decided run's own rows (ruling F1)", async () => {
    // one deps, two work items: SAP-1 audits unknown files only, SAP-2 runs the demo, which audits something
    const deps = pairDeps(UNKNOWN_OLD, UNKNOWN_NEW);
    const nothing = await pairRun(deps, alice, issue);
    const { runId: something } = await demoDone(deps, other, alice);
    expect(await decide(deps, bob, other, { runId: something, ...ACK, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(await decide(deps, bob, other, { runId: nothing, ...ACK, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "unknown_run" });
    expect(await decide(deps, bob, issue, { runId: nothing, ...ACK, decision: "approved", comment: "" })).toMatchObject({ ok: true, gate: { status: "cleared" } });
    expect(await gateForIssue(deps, { id: other.id })).toMatchObject({ status: "blocked", reason: "fail_objects" });
  });

  test("whether the reader may decide follows the decide rules (Review Focus 5)", async () => {
    const { deps } = await pairDone(DEMO_OLD, DEMO_FIXED);
    expect((await getPanelState(deps, bob, issue)).can).toEqual({ start: true, decide: true, record: true });
    expect((await getPanelState(deps, viewer, issue)).can).toEqual({ start: false, decide: false, record: false });
    // the person who started a run on attachments, while independent approval is on; the record is no decision (Task 13)
    expect((await getPanelState(deps, alice, issue)).can).toEqual({ start: true, decide: false, record: true });
    await deps.store.updateSettings(issue.projectId, { independentApproval: false });
    expect((await getPanelState(deps, alice, issue)).can.decide).toBe(true);
    // the demo run is exempt
    expect((await getPanelState((await demoDone()).deps, alice, issue)).can.decide).toBe(true);
    // a run with nothing to decide: every object passed (identical archives)
    const same = pairDeps(DEMO_OLD, DEMO_FIXED);
    await pairRun(same, alice, issue, "1");
    expect((await getPanelState(same, bob, issue)).can.decide).toBe(false);
  });
});

// plan 3, Task 1 (ruling F25): whether Confluence is connected is the backend's connected(), never the
// frontend's; a Jira-only installation (the default of makeDeps) shows everything as before.
describe("Confluence in the panel state (plan 3, Task 1)", () => {
  test("the state says connected or not_connected as the Confluence gateway answers, in every phase", async () => {
    for (const connected of [false, true]) {
      const deps = makeDeps({ confluence: fakeConfluence({ connected }) });
      const want = connected ? "connected" : "not_connected";
      expect((await getPanelState(deps, alice, issue)).confluence, "no run").toBe(want);
      const r = (await startDemoRun(deps, alice, issue)) as { runId: string };
      expect((await getPanelState(deps, alice, issue)).confluence, "queued").toBe(want);
      await executeRun(deps, r.runId);
      expect((await getPanelState(deps, alice, issue)).confluence, "done").toBe(want);
      const notReady = new MemoryStore();
      notReady.ready = async () => false;
      expect((await getPanelState({ ...deps, store: notReady }, alice, issue)).confluence, "setting up").toBe(want);
    }
  });

  test("a Jira-only installation reads and writes nothing in Confluence and keeps the panel as it was", async () => {
    const jiraOnly = await demoDone();
    const connected = await demoDone(makeDeps({ confluence: fakeConfluence({ connected: true }) }));
    const a = await getPanelState(jiraOnly.deps, alice, issue);
    const b = await getPanelState(connected.deps, alice, issue);
    // the same run on both installations: everything but the Confluence state and the run's own id and times is equal
    const strip = (p: typeof a) => ({ ...p, confluence: null, run: null, gate: { ...p.gate, runId: null } });
    expect(strip(a)).toEqual(strip(b));
    expect(jiraOnly.deps.confluence.created).toEqual([]);
    expect(jiraOnly.deps.confluence.updated).toEqual([]);
    expect(jiraOnly.deps.search.searched).toEqual([]);
  });
});

describe("attachments that cannot be read (plan 2, Task 10; the Task 9 review's carry)", () => {
  test("the panel still shows the gate and the run, offers no attachment, carries a notice and logs the failure", async () => {
    const { deps, runId } = await demoDone();
    deps.jira.listAttachments = async () => { throw new Error("Jira answered 403"); };
    const p = await getPanelState(deps, alice, issue);
    expect(p).toMatchObject({ ready: true, gate: { status: "blocked", reason: "fail_objects", runId }, run: { id: runId, status: "done" }, attachments: [] });
    expect(p.objects.length).toBeGreaterThan(0);
    expect(p.notices).toEqual(["demo_data", "attachments_unavailable"]);
    // a demo run reads no attachment, so it may still be started
    expect(p.can.start).toBe(true);
    expect(deps.log.entries).toEqual([{
      event: "attachments_unreadable",
      fields: { issueId: issue.id, issueKey: issue.key, errorName: "Error", errorMessage: "Jira answered 403", errorStack: expect.any(String) },
    }]);
  });

  test("before any run the notice is the only one, and attachments that can be read carry none", async () => {
    const deps = makeDeps();
    expect((await getPanelState(deps, alice, issue)).notices).toEqual([]);
    deps.jira.listAttachments = async () => { throw new Error("unreachable"); };
    expect(await getPanelState(deps, alice, issue)).toMatchObject({ gate: { reason: "no_run" }, attachments: [], notices: ["attachments_unavailable"] });
  });

  test("a store that cannot be read still fails the call", async () => {
    const deps = makeDeps();
    deps.store.latestRunForIssue = async () => { throw new Error("store down"); };
    await expect(getPanelState(deps, alice, issue)).rejects.toThrow("store down");
  });
});

describe("object detail", () => {
  test("the detail holds the stored result, the object's own decisions and whether the reader may decide", async () => {
    const { deps, runId } = await pairDone(DEMO_OLD, DEMO_FIXED);
    const [review, second] = await reviewsOf(deps, runId);
    const forAlice = (await getObjectDetail(deps, alice, issue, runId, review!.objType, review!.objName))!;
    expect(forAlice).toMatchObject({ decisions: [], history: [], suggestedReviewer: null, decide: { ok: false, reason: "independent_approval_required" } });
    expect(forAlice.object).toEqual(await deps.store.getObjectResult(runId, review!.objType, review!.objName));
    expect(forAlice.object.audit.findings.length).toBeGreaterThan(0);
    expect((await getObjectDetail(deps, bob, issue, runId, review!.objType, review!.objName))!.decide).toEqual({ ok: true });
    expect((await getObjectDetail(deps, viewer, issue, runId, review!.objType, review!.objName))!.decide).toEqual({ ok: false, reason: "not_permitted" });

    await decide(deps, bob, issue, { runId, objType: review!.objType, objName: review!.objName, decision: "approved", comment: "looks right" });
    await decide(deps, carol, issue, { runId, objType: second!.objType, objName: second!.objName, decision: "rejected", comment: "no" });
    const d = (await getObjectDetail(deps, bob, issue, runId, review!.objType, review!.objName))!;
    expect(d.decisions).toEqual([{
      id: expect.stringMatching(/^[0-9a-f]{32}$/), runId, objType: review!.objType, objName: review!.objName, decision: "approved",
      accountId: "bob", decidedAt: deps.clock.now(), comment: "looks right", selfApproval: false, carriedFrom: null,
    }]);
  });

  test("the detail links the documentation its findings name, each once, from the engine's catalog (plan 2, Task 10)", async () => {
    const { deps, runId } = await demoDone();
    const rows = await deps.store.listObjectRows(runId);
    let checked = 0;
    for (const row of rows) {
      const d = (await getObjectDetail(deps, alice, issue, runId, row.objType, row.objName))!;
      const anchors = [...new Set(d.object.audit.findings.flatMap((f) => f.anchors))].filter((k) => DOC_REFERENCES.has(k));
      expect(d.docs.map((l) => l.key)).toEqual(anchors);
      for (const l of d.docs) {
        const ref = DOC_REFERENCES.get(l.key)!;
        expect(l).toEqual({ key: l.key, labelEn: ref.label_en, labelDe: ref.label_de, url: ref.url });
      }
      checked += d.docs.length;
    }
    expect(checked).toBeGreaterThan(0);
    // a key outside the catalog is left out; a repeated key is listed once
    const f = (anchors: string[]) => ({ anchors });
    const known = [...DOC_REFERENCES.keys()].slice(0, 2);
    expect(docLinks({ findings: [f(["no_such_key", known[0]!]), f([known[0]!, known[1]!])] }).map((l) => l.key)).toEqual(known);
    expect(docLinks({ findings: [] })).toEqual([]);
  });

  test("a FAIL and a PASS object open with the not_a_review_object refusal", async () => {
    const { deps, runId } = await demoDone();
    const rows = await deps.store.listObjectRows(runId);
    for (const verdict of ["fail", "pass"]) {
      const o = rows.find((r) => r.verdict === verdict)!;
      expect((await getObjectDetail(deps, bob, issue, runId, o.objType, o.objName))!.decide).toEqual({ ok: false, reason: "not_a_review_object" });
    }
  });

  test("an object the run does not hold, the acknowledgement key, an unknown run and a run in progress open nothing", async () => {
    const { deps, runId } = await demoDone();
    const review = (await reviewsOf(deps, runId))[0]!;
    expect(await getObjectDetail(deps, alice, issue, runId, "CLAS", "ZCL_NOT_THERE")).toBeNull();
    expect(await getObjectDetail(deps, alice, issue, runId, review.objType, review.objName.toLowerCase())).toBeNull();
    expect(await getObjectDetail(deps, alice, issue, runId, ACK.objType, ACK.objName)).toBeNull();
    expect(await getObjectDetail(deps, alice, issue, "f".repeat(32), review.objType, review.objName)).toBeNull();
    deps.clock.advance(1000);
    const queued = (await startDemoRun(deps, alice, issue)) as { runId: string };
    expect(await getObjectDetail(deps, alice, issue, queued.runId, review.objType, review.objName)).toBeNull();
  });

  test("a superseded run can be opened but not decided", async () => {
    const { deps, runId: first } = await demoDone();
    deps.clock.advance(1000);
    const { runId: second } = await demoDone(deps);
    const review = (await reviewsOf(deps, first))[0]!;
    expect((await getObjectDetail(deps, bob, issue, first, review.objType, review.objName))!.decide).toEqual({ ok: false, reason: "run_superseded" });
    expect(await decide(deps, bob, issue, { runId: first, objType: review.objType, objName: review.objName, decision: "approved", comment: "" }))
      .toEqual({ ok: false, reason: "run_superseded" });
    expect(await deps.store.listDecisions(first)).toEqual([]);
    expect((await getObjectDetail(deps, bob, issue, second, review.objType, review.objName))!.decide).toEqual({ ok: true });
  });

  test("the history lists earlier runs of the same work item too, newest first, with the demo marked (rulings F25, F29)", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    const demo = await demoDone(deps);
    const review = (await reviewsOf(deps, demo.runId))[0]!;
    await decide(deps, bob, issue, { runId: demo.runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" });
    deps.clock.advance(1000);
    const own = await pairRun(deps, alice, issue);
    deps.clock.advance(1000);
    const step2 = await demoDone(deps, issue, alice, 2);
    const verdictIn = async (runId: string) => (await deps.store.getObjectResult(runId, review.objType, review.objName))!.verdict;
    const d = (await getObjectDetail(deps, bob, issue, step2.runId, review.objType, review.objName))!;
    expect(d.history.map((e) => [e.runId, e.issueKey, e.isDemo, e.demoStep, e.verdict, e.decision, e.decidedBy])).toEqual([
      [own, "SAP-1", false, null, await verdictIn(own), null, null],
      [demo.runId, "SAP-1", true, 1, await verdictIn(demo.runId), "approved", "bob"],
    ]);
    // the only approval is the demo run's, which suggests nobody (final fix wave, M3)
    expect(d.suggestedReviewer).toBeNull();
    // the work item being viewed is visible to its reader: its own earlier runs need no check
    expect(deps.access.checked).toEqual([]);
  });

  test("listHistory keeps to its limit and leaves out the given run", async () => {
    const { deps, runId: first } = await demoDone();
    deps.clock.advance(1000);
    const { runId: second } = await demoDone(deps);
    const o = (await reviewsOf(deps, first))[0]!;
    expect((await listHistory(deps, o.objType, o.objName)).map((e) => e.runId)).toEqual([second, first]);
    expect((await listHistory(deps, o.objType, o.objName, { limit: 1 })).map((e) => e.runId)).toEqual([second]);
    expect((await listHistory(deps, o.objType, o.objName, { excludeRunId: second })).map((e) => e.runId)).toEqual([first]);
    const limits: number[] = [];
    const history = deps.store.objectHistory.bind(deps.store);
    deps.store.objectHistory = async (t, n, x, limit) => { limits.push(limit); return history(t, n, x, limit); };
    await listHistory(deps, o.objType, o.objName);
    await getObjectDetail(deps, bob, issue, second, o.objType, o.objName);
    expect(limits).toEqual([HISTORY_LIMIT, HISTORY_LIMIT]);
  });

  // Security fix (plan 2, Task 7; the commit hook's finding "cross-project information disclosure"):
  // the history holds acceptances of any work item, so the detail keeps only the work items the reader
  // may browse, checked as the user, before it suggests a reviewer (ruling F11's rule for the agent).
  test("an acceptance in a work item the reader may not browse is left out, and no reviewer is suggested from it", async () => {
    const deps = makeDeps();
    const first = await demoDone(deps, other, alice);
    const review = (await reviewsOf(deps, first.runId))[0]!;
    await decide(deps, bob, other, { runId: first.runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" });
    const second = await demoDone(deps, issue, alice);
    expect((await getObjectDetail(deps, carol, issue, second.runId, review.objType, review.objName))!.history).toHaveLength(1);
    deps.access.denied.add(other.id);
    const d = (await getObjectDetail(deps, carol, issue, second.runId, review.objType, review.objName))!;
    expect(d.history).toEqual([]);
    expect(d.suggestedReviewer).toBeNull();
    // nothing of the hidden work item appears anywhere in the answer
    const json = JSON.stringify(d);
    for (const hidden of [other.key, other.id, first.runId, "bob"]) expect(json).not.toContain(JSON.stringify(hidden));
    // the check is made on the stored issue id, not on a key that may have changed
    expect(deps.access.checked.at(-1)).toBe(other.id);
  });

  test("a check that fails leaves the acceptance out and is logged", async () => {
    const deps = makeDeps();
    const first = await demoDone(deps, other, alice);
    const review = (await reviewsOf(deps, first.runId))[0]!;
    await decide(deps, bob, other, { runId: first.runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" });
    const second = await demoDone(deps, issue, alice);
    deps.access.failing.add(other.id);
    const d = (await getObjectDetail(deps, carol, issue, second.runId, review.objType, review.objName))!;
    expect(d).toMatchObject({ history: [], suggestedReviewer: null });
    expect(deps.log.entries.at(-1)).toMatchObject({
      event: "access_check_failed", fields: { issueId: other.id, errorMessage: `fakeAccess: the check of ${other.id} failed` },
    });
  });

  // Hardening (plan 2, Task 9; the Task 7 review's carry): only an explicit ref with an id grants
  // access. An adapter bug that answers undefined, an empty object or a ref without an id denies.
  test("an access answer that is not a ref with an id denies: undefined, {}, an empty id", async () => {
    const deps = makeDeps();
    const first = await demoDone(deps, other, alice);
    const review = (await reviewsOf(deps, first.runId))[0]!;
    await decide(deps, bob, other, { runId: first.runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" });
    const second = await demoDone(deps, issue, alice);
    const answers: unknown[] = [undefined, {}, { id: "" }, { id: 10002 }, { key: other.key, projectId: "10000" }, "10002", true];
    for (const answer of answers) {
      deps.access = { ...deps.access, browse: async () => answer as never };
      const d = (await getObjectDetail(deps, carol, issue, second.runId, review.objType, review.objName))!;
      expect(d, JSON.stringify(answer ?? "undefined")).toMatchObject({ history: [], suggestedReviewer: null });
    }
    deps.access = { ...deps.access, browse: async () => ({ id: other.id, key: other.key, projectId: "10000" }) };
    expect((await getObjectDetail(deps, carol, issue, second.runId, review.objType, review.objName))!.history).toHaveLength(1);
  });

  test("at most ten distinct work items are checked; the acceptances of the others are left out", async () => {
    const deps = makeDeps();
    const others = Array.from({ length: 12 }, (_, i) => ({ id: String(20001 + i), key: `SAP-${101 + i}`, projectId: "10000" }));
    for (const [i, on] of others.entries()) {
      // the newest of these work items has two runs: two entries, one check
      for (let k = 0; k < (i === 11 ? 2 : 1); k += 1) {
        deps.clock.advance(1000);
        await demoDone(deps, on, alice);
      }
    }
    deps.clock.advance(1000);
    const current = await demoDone(deps, issue, alice);
    const review = (await reviewsOf(deps, current.runId))[0]!;
    const d = (await getObjectDetail(deps, bob, issue, current.runId, review.objType, review.objName))!;
    // newest first: the ten newest work items are checked, each once; the two oldest are not, and are left out
    const newestTen = others.slice(2).reverse().map((o) => o.id);
    expect(deps.access.checked).toHaveLength(10);
    expect([...deps.access.checked].sort()).toEqual([...newestTen].sort());
    expect(d.history.map((e) => e.issueId)).toEqual([others[11]!.id, ...newestTen]);
    const json = JSON.stringify(d);
    for (const hidden of [others[0]!, others[1]!]) {
      expect(json).not.toContain(JSON.stringify(hidden.key));
      expect(json).not.toContain(JSON.stringify(hidden.id));
    }
    // a denied work item still uses its check: the next one is not checked in its place
    deps.access.checked.length = 0;
    deps.access.denied.add(others[11]!.id);
    const again = await listHistory(deps, review.objType, review.objName, { excludeRunId: current.runId, viewerIssueId: issue.id });
    expect(deps.access.checked).toHaveLength(10);
    expect(again.map((e) => e.issueId)).toEqual(newestTen.slice(1));
  });

  test("the suggested reviewer is the newest approver of the history", () => {
    const e = (decision: DecisionKind | null, decidedBy: string | null): HistoryEntry => ({
      runId: "r", issueId: "10001", issueKey: "SAP-1", finishedAt: "2026-12-01T10:00:00.000Z", isDemo: false, demoStep: null, verdict: "review",
      decision, decidedBy, decidedAt: decidedBy === null ? null : "2026-12-01T10:00:00.000Z", selfApproval: false,
    });
    expect(suggestedReviewer([e("rejected", "carol"), e(null, null), e("approved", "bob"), e("approved", "dave")])).toBe("bob");
    expect(suggestedReviewer([e("rejected", "carol"), e(null, null)])).toBeNull();
    expect(suggestedReviewer([])).toBeNull();
    // a demo run's approval and a self-approval suggest nobody (final fix wave, M3)
    expect(suggestedReviewer([{ ...e("approved", "trier"), isDemo: true, demoStep: 2 }, { ...e("approved", "self"), selfApproval: true }, e("approved", "bob")])).toBe("bob");
    expect(suggestedReviewer([{ ...e("approved", "trier"), isDemo: true, demoStep: 1 }, { ...e("approved", "self"), selfApproval: true }])).toBeNull();
  });

  test("whoever tried the demo is not suggested for a real object of the same name (final fix wave, M3)", async () => {
    const deps = makeDeps();
    const { runId } = await demoDone(deps, other, alice, 2);
    const review = (await getPanelState(deps, alice, other)).objects.find((o) => o.verdict === "review")!;
    expect(await decide(deps, alice, other, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" })).toMatchObject({ ok: true });
    // a real run on the issue that holds an object of the same name: its detail shows the demo in the history, and no suggestion
    const { runId: real } = await demoDone(deps, issue, bob, 2);
    const detail = await getObjectDetail(deps, bob, issue, real, review.objType, review.objName);
    expect(detail!.history.map((h) => [h.issueKey, h.isDemo, h.decidedBy])).toEqual([["SAP-2", true, "alice"]]);
    expect(detail!.suggestedReviewer).toBeNull();
  });
});

describe("decide", () => {
  test("a decision records the person, the time, the comment and whether it is a self-approval", async () => {
    const { deps, runId } = await pairDone(DEMO_OLD, DEMO_FIXED);
    const [first, second] = await reviewsOf(deps, runId);
    const n = deps.jira.mirrored.length;
    expect((await decide(deps, bob, issue, { runId, objType: first!.objType, objName: first!.objName, decision: "approved", comment: "fine" })).ok).toBe(true);
    expect(deps.jira.mirrored).toHaveLength(n + 1);
    await deps.store.updateSettings(issue.projectId, { independentApproval: false });
    deps.clock.advance(1000);
    expect((await decide(deps, alice, issue, { runId, objType: second!.objType, objName: second!.objName, decision: "rejected", comment: "" })).ok).toBe(true);
    expect(await deps.store.listDecisions(runId)).toEqual([
      { id: expect.any(String), runId, objType: first!.objType, objName: first!.objName, decision: "approved", accountId: "bob", decidedAt: "2026-12-01T10:00:00.000Z", comment: "fine", selfApproval: false, carriedFrom: null },
      { id: expect.any(String), runId, objType: second!.objType, objName: second!.objName, decision: "rejected", accountId: "alice", decidedAt: "2026-12-01T10:00:01.000Z", comment: "", selfApproval: true, carriedFrom: null },
    ]);
  });

  test("independent approval refuses the person who started a run on attachments, in the backend", async () => {
    const { deps, runId } = await pairDone(DEMO_OLD, DEMO_FIXED);
    const review = (await reviewsOf(deps, runId))[0]!;
    expect(await decide(deps, alice, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" }))
      .toEqual({ ok: false, reason: "independent_approval_required" });
    expect(await deps.store.listDecisions(runId)).toEqual([]);
  });

  test("an object the run does not hold is unknown_object, a run that does not exist unknown_run", async () => {
    const { deps, runId } = await demoDone();
    const review = (await reviewsOf(deps, runId))[0]!;
    const d = { decision: "approved" as const, comment: "" };
    expect(await decide(deps, bob, issue, { runId, objType: "CLAS", objName: "ZCL_NOT_THERE", ...d })).toEqual({ ok: false, reason: "unknown_object" });
    // names compare exactly (Task 5)
    expect(await decide(deps, bob, issue, { runId, objType: review.objType, objName: review.objName.toLowerCase(), ...d })).toEqual({ ok: false, reason: "unknown_object" });
    expect(await decide(deps, bob, issue, { runId, objType: "PROG", objName: review.objName, ...d })).toEqual({ ok: false, reason: "unknown_object" });
    expect(await decide(deps, bob, issue, { runId: "f".repeat(32), objType: review.objType, objName: review.objName, ...d })).toEqual({ ok: false, reason: "unknown_run" });
    expect(await deps.store.listDecisions(runId)).toEqual([]);
  });

  test("two decisions on one object at once are both kept, and the later one counts (Review Focus 1)", async () => {
    const { deps, runId } = await demoDone(makeDeps(), issue, alice, 2);
    const review = (await reviewsOf(deps, runId))[0]!;
    const on = { runId, objType: review.objType, objName: review.objName, comment: "" };
    const results = await Promise.all([decide(deps, bob, issue, { ...on, decision: "approved" }), decide(deps, carol, issue, { ...on, decision: "rejected" })]);
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    const stored = await deps.store.listDecisions(runId);
    expect(stored.map((d) => d.accountId).sort()).toEqual(["bob", "carol"]);
    const latest = stored.at(-1)!;
    const g = await gateForIssue(deps, { id: issue.id });
    expect(g).toMatchObject({ status: "blocked", rejected: latest.decision === "rejected" ? 1 : 0 });
    expect((await getPanelState(deps, alice, issue)).objects.find((o) => o.objName === review.objName))
      .toMatchObject({ decision: latest.decision, decidedBy: latest.accountId });
    expect(deps.jira.mirrored.at(-1)!.gate).toEqual(g);
  });

  test("a decision kind or a comment outside the types is refused before anything is stored", async () => {
    const { deps, runId } = await demoDone();
    const review = (await reviewsOf(deps, runId))[0]!;
    const on = { runId, objType: review.objType, objName: review.objName };
    await expect(decide(deps, bob, issue, { ...on, decision: "maybe" as DecisionKind, comment: "" })).rejects.toThrow(TypeError);
    await expect(decide(deps, bob, issue, { ...on, decision: "approved", comment: 42 as unknown as string })).rejects.toThrow(TypeError);
    expect(await deps.store.listDecisions(runId)).toEqual([]);
  });

  test("the gate is mirrored after the decision is stored, and a failing mirror changes nothing (ruling F3)", async () => {
    const { deps, runId } = await demoDone(makeDeps(), issue, alice, 2);
    const review = (await reviewsOf(deps, runId))[0]!;
    deps.jira.mirrorGate = async () => { throw new Error("the property write was refused"); };
    const r = await decide(deps, bob, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" });
    // step 2 of the demo has three REVIEW objects; one is decided here
    expect(r).toEqual({ ok: true, gate: { status: "blocked", reason: "reviews_open", runId, waveVerdict: "review", fails: 0, rejected: 0, openReviews: 2 } });
    expect(await deps.store.listDecisions(runId)).toHaveLength(1);
    expect(deps.log.entries.at(-1)).toMatchObject({ event: "mirror_failed", fields: { issueId: issue.id, issueKey: issue.key, runId, errorMessage: "the property write was refused" } });
  });

  test("a comment is cut at 2,000 characters counted as code points, and a shorter one is kept as it is", async () => {
    const { deps, runId } = await demoDone();
    const [first, second] = await reviewsOf(deps, runId);
    const face = String.fromCodePoint(0x1f600);
    await decide(deps, bob, issue, { runId, objType: first!.objType, objName: first!.objName, decision: "rejected", comment: face.repeat(2001) });
    await decide(deps, bob, issue, { runId, objType: second!.objType, objName: second!.objName, decision: "approved", comment: `  ${"y".repeat(1996)}\n ` });
    const [a, b] = await deps.store.listDecisions(runId);
    expect(a!.comment).toBe(face.repeat(2000));
    expect(b!.comment).toBe(`  ${"y".repeat(1996)}\n `);
  });
});

// ---- the final fix wave --------------------------------------------------------------------------

describe("while demo runs are off, every reader of the one gate shows the demo run blocked (final fix wave, I1, ruling P23)", () => {
  async function clearedDemo() {
    const deps = makeDeps();
    const { runId } = await demoDone(deps, issue, alice, 2);
    for (const o of (await getPanelState(deps, alice, issue)).objects.filter((x) => x.verdict === "review")) {
      expect(await decide(deps, alice, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" })).toMatchObject({ ok: true });
    }
    return { deps, runId };
  }

  test("panel, validator, agent, mirror and record agree; switching demo runs on again clears the gate again", async () => {
    const { deps, runId } = await clearedDemo();
    expect(await transitionCheck(deps, issue.id)).toEqual({ result: true, reason: "cleared" });
    await deps.store.updateSettings(issue.projectId, { allowDemoRuns: false });
    const panel = await getPanelState(deps, alice, issue);
    expect(panel).toMatchObject({ gate: { status: "blocked", reason: "demo_disabled" }, demoRunsAllowed: false, can: { start: true } });
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toMatchObject({ result: false, reason: "demo_disabled" });
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, reason: "demo_disabled" });
    const agentDeps = { store: deps.store, access: { browse: async () => issue }, log: deps.log, clock: deps.clock };
    expect(await agentGateStatus(agentDeps, { contextIssue: issue.key, issueKey: undefined }, "en")).toMatchObject({ ok: true, gate: { reason: "demo_disabled" } });
    // the record of the run says the same
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    expect(deps.jira.attached.at(-1)!.text).toContain("**BLOCKED.** The run is a demo run, and demo runs are switched off for this project.");
    await deps.store.updateSettings(issue.projectId, { allowDemoRuns: true });
    expect(await transitionCheck(deps, issue.id)).toEqual({ result: true, reason: "cleared" });
  });

  test("the work item's own project decides when the reader knows it: a demo run cleared elsewhere does not clear in a project that switched demo runs off", async () => {
    const { deps } = await clearedDemo();
    // the work item moved to project 20000, which switched demo runs off; the run's own project (10000) still allows them
    await deps.store.updateSettings("20000", { allowDemoRuns: false });
    const moved = { ...issue, projectId: "20000" };
    expect(await transitionCheck(deps, issue.id, issue.key, "20000")).toMatchObject({ result: false, reason: "demo_disabled" });
    expect((await getPanelState(deps, alice, moved)).gate).toMatchObject({ reason: "demo_disabled" });
    // without the work item's project (the queue consumer's view), the run's project decides
    expect(await transitionCheck(deps, issue.id, issue.key)).toEqual({ result: true, reason: "cleared" });
  });

  test("the mirror carries the demo mark and the gate of the moment it is written", async () => {
    const { deps } = await clearedDemo();
    expect(deps.jira.mirrored.at(-1)).toMatchObject({ gate: { status: "cleared" }, marks: { isDemo: true, identicalInputs: false } });
  });
});

describe("decisions per run are bounded by the read budget (final fix wave, M15)", () => {
  test("a decision that would make the run's decisions unreadable in one listing is refused, and nothing is appended", async () => {
    const deps = makeDeps();
    const { runId } = await demoDone(deps, issue, alice, 2);
    const review = (await getPanelState(deps, bob, issue)).objects.find((o) => o.verdict === "review")!;
    const long = "c".repeat(2_000);
    const one: Decision = {
      id: "seed-0", runId, objType: review.objType, objName: review.objName, decision: "rejected", accountId: "bob", decidedAt: "2026-12-01T09:00:00.000Z", comment: long, selfApproval: false, carriedFrom: null,
    };
    // fill the run with decisions up to the budget
    const count = Math.floor(READ_BUDGET_BYTES / READ_ESCAPE_FACTOR / jsonBytes([one]));
    for (let i = 0; i < count; i += 1) await deps.store.appendDecision({ ...one, id: `seed-${String(i).padStart(5, "0")}` });
    const before = (await deps.store.listDecisions(runId)).length;
    expect(await decide(deps, bob, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: long })).toEqual({ ok: false, reason: "too_many_decisions" });
    expect(await deps.store.listDecisions(runId)).toHaveLength(before);
    // the refusal comes after the decide rules: a reader who may not decide is told that first
    expect(await decide(deps, viewer, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "not_permitted" });
  }, 60_000);
});
