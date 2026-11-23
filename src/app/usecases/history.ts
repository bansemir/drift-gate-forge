// An object's own history (plan 2, Task 7; spec 5.6 item 1): the earlier done runs, in any work item,
// that hold an object of the same type and name, with the object's verdict there and its latest
// decision there, newest first. Each item carries the run's demo flag and step, so that the demo is
// marked in the history as everywhere else (ruling F25, spec 5.9). The history spans work items and
// projects, so it keeps only the work items the reader may browse, checked as the user (security fix,
// plan 2, Task 7, with ruling F11's rule for the agent). The panel's object detail and the agent's
// object-history action (Task 12) read it here. No Forge import (test/app/layering.test.ts).
import type { ObjType } from "../../engine";
import type { Deps, HistoryEntry, IssueAccess } from "../ports";
import { errorFields } from "./common";

/** The most history items one call returns. */
export const HISTORY_LIMIT = 20;
/** The most distinct work items one call checks the reader's access to (ruling F11); the items of the others are left out. */
export const MAX_ACCESS_CHECKS = 10;

export interface HistoryOptions {
  /** The run to leave out (the run the object is shown in); none by default. */
  excludeRunId?: string | null;
  /**
   * The work item the reader is looking at, whose items are kept without a check: the resolver takes
   * it from the Forge context of the panel, which Jira shows only to a user who may browse it. None by
   * default: every work item is checked.
   */
  viewerIssueId?: string | null;
  /** At most this many items are read from the store; HISTORY_LIMIT by default. */
  limit?: number;
}

/**
 * The earlier acceptances of the object `objType` `objName` (names compare exactly) that the reader may
 * see: at most `limit` done runs of any work item, earlier runs of the same work item included, newest
 * first, of which only the items of work items the reader may browse are kept. The check is made as
 * the user through `deps.access`, by the stored issue id, for at most MAX_ACCESS_CHECKS distinct work
 * items, the newest first; the items of a work item that is not checked, that the reader may not
 * browse, or whose check fails (logged as `access_check_failed`), are left out (fail closed).
 */
export async function listHistory(
  deps: Pick<Deps, "store" | "access" | "log">,
  objType: ObjType,
  objName: string,
  options: HistoryOptions = {},
): Promise<HistoryEntry[]> {
  // the empty string is no run id (ids are 32 hex characters), so it excludes nothing
  const entries = await deps.store.objectHistory(objType, objName, options.excludeRunId ?? "", options.limit ?? HISTORY_LIMIT);
  const viewer = options.viewerIssueId ?? null;
  // per work item to check, its id; in the order of its newest item, at most MAX_ACCESS_CHECKS of them
  const toCheck: string[] = [];
  for (const e of entries) {
    if (e.issueId === viewer || toCheck.includes(e.issueId)) continue;
    if (toCheck.length === MAX_ACCESS_CHECKS) break;
    toCheck.push(e.issueId);
  }
  const checks = await Promise.all(toCheck.map(async (issueId) => [issueId, await mayBrowse(deps, issueId)] as const));
  const visible = new Set(checks.filter(([, ok]) => ok).map(([issueId]) => issueId));
  return entries.filter((e) => e.issueId === viewer || visible.has(e.issueId));
}

/**
 * Whether the reader may browse the work item: only an explicit ref with a non-empty string id grants
 * it (hardening of plan 2, Task 9: an answer such as undefined or `{}` denies). False when the check
 * throws, which is logged (ruling F18).
 */
async function mayBrowse(deps: { access: IssueAccess; log: Deps["log"] }, issueId: string): Promise<boolean> {
  try {
    const ref: unknown = await deps.access.browse(issueId);
    if (typeof ref !== "object" || ref === null) return false;
    const id: unknown = (ref as { id?: unknown }).id;
    return typeof id === "string" && id !== "";
  } catch (err) {
    deps.log.error("access_check_failed", { issueId, ...errorFields(err) });
    return false;
  }
}

/** The person who approved the object most recently in `history` (newest first, as listHistory gives it), or null. */
export function suggestedReviewer(history: readonly HistoryEntry[]): string | null {
  return history.find((e) => e.decision === "approved" && e.decidedBy !== null)?.decidedBy ?? null;
}
