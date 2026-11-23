// The workflow validator of the function type (plan 2, Task 11; the spike of Task 3 proved the type).
// It only translates arguments: the payload carries the work item's key (`issue.key`) and no id and no
// user or locale, so the key is resolved to the id and the project as the app (one request) and
// transitionCheck, the use case, decides (ruling F11). It never gets a user access check: there is no user context here, and
// makeForgeDeps' default denies every work item. English messages only (ruling F24). One log line per
// invocation: the key, the answer, why, and how long it took (ruling: no other payload content).
import { ForgeJiraGateway } from "../adapters/jiraGateway";
import { consoleLog } from "../adapters/system";
import { VALIDATOR_UNREADABLE_MESSAGE } from "../domain/messages";
import type { Deps } from "../ports";
import { errorFields } from "../usecases/common";
import { transitionCheck, type TransitionReason } from "../usecases/transition";
import { makeForgeDeps } from "./deps";

/** What the validator returns to Jira. */
export interface ValidatorResult { result: boolean; errorMessage?: string }

/** What the validator needs from outside, replaceable in the unit tests. */
export interface ValidatorEnv {
  deps: () => Deps;
  /** The id and the project of the work item with this key (throws when it cannot be read). */
  resolveIssue: (issueKey: string) => Promise<{ id: string; projectId: string | null }>;
  /** Milliseconds, monotonic, for the duration in the log line. */
  nowMs: () => number;
  log: (line: string) => void;
}

const forgeValidatorEnv = (): ValidatorEnv => ({
  deps: () => makeForgeDeps(),
  resolveIssue: (key) => new ForgeJiraGateway().issueForKey(key),
  nowMs: () => performance.now(),
  log: (line) => console.log(line),
});

/** The work item's key as the payload names it, or null (anything else is no key: fail closed). */
function keyOf(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const issue = (payload as { issue?: unknown }).issue;
  if (typeof issue !== "object" || issue === null) return null;
  const key = (issue as { key?: unknown }).key;
  return typeof key === "string" && key !== "" ? key : null;
}

/** A key in the log line only when it looks like one: the line must never carry anything else of the payload. */
const loggable = (key: string | null): string => (key !== null && /^[A-Za-z0-9_-]{1,64}$/.test(key) ? key : "none");

export async function runValidator(payload: unknown, env: ValidatorEnv = forgeValidatorEnv()): Promise<ValidatorResult> {
  const t0 = env.nowMs();
  const key = keyOf(payload);
  let result: ValidatorResult = { result: false, errorMessage: VALIDATOR_UNREADABLE_MESSAGE };
  let reason: TransitionReason | "error" = "error";
  try {
    const deps = env.deps();
    let issue: { id: string; projectId: string | null } | null = null;
    if (key !== null) {
      try {
        issue = await env.resolveIssue(key);
      } catch (err) {
        deps.log.error("transition_check_resolve_failed", { issueKey: loggable(key), ...errorFields(err) });
      }
    }
    const check = await transitionCheck(deps, issue?.id ?? null, loggable(key), issue?.projectId ?? null);
    reason = check.reason;
    result = check.result ? { result: true } : { result: false, errorMessage: check.errorMessage ?? VALIDATOR_UNREADABLE_MESSAGE };
  } catch (err) {
    // deps() or the logger failed: still fail closed, and say why
    consoleLog.error("transition_check_failed", { issueKey: loggable(key), ...errorFields(err) });
  }
  env.log(`drift-gate-validator issue=${loggable(key)} result=${result.result} reason=${reason} ms=${Math.round(env.nowMs() - t0)}`);
  return result;
}

export const validate = (payload: unknown): Promise<ValidatorResult> => runValidator(payload);
