// An object's own history (plan 2, Task 7; spec 5.6 item 1): the earlier done runs, in any work item,
// that hold an object of the same type and name, with the object's verdict there and its latest
// decision there, newest first. Each item carries the run's demo flag and step, so that the demo is
// marked in the history as everywhere else (ruling F25, spec 5.9). The panel's object detail and the
// agent's object-history action (Task 12) read it here. No Forge import (test/app/layering.test.ts).
import type { ObjType } from "../../engine";
import type { Deps, HistoryEntry } from "../ports";

/** The most history items one call returns. */
export const HISTORY_LIMIT = 20;

/**
 * At most `limit` earlier acceptances of the object `objType` `objName` (names compare exactly), done
 * runs of any work item, earlier runs of the same work item included, newest first. `excludeRunId` is
 * left out (the run the object is shown in); null leaves out nothing.
 */
export async function listHistory(
  deps: Pick<Deps, "store">,
  objType: ObjType,
  objName: string,
  excludeRunId: string | null,
  limit: number = HISTORY_LIMIT,
): Promise<HistoryEntry[]> {
  // the empty string is no run id (ids are 32 hex characters), so it excludes nothing
  return deps.store.objectHistory(objType, objName, excludeRunId ?? "", limit);
}

/** The person who approved the object most recently in `history` (newest first, as listHistory gives it), or null. */
export function suggestedReviewer(history: readonly HistoryEntry[]): string | null {
  return history.find((e) => e.decision === "approved" && e.decidedBy !== null)?.decidedBy ?? null;
}
