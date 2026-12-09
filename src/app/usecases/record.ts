// The acceptance record (plan 2, Task 13; spec 5.7, its A fallback): a Markdown file attached to the
// work item. requestRecord is the panel's button (the `exportRecord` resolver): it checks the reader
// and the run in the backend and enqueues one record job (ruling F10). exportRecord is that job, run
// by the queue consumer as the app: it reads the run and every object result one by one, builds the
// record (domain/record.ts, ruling F9) and attaches it. A record is a snapshot of the run, its
// decisions and the people who made them at the moment it is written; asking again attaches a new
// file. A redelivered job attaches nothing (ruling F23). No Forge import (test/app/layering.test.ts).
//
// Plan 3, Task 3 (spec 5.7; preflight rulings F4, F9, F10): the Markdown file is always attached. In
// addition, when Confluence is connected and the work item's project has a space, the record job writes
// the record as a Confluence page there, as the app (domain/recordPage.ts), and links the work item to
// it. One page per run: the first record creates it, every later record of the run writes a new version
// of it, whose history is the audit trail. The Confluence part never fails the job: what it did is the
// run's `recordNotice` (domain/types.ts RecordPageNotice), which the panel shows with the record. The
// project whose settings apply (the demo rule of ruling P23, the space) is the work item's, as the
// request's context named it, carried in the job (ruling F10; the run's own project for a job queued
// before the job carried one).
//
// Plan 3, Task 7 (ruling P3-9, which amends F22's order: reserve first): every record is a version of
// the run's record chain (domain/recordChain.ts). After the claim the job reads the run's versions and,
// once, its decisions; numbers the record (the greatest stored version plus 1); computes the digests over
// that decision snapshot; and reserves the version (appendRecordVersion). A number taken meanwhile
// (false), or a reservation that fails, is read again and reserved once more with the next number; when
// that fails too, nothing is written: `record_version_conflict` is logged and the run's notice
// `record_conflict` asks the person to ask again. Only a reserved version is rendered, from the same
// snapshot, and written (the attachment, and the page when one is due). So no copy ever shows a number
// whose row holds another digest. A reserved version whose writes all failed stays without a copy (the
// table is append-only) and is logged as `record_version_unwritten`; a failed page beside a written
// attachment leaves the version standing, because a copy exists.
import type { Language } from "../../engine";
import { effectiveRun } from "../domain/gate";
import { buildRecordMarkdown, checkRecord, recordFilename } from "../domain/record";
import type { RecordOptions, RecordRefusal } from "../domain/record";
import { nextRecordVersion } from "../domain/recordChain";
import { buildRecordPage } from "../domain/recordPage";
import type { Actor, Decision, IssueRef, ObjectResult, RecordPageNotice, RecordVersion, Run } from "../domain/types";
import type { Deps, PageRef } from "../ports";
import { errorFields, gateRulesOf, projectBasisOf, safeErrorFields, settingsProjectOf } from "./common";

export { buildRecordMarkdown, recordFilename } from "../domain/record";

export type RecordRequestResult = { ok: true } | { ok: false; reason: RecordRefusal | "unknown_run" };

/**
 * Asks for the record of the run `runId` of `issue` (ruling F10). Refused as `unknown_run` when the run
 * does not exist or belongs to another work item (the work item is the Forge context's, never the
 * payload's), then as the domain's checkRecord decides on the run as effectiveRun sees it: the reader
 * must be allowed to edit the work item, the run must be its current run, and done. Otherwise one
 * record job is enqueued with a new job id from `deps.ids`, `lang`, the reader's language, and the
 * work item's project as the context names it (plan 3, Task 3, ruling F10: the record applies that
 * project's settings, also after the work item moved). Throws when the store cannot be read or the job
 * cannot be queued.
 */
export async function requestRecord(deps: Deps, actor: Actor, issue: IssueRef, runId: string, lang: Language): Promise<RecordRequestResult> {
  if (!actor.canEdit) return { ok: false, reason: "not_permitted" };
  const stored = await deps.store.getRun(runId);
  if (!stored || stored.issueId !== issue.id) return { ok: false, reason: "unknown_run" };
  const latest = await deps.store.latestRunForIssue(issue.id);
  const check = checkRecord(actor, effectiveRun(stored, deps.clock.now()), latest?.id ?? "");
  if (!check.ok) return check;
  await deps.queue.enqueueRecord(stored.id, lang === "de" ? "de" : "en", deps.ids.next(), issue.projectId);
  return { ok: true };
}

