// The acceptance record (plan 2, Task 13; spec 5.7, its A fallback): a Markdown file attached to the
// work item. requestRecord is the panel's button (the `exportRecord` resolver): it checks the reader
// and the run in the backend and enqueues one record job (ruling F10). exportRecord is that job, run
// by the queue consumer as the app: it reads the run and every object result one by one, builds the
// record (domain/record.ts, ruling F9) and attaches it. A record is a snapshot of the run, its
// decisions and the people who made them at the moment it is written; asking again attaches a new
// file. A redelivered job attaches nothing (ruling F23). No Forge import (test/app/layering.test.ts).
import type { Language } from "../../engine";
import { effectiveRun } from "../domain/gate";
import { buildRecordMarkdown, checkRecord, recordFilename } from "../domain/record";
import type { RecordRefusal } from "../domain/record";
import type { Actor, IssueRef, ObjectResult } from "../domain/types";
import type { Deps } from "../ports";
import { errorFields } from "./common";

export { buildRecordMarkdown, recordFilename } from "../domain/record";

export type RecordRequestResult = { ok: true } | { ok: false; reason: RecordRefusal | "unknown_run" };

/**
 * Asks for the record of the run `runId` of `issue` (ruling F10). Refused as `unknown_run` when the run
 * does not exist or belongs to another work item (the work item is the Forge context's, never the
 * payload's), then as the domain's checkRecord decides on the run as effectiveRun sees it: the reader
 * must be allowed to edit the work item, the run must be its current run, and done. Otherwise one
 * record job is enqueued with a new job id from `deps.ids` and `lang`, the reader's language. Throws
 * when the store cannot be read or the job cannot be queued.
 */
export async function requestRecord(deps: Deps, actor: Actor, issue: IssueRef, runId: string, lang: Language): Promise<RecordRequestResult> {
  if (!actor.canEdit) return { ok: false, reason: "not_permitted" };
  const stored = await deps.store.getRun(runId);
  if (!stored || stored.issueId !== issue.id) return { ok: false, reason: "unknown_run" };
  const latest = await deps.store.latestRunForIssue(issue.id);
  const check = checkRecord(actor, effectiveRun(stored, deps.clock.now()), latest?.id ?? "");
  if (!check.ok) return check;
  await deps.queue.enqueueRecord(stored.id, lang === "de" ? "de" : "en", deps.ids.next());
  return { ok: true };
}

/** `attached`: this call attached the record; `skipped`: it attached nothing (no such run, or a redelivered job); `failed`: see the log. */
export type RecordResult = "attached" | "skipped" | "failed";

/**
 * The record job (the consumer's `record` event). Reads the run (through effectiveRun) and its header,
 * its object rows and then every object result one by one, its decisions, for a demo run the run's
 * project's settings (the gate's rules, final fix wave I1: the consumer knows no other project), and
 * the work item's latest run (final fix wave, M4: a newer run started since the request makes the
 * record say that its gate status is not the work item's); builds the record in `lang`;
 * claims `jobId` for the run (Store.claimRecordJob, ruling F23: a redelivered event finds its own job
 * id and attaches nothing); attaches the record to the run's work item as recordFilename(run id), as
 * the app; and stores the new attachment's id as the run's record. Without `jobId` the job is a new
 * one (an id from `deps.ids`).
 *
 * The claim comes after the reads, so that a read that fails throws before anything is claimed and the
 * platform's redelivery tries again. Once claimed, a redelivery is skipped, so a failure of the upload
 * or of storing the attachment id is logged (ruling F18) and answered `failed`, never thrown: the
 * person asks for the record again (the panel says so when the link does not come).
 */
export async function exportRecord(deps: Deps, runId: string, lang: Language, jobId: string = deps.ids.next()): Promise<RecordResult> {
  const stored = await deps.store.getRun(runId);
  if (!stored) {
    deps.log.error("record_unknown_run", { runId });
    return "skipped";
  }
  const run = { ...effectiveRun(stored, deps.clock.now()), auditHeader: await deps.store.getRunHeader(stored.id) };
  const rows = await deps.store.listObjectRows(run.id);
  const objects: ObjectResult[] = [];
  for (const r of rows) {
    const o = await deps.store.getObjectResult(run.id, r.objType, r.objName);
    // a listed row without its result is a store defect: no record may leave an object out
    if (!o) throw new Error(`the run ${run.id} lists an object whose result cannot be read`);
    objects.push(o);
  }
  const decisions = await deps.store.listDecisions(run.id);
  const demoRunsAllowed = !run.isDemo || (await deps.store.getSettings(run.projectId)).allowDemoRuns === true;
  const latest = await deps.store.latestRunForIssue(run.issueId);
  const superseded = latest !== null && latest.id !== run.id;
  const text = buildRecordMarkdown(run, objects, decisions, lang, { rules: { demoRunsAllowed }, writtenAt: deps.clock.now(), superseded });
  if (!(await deps.store.claimRecordJob(run.id, jobId))) return "skipped";
  let attachmentId: string;
  try {
    attachmentId = await deps.jira.attachText(run.issueId, recordFilename(run.id), text);
  } catch (err) {
    deps.log.error("record_attach_failed", { runId: run.id, issueKey: run.issueKey, jobId, ...errorFields(err) });
    return "failed";
  }
  try {
    await deps.store.setRunRecord(run.id, { recordAttachmentId: attachmentId });
  } catch (err) {
    // the file is on the work item, but the panel does not link it
    deps.log.error("record_link_failed", { runId: run.id, issueKey: run.issueKey, jobId, attachmentId, ...errorFields(err) });
    return "failed";
  }
  return "attached";
}
