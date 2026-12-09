// Helpers the use cases share (plan 2, Task 6): the current run and the gate of a work item as the
// store has it, its best-effort mirror on the issue property, the end of a stale run, and the fields
// an error is logged with. No Forge import (test/app/layering.test.ts).
import { computeGate, effectiveRun, staleRunCode } from "../domain/gate";
import type { GateRules } from "../domain/gate";
import { staleBefore } from "../domain/inputs";
import { RUN_ERROR_ACTIONS } from "../domain/messages";
import type { RunErrorCode } from "../domain/messages";
import type { AuditHeader, Decision, GateState, IssueRef, ObjectRow, Run, Settings } from "../domain/types";
import type { Clock, Deps, FailPatch, Store } from "../ports";

/** A string that is a bare token (letters, digits, `_ . : -`, at most 64 characters), else "": a value of this shape quotes no text. */
const token = (v: unknown): string => (typeof v === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(v) ? v : "");

/**
 * How an error is logged where its message may quote what the user sent (plan 3, Task 4, fix round 1:
 * the Task 4 review's Important 1): only its kind. `errorName` is the error's name (its class, such as
 * `Error`, `TypeError` or Forge's `NEEDS_AUTHENTICATION_ERR`; for a value that is no Error, its type),
 * `status` its HTTP status, `errorCode` its `code` or else its `errorCode` (Forge's ProxyRequestError);
 * each only when it is a bare token, else "". Never the message or the stack: the adapters copy up to
 * 300 characters of a product's error answer into the message, and the answer to a refused query
 * quotes the query, so the object's name would reach the log. The context's log lines use it; every
 * other line keeps errorFields.
 */
export function safeErrorFields(err: unknown): { errorName: string; status: string; errorCode: string } {
  const e = typeof err === "object" && err !== null ? (err as { name?: unknown; status?: unknown; code?: unknown; errorCode?: unknown }) : {};
  const status = typeof e.status === "number" && Number.isSafeInteger(e.status)
    ? String(e.status)
    : typeof e.status === "string" && /^[0-9]{1,3}$/.test(e.status) ? e.status : "";
  return {
    errorName: err instanceof Error ? token(e.name) || "Error" : typeof err,
    status,
    errorCode: token(e.code) || token(e.errorCode),
  };
}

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

/**
 * The work item's current run as the gate and the panel see it (readCurrentRun): the run, its rows
 * and decisions, the one gate computed over them, and the run's header when it was asked for.
 */
export interface CurrentRun { run: Run | null; rows: ObjectRow[]; decisions: Decision[]; gate: GateState; header: AuditHeader | null; rules: GateRules }

/**
 * The work item a reader asks about: its id, and its project when the reader knows it (from the Forge
 * context, the access check as the user, or the validator's key lookup). Without it, the project the
 * run was started in stands in (a queue consumer knows only the run).
 *
 * Two different cases lack a project id, and they are told apart by `projectUnknown` (fix round 2 of 2026-12):
 * - not given (the default: no `projectId`, `projectUnknown` absent): the caller simply has none, as a queue
 *   consumer or the record job; the run's project stands in, for every setting.
 * - asked and unknown (`projectUnknown: true`, no `projectId`): the caller asked Jira for the work item's
 *   project and the answer did not carry it (the workflow validator); the work item may have been moved, so
 *   independent approval counts as on, and the run's project stands in for the other settings.
 * A `projectId` that is present always wins.
 */
export interface IssueScope { id: string; projectId?: string | null; projectUnknown?: boolean }

/** Which project the settings of a gate come from: the work item's own, the run's (not given), or the run's with independent approval on (asked and unknown). */
export type ProjectBasis = "work_item" | "run" | "asked_unknown";

/** The basis of `issue`'s settings (see IssueScope). */
export function projectBasisOf(issue: Pick<IssueScope, "projectId" | "projectUnknown">): ProjectBasis {
  if (typeof issue.projectId === "string" && issue.projectId !== "") return "work_item";
  return issue.projectUnknown === true ? "asked_unknown" : "run";
}

/** The project whose settings apply to `issue`'s run `run`. */
export function settingsProjectOf(issue: Pick<IssueScope, "projectId" | "projectUnknown">, run: Pick<Run, "projectId">): string {
  return projectBasisOf(issue) === "work_item" ? (issue.projectId as string) : run.projectId;
}