/** `attached`: this call attached the record; `skipped`: it attached nothing (no such run, or a redelivered job); `failed`: see the log. */
export type RecordResult = "attached" | "skipped" | "failed";

/** The remote link's global id of the run's record page: one link per run, which every later write updates (plan 3, Task 3). */
export const recordLinkId = (runId: string): string => `drift-gate-record-${runId}`;

/**
 * The record job (the consumer's `record` event). Reads the run (through effectiveRun) and its header,
 * its object rows and then every object result one by one, the settings of `projectId`
 * (the work item's project from the request, ruling F10; the run's project when the job names none):
 * its "Allow demo runs" is the gate's rule (final fix wave I1, ruling P23) and its space is where the
 * page goes; and the work item's latest run (final fix wave, M4: a newer run started since the request
 * makes the record say that its gate status is not the work item's). Claims `jobId` for the run (Store.claimRecordJob, ruling F23: a redelivered event finds its own job
 * id and attaches nothing); then reserves the record's version over one read of the decisions (Task 7,
 * ruling P3-9: the file's header says how); builds the record in `lang` from that snapshot, with its
 * number, digest and previous digest in "Record data"; attaches it to the run's work item as
 * recordFilename(run id), as the app; and stores the new attachment's id as the run's record. Without
 * `jobId` the job is a new one (an id from `deps.ids`).
 *
 * Then the Confluence page (plan 3, Task 3; ruling F9), when Confluence is connected and the project
 * has a space: the attachment's id is stored with the notice `page_pending` (the panel waits for the
 * page), then writeRecordPage writes the page and the work item's link to it, and the page's id, its
 * link and the notice are stored. Otherwise the attachment's id is stored with the notice "", which
 * clears an earlier record's notice.
 *
 * The claim comes after the reads, so that a read that fails throws before anything is claimed and the
 * platform's redelivery tries again. Once claimed, a redelivery is skipped, so a failure of the upload
 * or of storing the attachment id is logged (ruling F18) and answered `failed`, never thrown: the
 * person asks for the record again (the panel says so when the link does not come). The Confluence part
 * never throws either: its failures are logged and become the notice; only a store that cannot take the
 * page's id answers `failed` (logged as `record_page_link_failed`; the page is in Confluence then).
 *
 * A version that cannot be reserved answers `failed` with the notice `record_conflict` and writes
 * nothing (logged as `record_version_conflict`); a reserved version whose attachment fails is logged as
 * `record_version_unwritten` too. Nothing after the claim throws.
 */
export async function exportRecord(
  deps: Deps, runId: string, lang: Language, jobId: string = deps.ids.next(), projectId: string | null = null,
): Promise<RecordResult> {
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
  // the same settings and rules as the gate's (gateRulesOf): the project the caller has, else the run's ("not given")
  const scope = { projectId };
  const settings = await deps.store.getSettings(settingsProjectOf(scope, run));
  const rules = gateRulesOf(settings, projectBasisOf(scope));
  const demoRunsAllowed = !run.isDemo || rules.demoRunsAllowed;
  const latest = await deps.store.latestRunForIssue(run.issueId);
  const superseded = latest !== null && latest.id !== run.id;
  // the page goes to the project's space, and only while Confluence is connected (the Jira-only app writes the Markdown file alone)
  const spaceId = settings.confluenceSpaceId !== null && settings.confluenceSpaceId !== "" && deps.confluence.connected() ? settings.confluenceSpaceId : null;
  if (!(await deps.store.claimRecordJob(run.id, jobId))) return "skipped";
  const at = { runId: run.id, issueKey: run.issueKey, jobId };

  // ruling P3-9: reserve the record's version, over one snapshot of the decisions, before anything is written
  const reserved = await reserveVersion(deps, run.id);
  if (!reserved.ok) {
    const why = reserved.error === null ? { reason: "version_taken" } : { reason: "reservation_failed", ...safeErrorFields(reserved.error) };
    deps.log.error("record_version_conflict", { ...at, version: reserved.version === null ? "" : String(reserved.version), ...why });
    try {
      await deps.store.setRunRecord(run.id, { recordNotice: "record_conflict" });
    } catch (err) {
      deps.log.error("record_notice_failed", { ...at, ...safeErrorFields(err) });
    }
    return "failed";
  }
  const { decisions, version } = reserved;
  const job: RecordJob = { run, objects, decisions, lang, rules: { demoRunsAllowed, independentApproval: rules.independentApproval }, superseded, spaceId, jobId };
  const written = await writeRecord(deps, job, version);
  // the version is reserved and stays (append-only): without any copy, say so
  if (!written.attached) deps.log.error("record_version_unwritten", { ...at, version: String(version.version) });
  return written.result;
}

