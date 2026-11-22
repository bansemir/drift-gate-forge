// The gate (spec 5.3 item 5, with the rules of handoff 8.2 that the engine leaves to the app): cleared
// when the issue's latest run is done, audited something, has no FAIL object and every REVIEW object's
// latest decision is "approved"; none before any run; blocked otherwise. The app's store is the truth;
// the issue property aiGate only mirrors this state.
import type { ObjType } from "../../engine";
import { runIsStale } from "./inputs";
import { RUN_ERROR_ACTIONS } from "./messages";
import type { Decision, GateReason, GateState, ObjectRow, Run } from "./types";

export function objectKey(objType: ObjType, objName: string): string {
  return `${objType}:${objName}`;
}

/**
 * The wave-level acknowledgement (ruling F1): a done run that audited nothing stays blocked until a
 * person approves this key for the run. It cannot collide with an object: an UNKNOWN inventory entry
 * is named by its file path, which is never empty.
 */
export const WAVE_ACK_OBJ_TYPE = "UNKNOWN" satisfies ObjType;
export const WAVE_ACK_OBJ_NAME = "";
export const WAVE_ACK_KEY = objectKey(WAVE_ACK_OBJ_TYPE, WAVE_ACK_OBJ_NAME);

/**
 * Whether the run audited something: some object of a type the engine audits, i.e. not an UNKNOWN
 * inventory entry (README, "What the caller must do"; ledger ruling P6). The wave statistics'
 * `objects_total` is no test, as it counts the inventory entries too.
 */
export function auditedSomething(objects: readonly Pick<ObjectRow, "objType">[]): boolean {
  return objects.some((o) => o.objType !== "UNKNOWN");
}

/**
 * Per object key the decision with the greatest `decidedAt` (compared as strings); of two with the same
 * time, the later one in the list.
 */
export function latestDecisions(decisions: readonly Decision[]): Map<string, Decision> {
  const latest = new Map<string, Decision>();
  for (const d of decisions) {
    const key = objectKey(d.objType, d.objName);
    const prev = latest.get(key);
    if (!prev || d.decidedAt >= prev.decidedAt) latest.set(key, d);
  }
  return latest;
}

/**
 * The gate state of the issue whose latest run is `run`, from that run's object rows and decisions. The
 * reason is the first that applies, in the order of GateReason. Only decisions made in `run` count. A
 * run status, verdict or decision outside the types blocks the gate (fail closed). Apply effectiveRun
 * first, so that a run that never reported back counts as failed.
 */
export function computeGate(run: Run | null, objects: readonly ObjectRow[], decisions: readonly Decision[]): GateState {
  if (!run) return { status: "none", reason: "no_run", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 };
  const state = (reason: GateReason, fails = 0, rejected = 0, openReviews = 0): GateState => ({
    status: reason === "cleared" ? "cleared" : "blocked", reason, runId: run.id, waveVerdict: run.waveVerdict, fails, rejected, openReviews,
  });
  if (run.status === "queued" || run.status === "running") return state("run_in_progress");
  if (run.status !== "done") return state("run_failed");

  const latest = latestDecisions(decisions.filter((d) => d.runId === run.id));
  let fails = 0;
  let rejected = 0;
  let openReviews = 0;
  for (const o of objects) {
    if (o.verdict === "pass") continue;
    if (o.verdict !== "review") {
      fails += 1;
      continue;
    }
    const d = latest.get(objectKey(o.objType, o.objName));
    if (d?.decision === "approved") continue;
    if (d?.decision === "rejected") rejected += 1;
    else openReviews += 1;
  }
  if (!auditedSomething(objects) && latest.get(WAVE_ACK_KEY)?.decision !== "approved") {
    return state("nothing_audited", fails, rejected, openReviews);
  }
  if (fails > 0) return state("fail_objects", fails, rejected, openReviews);
  if (rejected > 0) return state("review_rejected", fails, rejected, openReviews);
  if (openReviews > 0) return state("reviews_open", fails, rejected, openReviews);
  return state("cleared");
}

/**
 * The run as the gate and the panel must see it at `nowIso` (handoff 8.2 rule 2, ruling F2): a run
 * still `running` whose claim is older than STALE_RUN_MS never reported back (a platform time limit or
 * an out-of-memory abort, which cannot be caught) and counts as failed with `run_interrupted`, so the
 * gate stays closed and the panel offers a new start. Every other run is returned as it is. The stored
 * run is not changed here; the store marks it failed once (Task 6).
 */
export function effectiveRun(run: Run, nowIso: string): Run;
export function effectiveRun(run: Run | null, nowIso: string): Run | null;
export function effectiveRun(run: Run | null, nowIso: string): Run | null {
  if (!run || run.status !== "running" || !runIsStale(run, nowIso)) return run;
  const text = RUN_ERROR_ACTIONS.run_interrupted;
  return { ...run, status: "failed", errorCode: "run_interrupted", errorEn: text.en, errorDe: text.de };
}
