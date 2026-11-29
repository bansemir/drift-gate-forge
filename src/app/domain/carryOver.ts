// Decisions that survive a re-run (plan 3, Task 5; preflight rulings F12, F13 and F14): when a run
// finishes, the latest decision on each REVIEW object of the work item's previous done run is copied
// into the new run, if the object did not change. A copy keeps the person, the time, the comment and the
// self-approval flag, and it says which run the person made it in (`carriedFrom`), so that the panel and
// the records mark it. Only per-object decisions on REVIEW objects are carried; the wave-level
// acknowledgement of a run that audited nothing never is. Pure; no Forge import
// (test/app/layering.test.ts). usecases/executeRun.ts calls carryOver after the results are stored
// and before the run is finished, so that the run's first gate already counts the copies.
import { createHash } from "node:crypto";
import type { Finding } from "../../engine";
import { latestDecisions, objectKey, WAVE_ACK_OBJ_NAME, WAVE_ACK_OBJ_TYPE } from "./gate";
import { decisionsThatFit } from "./storageFit";
import type { Decision, ObjectRow, Run, Settings } from "./types";

/** The JSON text of `value` with the keys of every object sorted (arrays keep their order), so that equal values give equal text. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}

/**
 * The findings hash of an object (ruling F12): the SHA-256, lower-case hex, of the canonical JSON of
 * its full findings as the engine returned them, before the audit is fitted for storage (a shortened
 * excerpt would make two equal findings differ). Two objects whose findings are equal in every value,
 * in the same order, have the same hash; the order of an object's keys does not count.
 */
export function findingsHash(findings: readonly Finding[]): string {
  return createHash("sha256").update(canonicalJson(findings), "utf8").digest("hex");
}

export interface CarryOverArgs {
  /** The work item's previous done run (Store.previousDoneRun), its rows and its decisions. */
  prevRun: Run; prevObjects: readonly ObjectRow[]; prevDecisions: readonly Decision[];
  /** The run being finished and its rows (not yet read back from the store: those just stored). */
  newRun: Run; newObjects: readonly ObjectRow[];
  /** The work item's project settings (independent approval). */
  settings: Settings;
  /** The new decisions' ids (the Ids port's shape; the domain imports no port). */
  ids: { next(): string };
}

const sameAndKnown = (a: string, b: string): boolean => a !== "" && a === b;

/**
 * Whether the object's files are byte-identical in the two runs (ruling CB-10). Both sides present: both
 * hashes non-empty and equal. One side absent: that side is empty in both runs AND the row's change kind
 * says so in both runs (an empty old side goes with "new", an empty new side with "deleted"), so that a
 * legacy row with a missing hash cannot pass as a new or deleted object, and the other side's hash is
 * non-empty and equal. Both sides empty never matches.
 */
function sameFiles(o: ObjectRow, p: ObjectRow): boolean {
  if (o.fileHashOld !== "" && o.fileHashNew !== "") return sameAndKnown(o.fileHashOld, p.fileHashOld) && sameAndKnown(o.fileHashNew, p.fileHashNew);
  if (o.fileHashOld === "" && o.fileHashNew !== "") {
    return p.fileHashOld === "" && o.change === "new" && p.change === "new" && sameAndKnown(o.fileHashNew, p.fileHashNew);
  }
  if (o.fileHashNew === "" && o.fileHashOld !== "") {
    return p.fileHashNew === "" && o.change === "deleted" && p.change === "deleted" && sameAndKnown(o.fileHashOld, p.fileHashOld);
  }
  return false;
}

/**
 * The decisions to append to `newRun`: one for each object of `newObjects`, in their order, that
 * - is REVIEW in the new run and in the previous run (ruling F12), and is not the wave-level
 *   acknowledgement's key;
 * - has files that are byte-identical to the same object's in the previous run (the brief; ruling CB-10):
 *   with a file on both sides, both file hashes non-empty and equal; as a NEW object (no old side) or a
 *   DELETED object (no new side), the absent side is empty in both runs, the row's change kind is "new"
 *   (resp. "deleted") in both runs, and the side that is present has the same non-empty hash in both
 *   runs. An object with no file hash on either side never carries. The findings hash must be
 *   non-empty and equal too (F12: a context-dependent finding such as DR-AUTH-001,
 *   DR-LCK-001 or DR-SUP-001 can change while the object's files do not; a row stored before the
 *   column existed has "" and never carries);
 * - has a latest decision in the previous run (greatest decidedAt, as the gate reads it) of a known kind.
 * Each copies that decision with a new id, the new run's id and `carriedFrom` set to the run the
 * decision was originally made in (its own `carriedFrom` when it was itself carried, else the previous
 * run). Nothing is carried when the two runs differ in `isDemo` (ruling F13: never between a demo and a
 * real run), when the previous run is not another done run of the same work item, and, while
 * independent approval is on and the new run is no demo run, a decision by the new run's starter (the
 * brief) or a self-approval (F12, C36: a self-approval made while the rule was off must not outlive it).
 * The list stops at the first decision that would no longer fit the read budget of one listing
 * (decisionsFitReadBack, final fix wave M15; ruling F12), the new run having no decision of its own yet.
 */
export function carryOver(args: CarryOverArgs): Decision[] {
  const { prevRun, newRun, settings, ids } = args;
  if (prevRun.isDemo !== newRun.isDemo) return [];
  if (prevRun.status !== "done" || prevRun.id === newRun.id || prevRun.issueId !== newRun.issueId) return [];
  const independent = settings.independentApproval && !newRun.isDemo;
  const previous = new Map(args.prevObjects.filter((o) => o.runId === prevRun.id).map((o) => [objectKey(o.objType, o.objName), o]));
  const latest = latestDecisions(args.prevDecisions.filter((d) => d.runId === prevRun.id));
  const carried: Decision[] = [];
  for (const o of args.newObjects) {
    if (o.verdict !== "review" || (o.objType === WAVE_ACK_OBJ_TYPE && o.objName === WAVE_ACK_OBJ_NAME)) continue;
    const key = objectKey(o.objType, o.objName);
    const p = previous.get(key);
    if (!p || p.verdict !== "review") continue;
    if (!sameFiles(o, p)) continue;
    if (!sameAndKnown(o.findingsHash, p.findingsHash)) continue;
    const d = latest.get(key);
    if (!d || (d.decision !== "approved" && d.decision !== "rejected")) continue;
    if (independent && (d.accountId === newRun.startedBy || d.selfApproval)) continue;
    carried.push({
      id: ids.next(), runId: newRun.id, objType: o.objType, objName: o.objName, decision: d.decision, accountId: d.accountId,
      decidedAt: d.decidedAt, comment: d.comment, selfApproval: d.selfApproval,
      carriedFrom: d.carriedFrom !== null && d.carriedFrom !== "" ? d.carriedFrom : prevRun.id,
    });
  }
  return carried.slice(0, decisionsThatFit([], carried));
}
