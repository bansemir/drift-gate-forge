// The two gate changes of the fix round after the reality check of 2026-12-09 (audit document, 5.1):
// G1, reader warnings with something audited need the wave acknowledgement (handoff 8.2, rule 1), and
// G2, independent approval holds at gate time, not only when the decision is made. Whole-use-case tests
// on the repository's own fakes: a run is started and executed, decisions are made, and the gate is read
// the way the validator, the panel, the agent and the record read it.
import { zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { DEMO_FIXED, DEMO_OLD } from "../../src/app/demo/demoWave";
import { buildRecordModel } from "../../src/app/domain/record";
import type { Actor, IssueRef, Run } from "../../src/app/domain/types";
import { actionHandlers } from "../../src/app/forge/actions";
import { fakeAccess, fakeJira, fakeLog, makeDeps } from "../../src/app/testing/fakes";
import type { TestDeps } from "../../src/app/testing/fakes";
import { agentGateStatus, agentObjectFindings, agentOpenReviews } from "../../src/app/usecases/agent";
import { readCurrentRun } from "../../src/app/usecases/common";
import { exportRecord } from "../../src/app/usecases/record";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getObjectDetail } from "../../src/app/usecases/objectDetail";
import { getPanelState } from "../../src/app/usecases/panel";
import { setIndependentApproval } from "../../src/app/usecases/settings";
import { startRun } from "../../src/app/usecases/startRun";
import { transitionCheck } from "../../src/app/usecases/transition";
import { defaultWaveConfig } from "../../src/engine";
import { DOT_ABAPGIT, progFiles, withBom, xmlBody } from "../engine/helpers/fixtureBuilder";

const issue: IssueRef = { id: "10001", key: "SAP-1", projectId: "10000" };
const alice: Actor = { accountId: "alice", canEdit: true, canTransition: true };
const bob: Actor = { accountId: "bob", canEdit: true, canTransition: true };
const ACK = { objType: "UNKNOWN", objName: "" } as const;
const att = (id: string, filename: string) => ({ id, filename, size: 1000, created: "2026-12-01T09:00:00.000Z" });

/** An archive with `src` in the starting folder /src/ and `elsewhere` in /abap/, outside it (the reader warns and leaves it out). */
function zipWith(src: Record<string, Uint8Array>, elsewhere: Record<string, Uint8Array> = {}): Uint8Array {
  const entries: Record<string, Uint8Array> = { ".abapgit.xml": DOT_ABAPGIT };
  for (const [name, bytes] of Object.entries(src)) entries[`src/${name}`] = bytes;
  for (const [name, bytes] of Object.entries(elsewhere)) entries[`abap/${name}`] = bytes;
  return zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1, 0, 0, 0) });
}

/** The evidence case G1-W1: ZHIDDEN lies outside the starting folder and loses its AUTHORITY-CHECK; only ZKEEP is audited. */
const hiddenOld = progFiles("ZHIDDEN", "REPORT zhidden.\nAUTHORITY-CHECK OBJECT 'S_TCODE' ID 'TCD' FIELD 'SE38'.\nDELETE FROM zsecret.\n");
const hiddenNew = progFiles("ZHIDDEN", "REPORT zhidden.\nDELETE FROM zsecret.\n");
const keep = progFiles("ZKEEP", "REPORT zkeep.\nWRITE 'x'.\n");
const LEFT_OUT_OLD = zipWith(keep, hiddenOld);
const LEFT_OUT_NEW = zipWith(keep, hiddenNew);

/** A pair whose only warning is format drift: the serializer version of one program changes (a downgrade note, not a reader warning). */
const driftOld = progFiles("ZDRIFT", "REPORT zdrift.\nWRITE 'a'.\n");
const driftNew = { ...driftOld, "zdrift.prog.xml": withBom(xmlBody(driftOld["zdrift.prog.xml"]!).replace('serializer_version="v1.0.0"', 'serializer_version="v1.1.0"')) };
const DRIFT_OLD = zipWith(driftOld);
const DRIFT_NEW = zipWith(driftNew);

function pairDeps(oldZip: Uint8Array, newZip: Uint8Array): TestDeps {
  return makeDeps({ jira: fakeJira([att("1", "old.zip"), att("2", "new.zip")], { "1": oldZip, "2": newZip }), access: fakeAccess([issue]) });
}

