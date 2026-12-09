// A human decision on a REVIEW object, or on the wave-level acknowledgement of a run that audited
// nothing or whose archive reader reported warnings (plan 2, Task 7; spec 5.3 items 4 and 5; ruling F1). The resolver has identified the user;
// this use case applies the decide rules of the domain in the backend, appends the decision (the
// store is append-only, so of two people deciding at once both decisions are kept and the latest one
// counts), and mirrors the gate best effort (ruling F3). Approval is a human action in the panel only:
// only the panel's decide resolver calls this. No Forge import (test/app/layering.test.ts).
import type { ObjType } from "../../engine";
import { checkDecide, waveAckTarget } from "../domain/decisions";
import type { DecideRefusal } from "../domain/decisions";
import { effectiveRun, WAVE_ACK_OBJ_NAME, WAVE_ACK_OBJ_TYPE } from "../domain/gate";
import { decisionsFitReadBack } from "../domain/storageFit";
import type { Actor, Decision, DecisionKind, GateState, IssueRef } from "../domain/types";
import type { Deps } from "../ports";
import { gateForIssue, mirrorIssueGate } from "./common";

export { gateForIssue } from "./common";

/** The longest comment stored, in characters (code points): longer ones are cut. */
export const MAX_COMMENT = 2000;

export interface DecideInput { runId: string; objType: ObjType; objName: string; decision: DecisionKind; comment: string }
/** `too_many_decisions` (final fix wave, M15): the run's decisions could no longer be read back in one listing with one more. */
export type DecideResult = { ok: true; gate: GateState } | { ok: false; reason: DecideRefusal | "unknown_run" | "unknown_object" | "too_many_decisions" };

/** The first MAX_COMMENT code points of `comment`: a cut never splits a surrogate pair. */
function cutComment(comment: string): string {
  const chars = Array.from(comment);
  return chars.length > MAX_COMMENT ? chars.slice(0, MAX_COMMENT).join("") : comment;
}

/**
 * Decides `input.objType` `input.objName` (names compare exactly) in the run `input.runId` as `actor`
 * on `issue`. Refusals in this order:
 * - `unknown_run`: the run does not exist or belongs to another work item (an id from another issue
 *   decides nothing);
 * - `unknown_object`: the run holds no such object. The key (`"UNKNOWN"`, `""`) is the wave-level
 *   acknowledgement: it is no object, and its target is built from that run's own stored rows
 *   (waveAckTarget), so the domain admits it only when that run audited nothing or its archive reader
 *   reported warnings other than format-drift notes (handoff 8.2 rule 1);
 * - the domain's checkDecide, on the run as effectiveRun sees it: not permitted, run superseded, run
 *   not done, not a review object, independent approval required;
 * - `too_many_decisions`: the run's decisions with this one would no longer fit the read budget of
 *   one listing (domain/storageFit.ts decisionsFitReadBack; final fix wave, M15).
 * Then the decision is appended with the clock's time, the comment cut to MAX_COMMENT code points and
 * the self-approval flag; the gate is mirrored after the store write, best effort; and the work item's
 * gate after the decision is returned. Throws a TypeError, before anything is read, when the decision
 * kind or the comment is outside its type (the resolver validates the payload), and when the store
 * cannot be read or written.
 */
export async function decide(deps: Deps, actor: Actor, issue: IssueRef, input: DecideInput): Promise<DecideResult> {
  if (input.decision !== "approved" && input.decision !== "rejected") throw new TypeError(`decide: there is no decision ${String(input.decision)}`);
  if (typeof input.comment !== "string") throw new TypeError("decide: the comment is not a string");
  const stored = await deps.store.getRun(input.runId);
  if (!stored || stored.issueId !== issue.id) return { ok: false, reason: "unknown_run" };
  const now = deps.clock.now();
  const run = effectiveRun(stored, now);
  const [latest, rows, settings] = await Promise.all([
    deps.store.latestRunForIssue(issue.id), deps.store.listObjectRows(run.id), deps.store.getSettings(issue.projectId),
  ]);
  const target = input.objType === WAVE_ACK_OBJ_TYPE && input.objName === WAVE_ACK_OBJ_NAME
    ? waveAckTarget(run, rows)
    : rows.find((r) => r.objType === input.objType && r.objName === input.objName);
  if (!target) return { ok: false, reason: "unknown_object" };
  // the run belongs to the work item, so the work item has a latest run; without one, fail closed (superseded)
  const check = checkDecide(actor, run, latest?.id ?? "", target, settings);
  if (!check.ok) return check;
  const decision: Decision = {
    id: deps.ids.next(), runId: run.id, objType: target.objType, objName: target.objName, decision: input.decision,
    accountId: actor.accountId, decidedAt: now, comment: cutComment(input.comment), selfApproval: check.selfApproval, carriedFrom: null,
  };
  if (!decisionsFitReadBack(await deps.store.listDecisions(run.id), decision)) return { ok: false, reason: "too_many_decisions" };
  await deps.store.appendDecision(decision);
  await mirrorIssueGate(deps, issue, run.id);
  return { ok: true, gate: await gateForIssue(deps, issue) };
}
