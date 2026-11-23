// Helpers the use cases share (plan 2, Task 6): the current run and the gate of a work item as the
// store has it, its best-effort mirror on the issue property, the end of a stale run, and the fields
// an error is logged with. No Forge import (test/app/layering.test.ts).
import { computeGate, effectiveRun, staleRunCode } from "../domain/gate";
import { staleBefore } from "../domain/inputs";
import { RUN_ERROR_ACTIONS } from "../domain/messages";
import type { RunErrorCode } from "../domain/messages";
import type { Decision, GateState, IssueRef, ObjectRow, Run } from "../domain/types";
import type { Clock, Deps, FailPatch, Store } from "../ports";

/** How an error is logged (ruling F18): its name, message and stack, never anything else it carries. */
export function errorFields(err: unknown): { errorName: string; errorMessage: string; errorStack: string } {
  if (err instanceof Error) return { errorName: err.name, errorMessage: err.message, errorStack: err.stack ?? "" };
  let message: string;
  try {
    message = String(err);
  } catch {
    message = "(a value that cannot be printed)";
  }
  return { errorName: typeof err, errorMessage: message, errorStack: "" };
}

/** The work item's current run as the gate and the panel see it (readCurrentRun). */
export interface CurrentRun { run: Run | null; rows: ObjectRow[]; decisions: Decision[] }

/**
 * The work item's latest run seen through effectiveRun at `nowIso` (a run that never reported back
 * counts as failed, ruling F2), with that run's object rows and decisions. They are read only for a
 * done run and are empty otherwise: the gate of any other run does not depend on them, and the rows
 * that a run failed meanwhile may still hold are never shown (ruling F23). The one reader of the
 * current run for gateForIssue, the panel (plan 2, Task 7) and the agent's actions (Task 12), so that
 * all of them show the same gate; it needs the store's three reads and the clock only.
 */
export async function readCurrentRun(
  deps: { store: Pick<Store, "latestRunForIssue" | "listObjectRows" | "listDecisions">; clock: Clock },
  issueId: string,
  nowIso: string = deps.clock.now(),
): Promise<CurrentRun> {
  const run = effectiveRun(await deps.store.latestRunForIssue(issueId), nowIso);
  if (!run || run.status !== "done") return { run, rows: [], decisions: [] };
  const [rows, decisions] = await Promise.all([deps.store.listObjectRows(run.id), deps.store.listDecisions(run.id)]);
  return { run, rows, decisions };
}

/**
 * The gate of the work item as the store has it at the clock's time: computeGate over readCurrentRun.
 * Plan 2, Task 7's gateForIssue (decide.ts re-exports it).
 */
export async function gateForIssue(deps: Deps, issueId: string): Promise<GateState> {
  const { run, rows, decisions } = await readCurrentRun(deps, issueId);
  return computeGate(run, rows, decisions);
}

/**
 * Writes the work item's gate to its mirror, the issue property (ruling F3). Best effort: the store is
 * the truth and the workflow validator reads only the store, so a failure is logged and changes
 * nothing else; this function never throws. The gate is read from the store at this moment, not
 * passed in, so that every writer mirrors the work item's current state rather than its own view of
 * one run (a run that was superseded meanwhile is not mirrored over its successor).
 */
export async function mirrorIssueGate(deps: Deps, issue: Pick<IssueRef, "id" | "key">, runId: string): Promise<void> {
  try {
    await deps.jira.mirrorGate(issue.id, await gateForIssue(deps, issue.id));
  } catch (err) {
    deps.log.error("mirror_failed", { issueId: issue.id, issueKey: issue.key, runId, ...errorFields(err) });
  }
}

/** The patch that fails a run with `code` and its texts (domain/messages.ts RUN_ERROR_ACTIONS). */
export function failPatch(code: RunErrorCode, finishedAt: string): FailPatch {
  const text = RUN_ERROR_ACTIONS[code];
  return { finishedAt, errorCode: code, errorEn: text.en, errorDe: text.de };
}

/**
 * Fails `run` if the store still holds it queued or running and stale at `nowIso` (ruling F2, ledger
 * rulings P11 and P12): one guarded statement, true when this call failed it. The code follows the
 * status read: a running run was interrupted, a queued one never started. A run that was claimed,
 * finished or failed since it was read is not touched (the store's guard compares the stored row).
 */
export async function failIfStale(deps: Deps, run: Run, nowIso: string): Promise<boolean> {
  if (run.status !== "queued" && run.status !== "running") return false;
  return deps.store.failStaleRun(run.id, staleBefore(nowIso), failPatch(staleRunCode(run.status), nowIso));
}
