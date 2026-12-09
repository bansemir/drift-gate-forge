import { describe, expect, test } from "vitest";
import { checkDecide, waveAckTarget } from "../../src/app/domain/decisions";
import type { WaveAckTarget } from "../../src/app/domain/decisions";
import { approvalNotCounted, approves, auditedSomething, computeGate, effectiveRun, latestDecisions, objectKey, rowsAgreeWithRun, staleRunCode, WAVE_ACK_KEY } from "../../src/app/domain/gate";
import {
  buildWaveConfig, checkDemoStart, checkMayStart, checkStart, MAX_ATTACHMENT_NAME, MAX_WAVE_NAME, MAX_ZIP_BYTES, PRODUCERS, RUN_CONSUMER_TIMEOUT_MS,
  STALE_MARGIN_MS, STALE_RUN_MS,
  staleBefore,
} from "../../src/app/domain/inputs";
import {
  decisionsFitReadBack, decisionsThatFit, jsonBytes, listingReadBytes, MAX_OBJECT_BYTES, MAX_STORED_BYTES, PANEL_BUDGET_BYTES, PANEL_DECISION_BYTES, panelReadBytes,
  READ_BUDGET_BYTES, READ_ESCAPE_FACTOR,
  resultFitsReadBack,
} from "../../src/app/domain/storageFit";
import { RUN_ERROR_ACTIONS, validatorMessage } from "../../src/app/domain/messages";
import type { Actor, Decision, ObjectRow, Run, Settings } from "../../src/app/domain/types";
import { checkObjectPair, DEFAULT_LIMITS, defaultWaveConfig } from "../../src/engine";
import type { Language } from "../../src/engine";

// The brief's tests (plan 2, Task 4), with two changes forced by rulings: `run()` carries `demoStep`
// (F4b) and the em dash of the blocked validator message is an escape (F19). Everything after the
// brief's tests comes from the rulings F1, F2, F6, F7 and F29. Plan 2, Task 6 (ledger ruling P12) changed
// one of them: a queued run older than STALE_RUN_MS is no longer left as it is (see "a run that never
// reports back" below); it added the tests of checkMayStart, staleRunCode and staleBefore. Plan 2, Task 7
// bound the acknowledgement target to its run (the Task 4 review's carry): waveAckTarget takes the run
// id first, and the target carries it.

/**
 * The fixture's object count: "as many as the rows the test hands the gate" (gateOf puts that number
 * in), so that a test is about its own rule and not about M16's check of the count, which has tests
 * of its own below.
 */
const ROWS_GIVEN = -1;
const run = (over: Partial<Run> = {}): Run => ({
  id: "r1", issueId: "10001", issueKey: "SAP-1", projectId: "10000", status: "done", isDemo: false, demoStep: null,
  startedBy: "alice", startedAt: "2026-12-01T10:00:00.000Z", claimedAt: "2026-12-01T10:00:01.000Z", finishedAt: "2026-12-01T10:00:05.000Z",
  config: { wave_name: "wave", producer: "unknown", target_release: "pce_2023", policy_profile: "default", language: "en" },
  oldAttachmentId: "1", newAttachmentId: "2", oldName: "old.zip", newName: "new.zip",
  sha256Old: "a".repeat(64), sha256New: "b".repeat(64), identicalInputs: false,
  catalogVersion: "2026-08-17.1", engineVersion: "0.1.0", waveVerdict: "review", auditHeader: null, objectsTotal: ROWS_GIVEN, readerWarnings: 0,
  errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "", ...over,
});
const row = (objName: string, verdict: ObjectRow["verdict"]): ObjectRow => ({
  runId: "r1", seq: 0, objType: "CLAS", objName, change: "changed", verdict,
  fails: verdict === "fail" ? 1 : 0, reviews: verdict === "review" ? 1 : 0, infos: 0, notAudited: false,
  fileHashOld: "0".repeat(64), fileHashNew: "1".repeat(64), findingsHash: "f".repeat(64),
});
const dec = (objName: string, decision: Decision["decision"], decidedAt: string, accountId = "bob"): Decision => ({
  id: `${objName}-${decidedAt}`, runId: "r1", objType: "CLAS", objName, decision, accountId, decidedAt, comment: "", selfApproval: false, carriedFrom: null,
});
const settings: Settings = { projectId: "10000", independentApproval: true, allowDemoRuns: true, confluenceSpaceId: null };
/** The gate rules of a project that allows demo runs (the default). */
const ALLOWED = { demoRunsAllowed: true, independentApproval: true } as const;
/** computeGate under `rules` (demo runs allowed by default), the fixture's ROWS_GIVEN replaced by the number of `objects`. */
function gateOf(r: Run | null, objects: readonly ObjectRow[], decisions: readonly Decision[], rules: { demoRunsAllowed: boolean; independentApproval: boolean } = ALLOWED) {
  return computeGate(r && r.objectsTotal === ROWS_GIVEN ? { ...r, objectsTotal: objects.length } : r, objects, decisions, rules);
}
const alice: Actor = { accountId: "alice", canEdit: true, canTransition: true };
const bob: Actor = { accountId: "bob", canEdit: true, canTransition: true };

describe("gate", () => {
  test("no run, running and failed runs", () => {
    expect(gateOf(null, [], [])).toMatchObject({ status: "none", reason: "no_run" });
    expect(gateOf(run({ status: "queued" }), [], [])).toMatchObject({ status: "blocked", reason: "run_in_progress" });
    expect(gateOf(run({ status: "running" }), [], [])).toMatchObject({ status: "blocked", reason: "run_in_progress" });
    expect(gateOf(run({ status: "failed" }), [], [])).toMatchObject({ status: "blocked", reason: "run_failed" });
  });

  test("a FAIL object blocks whatever was decided", () => {
    const g = gateOf(run(), [row("ZCL_A", "fail"), row("ZCL_B", "review")], [dec("ZCL_B", "approved", "2026-12-01T11:00:00.000Z")]);
    expect(g).toMatchObject({ status: "blocked", reason: "fail_objects", fails: 1, openReviews: 0, rejected: 0 });
  });

  test("open and rejected reviews block; all approved clears", () => {
    const objs = [row("ZCL_A", "pass"), row("ZCL_B", "review"), row("ZCL_C", "review")];
    expect(gateOf(run(), objs, [])).toMatchObject({ status: "blocked", reason: "reviews_open", openReviews: 2 });
    expect(gateOf(run(), objs, [dec("ZCL_B", "approved", "T1"), dec("ZCL_C", "rejected", "T1")]))
      .toMatchObject({ status: "blocked", reason: "review_rejected", rejected: 1, openReviews: 0 });
    expect(gateOf(run(), objs, [dec("ZCL_B", "approved", "T1"), dec("ZCL_C", "approved", "T1")]))
      .toMatchObject({ status: "cleared", reason: "cleared", fails: 0, rejected: 0, openReviews: 0 });
  });

  test("the latest decision per object counts", () => {
    const ds = [dec("ZCL_B", "rejected", "2026-12-01T11:00:00.000Z"), dec("ZCL_B", "approved", "2026-12-01T12:00:00.000Z")];
    expect(latestDecisions(ds).get("CLAS:ZCL_B")!.decision).toBe("approved");
    expect(gateOf(run(), [row("ZCL_B", "review")], ds).status).toBe("cleared");
  });

  test("a wave with only passes clears without anyone deciding", () => {
    expect(gateOf(run({ waveVerdict: "pass" }), [row("ZCL_A", "pass")], []).status).toBe("cleared");
  });
});