async function runToEnd(deps: TestDeps, by: Actor, on: IssueRef = issue): Promise<string> {
  const r = await startRun(deps, by, on, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
  if (!r.ok) throw new Error(`start refused: ${r.reason}`);
  expect(await executeRun(deps, r.runId)).toBe("done");
  return r.runId;
}

async function approveReviews(deps: TestDeps, runId: string, by: Actor, on: IssueRef = issue): Promise<void> {
  for (const r of (await deps.store.listObjectRows(runId)).filter((x) => x.verdict === "review")) {
    const d = await decide(deps, by, on, { runId, objType: r.objType, objName: r.objName, decision: "approved", comment: "" });
    expect(d.ok).toBe(true);
  }
}

describe("G1: code the reader left out must be acknowledged", () => {
  test("the evidence case is blocked with its own reason, and the run stores how many reader warnings there were", async () => {
    const deps = pairDeps(LEFT_OUT_OLD, LEFT_OUT_NEW);
    const runId = await runToEnd(deps, alice);
    const cur = await readCurrentRun(deps, issue, undefined, { header: true });
    // ZHIDDEN changed and was never audited; only ZKEEP is a row
    expect(cur.rows.map((r) => `${r.objType}:${r.objName}:${r.verdict}`)).toEqual(["PROG:ZKEEP:pass"]);
    expect(cur.run?.readerWarnings).toBeGreaterThan(0);
    // every serializer warning here is a reader warning: the run has no format drift
    expect(cur.run?.readerWarnings).toBe(cur.header?.footer.serializer_warnings_en.length);
    expect(cur.gate).toMatchObject({ status: "blocked", reason: "reader_warnings", runId });
    const v = await transitionCheck(deps, issue.id, issue.key, issue.projectId);
    expect(v).toMatchObject({ result: false, reason: "reader_warnings" });
    expect(v.errorMessage).toMatch(/reader/i);
    expect(v.errorMessage).toMatch(/acknowledge/i);
  });

  test("an approved acknowledgement clears it; a later rejection blocks it again; the starter may not acknowledge under independent approval", async () => {
    const deps = pairDeps(LEFT_OUT_OLD, LEFT_OUT_NEW);
    const runId = await runToEnd(deps, alice);
    expect(await decide(deps, alice, issue, { runId, ...ACK, decision: "approved", comment: "" })).toEqual({ ok: false, reason: "independent_approval_required" });
    const ok = await decide(deps, bob, issue, { runId, ...ACK, decision: "approved", comment: "outside folder is expected" });
    expect(ok).toMatchObject({ ok: true, gate: { status: "cleared", reason: "cleared" } });
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "cleared" });
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toEqual({ result: true, reason: "cleared" });
    deps.clock.advance(1000);
    expect(await decide(deps, bob, issue, { runId, ...ACK, decision: "rejected", comment: "" })).toMatchObject({ ok: true, gate: { status: "blocked", reason: "reader_warnings" } });
  });

  test("the panel shows the notice with the reader's warnings and offers the acknowledgement", async () => {
    const deps = pairDeps(LEFT_OUT_OLD, LEFT_OUT_NEW);
    const runId = await runToEnd(deps, alice);
    const forBob = await getPanelState(deps, bob, issue);
    expect(forBob.gate).toMatchObject({ status: "blocked", reason: "reader_warnings" });
    expect(forBob.notices).toEqual(["reader_warnings"]);
    expect(forBob.serializerWarnings.en.some((w) => w.includes("excluded from the audit"))).toBe(true);
    expect(forBob.waveAck).toMatchObject({ kind: "reader_warnings", decision: null, decide: { ok: true } });
    expect(forBob.can.decide).toBe(true);
    expect((await getPanelState(deps, alice, issue)).waveAck).toMatchObject({ kind: "reader_warnings", decide: { ok: false, reason: "independent_approval_required" } });
    await decide(deps, bob, issue, { runId, ...ACK, decision: "approved", comment: "" });
    expect((await getPanelState(deps, alice, issue)).waveAck).toMatchObject({ kind: "reader_warnings", decision: "approved", decidedBy: "bob" });
  });

  test("the agent and MCP answers say that an acknowledgement is needed", async () => {
    const deps = pairDeps(LEFT_OUT_OLD, LEFT_OUT_NEW);
    await runToEnd(deps, alice);
    const q = { contextIssue: issue.key, issueKey: undefined };
    expect(await agentGateStatus(deps, q, "en")).toMatchObject({ ok: true, gate: { status: "blocked", reason: "reader_warnings" } });
    const reviews = await agentOpenReviews(deps, q, "en");
    expect(reviews).toMatchObject({ ok: true, wave_acknowledgement_needed: true, gate: { reason: "reader_warnings" } });
    const de = await agentGateStatus(deps, q, "de");
    expect(de).toMatchObject({ ok: true, gate: { reason: "reader_warnings" } });
    expect((de as { gate: { explanation: string } }).gate.explanation).not.toBe((await agentGateStatus(deps, q, "en") as { gate: { explanation: string } }).gate.explanation);
  });

  test("the record names the blocked state in both languages", async () => {
    const deps = pairDeps(LEFT_OUT_OLD, LEFT_OUT_NEW);
    const runId = await runToEnd(deps, alice);
    const run = { ...(await deps.store.getRun(runId))!, auditHeader: await deps.store.getRunHeader(runId) } as Run;
    const rows = await deps.store.listObjectRows(runId);
    const objects = [];
    for (const r of rows) objects.push((await deps.store.getObjectResult(runId, r.objType, r.objName))!);
    const en = buildRecordModel(run, objects, [], "en", { rules: { demoRunsAllowed: true, independentApproval: true } });
    const de = buildRecordModel(run, objects, [], "de", { rules: { demoRunsAllowed: true, independentApproval: true } });
    expect(en.gate.reason).toBe("reader_warnings");
    expect(en.gateLine.reason).toMatch(/reader/i);
    expect(de.gateLine.reason).not.toBe(en.gateLine.reason);
    expect(de.gateLine.reason).toMatch(/Archivleser/);
  });

  test("format-drift notes alone do not trigger it", async () => {
    const deps = pairDeps(DRIFT_OLD, DRIFT_NEW);
    await runToEnd(deps, alice);
    const cur = await readCurrentRun(deps, issue, undefined, { header: true });
    expect(cur.header?.footer.serializer_warnings_en.some((w) => w.includes("Serializer version changed"))).toBe(true);
    expect(cur.run?.readerWarnings).toBe(0);
    expect(cur.gate).toMatchObject({ status: "cleared" });
    const p = await getPanelState(deps, bob, issue);
    expect(p.notices).toEqual(["serializer_warnings"]);
    expect(p.waveAck).toBeNull();
  });

  test("a run with reader warnings and format-drift notes counts only the reader's own", async () => {
    const deps = pairDeps(zipWith({ ...driftOld, ...keep }, hiddenOld), zipWith({ ...driftNew, ...keep }, hiddenNew));
    await runToEnd(deps, alice);
    const cur = await readCurrentRun(deps, issue, undefined, { header: true });
    const all = cur.header!.footer.serializer_warnings_en;
    expect(all.some((w) => w.includes("Serializer version changed"))).toBe(true);
    expect(all.some((w) => w.includes("excluded from the audit"))).toBe(true);
    const drift = all.filter((w) => w.includes("Serializer version changed")).length;
    expect(drift).toBeGreaterThan(0);
    expect(cur.run?.readerWarnings).toBe(all.length - drift);
    expect(cur.gate).toMatchObject({ status: "blocked", reason: "reader_warnings" });
  });

  test("a run stored before the change (no count) loads and is treated as having no reader warnings", async () => {
    const deps = pairDeps(LEFT_OUT_OLD, LEFT_OUT_NEW);
    const runId = await runToEnd(deps, alice);
    // the store as an older installation had it: the run carries no count
    (await deps.store.getRun(runId))!;
    const stored = deps.store as unknown as { runs: Map<string, Run> };
    stored.runs.get(runId)!.readerWarnings = null;
    const cur = await readCurrentRun(deps, issue);
    expect(cur.run?.readerWarnings).toBeNull();
    expect(cur.gate).toMatchObject({ status: "cleared" });
    expect(await getPanelState(deps, bob, issue)).toMatchObject({ gate: { status: "cleared" }, waveAck: null });
  });
});