/** What readCurrentRun reads: the store's reads it needs, and the clock. */
export type CurrentRunDeps = { store: Pick<Store, "latestRunForIssue" | "listObjectRows" | "listDecisions" | "getSettings" | "getRunHeader">; clock: Clock };

/**
 * The work item's latest run seen through effectiveRun at `nowIso` (a run that never reported back
 * counts as failed, ruling F2), with that run's object rows and decisions, and the gate over them
 * (computeGate). The rows and decisions are read only for a done run and are empty otherwise: the
 * gate of any other run does not depend on them, and the rows that a run failed meanwhile may still
 * hold are never shown (ruling F23). For a done run the project's settings are read too: "Allow demo
 * runs" (final fix wave, I1, ruling P23: while it is off, a demo run never clears the gate) and
 * "Independent approval" (fix round of 2026-12: while it is on, an approval by the person who started
 * the run does not count, whenever it was made): the work item's project when `issue` names it, else
 * the run's. The rules the gate was computed under are part of the answer (`rules`). `options.header` reads the done run's
 * header as well (the panel shows its statistics and warnings); it is never needed for the gate. The
 * one reader of the current run for gateForIssue (the validator, the mirror, decisions), the panel and
 * the agent's actions, so that all of them show the same gate.
 */
export async function readCurrentRun(
  deps: CurrentRunDeps,
  issue: IssueScope,
  nowIso: string = deps.clock.now(),
  options: { header?: boolean } = {},
): Promise<CurrentRun> {
  const run = effectiveRun(await deps.store.latestRunForIssue(issue.id), nowIso);
  if (!run || run.status !== "done") return { run, rows: [], decisions: [], gate: computeGate(run, [], [], ALL_ALLOWED), header: null, rules: ALL_ALLOWED };
  const basis = projectBasisOf(issue);
  const projectId = settingsProjectOf(issue, run);
  const [rows, decisions, settings, header] = await Promise.all([
    deps.store.listObjectRows(run.id), deps.store.listDecisions(run.id),
    deps.store.getSettings(projectId),
    options.header === true ? deps.store.getRunHeader(run.id) : null,
  ]);
  const rules = gateRulesOf(settings, basis);
  const gate = computeGate(run, rows, decisions, rules);
  return { run, rows, decisions, gate, header, rules };
}

/**
 * The gate rules under a project's settings, the one place that makes them (readCurrentRun, the object
 * dialog and the record job use it, so that the mirror, the validator, the panel and the record cannot
 * differ). `basis` says whose settings these are: "work_item" and "run" apply them as they are;
 * "asked_unknown" (the validator asked for the project and Jira did not answer) counts independent
 * approval as on whatever the settings of the run's project say.
 */
export function gateRulesOf(settings: Pick<Settings, "allowDemoRuns" | "independentApproval">, basis: ProjectBasis): GateRules {
  return { demoRunsAllowed: settings.allowDemoRuns === true, independentApproval: basis === "asked_unknown" || settings.independentApproval !== false };
}

/** The rules of a gate that does not depend on the settings (no run, or a run that is not done); independent approval is on, as the default. */
const ALL_ALLOWED: GateRules = { demoRunsAllowed: true, independentApproval: true };

/**
 * The gate of the work item as the store has it at the clock's time: readCurrentRun's. Plan 2, Task
 * 7's gateForIssue (decide.ts re-exports it).
 */
export async function gateForIssue(deps: CurrentRunDeps, issue: IssueScope): Promise<GateState> {
  return (await readCurrentRun(deps, issue)).gate;
}

/**
 * Writes the work item's gate to its mirror, the issue property (ruling F3), with the current run's
 * marks (demo data, identical archives; final fix wave, I1 (b)). Best effort: the store is the truth
 * and the workflow validator reads only the store, so a failure is logged and changes nothing else;
 * this function never throws. The gate is read from the store at this moment, not passed in, so that
 * every writer mirrors the work item's current state rather than its own view of one run (a run that
 * was superseded meanwhile is not mirrored over its successor).
 */
export async function mirrorIssueGate(deps: Deps, issue: Pick<IssueRef, "id" | "key"> & Pick<IssueScope, "projectId">, runId: string): Promise<void> {
  try {
    const { run, gate } = await readCurrentRun(deps, issue);
    await deps.jira.mirrorGate(issue.id, gate, { isDemo: run?.isDemo === true, identicalInputs: run?.status === "done" && run.identicalInputs });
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
