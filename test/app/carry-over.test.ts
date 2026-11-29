import { expect, test } from "vitest";
import { carryOver, findingsHash } from "../../src/app/domain/carryOver";
import { decisionsFitReadBack, jsonBytes, READ_BUDGET_BYTES } from "../../src/app/domain/storageFit";
import type { Decision, ObjectRow, Run, Settings } from "../../src/app/domain/types";
import { counterIds } from "../../src/app/testing/fakes";
import type { Finding } from "../../src/engine";

// Plan 3, Task 5: the brief's four tests, then the rules the controller's rulings add (preflight F12,
// F13; the dispatch). Two changes to the brief's helpers, both forced by the rulings: `row` carries a
// findings hash (F12: a decision is carried only when the findings are equal, and a row without a hash
// never carries), and the settings carry `allowDemoRuns`, which Settings has had since the final fix
// wave of plan 2.

const run = (id: string, over: Partial<Run> = {}) => ({ id, issueId: "1", issueKey: "SAP-1", projectId: "10000", status: "done", isDemo: false, startedBy: "alice" , ...over }) as Run;
const row = (runId: string, objName: string, verdict: ObjectRow["verdict"], oldH: string, newH: string, findingsH = "f1") =>
  ({ runId, seq: 0, objType: "CLAS", objName, change: "changed", verdict, fails: 0, reviews: 1, infos: 0, notAudited: false, fileHashOld: oldH, fileHashNew: newH, findingsHash: findingsH }) as ObjectRow;
const dec = (objName: string, accountId: string, decision: Decision["decision"], at: string, carriedFrom: string | null = null): Decision =>
  ({ id: `${objName}-${at}`, runId: "r1", objType: "CLAS", objName, decision, accountId, decidedAt: at, comment: "c", selfApproval: false, carriedFrom });
const on: Settings = { projectId: "10000", independentApproval: true, allowDemoRuns: true, confluenceSpaceId: null };
const base = { prevRun: run("r1"), newRun: run("r2", { startedBy: "carol" }), settings: on, ids: counterIds() };

test("a decision is carried only onto an unchanged REVIEW object", () => {
  const out = carryOver({ ...base,
    prevObjects: [row("r1", "ZCL_SAME", "review", "h1", "h2"), row("r1", "ZCL_CHANGED", "review", "h1", "h2"), row("r1", "ZCL_NOW_FAIL", "review", "h1", "h2")],
    prevDecisions: [dec("ZCL_SAME", "bob", "rejected", "T1"), dec("ZCL_SAME", "bob", "approved", "T2"), dec("ZCL_CHANGED", "bob", "approved", "T2"), dec("ZCL_NOW_FAIL", "bob", "approved", "T2")],
    newObjects: [row("r2", "ZCL_SAME", "review", "h1", "h2"), row("r2", "ZCL_CHANGED", "review", "h1", "h3"), row("r2", "ZCL_NOW_FAIL", "fail", "h1", "h2"), row("r2", "ZCL_NEW", "review", "h5", "h6")] });
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ runId: "r2", objName: "ZCL_SAME", decision: "approved", accountId: "bob", decidedAt: "T2", comment: "c", carriedFrom: "r1" });
  expect(out[0]!.id).not.toBe("ZCL_SAME-T2");
});

