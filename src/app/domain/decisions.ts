// Who may decide what (spec 5.3 item 4): a REVIEW object of the issue's current, finished run, or the
// wave-level acknowledgement of a run that audited nothing (ruling F1). Approval is a human action in
// the panel; this rule is checked by the backend, not only by the UI.
import { auditedSomething, WAVE_ACK_OBJ_NAME, WAVE_ACK_OBJ_TYPE } from "./gate";
import type { Actor, ObjectRow, Run, Settings } from "./types";

export type DecideRefusal = "not_permitted" | "run_superseded" | "run_not_done" | "not_a_review_object" | "independent_approval_required";

/** The brand that only waveAckTarget gives: a literal target does not type-check (plan 2, Task 7). It exists only for the compiler. */
declare const builtByWaveAckTarget: unique symbol;

/**
 * The wave-level acknowledgement of one run as a decision target. Build it with waveAckTarget from the
 * run's stored rows: the target is bound to that run (`runId`), and checkDecide refuses it for any other
 * run. `runId` is null when the rows given were not all of the run named (a bug), and such a target is
 * refused for every run (fail closed).
 */
export interface WaveAckTarget {
  readonly runId: string | null; readonly objType: typeof WAVE_ACK_OBJ_TYPE; readonly objName: typeof WAVE_ACK_OBJ_NAME;
  readonly auditedSomething: boolean; readonly [builtByWaveAckTarget]: true;
}

/** The acknowledgement target of the run `runId`, from that run's stored rows (`objects`, all of them). */
export function waveAckTarget(runId: string, objects: readonly ObjectRow[]): WaveAckTarget {
  const own = objects.every((o) => o.runId === runId);
  return { runId: own ? runId : null, objType: WAVE_ACK_OBJ_TYPE, objName: WAVE_ACK_OBJ_NAME, auditedSomething: auditedSomething(objects) } as WaveAckTarget;
}

const isWaveAck = (target: ObjectRow | WaveAckTarget): target is WaveAckTarget => "auditedSomething" in target;

/**
 * Whether `actor` may decide on `target` in `run`, whose issue's latest run is `latestRunId`. Refusals
 * in the order of DecideRefusal. Deciding needs the permission to edit and to transition the work item.
 * The target is a REVIEW row of this run, or the wave-level acknowledgement built for this run, which
 * is admitted only when the run audited nothing; a row or an acknowledgement of another run, and an
 * acknowledgement of a run that audited something, are refused as not_a_review_object. Every other rule
 * applies to both alike. With independent approval on, the person who started the run may not decide,
 * except in the demo run; a decision by that person is a self-approval.
 */
export function checkDecide(
  actor: Actor,
  run: Run,
  latestRunId: string,
  target: ObjectRow | WaveAckTarget,
  settings: Settings,
): { ok: true; selfApproval: boolean } | { ok: false; reason: DecideRefusal } {
  if (!actor.canEdit || !actor.canTransition) return { ok: false, reason: "not_permitted" };
  if (run.id !== latestRunId) return { ok: false, reason: "run_superseded" };
  if (run.status !== "done") return { ok: false, reason: "run_not_done" };
  const decidable = target.runId === run.id && (isWaveAck(target) ? !target.auditedSomething : target.verdict === "review");
  if (!decidable) return { ok: false, reason: "not_a_review_object" };
  const selfApproval = actor.accountId === run.startedBy;
  if (selfApproval && settings.independentApproval && !run.isDemo) return { ok: false, reason: "independent_approval_required" };
  return { ok: true, selfApproval };
}
