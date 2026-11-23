// An object's own history (plan 2, Task 7; spec 5.6 item 1): the earlier done runs, in any work item,
// that hold an object of the same type and name, with the object's verdict there and its latest
// decision there, newest first. Each item carries the run's demo flag and step, so that the demo is
// marked in the history as everywhere else (ruling F25, spec 5.9). The history spans work items and
// projects, so it keeps only the work items the reader may browse, checked as the user (security fix,
// plan 2, Task 7, with ruling F11's rule for the agent). The panel's object detail reads it through
// listHistory, the agent's object-history action (Task 12) through visibleHistory, and the agent's
// issue-scoped actions check the work item through browseAsUser, the same check. No Forge import
// (test/app/layering.test.ts).
import type { ObjType } from "../../engine";
import type { IssueRef } from "../domain/types";
import type { HistoryEntry, IssueAccess, Logger, Store } from "../ports";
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
  deps: { store: Pick<Store, "objectHistory">; access: IssueAccess; log: Logger },
  objType: ObjType,
  objName: string,
  options: HistoryOptions = {},
): Promise<HistoryEntry[]> {
  // the empty string is no run id (ids are 32 hex characters), so it excludes nothing
  const entries = await deps.store.objectHistory(objType, objName, options.excludeRunId ?? "", options.limit ?? HISTORY_LIMIT);
  return visibleHistory(deps, entries, options.viewerIssueId ?? null);
}

/**
 * The items of `entries` (newest first) that the reader may see: the items of the viewed work item
 * (`viewerIssueId`, kept without a check; null for none) and of the work items the reader may browse,
 * checked as the user through `deps.access` by the stored issue id, at most MAX_ACCESS_CHECKS distinct
 * work items in the order of their newest item, the checks at once. The items of a work item that is
 * not checked, that the reader may not browse, or whose check fails (logged as `access_check_failed`)
 * are left out (fail closed). A denied work item still uses its check, so one call makes at most ten
 * requests. listHistory's filter, and the agent's object-history action's over the items of several
 * object types at once (plan 2, Task 12: one budget of ten for all of them; ruling F11).
 */
export async function visibleHistory<E extends Pick<HistoryEntry, "issueId">>(
  deps: { access: IssueAccess; log: Logger },
  entries: readonly E[],
  viewerIssueId: string | null,
): Promise<E[]> {
  // per work item to check, its id; in the order of its newest item, at most MAX_ACCESS_CHECKS of them
  const toCheck: string[] = [];
  for (const e of entries) {
    if (e.issueId === viewerIssueId || toCheck.includes(e.issueId)) continue;
    if (toCheck.length === MAX_ACCESS_CHECKS) break;
    toCheck.push(e.issueId);
  }
  const checks = await Promise.all(toCheck.map(async (issueId) => [issueId, (await browseAsUser(deps, issueId, { issueId })) !== null] as const));
  const visible = new Set(checks.filter(([, ok]) => ok).map(([issueId]) => issueId));
  return entries.filter((e) => e.issueId === viewerIssueId || visible.has(e.issueId));
}

/**
 * The work item `issueIdOrKey` as the reader may browse it, or null. Only an explicit ref with a
 * non-empty string id grants it (hardening of plan 2, Task 9: an answer such as undefined or `{}`
 * denies); a ref's key or project id that is not a string reads as "". Null when the check throws,
 * which is logged as `access_check_failed` with `logFields` (the issue id or key) and the error's
 * name, message and stack (ruling F18). The history's check and the agent's (plan 2, Task 12).
 */
export async function browseAsUser(
  deps: { access: IssueAccess; log: Logger },
  issueIdOrKey: string,
  logFields: Readonly<Record<string, string>>,
): Promise<IssueRef | null> {
  try {
    const ref: unknown = await deps.access.browse(issueIdOrKey);
    if (typeof ref !== "object" || ref === null) return null;
    const { id, key, projectId } = ref as { id?: unknown; key?: unknown; projectId?: unknown };
    if (typeof id !== "string" || id === "") return null;
    return { id, key: typeof key === "string" ? key : "", projectId: typeof projectId === "string" ? projectId : "" };
  } catch (err) {
    deps.log.error("access_check_failed", { ...logFields, ...errorFields(err) });
    return null;
  }
}

/**
 * The person who approved the object most recently in `history` (newest first, as listHistory gives
 * it), or null. A demo run's approval and a self-approval suggest nobody (final fix wave, M3): the demo
 * names objects that real packages may share, and whoever tried it would become the reviewer of a real
 * object; a self-approval is no review.
 */
export function suggestedReviewer(history: readonly HistoryEntry[]): string | null {
  return history.find((e) => !e.isDemo && !e.selfApproval && e.decision === "approved" && e.decidedBy !== null)?.decidedBy ?? null;
}