test("the origin of an already carried decision is kept", () => {
  const out = carryOver({ ...base, prevObjects: [row("r1", "ZCL_SAME", "review", "h1", "h2")],
    prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T0", "r0")], newObjects: [row("r2", "ZCL_SAME", "review", "h1", "h2")] });
  expect(out[0]!.carriedFrom).toBe("r0");
});

test("nothing is carried onto the starter of the new run while independent approval is on", () => {
  const args = { ...base, newRun: run("r2", { startedBy: "bob" }), prevObjects: [row("r1", "ZCL_SAME", "review", "h1", "h2")],
    prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T2")], newObjects: [row("r2", "ZCL_SAME", "review", "h1", "h2")] };
  expect(carryOver(args)).toEqual([]);
  expect(carryOver({ ...args, settings: { ...on, independentApproval: false } })).toHaveLength(1);
});

test("nothing is carried between demo and real runs, or without hashes", () => {
  const objs = { prevObjects: [row("r1", "ZCL_SAME", "review", "h1", "h2")], prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T2")], newObjects: [row("r2", "ZCL_SAME", "review", "h1", "h2")] };
  expect(carryOver({ ...base, ...objs, prevRun: run("r1", { isDemo: true }) })).toEqual([]);
  expect(carryOver({ ...base, ...objs, prevObjects: [row("r1", "ZCL_SAME", "review", "", "h2")], newObjects: [row("r2", "ZCL_SAME", "review", "", "h2")] })).toEqual([]);
});

// ---- the rulings' additions ----------------------------------------------------------------------

const same = { prevObjects: [row("r1", "ZCL_SAME", "review", "h1", "h2")], newObjects: [row("r2", "ZCL_SAME", "review", "h1", "h2")] };

test("every field of the decision is copied; only the id, the run and the origin are new (F12, the brief)", () => {
  const d: Decision = { ...dec("ZCL_SAME", "bob", "rejected", "T2"), comment: "needs a second look", selfApproval: false };
  const [out] = carryOver({ ...base, ...same, prevDecisions: [d] });
  expect(out).toEqual({ ...d, id: expect.any(String), runId: "r2", carriedFrom: "r1" });
  expect(out!.id).toMatch(/^[0-9a-f]{32}$/);
});

test("in neither direction between a demo run and a real run (F13)", () => {
  const objs = { ...same, prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T2")] };
  expect(carryOver({ ...base, ...objs, prevRun: run("r1", { isDemo: true }) })).toEqual([]);
  expect(carryOver({ ...base, ...objs, newRun: run("r2", { isDemo: true, startedBy: "carol" }) })).toEqual([]);
});

test("demo to demo carries, self-approvals of the starter included: the demo is exempt from independent approval (F13 (a))", () => {
  const selfApproved: Decision = { ...dec("ZCL_SAME", "alice", "approved", "T2"), selfApproval: true };
  const demo = { prevRun: run("r1", { isDemo: true }), newRun: run("r2", { isDemo: true, startedBy: "alice" }) };
  const out = carryOver({ ...base, ...same, ...demo, prevDecisions: [selfApproved] });
  expect(out).toEqual([{ ...selfApproved, id: expect.any(String), runId: "r2", carriedFrom: "r1" }]);
});

test("the object must be REVIEW in both runs (F12)", () => {
  const decided = [dec("ZCL_WAS_FAIL", "bob", "approved", "T2"), dec("ZCL_WAS_PASS", "bob", "approved", "T2"), dec("ZCL_NOW_PASS", "bob", "approved", "T2")];
  const out = carryOver({ ...base, prevDecisions: decided,
    prevObjects: [row("r1", "ZCL_WAS_FAIL", "fail", "h1", "h2"), row("r1", "ZCL_WAS_PASS", "pass", "h1", "h2"), row("r1", "ZCL_NOW_PASS", "review", "h1", "h2")],
    newObjects: [row("r2", "ZCL_WAS_FAIL", "review", "h1", "h2"), row("r2", "ZCL_WAS_PASS", "review", "h1", "h2"), row("r2", "ZCL_NOW_PASS", "pass", "h1", "h2")] });
  expect(out).toEqual([]);
});

test("the findings must be equal: a different, an empty or a missing findings hash never carries (F12)", () => {
  const prevDecisions = [dec("ZCL_SAME", "bob", "approved", "T2")];
  const carry = (prevH: string, newH: string) =>
    carryOver({ ...base, prevDecisions, prevObjects: [row("r1", "ZCL_SAME", "review", "h1", "h2", prevH)], newObjects: [row("r2", "ZCL_SAME", "review", "h1", "h2", newH)] });
  expect(carry("f1", "f1")).toHaveLength(1);
  expect(carry("f1", "f2")).toEqual([]);
  // a row stored before the migration has the column's default ""
  expect(carry("", "")).toEqual([]);
  expect(carry("", "f1")).toEqual([]);
  expect(carry("f1", "")).toEqual([]);
});

test("both file hashes must be non-empty and equal (the brief's rule, each side on its own)", () => {
  const prevDecisions = [dec("ZCL_SAME", "bob", "approved", "T2")];
  const carry = (prev: [string, string], next: [string, string]) =>
    carryOver({ ...base, prevDecisions, prevObjects: [row("r1", "ZCL_SAME", "review", ...prev)], newObjects: [row("r2", "ZCL_SAME", "review", ...next)] });
  expect(carry(["h1", "h2"], ["h1", "h2"])).toHaveLength(1);
  expect(carry(["h1", "h2"], ["h9", "h2"])).toEqual([]);
  expect(carry(["h1", ""], ["h1", ""])).toEqual([]);
  expect(carry(["", ""], ["", ""])).toEqual([]);
});

test("a self-approval is not carried while independent approval is on and the new run is no demo (F12, C36)", () => {
  // carol approved her own run while independent approval was off; dave starts the new run
  const selfApproved: Decision = { ...dec("ZCL_SAME", "carol", "approved", "T2"), selfApproval: true };
  const args = { ...base, ...same, newRun: run("r2", { startedBy: "dave" }), prevDecisions: [selfApproved] };
  expect(carryOver(args)).toEqual([]);
  expect(carryOver({ ...args, settings: { ...on, independentApproval: false } })).toEqual([{ ...selfApproved, id: expect.any(String), runId: "r2", carriedFrom: "r1" }]);
});

test("only the latest decision of the object in the previous run counts, a rejection as well as an approval", () => {
  const out = carryOver({ ...base, ...same, prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T1"), dec("ZCL_SAME", "erin", "rejected", "T3")] });
  expect(out).toMatchObject([{ decision: "rejected", accountId: "erin", decidedAt: "T3" }]);
  // the latest decision is the starter's: nothing is carried, not even the earlier one of another person
  const starter = carryOver({ ...base, ...same, newRun: run("r2", { startedBy: "erin" }), prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T1"), dec("ZCL_SAME", "erin", "rejected", "T3")] });
  expect(starter).toEqual([]);
});

test("decisions of another run, and an object without a decision, carry nothing", () => {
  const foreign: Decision = { ...dec("ZCL_SAME", "bob", "approved", "T2"), runId: "r0" };
  expect(carryOver({ ...base, ...same, prevDecisions: [foreign] })).toEqual([]);
  expect(carryOver({ ...base, ...same, prevDecisions: [] })).toEqual([]);
  // rows of another run than prevRun are not the previous run's
  expect(carryOver({ ...base, prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T2")], prevObjects: [row("r0", "ZCL_SAME", "review", "h1", "h2")], newObjects: same.newObjects })).toEqual([]);
});

test("names compare exactly: an object whose name differs in case or a trailing blank carries nothing", () => {
  const prevDecisions = [dec("ZCL_SAME", "bob", "approved", "T2")];
  expect(carryOver({ ...base, prevDecisions, prevObjects: same.prevObjects, newObjects: [row("r2", "zcl_same", "review", "h1", "h2")] })).toEqual([]);
  expect(carryOver({ ...base, prevDecisions, prevObjects: same.prevObjects, newObjects: [row("r2", "ZCL_SAME ", "review", "h1", "h2")] })).toEqual([]);
});

test("the wave-level acknowledgement is never carried (the dispatch: only per-object decisions on REVIEW objects)", () => {
  const ack: Decision = { ...dec("", "bob", "approved", "T2"), objType: "UNKNOWN" };
  // even a (impossible) REVIEW row under the acknowledgement's key with equal hashes does not take it
  const ackRow = (runId: string): ObjectRow => ({ ...row(runId, "", "review", "h1", "h2"), objType: "UNKNOWN" });
  expect(carryOver({ ...base, prevDecisions: [ack], prevObjects: [ackRow("r1")], newObjects: [ackRow("r2")] })).toEqual([]);
  // and a run that audited nothing has no REVIEW object to carry onto
  const inventory = (runId: string): ObjectRow => ({ ...row(runId, "src/readme.txt", "pass", "h1", "h2"), objType: "UNKNOWN", notAudited: true });
  expect(carryOver({ ...base, prevDecisions: [ack], prevObjects: [inventory("r1")], newObjects: [inventory("r2")] })).toEqual([]);
});

test("a decision kind outside the type is not carried (fail closed)", () => {
  const odd = { ...dec("ZCL_SAME", "bob", "approved", "T2"), decision: "maybe" as Decision["decision"] };
  expect(carryOver({ ...base, ...same, prevDecisions: [odd] })).toEqual([]);
});

test("the previous run must be another done run of the same work item (fail closed)", () => {
  const args = { ...base, ...same, prevDecisions: [dec("ZCL_SAME", "bob", "approved", "T2")] };
  expect(carryOver(args)).toHaveLength(1);
  expect(carryOver({ ...args, prevRun: run("r1", { issueId: "2" }) })).toEqual([]);
  expect(carryOver({ ...args, prevRun: run("r1", { status: "failed" }) })).toEqual([]);
  expect(carryOver({ ...args, newRun: run("r1", { startedBy: "carol" }) })).toEqual([]);
});

test("carried decisions come in the order of the new run's objects, each with a fresh id", () => {
  const names = ["ZCL_C", "ZCL_A", "ZCL_B"];
  const out = carryOver({ ...base,
    prevObjects: names.map((n) => row("r1", n, "review", "h1", "h2")),
    prevDecisions: names.map((n) => dec(n, "bob", "approved", "T2")),
    newObjects: names.map((n, seq) => ({ ...row("r2", n, "review", "h1", "h2"), seq })) });
  expect(out.map((d) => d.objName)).toEqual(names);
  expect(new Set(out.map((d) => d.id)).size).toBe(3);
});

test("carrying stops at the first decision that would no longer fit the read budget (F12, C17)", () => {
  // decisions of one size, so that the count that fits is exact
  const pad = (i: number): string => String(i).padStart(6, "0");
  const long = "c".repeat(2_000);
  const n = 1_700;
  const names = Array.from({ length: n }, (_, i) => `ZCL_${pad(i)}`);
  const out = carryOver({ ...base,
    prevObjects: names.map((nm) => row("r1", nm, "review", "h1", "h2")),
    prevDecisions: names.map((nm) => ({ ...dec(nm, "bob", "approved", "2026-12-01T10:00:00.000Z"), comment: long })),
    newObjects: names.map((nm, seq) => ({ ...row("r2", nm, "review", "h1", "h2"), seq })) });
  const entry = jsonBytes([out[0]]) - 2;
  const fits = Math.floor((READ_BUDGET_BYTES - 1) / (entry + 1));
  expect(fits).toBeLessThan(n);
  expect(out).toHaveLength(fits);
  expect(out.map((d) => d.objName)).toEqual(names.slice(0, fits));
  expect(decisionsFitReadBack(out.slice(0, -1), out.at(-1)!)).toBe(true);
  expect(decisionsFitReadBack(out, { ...out[0]!, objName: names[fits]! })).toBe(false);
});

// ---- one-sided objects (ruling CB-10, the user's decision of 2026-11-30) ---------------------------

const side = (runId: string, objName: string, change: ObjectRow["change"], oldH: string, newH: string, findingsH = "f1"): ObjectRow =>
  ({ ...row(runId, objName, "review", oldH, newH, findingsH), change });
const oneSided = (prev: ObjectRow, next: ObjectRow, over: Partial<Parameters<typeof carryOver>[0]> = {}) =>
  carryOver({ ...base, prevObjects: [prev], newObjects: [next], prevDecisions: [dec(prev.objName, "bob", "approved", "T2")], ...over });

test("a decision on a NEW object carries when its new side and its findings are byte-identical in both runs (CB-10)", () => {
  const out = oneSided(side("r1", "ZCL_NEW", "new", "", "h2"), side("r2", "ZCL_NEW", "new", "", "h2"));
  expect(out).toMatchObject([{ runId: "r2", objName: "ZCL_NEW", decision: "approved", accountId: "bob", carriedFrom: "r1" }]);
});

test("a decision on a DELETED object carries when its old side and its findings are byte-identical in both runs (CB-10)", () => {
  const out = oneSided(side("r1", "ZCL_GONE", "deleted", "h1", ""), side("r2", "ZCL_GONE", "deleted", "h1", ""));
  expect(out).toMatchObject([{ runId: "r2", objName: "ZCL_GONE", decision: "approved", carriedFrom: "r1" }]);
});

test("a NEW or DELETED object does not carry when the present side or the findings changed (CB-10)", () => {
  expect(oneSided(side("r1", "ZCL_NEW", "new", "", "h2"), side("r2", "ZCL_NEW", "new", "", "h3"))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_NEW", "new", "", "h2", "f1"), side("r2", "ZCL_NEW", "new", "", "h2", "f2"))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_GONE", "deleted", "h1", ""), side("r2", "ZCL_GONE", "deleted", "h9", ""))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_GONE", "deleted", "h1", "", "f1"), side("r2", "ZCL_GONE", "deleted", "h1", "", ""))).toEqual([]);
});

test("an object with no file on either side never carries, whatever its change kind says (CB-10, the legacy guarantee)", () => {
  for (const change of ["new", "deleted", "changed", "unchanged"] as const) {
    expect(oneSided(side("r1", "ZCL_X", change, "", ""), side("r2", "ZCL_X", change, "", ""))).toEqual([]);
  }
});

test("an absent side that is absent in only one of the two runs never carries (CB-10)", () => {
  // the old side was absent before and is present now (or the reverse), the new side being equal
  expect(oneSided(side("r1", "ZCL_X", "new", "", "h2"), side("r2", "ZCL_X", "changed", "h1", "h2"))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_X", "changed", "h1", "h2"), side("r2", "ZCL_X", "new", "", "h2"))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_X", "deleted", "h1", ""), side("r2", "ZCL_X", "changed", "h1", "h2"))).toEqual([]);
  // a new object in one run and a deleted object in the other
  expect(oneSided(side("r1", "ZCL_X", "new", "", "h2"), side("r2", "ZCL_X", "deleted", "h2", ""))).toEqual([]);
});

test("an empty hash must go with its change kind in both runs: a legacy row with a missing hash cannot pass as a new or deleted object (CB-10)", () => {
  // empty old side, but the row says "changed": a missing hash, not an absent file
  expect(oneSided(side("r1", "ZCL_X", "changed", "", "h2"), side("r2", "ZCL_X", "changed", "", "h2"))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_X", "changed", "h1", ""), side("r2", "ZCL_X", "changed", "h1", ""))).toEqual([]);
  // the kind is right in one run only
  expect(oneSided(side("r1", "ZCL_X", "new", "", "h2"), side("r2", "ZCL_X", "unchanged", "", "h2"))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_X", "changed", "", "h2"), side("r2", "ZCL_X", "new", "", "h2"))).toEqual([]);
  // an empty old side with the kind "deleted" (and the reverse) is no pair either
  expect(oneSided(side("r1", "ZCL_X", "deleted", "", "h2"), side("r2", "ZCL_X", "deleted", "", "h2"))).toEqual([]);
  expect(oneSided(side("r1", "ZCL_X", "new", "h1", ""), side("r2", "ZCL_X", "new", "h1", ""))).toEqual([]);
});

test("a new object keeps every other rule: independent approval, self-approval, REVIEW in both runs, demo separation (CB-10)", () => {
  const prev = side("r1", "ZCL_NEW", "new", "", "h2");
  const next = side("r2", "ZCL_NEW", "new", "", "h2");
  // the new run's starter approved it
  expect(oneSided(prev, next, { newRun: run("r2", { startedBy: "bob" }) })).toEqual([]);
  expect(oneSided(prev, next, { newRun: run("r2", { startedBy: "bob" }), settings: { ...on, independentApproval: false } })).toHaveLength(1);
  // a self-approval made while the rule was off
  const selfApproved: Decision = { ...dec("ZCL_NEW", "carol", "approved", "T2"), selfApproval: true };
  expect(oneSided(prev, next, { newRun: run("r2", { startedBy: "dave" }), prevDecisions: [selfApproved] })).toEqual([]);
  // REVIEW in both runs
  expect(oneSided({ ...prev, verdict: "fail" }, next)).toEqual([]);
  expect(oneSided(prev, { ...next, verdict: "pass" })).toEqual([]);
  // never between a demo and a real run
  expect(oneSided(prev, next, { prevRun: run("r1", { isDemo: true }) })).toEqual([]);
  // the origin of an already carried decision is kept
  expect(oneSided(prev, next, { prevDecisions: [dec("ZCL_NEW", "bob", "approved", "T0", "r0")] })).toMatchObject([{ carriedFrom: "r0" }]);
});

// ---- the findings hash (F12) ---------------------------------------------------------------------

const finding = (over: Partial<Finding> = {}): Finding => ({
  rule_id: "DR-AUTH-001", severity: "review", title_en: "t", title_de: "t", detail_en: "d", detail_de: "d", match_confidence: "unique",
  derived_rule: false, anchors: ["a"], tags: [], evidence: { old_excerpt: "AUTHORITY-CHECK", new_excerpt: "", file: "src/z.clas.abap", line_start: 1, line_end: 2 },
  ...over,
});

test("findingsHash is the SHA-256 of the findings' canonical JSON: key order does not count, every value does", () => {
  const f = finding();
  const reordered = Object.fromEntries(Object.entries(f).reverse()) as unknown as Finding;
  expect(findingsHash([f])).toMatch(/^[0-9a-f]{64}$/);
  expect(findingsHash([reordered])).toBe(findingsHash([f]));
  expect(findingsHash([{ ...f, evidence: { ...f.evidence, line_end: 3 } }])).not.toBe(findingsHash([f]));
  expect(findingsHash([{ ...f, severity: "fail" }])).not.toBe(findingsHash([f]));
  expect(findingsHash([{ ...f, evidence: { ...f.evidence, old_excerpt: "AUTHORITY-CHECK " } }])).not.toBe(findingsHash([f]));
  expect(findingsHash([f, finding({ rule_id: "DR-HYG-002" })])).not.toBe(findingsHash([finding({ rule_id: "DR-HYG-002" }), f]));
  expect(findingsHash([])).not.toBe(findingsHash([f]));
  // a known value: the SHA-256 of "[]"
  expect(findingsHash([])).toBe("4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945");
});