describe("G2: independent approval holds at gate time", () => {
  test("(a) approved in a project with the setting off, moved back: the approvals do not count", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, "20000", false);
    const runId = await runToEnd(deps, alice);
    const reviews = (await deps.store.listObjectRows(runId)).filter((r) => r.verdict === "review");
    expect(reviews.length).toBe(3);
    const moved: IssueRef = { ...issue, key: "OWN-7", projectId: "20000" };
    await approveReviews(deps, runId, alice, moved);
    // in the project that switched the setting off, the starter's approvals count
    expect(await transitionCheck(deps, issue.id, moved.key, "20000")).toEqual({ result: true, reason: "cleared" });
    // moved back: the setting is on, and they are self-approvals
    const back = await transitionCheck(deps, issue.id, issue.key, issue.projectId);
    expect(back).toMatchObject({ result: false, reason: "reviews_open" });
    // the message says why the starter's approvals leave the reviews open
    expect(back.errorMessage).toContain("3 approval(s) by the person who started the run do not count while independent approval is on");
    expect((await readCurrentRun(deps, issue)).gate).toMatchObject({ status: "blocked", reason: "reviews_open", openReviews: 3 });
    // stored decisions are not rewritten
    expect((await deps.store.listDecisions(runId)).every((d) => d.accountId === "alice" && d.decision === "approved" && d.selfApproval)).toBe(true);
    // an independent approval of the same objects clears
    deps.clock.advance(1000);
    await approveReviews(deps, runId, bob);
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toEqual({ result: true, reason: "cleared" });
  });

  test("(b) approved while the setting was off, then switched on: the approvals do not count", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    await approveReviews(deps, runId, alice);
    expect((await transitionCheck(deps, issue.id, issue.key, issue.projectId)).result).toBe(true);
    await setIndependentApproval(deps, true, issue.projectId, true);
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toMatchObject({ result: false, reason: "reviews_open" });
    // the mirror agrees after any later write: a decision of another person on one object
    deps.clock.advance(1000);
    const first = (await deps.store.listObjectRows(runId)).find((r) => r.verdict === "review")!;
    const d = await decide(deps, bob, issue, { runId, objType: first.objType, objName: first.objName, decision: "approved", comment: "" });
    expect(d).toMatchObject({ ok: true, gate: { status: "blocked", reason: "reviews_open", openReviews: 2 } });
  });

  test("when the work item's project is unknown, independent approval counts as on; every other rule keeps the run's project as the fallback", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    // the run's project (10000) has the setting off; the starter approves there
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    await approveReviews(deps, runId, alice);
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toEqual({ result: true, reason: "cleared" });
    // the validator asked for the project and Jira's answer carried none (the item may have been moved): the setting cannot be known, so it counts as on
    for (const unknown of [null, ""]) {
      expect(await transitionCheck(deps, issue.id, issue.key, unknown)).toMatchObject({ result: false, reason: "reviews_open" });
    }
    expect((await readCurrentRun(deps, { id: issue.id, projectUnknown: true })).rules.independentApproval).toBe(true);
    // the fallback to the run's project stays for the demo setting: a demo run is judged by the run's project
    expect((await readCurrentRun(deps, { id: issue.id, projectUnknown: true })).rules.demoRunsAllowed).toBe(true);
  });

  test("the agent and the MCP tools ask Jira for the project like the validator: an answer without a project id counts independent approval as on", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    // the run's project (10000) has the setting off; the starter approves there, and the work item is cleared
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    await approveReviews(deps, runId, alice);
    const q = { contextIssue: issue.key, issueKey: undefined };
    expect(await agentGateStatus(deps, q, "en")).toMatchObject({ ok: true, gate: { status: "cleared", reason: "cleared" } });
    // the work item was moved to a project with the setting on; the user's access check answers without a project id
    const noProject: TestDeps = { ...deps, access: { ...fakeAccess([issue]), browse: async () => ({ id: issue.id, key: issue.key }) as unknown as IssueRef } };
    // what the validator says (it asks Jira for the project and gets none)
    expect(await transitionCheck(deps, issue.id, issue.key, null)).toMatchObject({ result: false, reason: "reviews_open" });
    // the agent says the same
    const status = await agentGateStatus(noProject, q, "en");
    expect(status).toMatchObject({ ok: true, gate: { status: "blocked", reason: "reviews_open", open_reviews: 3 } });
    expect((status as { attention: { approval_not_counted?: true }[] }).attention.every((a) => a.approval_not_counted === true)).toBe(true);
    const open = await agentOpenReviews(noProject, q, "en");
    expect(open).toMatchObject({ ok: true, gate: { status: "blocked", reason: "reviews_open" } });
    expect((open as { reviews: { approval_not_counted?: true }[] }).reviews).toHaveLength(3);
    expect((open as { reviews: { approval_not_counted?: true }[] }).reviews.every((r) => r.approval_not_counted === true)).toBe(true);
    const found = await agentObjectFindings(noProject, q, { objectName: "ZCL_PM_AUTHCHECK", objectType: undefined }, "en");
    expect(found).toMatchObject({ ok: true, object: { approval_not_counted: true } });
    // the MCP tools and the agent actions are the same handlers
    const h = actionHandlers({ deps: () => noProject, nowMs: () => 0, log: () => {}, errors: fakeLog() });
    expect(await h.actGateStatus({ issueKey: issue.key })).toMatchObject({ ok: true, gate: { status: "blocked", reason: "reviews_open" } });
    expect(await h.actOpenReviews({ issueKey: issue.key })).toMatchObject({ ok: true, gate: { status: "blocked", reason: "reviews_open" } });
    // an answer that does carry the project still wins: the run's project, setting off, is cleared
    expect(await agentGateStatus(deps, q, "en")).toMatchObject({ ok: true, gate: { status: "cleared", reason: "cleared" } });
  });

  test("with the setting off nothing changes: the starter's approvals count", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    await approveReviews(deps, runId, alice);
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toEqual({ result: true, reason: "cleared" });
    expect((await getPanelState(deps, alice, issue)).objects.some((o) => o.approvalNotCounted)).toBe(false);
  });

  test("the panel says why: the approval is shown as open and marked as not counted; the agent says so too", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    await approveReviews(deps, runId, alice);
    await setIndependentApproval(deps, true, issue.projectId, true);
    const p = await getPanelState(deps, bob, issue);
    const reviews = p.objects.filter((o) => o.verdict === "review");
    expect(reviews.length).toBe(3);
    expect(reviews.every((o) => o.decision === "approved" && o.selfApproval && o.approvalNotCounted)).toBe(true);
    expect(p.gate).toMatchObject({ reason: "reviews_open", openReviews: 3 });
    const q = { contextIssue: issue.key, issueKey: undefined };
    const status = await agentGateStatus(deps, q, "en");
    const attention = (status as { attention: { verdict: string; decision: string | null; approval_not_counted?: true }[] }).attention;
    expect(attention.filter((a) => a.verdict === "review")).toHaveLength(3);
    expect(attention.every((a) => a.approval_not_counted === true)).toBe(true);
    const open = await agentOpenReviews(deps, q, "en");
    expect((open as { reviews: unknown[] }).reviews).toHaveLength(3);
    const one = reviews[0]!;
    const detail = await agentObjectFindings(deps, q, { objectName: one.objName, objectType: one.objType }, "en");
    expect(detail).toMatchObject({ ok: true, object: { decision: "approved", approval_not_counted: true } });
  });

  test("the object dialog marks the approvals that do not count (decision ids), and nothing else", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    const one = (await deps.store.listObjectRows(runId)).find((r) => r.verdict === "review")!;
    await decide(deps, alice, issue, { runId, objType: one.objType, objName: one.objName, decision: "approved", comment: "" });
    const asDetail = async () => (await getObjectDetail(deps, bob, issue, runId, one.objType, one.objName))!;
    expect((await asDetail()).notCounted).toEqual([]);
    await setIndependentApproval(deps, true, issue.projectId, true);
    const mine = (await deps.store.listDecisions(runId)).map((d) => d.id);
    expect((await asDetail()).notCounted).toEqual(mine);
    deps.clock.advance(1000);
    await decide(deps, bob, issue, { runId, objType: one.objType, objName: one.objName, decision: "approved", comment: "" });
    const detail = await asDetail();
    expect(detail.decisions).toHaveLength(2);
    expect(detail.notCounted).toEqual(mine);
  });

  test("the wave acknowledgement of the starter does not count either", async () => {
    const deps = pairDeps(LEFT_OUT_OLD, LEFT_OUT_NEW);
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    expect(await decide(deps, alice, issue, { runId, ...ACK, decision: "approved", comment: "" })).toMatchObject({ ok: true, gate: { status: "cleared" } });
    await setIndependentApproval(deps, true, issue.projectId, true);
    const blocked = await transitionCheck(deps, issue.id, issue.key, issue.projectId);
    expect(blocked).toMatchObject({ result: false, reason: "reader_warnings" });
    expect(blocked.errorMessage).toContain("1 approval(s) by the person who started the run do not count");
    const p = await getPanelState(deps, bob, issue);
    expect(p.waveAck).toMatchObject({ decision: "approved", decidedBy: "alice", approvalNotCounted: true, decide: { ok: true } });
    await decide(deps, bob, issue, { runId, ...ACK, decision: "approved", comment: "" });
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toEqual({ result: true, reason: "cleared" });
  });

  test("the record says that the approval is not counted", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    const runId = await runToEnd(deps, alice);
    await approveReviews(deps, runId, alice);
    const run = { ...(await deps.store.getRun(runId))!, auditHeader: await deps.store.getRunHeader(runId) } as Run;
    const objects = [];
    for (const r of await deps.store.listObjectRows(runId)) objects.push((await deps.store.getObjectResult(runId, r.objType, r.objName))!);
    const decisions = await deps.store.listDecisions(runId);
    const on = buildRecordModel(run, objects, decisions, "en", { rules: { demoRunsAllowed: true, independentApproval: true } });
    const off = buildRecordModel(run, objects, decisions, "en", { rules: { demoRunsAllowed: true, independentApproval: false } });
    expect(on.gate).toMatchObject({ status: "blocked", reason: "reviews_open" });
    expect(off.gate).toMatchObject({ status: "cleared" });
    expect(on.decisions.every((d) => d.notes.some((n) => /not counted/i.test(n)))).toBe(true);
    expect(off.decisions.some((d) => d.notes.some((n) => /not counted/i.test(n)))).toBe(false);
    const de = buildRecordModel(run, objects, decisions, "de", { rules: { demoRunsAllowed: true, independentApproval: true } });
    expect(de.decisions.every((d) => d.notes.some((n) => /nicht gewertet/i.test(n)))).toBe(true);
  });
});

