// The workflow validator's decision (plan 2, Task 11; ruling F11): may the transition happen? Only
// when the store's gate of the work item is cleared. The decision lives here so that it is unit-tested;
// src/app/forge/validator.ts only translates the validator's arguments into an issue id and calls this.
// Fail closed: no issue id, a store that throws, anything unexpected blocks the transition with a clear
// message, and the cause is logged (ruling F18). The validator reads the store, never the issue
// property aiGate, which is only a mirror (ruling F3). No Forge import (test/app/layering.test.ts).
import type { GateReason } from "../domain/types";
import { validatorMessage, VALIDATOR_NO_ISSUE_MESSAGE, VALIDATOR_UNREADABLE_MESSAGE } from "../domain/messages";
import type { Deps } from "../ports";
import { countUncountedApprovals } from "../domain/gate";
import { errorFields, readCurrentRun } from "./common";

/** Why the answer is what it is: the gate's reason, or one of the two ways the gate could not be read. */
export type TransitionReason = GateReason | "no_issue" | "unreadable";

/** What the validator returns to Jira (`result`, `errorMessage`) and, for the log line, why. */
export interface TransitionCheck { result: boolean; errorMessage?: string; reason: TransitionReason }

/** Logging must never change the answer: a failing logger is ignored. */
function logSafely(deps: Deps, event: string, fields: Record<string, string>): void {
  try {
    deps.log.error(event, fields);
  } catch {
    // nothing else to do: the answer is already fail closed
  }
}

/**
 * The answer for the work item `issueId` (null when the caller could not name one): allowed only for a
 * cleared gate. `issueKey` is for the log only. `projectId` is the work item's project now, when the
 * caller knows it (the validator reads it with the key): its "Allow demo runs" decides for a demo run
 * (final fix wave, I1), so that moving a work item out of a project does not take a demo run's
 * clearance into one that switched demo runs off; without it (Jira's answer carried none, or the caller gave none: this is the validator's path, which always asks), the run's project decides the other settings and independent approval counts as on.
 */
export async function transitionCheck(deps: Deps, issueId: string | null, issueKey = "", projectId: string | null = null): Promise<TransitionCheck> {
  if (issueId === null || issueId === "") {
    logSafely(deps, "transition_check_no_issue", { issueKey });
    return { result: false, errorMessage: VALIDATOR_NO_ISSUE_MESSAGE, reason: "no_issue" };
  }
  try {
    const { gate, run, rows, decisions, rules } = await readCurrentRun(deps, projectId !== null && projectId !== "" ? { id: issueId, projectId } : { id: issueId, projectUnknown: true });
    const message = validatorMessage(gate, run === null ? 0 : countUncountedApprovals(run, rows, decisions, rules));
    return message === null ? { result: true, reason: gate.reason } : { result: false, errorMessage: message, reason: gate.reason };
  } catch (err) {
    logSafely(deps, "transition_check_failed", { issueId, issueKey, ...errorFields(err) });
    return { result: false, errorMessage: VALIDATOR_UNREADABLE_MESSAGE, reason: "unreadable" };
  }
}
