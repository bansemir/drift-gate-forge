// One object of a run, as the panel's object modal shows it (plan 2, Task 7; spec 5.3 item 4, 5.6
// item 1, 5.9): the stored result with its findings and evidence (the panel shows the code excerpts;
// the agent's views of Task 12 do not), the object's decisions in that run, its own history as far as
// the reader may browse it and the suggested reviewer from that, and whether the reader may decide it
// now. Read-only. No Forge import (test/app/layering.test.ts).
import { DOC_REFERENCES } from "../../engine";
import type { Finding, ObjType } from "../../engine";
import { checkDecide } from "../domain/decisions";
import type { DecideRefusal } from "../domain/decisions";
import { approvalNotCounted, effectiveRun } from "../domain/gate";
import type { Actor, Decision, IssueRef, ObjectResult } from "../domain/types";
import type { Deps, HistoryEntry } from "../ports";
import { gateRulesOf, projectBasisOf } from "./common";
import { listHistory, suggestedReviewer } from "./history";

/** One documentation reference of the engine's catalog (`DOC_REFERENCES`), as the panel links it. */
export interface DocLink { key: string; labelEn: string; labelDe: string; url: string }

export interface ObjectDetail {
  object: ObjectResult;
  /**
   * The documentation references the object's findings name (`anchors`), resolved in the engine's
   * catalog, each once, in the order of their first mention (plan 2, Task 10: the panel links them
   * without bundling the catalog). A key the catalog does not hold is left out.
   */
  docs: DocLink[];
  /** The object's decisions in this run, the latest last. */
  decisions: Decision[];
  /** The ids of those decisions that are approvals the gate does not count (independent approval is on and the person started the run; fix round of 2026-12, G2). */
  notCounted: string[];
  /**
   * listHistory without this run, newest first, each item marked demo or not: only the work items the
   * reader may browse (this one, and others checked as the user; security fix, plan 2, Task 7).
   */
  history: HistoryEntry[];
  /** The newest approver in `history` (so never one from a work item the reader may not browse), or null. */
  suggestedReviewer: string | null;
  /** checkDecide for the reader: a FAIL or PASS object, or one of a superseded run, carries its refusal. */
  decide: { ok: true } | { ok: false; reason: DecideRefusal };
}

/**
 * The detail of the object `objType` `objName` (names compare exactly) in the run `runId`, for `actor`
 * on `issue`. Null when the run does not exist or belongs to another work item (an id from another
 * issue opens nothing), when the run is not done as effectiveRun sees it (only a done run's rows are
 * shown: a run failed meanwhile may hold rows, ruling F23), and when the run holds no such object (the
 * wave-level acknowledgement key included: it is no object). A superseded run's object opens, with the
 * refusal `run_superseded`.
 */
export async function getObjectDetail(
  deps: Deps,
  actor: Actor,
  issue: IssueRef,
  runId: string,
  objType: ObjType,
  objName: string,
): Promise<ObjectDetail | null> {
  const stored = await deps.store.getRun(runId);
  if (!stored || stored.issueId !== issue.id) return null;
  const run = effectiveRun(stored, deps.clock.now());
  if (run.status !== "done") return null;
  const [object, decisions, latest, settings, history] = await Promise.all([
    deps.store.getObjectResult(run.id, objType, objName),
    deps.store.listDecisions(run.id),
    deps.store.latestRunForIssue(issue.id),
    deps.store.getSettings(issue.projectId),
    listHistory(deps, objType, objName, { excludeRunId: run.id, viewerIssueId: issue.id }),
  ]);
  if (!object) return null;
  // the run belongs to the work item, so the work item has a latest run; without one, fail closed (superseded)
  const check = checkDecide(actor, run, latest?.id ?? "", object, settings);
  const rules = gateRulesOf(settings, projectBasisOf(issue));
  const own = decisions.filter((d) => d.objType === object.objType && d.objName === object.objName);
  return {
    object,
    docs: docLinks(object.audit),
    decisions: own,
    notCounted: own.filter((d) => approvalNotCounted(run, d, rules)).map((d) => d.id),
    history,
    suggestedReviewer: suggestedReviewer(history),
    decide: check.ok ? { ok: true } : { ok: false, reason: check.reason },
  };
}

/** The catalog entries of every anchor the audit's findings name, each once, in the order of first mention. */
export function docLinks(audit: { findings: readonly Pick<Finding, "anchors">[] }): DocLink[] {
  const links: DocLink[] = [];
  const seen = new Set<string>();
  for (const f of audit.findings) {
    for (const key of f.anchors) {
      if (seen.has(key)) continue;
      seen.add(key);
      const ref = DOC_REFERENCES.get(key);
      if (ref) links.push({ key, labelEn: ref.label_en, labelDe: ref.label_de, url: ref.url });
    }
  }
  return links;
}