/** A reserved version and the decision snapshot its digest covers, or why none could be reserved (the number last tried, or null). */
type Reservation =
  | { ok: true; decisions: Decision[]; version: RecordVersion }
  | { ok: false; version: number | null; error: unknown };

/**
 * Reserves the run's next record version (ruling P3-9): reads the versions and, once, the decisions,
 * numbers the version (nextRecordVersion: the greatest stored number plus 1, linked to its digest) and
 * appends it. When the append answers false (the number is taken) or fails, the versions are read again
 * and the next version, over the same snapshot, is appended once more. A failed append whose row is there
 * afterwards, exactly as sent (its time included), was applied (a request lost in transport): it is this
 * export's, whichever read finds it (fix round 1, the review's I1: when tryReserve's own read-back fails,
 * the read here applies the same check, so that an applied row is adopted and written, never left behind
 * for the next number). When no read succeeds the job ends as a conflict whose log line names the number
 * last tried, the only number this export can have stored without a copy. Never throws.
 */
async function reserveVersion(deps: Deps, runId: string): Promise<Reservation> {
  let tried: number | null = null;
  try {
    let versions = await deps.store.listRecordVersions(runId);
    const decisions = await deps.store.listDecisions(runId);
    let error: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const version = nextRecordVersion(runId, versions, decisions, deps.clock.now());
      tried = version.version;
      const result = await tryReserve(deps, version);
      if (result.ok) return { ok: true, decisions, version };
      error = result.error;
      // tryReserve could not read back: read here, with the same ownership check (a throw ends the job as a conflict naming `tried`)
      const read = result.versions ?? (await deps.store.listRecordVersions(runId));
      if (result.versions === null && result.thrown && read.some(sameAs(version))) return { ok: true, decisions, version };
      if (attempt === 2) break;
      versions = read;
    }
    return { ok: false, version: tried, error };
  } catch (err) {
    return { ok: false, version: tried, error: err };
  }
}

/** Whether a stored row is `v` exactly as this export sent it, its time included. */
const sameAs = (v: RecordVersion) => (x: RecordVersion): boolean =>
  x.runId === v.runId && x.version === v.version && x.digest === v.digest && x.prevDigest === v.prevDigest && x.createdAt === v.createdAt;

/**
 * One reservation of `v`: ok when this call stored it, or when it failed and the row is there exactly as
 * sent; else the versions read back (null when they could not be read), whether the append threw (only
 * a thrown append can have been applied: a false is another export's row, whatever it holds) and the
 * error (the append's, else the read-back's; null when the append answered false and the read worked).
 */
async function tryReserve(
  deps: Deps, v: RecordVersion,
): Promise<{ ok: true } | { ok: false; versions: RecordVersion[] | null; thrown: boolean; error: unknown }> {
  let error: unknown = null;
  let thrown = false;
  try {
    if (await deps.store.appendRecordVersion(v)) return { ok: true };
  } catch (err) {
    error = err;
    thrown = true;
  }
  let versions: RecordVersion[];
  try {
    versions = await deps.store.listRecordVersions(v.runId);
  } catch (err) {
    return { ok: false, versions: null, thrown, error: error ?? err };
  }
  if (thrown && versions.some(sameAs(v))) return { ok: true };
  return { ok: false, versions, thrown, error };
}

/** What the record job writes: the run as read (its stored page id included), what the record shows, the gate's rules, and where. */
interface RecordJob {
  run: Run; objects: readonly ObjectResult[]; decisions: readonly Decision[]; lang: Language;
  rules: RecordOptions["rules"]; superseded: boolean; spaceId: string | null; jobId: string;
}

/** What a write of the record did: the job's answer, and whether the Markdown file was attached (a copy of the version exists). */
interface Written { result: RecordResult; attached: boolean }