// The mirror of the gate (the issue property) is written by startRun, executeRun and decide, and the queue consumer
// (executeRun) knows no project id of the work item. "Not given" is not "asked and unknown": the writers use the run's
// project, and only the validator, when Jira's answer carries no project, counts independent approval as on
// (fix round 2 of 2026-12, the re-review's probes P5a, P5c, P5d).
describe("the mirror and the project of the work item (fix round 2)", () => {
  /** Setting off, run 1 approved by its starter, run 2 on the same archives (the self-approvals are carried over), executed. */
  async function rerunWithCarriedSelfApprovals() {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    const first = await runToEnd(deps, alice);
    await approveReviews(deps, first, alice);
    deps.clock.advance(1000);
    const second = await runToEnd(deps, alice);
    expect(second).not.toBe(first);
    const carried = (await deps.store.listDecisions(second)).filter((d) => d.carriedFrom !== null);
    expect(carried.length).toBeGreaterThan(0);
    return { deps, second };
  }

  test("P5a/P5c: a rerun that carries over the starter's approvals, in a project with the setting off: mirror, validator, panel, agent and record all say cleared", async () => {
    const { deps, second } = await rerunWithCarriedSelfApprovals();
    // executeRun wrote the mirror without a project id: it used the run's project
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "cleared", reason: "cleared", runId: second });
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toEqual({ result: true, reason: "cleared" });
    expect((await getPanelState(deps, bob, issue)).gate).toMatchObject({ status: "cleared" });
    expect(await agentGateStatus(deps, { contextIssue: issue.key, issueKey: undefined }, "en")).toMatchObject({ ok: true, gate: { status: "cleared" } });
    await exportRecord(deps, second, "en");
    expect(deps.jira.attached.at(-1)!.text).toMatch(/\*\*CLEARED\.\*\*/);
    expect(deps.jira.attached.at(-1)!.text).not.toMatch(/approval not counted/i);
  });

  test("P5d: a decision on the rerun mirrors with the settings of the work item's project (decide knows it), and so does the run's start", async () => {
    const { deps, second } = await rerunWithCarriedSelfApprovals();
    const before = deps.jira.mirrored.length;
    const one = (await deps.store.listObjectRows(second)).find((r) => r.verdict === "review")!;
    await decide(deps, alice, issue, { runId: second, objType: one.objType, objName: one.objName, decision: "approved", comment: "" });
    expect(deps.jira.mirrored.length).toBeGreaterThan(before);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "cleared" });
    // a start on the same archives (the run is queued: in progress, whatever the setting) and its execution again end cleared
    deps.clock.advance(1000);
    const third = await runToEnd(deps, alice);
    expect(deps.jira.mirrored.at(-1)!.gate).toMatchObject({ status: "cleared", runId: third });
  });

  test("the mirror executeRun writes equals the validator's answer for the same work item, with the setting on and with it off", async () => {
    for (const independent of [true, false]) {
      const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
      await setIndependentApproval(deps, true, issue.projectId, independent);
      const first = await runToEnd(deps, alice);
      await approveReviews(deps, first, independent ? bob : alice);
      deps.clock.advance(1000);
      const second = await runToEnd(deps, alice);
      const mirror = deps.jira.mirrored.at(-1)!.gate;
      expect(mirror.runId).toBe(second);
      const validator = await transitionCheck(deps, issue.id, issue.key, issue.projectId);
      expect(validator.reason, `independent ${independent}`).toBe(mirror.reason);
      expect(validator.result).toBe(mirror.status === "cleared");
      // the starter's own approvals (setting off) clear; the other person's (setting on) clear too
      expect(mirror.status).toBe("cleared");
    }
    // the starter approves while the setting is off, then the setting is switched on: the mirror of the next execution says reviews_open, as the validator does
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    await approveReviews(deps, await runToEnd(deps, alice), alice);
    await setIndependentApproval(deps, true, issue.projectId, true);
    deps.clock.advance(1000);
    await runToEnd(deps, alice);
    const mirror = deps.jira.mirrored.at(-1)!.gate;
    expect(mirror).toMatchObject({ status: "blocked", reason: "reviews_open" });
    expect(await transitionCheck(deps, issue.id, issue.key, issue.projectId)).toMatchObject({ result: false, reason: mirror.reason });
  });

  test("not given is not asked and unknown: readCurrentRun uses the run's project for both settings, and independent approval is on only for the asked case", async () => {
    const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
    await setIndependentApproval(deps, true, issue.projectId, false);
    await runToEnd(deps, alice);
    for (const given of [{ id: issue.id }, { id: issue.id, projectId: null }, { id: issue.id, projectId: "" }]) {
      expect((await readCurrentRun(deps, given)).rules.independentApproval, JSON.stringify(given)).toBe(false);
    }
    for (const asked of [{ id: issue.id, projectUnknown: true }, { id: issue.id, projectId: null, projectUnknown: true }, { id: issue.id, projectId: "", projectUnknown: true }]) {
      expect((await readCurrentRun(deps, asked)).rules.independentApproval, JSON.stringify(asked)).toBe(true);
    }
    // a project id that is present always wins
    expect((await readCurrentRun(deps, { id: issue.id, projectId: issue.projectId, projectUnknown: true })).rules.independentApproval).toBe(false);
  });

  test("the record job uses the same rules as the gate: with the setting off it says cleared, with it on it marks the starter's approvals not counted", async () => {
    for (const independent of [false, true]) {
      const deps = pairDeps(DEMO_OLD, DEMO_FIXED);
      await setIndependentApproval(deps, true, issue.projectId, independent);
      const runId = await runToEnd(deps, alice);
      if (independent) await approveReviews(deps, runId, alice).catch(() => undefined);
      else await approveReviews(deps, runId, alice);
      // with the setting on the starter cannot decide at all: store the approvals as the setting-off period left them
      if (independent) {
        for (const r of (await deps.store.listObjectRows(runId)).filter((x) => x.verdict === "review")) {
          await deps.store.appendDecision({ id: deps.ids.next(), runId, objType: r.objType, objName: r.objName, decision: "approved", accountId: "alice", decidedAt: deps.clock.now(), comment: "", selfApproval: true, carriedFrom: null });
        }
      }
      await exportRecord(deps, runId, "en");
      const text = deps.jira.attached.at(-1)!.text;
      const gate = (await readCurrentRun(deps, { id: issue.id, projectId: issue.projectId })).gate;
      expect(text.includes("**CLEARED.**"), `independent ${independent}`).toBe(gate.status === "cleared");
      expect(gate.status).toBe(independent ? "blocked" : "cleared");
      expect(/approval not counted/i.test(text)).toBe(independent);
    }
  });
});
