// The gate (spec 5.3 item 5, with the rules of handoff 8.2 that the engine leaves to the app): cleared
// when the issue's latest run is done, its stored rows agree with its own figures, it is no demo run
// while the project does not allow demo runs, it audited something, it has no FAIL object and every
// REVIEW object's latest decision is "approved"; none before any run; blocked otherwise. The app's
// store is the truth; the issue property aiGate only mirrors this state.
import type { ObjType } from "../../engine";
import { runIsStale } from "./inputs";
import { RUN_ERROR_ACTIONS } from "./messages";
import type { Decision, GateReason, GateState, ObjectRow, Run, RunStatus } from "./types";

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
 * What the gate needs to know besides the run, its rows and its decisions. `demoRunsAllowed`: the
 * project's setting "Allow demo runs" (final fix wave, I1, ruling P23); while it is off, a demo run
 * never clears the gate. The readers pass it in (usecases/common.ts readCurrentRun), so that there is
 * one gate computation.
 */
export interface GateRules { demoRunsAllowed: boolean }

/**
 * Whether a done run's stored rows agree with the run's own figures (final fix wave, M16: the gate
 * must not trust a partial read): as many rows as the engine counted (`objectsTotal`, which a run
 * stored without it does not have), at least one FAIL row when the wave verdict is FAIL (a row whose
 * verdict is outside the type counts as FAIL, as below), and no verdict other than PASS without any
 * row (the engine's verdict of an empty wave is PASS).
 */
export function rowsAgreeWithRun(run: Pick<Run, "objectsTotal" | "waveVerdict">, objects: readonly Pick<ObjectRow, "verdict">[]): boolean {
  if (run.objectsTotal === null || objects.length !== run.objectsTotal) return false;
  if (run.waveVerdict === "fail" && !objects.some((o) => o.verdict !== "pass" && o.verdict !== "review")) return false;
  return objects.length > 0 || run.waveVerdict === "pass";
}

/**
 * The gate state of the issue whose latest run is `run`, from that run's object rows and decisions,
 * under `rules`. The reason is the first that applies, in the order of GateReason; the counts are
 * those of the rows in every blocked state of a done run. Only decisions made in `run` count. A run
 * status, verdict or decision outside the types blocks the gate (fail closed). Apply effectiveRun
 * first, so that a run that never reported back counts as failed.
 */
export function computeGate(run: Run | null, objects: readonly ObjectRow[], decisions: readonly Decision[], rules: GateRules): GateState {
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
  if (!rowsAgreeWithRun(run, objects)) return state("run_inconsistent", fails, rejected, openReviews);
  if (run.isDemo && rules.demoRunsAllowed !== true) return state("demo_disabled", fails, rejected, openReviews);
  if (!auditedSomething(objects) && latest.get(WAVE_ACK_KEY)?.decision !== "approved") {
    return state("nothing_audited", fails, rejected, openReviews);
  }
  if (fails > 0) return state("fail_objects", fails, rejected, openReviews);
  if (rejected > 0) return state("review_rejected", fails, rejected, openReviews);
  if (openReviews > 0) return state("reviews_open", fails, rejected, openReviews);
  return state("cleared");
}

/**
 * The code a stale active run fails with: a running run was interrupted (a platform limit ended it),
 * a queued run never started (its job was lost or could not be queued; ledger ruling P12).
 */
export function staleRunCode(status: Extract<RunStatus, "queued" | "running">): "run_interrupted" | "run_not_started" {
  return status === "running" ? "run_interrupted" : "run_not_started";
}

/**
 * The run as the gate and the panel must see it at `nowIso` (handoff 8.2 rule 2, ruling F2): a run
 * still `running` whose claim is older than STALE_RUN_MS never reported back (a platform time limit or
 * an out-of-memory abort, which cannot be caught) and counts as failed with `run_interrupted`; a run
 * still `queued` that old never started and counts as failed with `run_not_started` (ledger ruling
 * P12). So the gate stays closed and the panel offers a new start, and both agree with the store,
 * whose failStaleRun fails exactly these runs. Every other run is returned as it is. The stored run is
 * not changed here; the use cases mark it failed once (startRun, executeRun).
 */
export function effectiveRun(run: Run, nowIso: string): Run;
export function effectiveRun(run: Run | null, nowIso: string): Run | null;
export function effectiveRun(run: Run | null, nowIso: string): Run | null {
  if (!run || (run.status !== "running" && run.status !== "queued") || !runIsStale(run, nowIso)) return run;
  const code = staleRunCode(run.status);
  const text = RUN_ERROR_ACTIONS[code];
  return { ...run, status: "failed", errorCode: code, errorEn: text.en, errorDe: text.de };
}
