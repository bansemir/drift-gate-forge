// Who may decide what (spec 5.3 item 4): a REVIEW object of the issue's current, finished run, or the
// wave-level acknowledgement of a run that audited nothing or whose archive reader reported warnings
// (ruling F1; handoff 8.2 rule 1). Approval is a human action in
// the panel; this rule is checked by the backend, not only by the UI.
import { auditedSomething, hasReaderWarnings, WAVE_ACK_OBJ_NAME, WAVE_ACK_OBJ_TYPE } from "./gate";
import type { Actor, ObjectRow, Run, Settings } from "./types";

export type DecideRefusal = "not_permitted" | "run_superseded" | "run_not_done" | "not_a_review_object" | "independent_approval_required";

/** The brand that only waveAckTarget gives: a literal target does not type-check (plan 2, Task 7). It exists only for the compiler. */
declare const builtByWaveAckTarget: unique symbol;

/**
 * The wave-level acknowledgement of one run as a decision target. Build it with waveAckTarget from the
 * run's stored rows and its count of reader warnings: the target is bound to that run (`runId`), and
 * checkDecide refuses it for any other run. It is admitted only when the run audited nothing or its archive
 * reader reported warnings (`readerWarnings` above zero). `runId` is null when the rows given were not all of the run named (a bug), and such a target is
 * refused for every run (fail closed).
 */
export interface WaveAckTarget {
  readonly runId: string | null; readonly objType: typeof WAVE_ACK_OBJ_TYPE; readonly objName: typeof WAVE_ACK_OBJ_NAME;
  readonly auditedSomething: boolean; readonly readerWarnings: number; readonly [builtByWaveAckTarget]: true;
}

/** The acknowledgement target of the run `run`, from that run's stored rows (`objects`, all of them). */
export function waveAckTarget(run: Pick<Run, "id" | "readerWarnings">, objects: readonly ObjectRow[]): WaveAckTarget {
  const own = objects.every((o) => o.runId === run.id);
  return {
    runId: own ? run.id : null, objType: WAVE_ACK_OBJ_TYPE, objName: WAVE_ACK_OBJ_NAME, auditedSomething: auditedSomething(objects),
    readerWarnings: run.readerWarnings ?? 0,
  } as WaveAckTarget;
}

/** Whether the run needs the wave-level acknowledgement at all: it audited nothing, or its reader reported warnings. */
export const needsWaveAck = (target: Pick<WaveAckTarget, "auditedSomething" | "readerWarnings">): boolean =>
  !target.auditedSomething || hasReaderWarnings({ readerWarnings: target.readerWarnings });

const isWaveAck = (target: ObjectRow | WaveAckTarget): target is WaveAckTarget => "auditedSomething" in target;

/**
 * Whether `actor` may decide on `target` in `run`, whose issue's latest run is `latestRunId`. Refusals
 * in the order of DecideRefusal. Deciding needs the permission to edit and to transition the work item.
 * The target is a REVIEW row of this run, or the wave-level acknowledgement built for this run, which
 * is admitted only when the run audited nothing or its reader reported warnings; a row or an acknowledgement
 * of another run, and an acknowledgement of a run that needs none, are refused as not_a_review_object. Every other rule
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
  const decidable = target.runId === run.id && (isWaveAck(target) ? needsWaveAck(target) : target.verdict === "review");
  if (!decidable) return { ok: false, reason: "not_a_review_object" };
  const selfApproval = actor.accountId === run.startedBy;
  if (selfApproval && settings.independentApproval && !run.isDemo) return { ok: false, reason: "independent_approval_required" };
  return { ok: true, selfApproval };
}