/** The options of the record of `job` as `version`: its number, digest and previous digest, and `version.createdAt` as the time written. */
function recordOptions(job: RecordJob, version: RecordVersion): RecordOptions {
  return {
    rules: job.rules, writtenAt: version.createdAt, superseded: job.superseded,
    chain: { version: version.version, digest: version.digest, prevDigest: version.prevDigest },
  };
}

/**
 * Writes the record of `job` as the reserved `version`, from the decision snapshot its digest covers
 * (ruling P3-9): renders the Markdown record, attaches it and stores its id, then, with a space, writes
 * the page (writeRecordPage, from the same options) and stores its id, link and notice. Failures are
 * logged as before Task 7 (ruling F18); never throws.
 */
async function writeRecord(deps: Deps, job: RecordJob, version: RecordVersion): Promise<Written> {
  const { run, spaceId, jobId } = job;
  const options = recordOptions(job, version);
  let attachmentId: string;
  try {
    const text = buildRecordMarkdown(run, job.objects, job.decisions, job.lang, options);
    attachmentId = await deps.jira.attachText(run.issueId, recordFilename(run.id), text);
  } catch (err) {
    deps.log.error("record_attach_failed", { runId: run.id, issueKey: run.issueKey, jobId, ...safeErrorFields(err) });
    return { result: "failed", attached: false };
  }
  try {
    await deps.store.setRunRecord(run.id, { recordAttachmentId: attachmentId, recordNotice: spaceId === null ? "" : "page_pending" });
  } catch (err) {
    // the file is on the work item, but the panel does not link it
    deps.log.error("record_link_failed", { runId: run.id, issueKey: run.issueKey, jobId, attachmentId, ...errorFields(err) });
    return { result: "failed", attached: true };
  }
  if (spaceId === null) return { result: "attached", attached: true };
  const page = await writeRecordPage(deps, { run, objects: job.objects, decisions: job.decisions, lang: job.lang, options, spaceId, jobId });
  try {
    await deps.store.setRunRecord(run.id, page.ref === null ? { recordNotice: page.notice } : { recordPageId: page.ref.id, recordPageUrl: page.ref.url, recordNotice: page.notice });
  } catch (err) {
    deps.log.error("record_page_link_failed", { runId: run.id, issueKey: run.issueKey, jobId, pageId: page.ref?.id ?? "", ...errorFields(err) });
    return { result: "failed", attached: true };
  }
  return { result: "attached", attached: true };
}

/** What the record job hands to writeRecordPage: the run as read (its stored page id included), what the record shows, and where. */
interface PageJob {
  run: Run; objects: readonly ObjectResult[]; decisions: readonly Decision[]; lang: Language; options: RecordOptions; spaceId: string; jobId: string;
}

/** The page written (null when none was) and the notice the run takes. */
interface PageOutcome { ref: PageRef | null; notice: RecordPageNotice }

/** The notice of a page written at its level: "" in full, else that it was shortened. */
const LEVEL_NOTICE: Readonly<Record<"full" | "without_excerpts" | "findings_only", RecordPageNotice>> = {
  full: "", without_excerpts: "page_without_excerpts", findings_only: "page_findings_only",
};

/**
 * Writes the run's record page and links the work item to it (ruling F9); never throws. The page
 * (buildRecordPage) is the first of its levels that fits the request budget (ruling F4); when none
 * fits, nothing is written (`page_too_large`). The page is written by putRecordPage; when that fails,
 * the run keeps the page it links (`confluence_failed`). Then the remote link with the global id
 * recordLinkId(run), the page's title and its link as Confluence answered it; when that fails, the page
 * stands (`link_failed`). Each failure is logged with the run, the space and the error's kind only (safeErrorFields: never a message or stack, which can quote the wave name; ruling F18 and the final review's M1).
 */