describe("decide", () => {
  const review = row("ZCL_B", "review");
  test("refusals, in order", () => {
    expect(checkDecide({ ...bob, canTransition: false }, run(), "r1", review, settings)).toEqual({ ok: false, reason: "not_permitted" });
    expect(checkDecide(bob, run(), "r2", review, settings)).toEqual({ ok: false, reason: "run_superseded" });
    expect(checkDecide(bob, run({ status: "running" }), "r1", review, settings)).toEqual({ ok: false, reason: "run_not_done" });
    expect(checkDecide(bob, run(), "r1", row("ZCL_A", "fail"), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(checkDecide(bob, run(), "r1", row("ZCL_A", "pass"), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(checkDecide(alice, run(), "r1", review, settings)).toEqual({ ok: false, reason: "independent_approval_required" });
  });
  test("an independent person may decide; the starter may when the setting is off or the run is the demo", () => {
    expect(checkDecide(bob, run(), "r1", review, settings)).toEqual({ ok: true, selfApproval: false });
    expect(checkDecide(alice, run(), "r1", review, { ...settings, independentApproval: false })).toEqual({ ok: true, selfApproval: true });
    expect(checkDecide(alice, run({ isDemo: true }), "r1", review, settings)).toEqual({ ok: true, selfApproval: true });
  });
});

describe("start", () => {
  const atts = [{ id: "1", filename: "old.ZIP", size: 100, created: "T" }, { id: "2", filename: "new.zip", size: 100, created: "T" },
    { id: "3", filename: "notes.txt", size: 10, created: "T" }, { id: "4", filename: "big.zip", size: 20 * 1024 * 1024 + 1, created: "T" }];
  const now = "2026-12-01T12:00:00.000Z";
  test("refusals, in order", () => {
    expect(checkStart({ ...alice, canEdit: false }, null, now, atts, "1", "2")).toEqual({ ok: false, reason: "not_permitted" });
    expect(checkStart(alice, run({ status: "running", claimedAt: "2026-12-01T11:55:00.000Z" }), now, atts, "1", "2")).toEqual({ ok: false, reason: "run_in_progress" });
    expect(checkStart(alice, null, now, atts, "1", "9")).toEqual({ ok: false, reason: "attachment_not_on_issue" });
    expect(checkStart(alice, null, now, atts, "1", "3")).toEqual({ ok: false, reason: "not_a_zip" });
    expect(checkStart(alice, null, now, atts, "1", "4")).toEqual({ ok: false, reason: "too_large" });
  });
  test("allowed: normal start, the same attachment twice, and over a stale run", () => {
    expect(checkStart(alice, null, now, atts, "1", "2")).toMatchObject({ ok: true });
    expect(checkStart(alice, null, now, atts, "1", "1")).toMatchObject({ ok: true });
    expect(checkStart(alice, run({ status: "running", claimedAt: "2026-12-01T11:40:00.000Z" }), now, atts, "1", "2")).toMatchObject({ ok: true });
    expect(checkStart(alice, run({ status: "done" }), now, atts, "1", "2")).toMatchObject({ ok: true });
  });
});

test("validator messages", () => {
  expect(validatorMessage(gateOf(null, [], []))).toBe("Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run.");
  expect(validatorMessage(gateOf(run({ status: "running" }), [], []))).toBe("Drift Gate: an acceptance run is still in progress.");
  expect(validatorMessage(gateOf(run({ status: "failed" }), [], []))).toBe("Drift Gate: the last acceptance run failed. Start a new run.");
  expect(validatorMessage(gateOf(run(), [row("ZCL_A", "fail"), row("ZCL_B", "review")], [])))
    .toBe("Drift Gate: blocked \u2014 1 failed, 0 rejected, 1 open review(s). Open the Drift Gate panel on this work item.");
  expect(validatorMessage(gateOf(run(), [row("ZCL_A", "pass")], []))).toBeNull();
});

// ---- additions from the rulings -------------------------------------------------------------------

const T1 = "2026-12-01T11:00:00.000Z";
const T2 = "2026-12-01T12:00:00.000Z";
/** An inventory entry of an object type outside the audit (its name is the file path, never empty). */
const unknownRow = (objName: string): ObjectRow => ({ ...row(objName, "pass"), objType: "UNKNOWN", notAudited: true });
/** A decision on the wave-level key of ruling F1. */
const ack = (decision: Decision["decision"], decidedAt: string, accountId = "bob"): Decision => ({ ...dec("", decision, decidedAt, accountId), objType: "UNKNOWN" });

describe("gate details", () => {
  test("the whole state: run id, wave verdict and counts", () => {
    expect(gateOf(null, [], [])).toEqual({ status: "none", reason: "no_run", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 });
    expect(gateOf(run({ waveVerdict: "fail" }), [row("ZCL_A", "fail"), row("ZCL_B", "review"), row("ZCL_C", "review")], [dec("ZCL_C", "rejected", T1)]))
      .toEqual({ status: "blocked", reason: "fail_objects", runId: "r1", waveVerdict: "fail", fails: 1, rejected: 1, openReviews: 1 });
    expect(gateOf(run({ status: "queued", waveVerdict: null }), [], []))
      .toEqual({ status: "blocked", reason: "run_in_progress", runId: "r1", waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 });
  });

  test("fails counts FAIL objects, not findings (ruling F29)", () => {
    const many = { ...row("ZCL_A", "fail"), fails: 3, reviews: 2 };
    expect(gateOf(run({ waveVerdict: "fail" }), [many, row("ZCL_B", "fail")], [])).toMatchObject({ reason: "fail_objects", fails: 2 });
  });

  test("ties in decidedAt go to the later decision in the list", () => {
    const ds = [dec("ZCL_B", "approved", T1), dec("ZCL_B", "rejected", T1)];
    expect(latestDecisions(ds).get(objectKey("CLAS", "ZCL_B"))!.decision).toBe("rejected");
    expect(latestDecisions([...ds].reverse()).get(objectKey("CLAS", "ZCL_B"))!.decision).toBe("approved");
    expect(latestDecisions([dec("ZCL_B", "approved", T2), dec("ZCL_B", "rejected", T1)]).get("CLAS:ZCL_B")!.decision).toBe("approved");
  });

  test("objects are told apart by type and name", () => {
    const intf: ObjectRow = { ...row("ZCL_B", "review"), objType: "INTF" };
    expect(gateOf(run(), [row("ZCL_B", "review"), intf], [dec("ZCL_B", "approved", T1)])).toMatchObject({ reason: "reviews_open", openReviews: 1 });
  });

  test("a decision made in another run does not count", () => {
    const earlier: Decision = { ...dec("ZCL_B", "approved", T1), runId: "r0" };
    expect(gateOf(run(), [row("ZCL_B", "review")], [earlier])).toMatchObject({ status: "blocked", reason: "reviews_open", openReviews: 1 });
  });

  test("decisions on PASS and FAIL objects change nothing", () => {
    expect(gateOf(run(), [row("ZCL_A", "pass")], [dec("ZCL_A", "rejected", T1)])).toMatchObject({ status: "cleared", rejected: 0 });
    expect(gateOf(run(), [row("ZCL_A", "fail")], [dec("ZCL_A", "approved", T1)])).toMatchObject({ reason: "fail_objects", fails: 1 });
  });
});

describe("gate rule 1: a run clears only if it audited something (ruling F1)", () => {
  test("audited something = an object whose type is not UNKNOWN", () => {
    expect(auditedSomething([])).toBe(false);
    expect(auditedSomething([unknownRow("src/package.devc.xml")])).toBe(false);
    expect(auditedSomething([unknownRow("src/package.devc.xml"), row("ZCL_A", "pass")])).toBe(true);
    // an object of an audited type whose export is incomplete still counts (README, "What the caller must do")
    const incomplete: ObjectRow = { ...row("ZCL_A", "review"), notAudited: true };
    expect(auditedSomething([incomplete])).toBe(true);
  });

  test("a done run with no object, or with UNKNOWN entries only, is blocked; one acknowledgement clears it", () => {
    const unknowns = [unknownRow("src/package.devc.xml"), unknownRow("src/zz.dtel.xml")];
    expect(gateOf(run({ waveVerdict: "pass" }), [], []))
      .toEqual({ status: "blocked", reason: "nothing_audited", runId: "r1", waveVerdict: "pass", fails: 0, rejected: 0, openReviews: 0 });
    expect(gateOf(run({ waveVerdict: "pass" }), unknowns, [])).toMatchObject({ status: "blocked", reason: "nothing_audited" });
    expect(gateOf(run({ waveVerdict: "pass" }), unknowns, [ack("approved", T1)])).toMatchObject({ status: "cleared", reason: "cleared" });
    expect(gateOf(run({ waveVerdict: "pass" }), [], [ack("approved", T1)])).toMatchObject({ status: "cleared", reason: "cleared" });
  });

  test("the acknowledgement follows the latest-decision rule and belongs to its run", () => {
    expect(gateOf(run({ waveVerdict: "pass" }), [], [ack("rejected", T1)])).toMatchObject({ status: "blocked", reason: "nothing_audited" });
    expect(gateOf(run({ waveVerdict: "pass" }), [], [ack("approved", T1), ack("rejected", T2)])).toMatchObject({ reason: "nothing_audited" });
    expect(gateOf(run({ waveVerdict: "pass" }), [], [ack("rejected", T1), ack("approved", T2)])).toMatchObject({ reason: "cleared" });
    expect(gateOf(run({ waveVerdict: "pass" }), [], [{ ...ack("approved", T1), runId: "r0" }])).toMatchObject({ reason: "nothing_audited" });
  });

  test("a decision on an inventory entry is no acknowledgement", () => {
    const entry = unknownRow("src/package.devc.xml");
    const onEntry: Decision = { ...dec(entry.objName, "approved", T1), objType: "UNKNOWN" };
    expect(gateOf(run({ waveVerdict: "pass" }), [entry], [onEntry])).toMatchObject({ reason: "nothing_audited" });
  });

  test("the wave-level key", () => {
    expect(WAVE_ACK_KEY).toBe("UNKNOWN:");
    expect(objectKey("UNKNOWN", "")).toBe(WAVE_ACK_KEY);
    expect(waveAckTarget(run(), [unknownRow("src/readme")])).toEqual({ runId: "r1", objType: "UNKNOWN", objName: "", auditedSomething: false, readerWarnings: 0 });
    expect(waveAckTarget(run(), [row("ZCL_A", "pass")])).toEqual({ runId: "r1", objType: "UNKNOWN", objName: "", auditedSomething: true, readerWarnings: 0 });
    expect(waveAckTarget(run({ readerWarnings: null }), [])).toEqual({ runId: "r1", objType: "UNKNOWN", objName: "", auditedSomething: false, readerWarnings: 0 });
    expect(waveAckTarget(run({ readerWarnings: 3 }), [row("ZCL_A", "pass")])).toEqual({ runId: "r1", objType: "UNKNOWN", objName: "", auditedSomething: true, readerWarnings: 3 });
  });

  test("identical archives: the verdict stands without an acknowledgement, unless nothing was audited", () => {
    const same = run({ identicalInputs: true, sha256New: "a".repeat(64), waveVerdict: "pass" });
    expect(gateOf(same, [{ ...row("ZCL_A", "pass"), change: "unchanged" }], [])).toMatchObject({ status: "cleared" });
    expect(gateOf(same, [], [])).toMatchObject({ status: "blocked", reason: "nothing_audited" });
  });

  test("the acknowledgement is decided under the rules of a review object, and only when nothing was audited", () => {
    const nothing = waveAckTarget(run(), [unknownRow("src/readme")]);
    expect(checkDecide(bob, run(), "r1", nothing, settings)).toEqual({ ok: true, selfApproval: false });
    expect(checkDecide(bob, run(), "r1", waveAckTarget(run(), []), settings)).toEqual({ ok: true, selfApproval: false });
    expect(checkDecide({ ...bob, canEdit: false }, run(), "r1", nothing, settings)).toEqual({ ok: false, reason: "not_permitted" });
    expect(checkDecide(bob, run(), "r2", nothing, settings)).toEqual({ ok: false, reason: "run_superseded" });
    expect(checkDecide(bob, run({ status: "failed" }), "r1", nothing, settings)).toEqual({ ok: false, reason: "run_not_done" });
    expect(checkDecide(bob, run(), "r1", waveAckTarget(run(), [row("ZCL_A", "pass")]), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(checkDecide(alice, run(), "r1", nothing, settings)).toEqual({ ok: false, reason: "independent_approval_required" });
    expect(checkDecide(alice, run(), "r1", nothing, { ...settings, independentApproval: false })).toEqual({ ok: true, selfApproval: true });
    expect(checkDecide(alice, run({ isDemo: true, demoStep: 1 }), "r1", nothing, settings)).toEqual({ ok: true, selfApproval: true });
  });

  test("the acknowledgement is bound to its run: one built from another run's rows is refused (Task 4 review, plan 2 Task 7)", () => {
    const ofR0 = { ...unknownRow("src/readme"), runId: "r0" };
    // built for the other run, from that run's rows: the target names r0, so it is not r1's acknowledgement
    const other = waveAckTarget(run({ id: "r0" }), [ofR0]);
    expect(other).toMatchObject({ runId: "r0", auditedSomething: false });
    expect(checkDecide(bob, run(), "r1", other, settings)).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(checkDecide(bob, run({ id: "r0" }), "r0", other, settings)).toEqual({ ok: true, selfApproval: false });
    // built for this run from rows of another run, or of two runs: bound to no run (fail closed)
    expect(waveAckTarget(run(), [ofR0])).toMatchObject({ runId: null });
    expect(checkDecide(bob, run(), "r1", waveAckTarget(run(), [ofR0]), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(checkDecide(bob, run(), "r1", waveAckTarget(run(), [unknownRow("src/a"), ofR0]), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
  });

  test("only waveAckTarget makes an acknowledgement target", () => {
    // @ts-expect-error a literal lacks the brand that waveAckTarget gives, so the compiler refuses it (npm run typecheck)
    const literal: WaveAckTarget = { runId: "r1", objType: "UNKNOWN", objName: "", auditedSomething: false };
    expect(literal.objName).toBe("");
  });
});

describe("decide details", () => {
  const review = row("ZCL_B", "review");
  test("deciding needs edit and transition permission", () => {
    expect(checkDecide({ ...bob, canEdit: false }, run(), "r1", review, settings)).toEqual({ ok: false, reason: "not_permitted" });
  });
  test("a row of another run is not a review object of this run", () => {
    expect(checkDecide(bob, run(), "r1", { ...review, runId: "r0" }, settings)).toEqual({ ok: false, reason: "not_a_review_object" });
  });
  test("an inventory entry is not decided", () => {
    expect(checkDecide(bob, run(), "r1", unknownRow("src/readme"), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
  });
});

describe("start details", () => {
  const atts = [{ id: "1", filename: "old.zip", size: MAX_ZIP_BYTES, created: "T" }, { id: "2", filename: "new.Zip", size: 0, created: "T" },
    { id: "3", filename: "notes.txt", size: 10, created: "T" }, { id: "5", filename: "zip", size: 10, created: "T" }];
  const now = "2026-12-01T12:00:00.000Z";
  test("the size limit is the engine's (ruling F29), and a file of exactly the limit is accepted", () => {
    expect(MAX_ZIP_BYTES).toBe(DEFAULT_LIMITS.max_zip_bytes);
    expect(MAX_ZIP_BYTES).toBe(20 * 1024 * 1024);
    expect(checkStart(alice, null, now, atts, "1", "2")).toEqual({ ok: true, old: atts[0], new: atts[1] });
  });
  test("starting needs edit and transition permission", () => {
    expect(checkStart({ ...alice, canTransition: false }, null, now, atts, "1", "2")).toEqual({ ok: false, reason: "not_permitted" });
  });
  test("a missing attachment is reported before a wrong file type", () => {
    expect(checkStart(alice, null, now, atts, "3", "9")).toEqual({ ok: false, reason: "attachment_not_on_issue" });
    expect(checkStart(alice, null, now, atts, "9", "1")).toEqual({ ok: false, reason: "attachment_not_on_issue" });
    expect(checkStart(alice, null, now, atts, "3", "1")).toEqual({ ok: false, reason: "not_a_zip" });
    expect(checkStart(alice, null, now, atts, "1", "5")).toEqual({ ok: false, reason: "not_a_zip" });
  });
  test("an attachment name longer than the run's VARCHAR(255) is refused, counted in characters (final fix wave, M8)", () => {
    const named = (filename: string) => ({ id: "7", filename, size: 10, created: "T" });
    const at = (filename: string) => checkStart(alice, null, now, [atts[0]!, named(filename)], "1", "7");
    // 255 and 256 characters
    expect(at(`${"a".repeat(251)}.zip`)).toMatchObject({ ok: true });
    expect(at(`${"a".repeat(252)}.zip`)).toEqual({ ok: false, reason: "attachment_name_too_long" });
    // characters outside the BMP count once each, as Forge SQL counts them (510 UTF-16 units, 255 characters)
    const emoji = String.fromCodePoint(0x1f600);
    expect(at(`${emoji.repeat(251)}.zip`)).toMatchObject({ ok: true });
    expect(at(`${emoji.repeat(252)}.zip`)).toEqual({ ok: false, reason: "attachment_name_too_long" });
    // the old (before) attachment too, and after the zip check
    expect(checkStart(alice, null, now, [named(`${"b".repeat(300)}.zip`), atts[1]!], "7", "2")).toEqual({ ok: false, reason: "attachment_name_too_long" });
    expect(checkStart(alice, null, now, [named(`${"b".repeat(300)}.txt`), atts[1]!], "7", "2")).toEqual({ ok: false, reason: "not_a_zip" });
    expect(MAX_ATTACHMENT_NAME).toBe(255);
  });
  test("a queued run counts from its start, and a run is stale only when older than STALE_RUN_MS", () => {
    // the run consumer's 900 seconds and a margin of two minutes (final fix wave, M10)
    expect(STALE_RUN_MS).toBe((900 + 120) * 1000);
    const queued = (startedAt: string): Run => run({ status: "queued", startedAt, claimedAt: null, finishedAt: null, waveVerdict: null });
    expect(checkStart(alice, queued("2026-12-01T11:50:00.000Z"), now, atts, "1", "2")).toEqual({ ok: false, reason: "run_in_progress" });
    expect(checkStart(alice, queued("2026-12-01T11:40:00.000Z"), now, atts, "1", "2")).toMatchObject({ ok: true });
    expect(checkStart(alice, run({ status: "running", claimedAt: "2026-12-01T11:43:00.000Z" }), now, atts, "1", "2")).toEqual({ ok: false, reason: "run_in_progress" });
    expect(checkStart(alice, run({ status: "running", claimedAt: "2026-12-01T11:42:59.999Z" }), now, atts, "1", "2")).toMatchObject({ ok: true });
    expect(checkStart(alice, run({ status: "failed" }), now, atts, "1", "2")).toMatchObject({ ok: true });
  });
  test("an unreadable time is never stale", () => {
    expect(checkStart(alice, run({ status: "running", claimedAt: "not a time" }), now, atts, "1", "2")).toEqual({ ok: false, reason: "run_in_progress" });
  });
});

describe("a run that never reports back is not accepted (ruling F2)", () => {
  const now = "2026-12-01T12:00:00.000Z";
  const running = (claimedAt: string | null): Run => run({ status: "running", claimedAt, finishedAt: null, waveVerdict: null });
  test("a running run older than STALE_RUN_MS counts as failed with run_interrupted, and the gate stays closed", () => {
    const stale = running("2026-12-01T11:42:59.999Z");
    const eff = effectiveRun(stale, now);
    expect(eff).toEqual({ ...stale, status: "failed", errorCode: "run_interrupted", errorEn: RUN_ERROR_ACTIONS.run_interrupted.en, errorDe: RUN_ERROR_ACTIONS.run_interrupted.de });
    expect(stale.status).toBe("running");
    expect(gateOf(eff, [], [])).toMatchObject({ status: "blocked", reason: "run_failed" });
    expect(validatorMessage(gateOf(eff, [], []))).toBe("Drift Gate: the last acceptance run failed. Start a new run.");
  });
  test("its age counts from the claim, or from the start when there is no claim", () => {
    expect(effectiveRun(run({ status: "running", startedAt: "2026-12-01T11:00:00.000Z", claimedAt: null }), now).status).toBe("failed");
    expect(effectiveRun(run({ status: "running", startedAt: "2026-12-01T11:00:00.000Z", claimedAt: "2026-12-01T11:50:00.000Z" }), now).status).toBe("running");
  });
  test("a fresh running run, a fresh queued run, a finished run and no run are left as they are", () => {
    const fresh = running("2026-12-01T11:43:00.000Z");
    expect(effectiveRun(fresh, now)).toBe(fresh);
    expect(gateOf(effectiveRun(fresh, now), [], [])).toMatchObject({ reason: "run_in_progress" });
    const queued = run({ status: "queued", startedAt: "2026-12-01T11:43:00.000Z", claimedAt: null });
    expect(effectiveRun(queued, now)).toBe(queued);
    const done = run({ claimedAt: "2026-12-01T09:00:00.000Z" });
    expect(effectiveRun(done, now)).toBe(done);
    expect(effectiveRun(null, now)).toBeNull();
  });
  test("an unreadable time is never stale", () => {
    expect(effectiveRun(running("not a time"), now).status).toBe("running");
    expect(effectiveRun(running("2026-12-01T09:00:00.000Z"), "not a time").status).toBe("running");
  });
  test("a queued run older than STALE_RUN_MS never started: it counts as failed with run_not_started (ledger P12)", () => {
    const queued = (startedAt: string): Run => run({ status: "queued", startedAt, claimedAt: null, finishedAt: null, waveVerdict: null });
    const stale = queued("2026-12-01T11:42:59.999Z");
    const eff = effectiveRun(stale, now);
    expect(eff).toEqual({ ...stale, status: "failed", errorCode: "run_not_started", errorEn: RUN_ERROR_ACTIONS.run_not_started.en, errorDe: RUN_ERROR_ACTIONS.run_not_started.de });
    expect(stale.status).toBe("queued");
    expect(gateOf(eff, [], [])).toMatchObject({ status: "blocked", reason: "run_failed" });
    const boundary = queued("2026-12-01T11:43:00.000Z");
    expect(effectiveRun(boundary, now)).toBe(boundary);
    expect(effectiveRun(queued("not a time"), now).status).toBe("queued");
  });
  test("the code a stale run fails with, and the time before which a run is stale", () => {
    expect(staleRunCode("running")).toBe("run_interrupted");
    expect(staleRunCode("queued")).toBe("run_not_started");
    expect(staleBefore(now)).toBe("2026-12-01T11:43:00.000Z");
  });
});

describe("whether a run may start now (checkMayStart, plan 2 Task 6)", () => {
  const now = "2026-12-01T12:00:00.000Z";
  test("permission first, then a run in progress unless it is stale", () => {
    expect(checkMayStart({ ...alice, canEdit: false }, run({ status: "running", claimedAt: "2026-12-01T11:59:00.000Z" }), now)).toEqual({ ok: false, reason: "not_permitted" });
    expect(checkMayStart({ ...alice, canTransition: false }, null, now)).toEqual({ ok: false, reason: "not_permitted" });
    expect(checkMayStart(alice, run({ status: "queued", startedAt: "2026-12-01T11:59:00.000Z", claimedAt: null }), now)).toEqual({ ok: false, reason: "run_in_progress" });
    expect(checkMayStart(alice, run({ status: "running", claimedAt: "2026-12-01T11:42:59.999Z" }), now)).toEqual({ ok: true });
    expect(checkMayStart(alice, run({ status: "failed" }), now)).toEqual({ ok: true });
    expect(checkMayStart(alice, run(), now)).toEqual({ ok: true });
    expect(checkMayStart(alice, null, now)).toEqual({ ok: true });
  });
});

describe("run error texts (ruling F6)", () => {
  const ARCHIVE_CODES = ["invalid_zip", "upload_too_large", "decompressed_too_large", "too_many_members", "xml_doctype"] as const;
  test("every code has an English and a German text", () => {
    expect(Object.keys(RUN_ERROR_ACTIONS).sort()).toEqual([
      "attachment_unavailable", "decompressed_too_large", "internal_error", "invalid_config", "invalid_object_name", "invalid_source",
      "invalid_zip", "object_name_too_long", "result_too_large", "run_interrupted", "run_not_started", "too_many_members", "unsupported_object_type",
      "upload_too_large", "xml_doctype",
    ]);
    for (const [code, t] of Object.entries(RUN_ERROR_ACTIONS)) {
      expect(Object.keys(t).sort(), code).toEqual(["de", "en"]);
      expect(t.en.length, code).toBeGreaterThan(40);
      expect(t.de.length, code).toBeGreaterThan(40);
      expect(t.de, code).not.toBe(t.en);
      expect(t.en, code).toMatch(/[.)]$/);
      expect(t.de, code).toMatch(/[.)]$/);
    }
  });
  test("the texts that the plan and the rulings fix", () => {
    expect(RUN_ERROR_ACTIONS.xml_doctype.en.startsWith("abapGit does not write DOCTYPE declarations. Export the package again with abapGit, attach it and start a new run.")).toBe(true);
    expect(RUN_ERROR_ACTIONS.run_interrupted.en).toBe("The run did not finish, probably because the archives exceeded the platform's time or memory limit. It is not accepted. Check the archives and start a new run.");
    expect(RUN_ERROR_ACTIONS.run_not_started.en).toBe("The platform never started the run, so nothing was audited. It is not accepted. Start a new run.");
    expect(RUN_ERROR_ACTIONS.attachment_unavailable).toEqual({
      en: "An attachment could not be read. It may have been deleted or replaced. Choose the attachments again and start a new run.",
      de: "Ein Anhang konnte nicht gelesen werden. Er wurde m\u00f6glicherweise gel\u00f6scht oder ersetzt. W\u00e4hle die Anh\u00e4nge erneut und starte einen neuen Lauf.",
    });
    expect(RUN_ERROR_ACTIONS.internal_error).toEqual({
      en: "The run stopped because of an unexpected error. Start a new run; if it fails again, the archive pair may contain something the engine does not handle.",
      de: "Der Lauf wurde wegen eines unerwarteten Fehlers abgebrochen. Starte einen neuen Lauf; schl\u00e4gt er erneut fehl, enth\u00e4lt das Archivpaar m\u00f6glicherweise etwas, das die Engine nicht verarbeitet.",
    });
  });
  test("the archive texts say which archive the engine's 'old' and 'new' are", () => {
    for (const code of ARCHIVE_CODES) {
      expect(RUN_ERROR_ACTIONS[code].en, code).toContain("('old' is the before archive, 'new' the after archive.)");
      expect(RUN_ERROR_ACTIONS[code].de, code).toContain("('old' ist das Vorher-Archiv, 'new' das Nachher-Archiv.)");
    }
  });
  test("every text after an engine message tells what to do next", () => {
    for (const code of [...ARCHIVE_CODES, "invalid_config", "unsupported_object_type", "invalid_object_name", "invalid_source"] as const) {
      expect(RUN_ERROR_ACTIONS[code].en, code).toMatch(/\b(start a new run|check again)\b/);
      expect(RUN_ERROR_ACTIONS[code].de, code).toMatch(/(starte einen neuen Lauf|pr\u00fcfe erneut)/);
    }
  });
});

test("validator message when nothing was audited (ruling F1)", () => {
  expect(validatorMessage(gateOf(run({ waveVerdict: "pass" }), [], [])))
    .toBe("Drift Gate: the last acceptance run audited no object. Open the Drift Gate panel on this work item: check the archives, or acknowledge the run.");
  expect(validatorMessage(gateOf(run({ waveVerdict: "pass" }), [], [ack("approved", T1)]))).toBeNull();
  expect(validatorMessage(gateOf(run(), [row("ZCL_B", "review")], [dec("ZCL_B", "rejected", T1)])))
    .toBe("Drift Gate: blocked \u2014 0 failed, 1 rejected, 0 open review(s). Open the Drift Gate panel on this work item.");
});

describe("the wave configuration is built from typed values (ruling F7)", () => {
  test("the name, the producer and the language over the engine's defaults", () => {
    expect(buildWaveConfig({ waveName: "Wave 3", producer: "joule_abap_ai" }, "de"))
      .toEqual({ ...defaultWaveConfig(), wave_name: "Wave 3", producer: "joule_abap_ai", language: "de" });
    expect(buildWaveConfig({ waveName: "  W  ", producer: "unknown" }, "en")!.wave_name).toBe("W");
    expect(buildWaveConfig({ waveName: "", producer: "unknown" }, "en")).toEqual({ ...defaultWaveConfig(), language: "en" });
    expect(buildWaveConfig({ waveName: "   ", producer: "unknown" }, "en")!.wave_name).toBe(defaultWaveConfig().wave_name);
    expect(MAX_WAVE_NAME).toBe(120);
    expect(buildWaveConfig({ waveName: "x".repeat(MAX_WAVE_NAME), producer: "other" }, "en")!.wave_name).toHaveLength(MAX_WAVE_NAME);
    expect(buildWaveConfig({ waveName: "Welle \u00e4\u00f6\u00fc \ud83d\ude00", producer: "other" }, "de")!.wave_name).toBe("Welle \u00e4\u00f6\u00fc \ud83d\ude00");
  });
  test("other fields of the payload never reach the config", () => {
    const payload = { waveName: "w", producer: "other", target_release: "btp", policy_profile: "lax", language: "de" };
    expect(buildWaveConfig(payload, "en")).toEqual({ ...defaultWaveConfig(), wave_name: "w", producer: "other", language: "en" });
  });
  test("every producer of the engine is offered and accepted", () => {
    expect([...PRODUCERS].sort()).toEqual(["copilot_generic", "joule_abap_ai", "other", "panaya", "sap_ccm_agent", "smartshift", "unknown"]);
    for (const p of PRODUCERS) expect(buildWaveConfig({ waveName: "w", producer: p }, "en")!.producer).toBe(p);
  });
  test("invalid input gives null", () => {
    const ok = { waveName: "w", producer: "unknown" };
    for (const waveName of [3, null, undefined, {}, ["w"], true, "x".repeat(MAX_WAVE_NAME + 1)]) {
      expect(buildWaveConfig({ ...ok, waveName }, "en"), String(waveName)).toBeNull();
    }
    for (const c of [0, 9, 10, 13, 0x1f, 0x7f, 0x85, 0x9f, 0x2028, 0x2029, 0xd800, 0xdc00]) {
      expect(buildWaveConfig({ ...ok, waveName: `a${String.fromCharCode(c)}b` }, "en"), c.toString(16)).toBeNull();
    }
    for (const producer of ["UNKNOWN", "Unknown", " unknown", "", "toString", "__proto__", "constructor", null, undefined, 1, {}]) {
      expect(buildWaveConfig({ ...ok, producer }, "en"), String(producer)).toBeNull();
    }
    for (const lang of ["fr", "EN", "", undefined] as unknown as Language[]) expect(buildWaveConfig(ok, lang), String(lang)).toBeNull();
  });
  test("the engine accepts what it builds", () => {
    const config = buildWaveConfig({ waveName: "Welle \u00e4 \ud83d\ude00", producer: "smartshift" }, "de")!;
    expect(() => checkObjectPair("PROG", "ZX", "REPORT zx.", "REPORT zx.", config)).not.toThrow();
  });
});

// ---- the final fix wave --------------------------------------------------------------------------

describe("a done run whose rows do not agree with its own figures is blocked as inconsistent (final fix wave, M16)", () => {
  test("the row count must be the engine's count; a run without the count never agrees", () => {
    const rows = [row("ZCL_A", "pass"), row("ZCL_B", "review")];
    expect(rowsAgreeWithRun({ objectsTotal: 2, waveVerdict: "review" }, rows)).toBe(true);
    expect(rowsAgreeWithRun({ objectsTotal: 3, waveVerdict: "review" }, rows)).toBe(false);
    expect(rowsAgreeWithRun({ objectsTotal: 1, waveVerdict: "review" }, rows)).toBe(false);
    expect(rowsAgreeWithRun({ objectsTotal: null, waveVerdict: "review" }, rows)).toBe(false);
  });
  test("a FAIL wave needs a FAIL row (a verdict outside the type counts as one); an empty wave must be PASS", () => {
    expect(rowsAgreeWithRun({ objectsTotal: 1, waveVerdict: "fail" }, [row("ZCL_A", "review")])).toBe(false);
    expect(rowsAgreeWithRun({ objectsTotal: 1, waveVerdict: "fail" }, [row("ZCL_A", "fail")])).toBe(true);
    expect(rowsAgreeWithRun({ objectsTotal: 1, waveVerdict: "fail" }, [row("ZCL_A", "weird" as ObjectRow["verdict"])])).toBe(true);
    expect(rowsAgreeWithRun({ objectsTotal: 0, waveVerdict: "pass" }, [])).toBe(true);
    expect(rowsAgreeWithRun({ objectsTotal: 0, waveVerdict: "review" }, [])).toBe(false);
    expect(rowsAgreeWithRun({ objectsTotal: 0, waveVerdict: "fail" }, [])).toBe(false);
  });
  test("the gate: run_inconsistent with the rows' counts, before every rule of the rows, after the run's status", () => {
    const rows = [row("ZCL_A", "fail"), row("ZCL_B", "review")];
    expect(computeGate(run({ waveVerdict: "fail", objectsTotal: 3 }), rows, [], ALLOWED)).toEqual({
      status: "blocked", reason: "run_inconsistent", runId: "r1", waveVerdict: "fail", fails: 1, rejected: 0, openReviews: 1,
    });
    // a partial read of a cleared wave stays blocked
    expect(computeGate(run({ waveVerdict: "review", objectsTotal: 2 }), [row("ZCL_B", "review")], [dec("ZCL_B", "approved", "T1")], ALLOWED))
      .toMatchObject({ status: "blocked", reason: "run_inconsistent" });
    expect(computeGate(run({ waveVerdict: "fail", objectsTotal: 1 }), [row("ZCL_B", "review")], [dec("ZCL_B", "approved", "T1")], ALLOWED))
      .toMatchObject({ reason: "run_inconsistent" });
    // the Task 4 minor: no rows but a verdict other than PASS, which one acknowledgement used to clear
    const ackOnly: Decision = { ...dec("", "approved", "T1"), objType: "UNKNOWN", objName: "" };
    expect(computeGate(run({ waveVerdict: "review", objectsTotal: 0 }), [], [ackOnly], ALLOWED)).toMatchObject({ reason: "run_inconsistent" });
    expect(computeGate(run({ waveVerdict: "pass", objectsTotal: 0 }), [], [ackOnly], ALLOWED)).toMatchObject({ status: "cleared" });
    // a run that is not done is judged by its status alone
    expect(computeGate(run({ status: "failed", objectsTotal: null }), [], [], ALLOWED)).toMatchObject({ reason: "run_failed" });
    expect(validatorMessage(computeGate(run({ objectsTotal: 5 }), [], [], ALLOWED))).toBe(
      "Drift Gate: the stored result of the last acceptance run is incomplete, so the transition is blocked. Start a new run.",
    );
  });
});

describe("demo runs and the project's setting (final fix wave, I1, ruling P23)", () => {
  const demo = (over: Partial<Run> = {}) => run({ isDemo: true, demoStep: 2, waveVerdict: "review", ...over });
  const approved = [dec("ZCL_B", "approved", "T1")];
  test("while demo runs are off, a done demo run never clears; on, it clears as before", () => {
    const rows = [row("ZCL_B", "review")];
    expect(gateOf(demo(), rows, approved)).toMatchObject({ status: "cleared" });
    expect(gateOf(demo(), rows, approved, { demoRunsAllowed: false, independentApproval: true })).toEqual({
      status: "blocked", reason: "demo_disabled", runId: "r1", waveVerdict: "review", fails: 0, rejected: 0, openReviews: 0,
    });
    // whatever its rows: the demo's own block reason comes before theirs
    expect(gateOf(demo({ waveVerdict: "fail" }), [row("ZCL_A", "fail")], [], { demoRunsAllowed: false, independentApproval: true })).toMatchObject({ reason: "demo_disabled", fails: 1 });
    // a run on attachments is not touched by the setting
    expect(gateOf(run(), rows, approved, { demoRunsAllowed: false, independentApproval: true })).toMatchObject({ status: "cleared" });
    // a demo run that is not done is judged by its status; an inconsistent one by that first
    expect(gateOf(demo({ status: "running" }), [], [], { demoRunsAllowed: false, independentApproval: true })).toMatchObject({ reason: "run_in_progress" });
    expect(computeGate(demo({ objectsTotal: 9 }), rows, approved, { demoRunsAllowed: false, independentApproval: true })).toMatchObject({ reason: "run_inconsistent" });
    expect(validatorMessage(gateOf(demo(), rows, approved, { demoRunsAllowed: false, independentApproval: true }))).toBe(
      "Drift Gate: the last acceptance run is a demo run, and demo runs are switched off for this project. Start a run on your own archives.",
    );
  });
  test("checkDemoStart: permission first, then a run in progress, then the setting", () => {
    const off = { allowDemoRuns: false };
    const now = "2026-12-01T12:00:00.000Z";
    expect(checkDemoStart({ ...alice, canEdit: false }, null, now, off)).toEqual({ ok: false, reason: "not_permitted" });
    expect(checkDemoStart(alice, run({ status: "running", claimedAt: "2026-12-01T11:59:00.000Z" }), now, off)).toEqual({ ok: false, reason: "run_in_progress" });
    expect(checkDemoStart(alice, null, now, off)).toEqual({ ok: false, reason: "demo_disabled" });
    expect(checkDemoStart(alice, null, now, { allowDemoRuns: true })).toEqual({ ok: true });
  });
});

describe("the stale margin (final fix wave, M10)", () => {
  test("a run is stale two minutes after its consumer's limit", () => {
    expect(RUN_CONSUMER_TIMEOUT_MS).toBe(900_000);
    expect(STALE_MARGIN_MS).toBe(120_000);
    expect(STALE_RUN_MS).toBe(RUN_CONSUMER_TIMEOUT_MS + STALE_MARGIN_MS);
  });
});

describe("the read-back budgets (final fix wave, I2 and M15)", () => {
  const rowOf = (i: number, nameChars: number): ObjectRow => ({ ...row(`ZCL_${"N".repeat(nameChars)}_${i}`, "pass"), seq: i });
  test("one escaping factor for every budget; the stored-value limit is the request's or the read budget's share, the smaller", () => {
    expect(READ_ESCAPE_FACTOR).toBeGreaterThanOrEqual(1);
    expect(READ_BUDGET_BYTES).toBe(3 * 1024 * 1024);
    expect(PANEL_BUDGET_BYTES).toBe(4_000_000);
    expect(MAX_STORED_BYTES).toBe(Math.min(MAX_OBJECT_BYTES, Math.floor(READ_BUDGET_BYTES / READ_ESCAPE_FACTOR)));
    const rows = [rowOf(0, 10), rowOf(1, 10)];
    expect(listingReadBytes(rows)).toBe(jsonBytes(rows) * READ_ESCAPE_FACTOR);
  });
  test("a result whose row listing would not read back does not fit; the demo's size fits easily", () => {
    const header = { stats: {}, footer: { serializer_warnings_en: [], serializer_warnings_de: [] } } as unknown as Parameters<typeof resultFitsReadBack>[1];
    const small = Array.from({ length: 50 }, (_, i) => rowOf(i, 20));
    expect(resultFitsReadBack(small, header)).toBe(true);
    // just enough rows of long names that their listing exceeds the budget
    const per = jsonBytes([rowOf(0, 900)]);
    const many = Array.from({ length: Math.ceil(READ_BUDGET_BYTES / READ_ESCAPE_FACTOR / per) + 1 }, (_, i) => rowOf(i, 900));
    expect(listingReadBytes(many)).toBeGreaterThan(READ_BUDGET_BYTES);
    expect(resultFitsReadBack(many, header)).toBe(false);
    // the panel's answer: the rows with their decisions and the header's warnings, within 4 MB
    expect(panelReadBytes(small, header)).toBeLessThan(PANEL_BUDGET_BYTES);
    const warnings = { ...header, footer: { ...header.footer, serializer_warnings_en: ["w".repeat(PANEL_BUDGET_BYTES)] } };
    expect(resultFitsReadBack(small, warnings)).toBe(false);
  });
  test("with the measured factor 1, a run of wave4000's shape fits again, and so does the engine's 5,000 objects (the coordinator's ruling)", () => {
    // rows as executeRun stores a wave program: a 32-character run id, a PROG name, two SHA-256 file hashes, counts, and
    // (plan 3, Task 5, ruling F12) the findings hash, which makes a row 425 bytes instead of 343
    const waveRow = (i: number): ObjectRow => ({
      runId: "0123456789abcdef0123456789abcdef", seq: i, objType: "PROG", objName: `ZCW${String(i).padStart(5, "0")}`, change: "changed", verdict: "fail",
      fails: 8, reviews: 1, infos: 0, notAudited: false, fileHashOld: "a".repeat(64), fileHashNew: "b".repeat(64), findingsHash: "c".repeat(64),
    });
    const header = { stats: {}, footer: { serializer_warnings_en: [], serializer_warnings_de: [] } } as unknown as Parameters<typeof resultFitsReadBack>[1];
    expect(READ_ESCAPE_FACTOR).toBe(1);
    const wave4000 = Array.from({ length: 4_000 }, (_, i) => waveRow(i));
    // 1,698,891 bytes since the findings hash (1,370,891 before it, below half the budget)
    expect(listingReadBytes(wave4000)).toBeLessThan(0.55 * READ_BUDGET_BYTES);
    expect(resultFitsReadBack(wave4000, header)).toBe(true);
    expect(resultFitsReadBack(Array.from({ length: 5_000 }, (_, i) => waveRow(i)), header)).toBe(true);
    expect(MAX_STORED_BYTES).toBe(MAX_OBJECT_BYTES);
  });

  test("decisions fit while their listing with one more stays within the budget", () => {
    // decisions of one size (padded ids, names and times), so that the count that fits is exact
    const pad = (i: number): string => String(i).padStart(6, "0");
    const d = (i: number, comment: string): Decision => ({ ...dec(`ZCL_${pad(i)}`, "approved", `T${pad(i)}`), id: `d${pad(i)}`, comment });
    expect(decisionsFitReadBack([d(0, "ok")], d(1, "ok"))).toBe(true);
    const long = "c".repeat(2_000);
    // n entries as one listing take n * (one entry + a comma) - one comma + the brackets
    const entry = jsonBytes([d(0, long)]) - 2;
    const fits = Math.floor((READ_BUDGET_BYTES / READ_ESCAPE_FACTOR - 1) / (entry + 1));
    const full = Array.from({ length: fits }, (_, i) => d(i, long));
    expect(listingReadBytes(full)).toBeLessThanOrEqual(READ_BUDGET_BYTES);
    expect(decisionsFitReadBack(full.slice(0, -1), d(999_999, long))).toBe(true);
    expect(decisionsFitReadBack(full, d(999_999, long))).toBe(false);
  });

  test("decisionsThatFit counts, in order, the decisions for which decisionsFitReadBack holds in turn (plan 3, Task 5, ruling F12)", () => {
    const pad = (i: number): string => String(i).padStart(6, "0");
    const d = (i: number, comment: string): Decision => ({ ...dec(`ZCL_${pad(i)}`, "approved", `T${pad(i)}`), id: `d${pad(i)}`, comment });
    expect(decisionsThatFit([], [])).toBe(0);
    expect(decisionsThatFit([d(0, "a")], [d(1, "b"), d(2, "c")])).toBe(2);
    // varied sizes, multi-byte text included, against the one-by-one rule, from an empty and from a filled run
    const sizes = [1_900_000, 900_000, 300_000, 50_000, 10];
    const next = sizes.map((n, i) => d(i + 1, `${"\u00e4".repeat(n / 2)}x`));
    for (const start of [[], [d(0, "c".repeat(100_000))]]) {
      let fit = 0;
      const kept = [...start];
      for (const nd of next) {
        if (!decisionsFitReadBack(kept, nd)) break;
        kept.push(nd);
        fit += 1;
      }
      expect(decisionsThatFit(start, next)).toBe(fit);
      expect(fit).toBeGreaterThan(0);
      expect(fit).toBeLessThan(next.length);
    }
  });

  test("the panel's allowance per object covers its decision fields at their largest, the carried decision's run included (plan 3, Task 5, ruling F14)", () => {
    // the fields an ObjectView adds to its row: the latest decision, an account id of the schema's 128 characters, a time,
    // the self-approval flag and the run a carried decision was made in (a run id of the schema's 32 characters)
    const fields = { decision: "rejected", decidedBy: "a".repeat(128), decidedAt: "2026-12-01T10:00:00.000Z", selfApproval: false, carriedFrom: "f".repeat(32) };
    // the object's text without its braces, and the comma that joins it to the row's fields
    const largest = jsonBytes(fields) - 2 + 1;
    expect(largest).toBe(274);
    expect(PANEL_DECISION_BYTES).toBeGreaterThanOrEqual(largest);
    expect(PANEL_DECISION_BYTES).toBeGreaterThanOrEqual(320);
    // and it is what panelReadBytes adds per row
    const header = { stats: {}, footer: { serializer_warnings_en: [], serializer_warnings_de: [] } } as unknown as Parameters<typeof panelReadBytes>[1];
    const rows = [row("ZCL_A", "review"), row("ZCL_B", "pass")];
    expect(panelReadBytes(rows, header) - panelReadBytes([], header)).toBe(jsonBytes(rows) - jsonBytes([]) + 2 * PANEL_DECISION_BYTES);
  });
});

describe("gate rule: reader warnings need the wave acknowledgement (fix round of 2026-12, G1; handoff 8.2 rule 1)", () => {
  const audited = [row("ZCL_A", "pass")];
  const warned = (over: Partial<Run> = {}) => run({ waveVerdict: "pass", readerWarnings: 2, ...over });

  test("a run that audited something but has reader warnings is blocked with its own reason until one acknowledgement is approved", () => {
    expect(gateOf(warned(), audited, [])).toEqual({ status: "blocked", reason: "reader_warnings", runId: "r1", waveVerdict: "pass", fails: 0, rejected: 0, openReviews: 0 });
    expect(gateOf(warned(), audited, [ack("approved", T1)])).toMatchObject({ status: "cleared", reason: "cleared" });
    // the acknowledgement follows the latest-decision rule and belongs to its run
    expect(gateOf(warned(), audited, [ack("rejected", T1)])).toMatchObject({ reason: "reader_warnings" });
    expect(gateOf(warned(), audited, [ack("approved", T1), ack("rejected", T2)])).toMatchObject({ reason: "reader_warnings" });
    expect(gateOf(warned(), audited, [{ ...ack("approved", T1), runId: "r0" }])).toMatchObject({ reason: "reader_warnings" });
  });

  test("format-drift notes are no reader warnings: a count of none leaves the gate as it was; a run stored before the count (null) is treated as none", () => {
    expect(gateOf(warned({ readerWarnings: 0 }), audited, [])).toMatchObject({ status: "cleared" });
    expect(gateOf(warned({ readerWarnings: null }), audited, [])).toMatchObject({ status: "cleared" });
  });

  test("the other rules still apply with an acknowledgement: FAIL, rejected and open reviews block, and nothing audited keeps its own reason", () => {
    const acked = [ack("approved", T1)];
    expect(gateOf(warned({ waveVerdict: "fail" }), [row("ZCL_F", "fail")], acked)).toMatchObject({ reason: "fail_objects" });
    expect(gateOf(warned({ waveVerdict: "review" }), [row("ZCL_B", "review")], acked)).toMatchObject({ reason: "reviews_open" });
    expect(gateOf(warned({ waveVerdict: "review" }), [row("ZCL_B", "review")], [...acked, dec("ZCL_B", "rejected", T1)])).toMatchObject({ reason: "review_rejected" });
    expect(gateOf(warned({ waveVerdict: "review" }), [row("ZCL_B", "review")], [...acked, dec("ZCL_B", "approved", T1)])).toMatchObject({ status: "cleared" });
    expect(gateOf(warned(), [], [])).toMatchObject({ reason: "nothing_audited" });
    // without the acknowledgement the wave-level reason comes before the objects'
    expect(gateOf(warned({ waveVerdict: "review" }), [row("ZCL_B", "review")], [])).toMatchObject({ reason: "reader_warnings", openReviews: 1 });
  });

  test("the acknowledgement target is admitted for a run with reader warnings, and for no other run that audited something", () => {
    const target = waveAckTarget(warned(), audited);
    expect(target).toMatchObject({ runId: "r1", auditedSomething: true, readerWarnings: 2 });
    expect(checkDecide(bob, warned(), "r1", target, settings)).toEqual({ ok: true, selfApproval: false });
    expect(checkDecide(alice, warned(), "r1", target, settings)).toEqual({ ok: false, reason: "independent_approval_required" });
    expect(checkDecide(bob, run(), "r1", waveAckTarget(run(), audited), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
    expect(checkDecide(bob, run(), "r1", waveAckTarget(run({ readerWarnings: null }), audited), settings)).toEqual({ ok: false, reason: "not_a_review_object" });
  });

  test("the validator's message adds why approvals do not count, only when some do not (English only, ruling F24)", () => {
    const g = gateOf(run(), [row("ZCL_B", "review")], []);
    expect(validatorMessage(g, 0)).toBe(validatorMessage(g));
    expect(validatorMessage(g, 2)).toBe(`${validatorMessage(g)} 2 approval(s) by the person who started the run do not count while independent approval is on; another person has to approve.`);
    expect(validatorMessage(gateOf(run(), [row("ZCL_A", "pass")], []), 3)).toBeNull();
  });

  test("the validator's message names the reader and the way out", () => {
    const m = validatorMessage(gateOf(warned(), audited, []))!;
    expect(m).toMatch(/^Drift Gate: /);
    expect(m).toMatch(/archive reader/);
    expect(m).toMatch(/acknowledge/);
  });
});

describe("gate rule: independent approval holds at gate time (fix round of 2026-12, G2)", () => {
  const reviews = [row("ZCL_B", "review"), row("ZCL_C", "review")];
  const on = { demoRunsAllowed: true, independentApproval: true };
  const off = { demoRunsAllowed: true, independentApproval: false };
  const self = (name: string, kind: Decision["decision"] = "approved"): Decision => ({ ...dec(name, kind, T1, "alice"), selfApproval: true });

  test("an approval by the person who started the run does not count while the setting is on; with it off, nothing changes", () => {
    const ds = [self("ZCL_B"), dec("ZCL_C", "approved", T1)];
    expect(gateOf(run(), reviews, ds, on)).toMatchObject({ status: "blocked", reason: "reviews_open", openReviews: 1 });
    expect(gateOf(run(), reviews, ds, off)).toMatchObject({ status: "cleared" });
    expect(gateOf(run(), reviews, [dec("ZCL_B", "approved", T1), dec("ZCL_C", "approved", T1)], on)).toMatchObject({ status: "cleared" });
  });

  test("the test is decide's own (the decider is the starter) or the stored self-approval mark; the demo run is exempt; a missing setting counts as on", () => {
    const byStarterWithoutFlag = dec("ZCL_B", "approved", T1, "alice");
    expect(gateOf(run(), [reviews[0]!], [byStarterWithoutFlag], on)).toMatchObject({ reason: "reviews_open" });
    const flaggedOther = { ...dec("ZCL_B", "approved", T1, "carol"), selfApproval: true };
    expect(gateOf(run(), [reviews[0]!], [flaggedOther], on)).toMatchObject({ reason: "reviews_open" });
    expect(gateOf(run({ isDemo: true }), [reviews[0]!], [self("ZCL_B")], on)).toMatchObject({ status: "cleared" });
    expect(gateOf(run(), [reviews[0]!], [self("ZCL_B")], { demoRunsAllowed: true } as unknown as typeof on)).toMatchObject({ reason: "reviews_open" });
  });

  test("a self-approval is not rewritten and counts as open, not as rejected; a self-rejection still blocks as a rejection", () => {
    expect(gateOf(run(), [reviews[0]!], [self("ZCL_B")], on)).toMatchObject({ rejected: 0, openReviews: 1 });
    expect(gateOf(run(), [reviews[0]!], [self("ZCL_B", "rejected")], on)).toMatchObject({ reason: "review_rejected", rejected: 1 });
  });

  test("the wave acknowledgement of the starter does not count either (decide refuses it under the setting)", () => {
    const selfAck: Decision = { ...ack("approved", T1), accountId: "alice", selfApproval: true };
    expect(gateOf(run({ waveVerdict: "pass" }), [], [selfAck], on)).toMatchObject({ reason: "nothing_audited" });
    expect(gateOf(run({ waveVerdict: "pass" }), [], [selfAck], off)).toMatchObject({ status: "cleared" });
    expect(gateOf(run({ waveVerdict: "pass", readerWarnings: 1 }), [row("ZCL_A", "pass")], [selfAck], on)).toMatchObject({ reason: "reader_warnings" });
  });

  test("approvalNotCounted and approves say the same per decision", () => {
    const r = run();
    expect(approvalNotCounted(r, self("ZCL_B"), on)).toBe(true);
    expect(approvalNotCounted(r, self("ZCL_B"), off)).toBe(false);
    expect(approvalNotCounted(r, self("ZCL_B", "rejected"), on)).toBe(false);
    expect(approvalNotCounted(r, undefined, on)).toBe(false);
    expect(approves(r, self("ZCL_B"), on)).toBe(false);
    expect(approves(r, dec("ZCL_B", "approved", T1), on)).toBe(true);
    expect(approves(r, undefined, on)).toBe(false);
  });
});