async function writeRecordPage(deps: Deps, job: PageJob): Promise<PageOutcome> {
  const { run, spaceId, jobId } = job;
  const at = { runId: run.id, issueKey: run.issueKey, jobId, spaceId };
  let ref: PageRef;
  let title: string;
  let notice: RecordPageNotice;
  try {
    const page = buildRecordPage(run, job.objects, job.decisions, job.lang, job.options);
    if (!page.ok) {
      deps.log.error("record_page_too_large", at);
      return { ref: null, notice: "page_too_large" };
    }
    title = page.title;
    notice = LEVEL_NOTICE[page.level];
    ref = await putRecordPage(deps, at, run, page.title, page.body, versionMessage(run, deps.clock.now()));
  } catch (err) {
    deps.log.error("record_page_failed", { ...at, pageId: run.recordPageId ?? "", ...safeErrorFields(err) });
    return { ref: null, notice: "confluence_failed" };
  }
  try {
    if (ref.url === "") throw new Error(`Confluence answered the page ${ref.id} without its link`);
    await deps.jira.linkRecord(run.issueId, ref.url, title, recordLinkId(run.id));
  } catch (err) {
    deps.log.error("record_remote_link_failed", { ...at, pageId: ref.id, ...safeErrorFields(err) });
    return { ref, notice: "link_failed" };
  }
  return { ref, notice };
}

/** The message of a page version: which run's record, written when (well within the budget's PAGE_REQUEST_RESERVE). */
const versionMessage = (run: Pick<Run, "id">, at: string): string => `Drift Gate record of run ${run.id.slice(0, 8)}, written ${at}`;

/** The HTTP status an adapter's error carries (adapters/confluenceGateway.ts), or null. */
function statusOf(err: unknown): number | null {
  const status = typeof err === "object" && err !== null ? (err as { status?: unknown }).status : undefined;
  return typeof status === "number" ? status : null;
}

/** Where a page write happens, as its log lines name it: the run, the work item's key, the job and the space. */
interface PageAt { runId: string; issueKey: string; jobId: string; spaceId: string }

/**
 * Writes the page and answers it (ruling F9). A run that links a page updates it; a page that answers
 * 404 (deleted, or no longer visible to the app) is created again, and any other failure of the update
 * is thrown, so that the run keeps linking its page. A run without a page creates one in `at.spaceId`.
 * When the create fails, a current page of the same title in the space is looked up (titles are unique
 * in a space: a page whose id was never stored, or another record job's) and updated; when there is
 * none, or the lookup fails, the create's error is thrown.
 *
 * A run whose own page cannot be found or edited stays on `confluence_failed` at every record, and no
 * restore is attempted (cut B exit check, the Task 3 review's minor; SETUP's Known limits): a page whose
 * update fails other than with 404 (`not_editable`, for example when a space change took the app's
 * permission there; a passing failure is logged the same way), or one that is gone (a 404: deleted,
 * trashed or archived) when no page could be written in its place (`not_found`, for example while a
 * trashed page still holds the title). Each case logs `record_page_unreachable` with
 * the run, the job, the space, the page id, the reason and the error's kind only (safeErrorFields),
 * never a title or an error message, which can quote the wave name.
 */
async function putRecordPage(deps: Deps, at: PageAt, run: Run, title: string, body: string, message: string): Promise<PageRef> {
  const own = run.recordPageId !== null && run.recordPageId !== "" ? run.recordPageId : null;
  const unreachable = (reason: "not_editable" | "not_found", err: unknown): void =>
    deps.log.error("record_page_unreachable", { ...at, pageId: own ?? "", reason, ...safeErrorFields(err) });
  if (own !== null) {
    try {
      return await deps.confluence.updatePage(own, title, body, message);
    } catch (err) {
      if (statusOf(err) !== 404) {
        unreachable("not_editable", err);
        throw err;
      }
      deps.log.error("record_page_gone", { runId: run.id, pageId: own, ...safeErrorFields(err) });
    }
  }
  try {
    return await createOrFind(deps, at.spaceId, title, body, message);
  } catch (err) {
    if (own !== null) unreachable("not_found", err);
    throw err;
  }
}

/** Creates the page in `spaceId`; when that fails, updates a current page of the same title there, else throws the create's error (putRecordPage). */
async function createOrFind(deps: Deps, spaceId: string, title: string, body: string, message: string): Promise<PageRef> {
  try {
    return await deps.confluence.createPage(spaceId, title, body);
  } catch (createError) {
    let found: PageRef | null = null;
    try {
      found = await deps.confluence.findPageByTitle(spaceId, title);
    } catch {
      throw createError;
    }
    if (found === null) throw createError;
    return deps.confluence.updatePage(found.id, title, body, message);
  }
}
