// The ports of the app (plan 2, Task 5): what the use cases need from outside, as interfaces. The
// adapters (src/app/adapters, Tasks 8 and 9) implement them on Forge; src/app/testing implements
// them in memory for the unit tests. No Forge import here (test/app/layering.test.ts).
//
// The store's behaviour is pinned by testing/storeContract.ts, which runs against the MemoryStore
// under Vitest and against the Forge SQL store on the site. Forge SQL has no transactions, so every
// write below is one statement: a guarded UPDATE whose affected-row count is the boolean result, an
// INSERT, or an upsert. Times are ISO 8601 UTC strings as Date.prototype.toISOString writes them, and
// the store compares them as strings. Object names compare exactly: two names that differ only in
// case or in a trailing blank are two objects (the Forge SQL store keys objects by a hash).
import type { Language, ObjectVerdict, ObjType } from "../engine";
import type {
  AttachmentInfo, AuditHeader, Decision, DecisionKind, GateState, IssueRef, ObjectResult, ObjectRow, RecordPageNotice, RecordVersion, Run, Settings,
  SettingsPatch,
} from "./domain/types";

/**
 * What finishRun writes over a running run; `objectsTotal` is the engine's object count of a done run (final fix wave, M16), else null;
 * `readerWarnings` the count of the archive reader's own warnings of a done run (domain/types.ts Run.readerWarnings), else null.
 */
export interface FinishPatch {
  status: "done" | "failed"; finishedAt: string; sha256Old: string; sha256New: string; identicalInputs: boolean;
  waveVerdict: ObjectVerdict | null; auditHeader: AuditHeader | null; objectsTotal: number | null; readerWarnings: number | null; errorCode: string | null; errorEn: string; errorDe: string;
}

/** What failStaleRun writes over a stale run, which becomes `failed`. */
export interface FailPatch { finishedAt: string; errorCode: string; errorEn: string; errorDe: string }

/**
 * One earlier acceptance of an object: a done run that holds it, the object's verdict there and its
 * latest decision there. `isDemo` and `demoStep` are the run's, so that the history marks the demo
 * (ruling F25; `demoStep` added in plan 2, Task 7). `selfApproval` is the latest decision's (false
 * without one; final fix wave, M3: a self-approval suggests no reviewer).
 */
export interface HistoryEntry {
  runId: string; issueId: string; issueKey: string; finishedAt: string; isDemo: boolean; demoStep: Run["demoStep"]; verdict: ObjectVerdict;
  decision: DecisionKind | null; decidedBy: string | null; decidedAt: string | null; selfApproval: boolean;
}

/**
 * What setRunRecord writes over a run's record fields (plan 3, Task 3 adds the page's link and the
 * notice): each field the patch names, the others kept. The notice "" is a value like any other, so
 * that a record job can clear an earlier notice.
 */
export interface RecordPatch { recordAttachmentId?: string; recordPageId?: string; recordPageUrl?: string; recordNotice?: RecordPageNotice }

/** createRun's answer: stored, or refused because the issue already has an active run. */
export type CreateRunResult = { ok: true } | { ok: false; reason: "run_in_progress" };

export interface Store {
  /** False while the schema is not there. */
  ready(): Promise<boolean>;
  /**
   * Stores a new run. An issue has at most one active (queued or running) run: a run created queued
   * or running while its issue has one is not stored, and the answer says so, so that of two
   * simultaneous starts exactly one creates a run. A run created done or failed is never refused.
   * The issue's slot is freed by finishRun and failStaleRun, the only statements that end an active
   * run; a start over a stale run therefore fails that run first. (Forge SQL: a unique nullable
   * column `active_issue_id`, the issue id while the run is active and NULL otherwise, which MySQL
   * and TiDB unique indexes allow many of. The site's database enforces it (plan 2, Task 8); were it
   * not so, the fallback would be "the newest startedAt wins" (latestRunForIssue): createRun would
   * then never refuse, and the adapter, the MemoryStore's createRun and the contract's check of the
   * rule would change.) A run id that exists is an error.
   */
  createRun(run: Run): Promise<CreateRunResult>;
  /** The run, its `auditHeader` null: the header is never read here (final fix wave, I2), getRunHeader reads it. */
  getRun(id: string): Promise<Run | null>;
  /** The issue's run with the greatest startedAt; of two with the same, the one with the greater id. Its `auditHeader` null, as getRun's. */
  latestRunForIssue(issueId: string): Promise<Run | null>;
  /**
   * The issue's latest done run before the run `beforeRunId` (plan 3, Task 5: the run whose decisions
   * carry over): of the issue's runs whose status is done and that were started before it (a smaller
   * startedAt, or the same and a smaller id: the order of latestRunForIssue), the greatest; a failed,
   * queued or running run is skipped, and so is every run started after it. Null when there is none, or
   * when `beforeRunId` is no run of this issue. Its `auditHeader` null, as getRun's. `SELECT ... FROM runs
   * r JOIN runs b ON b.run_id = ? AND b.issue_id = r.issue_id WHERE r.issue_id = ? AND r.status = 'done'
   * AND (r.started_at < b.started_at OR (r.started_at = b.started_at AND r.run_id < b.run_id))
   * ORDER BY r.started_at DESC, r.run_id DESC LIMIT 1`.
   */
  previousDoneRun(issueId: string, beforeRunId: string): Promise<Run | null>;
  /** The run's stored header, or null (no such run, or none stored): the one read of the column, for the readers that show it. */
  getRunHeader(id: string): Promise<AuditHeader | null>;
  /**
   * A queued run becomes running with claimedAt = nowIso; true when this call claimed it. A running
   * run is never taken over (ruling F2): a stale one is ended by failStaleRun instead.
   * `UPDATE ... SET status='running', claimed_at=? WHERE run_id=? AND status='queued'`.
   */
  claimRun(id: string, nowIso: string): Promise<boolean>;
  /**
   * A running run takes the patch and frees its issue; true when it did. False, and nothing changes,
   * for a run in any other status, so a worker that comes back after its run was failed as stale
   * cannot overwrite that (ruling F23). `UPDATE ... WHERE run_id=? AND status='running'`.
   */
  finishRun(id: string, patch: FinishPatch): Promise<boolean>;
  /**
   * A queued or running run whose last sign of life, its claim or else its start, lies strictly
   * before staleBeforeIso becomes failed with the patch and frees its issue; true when it did. This
   * is the domain's age (runIsStale, effectiveRun: `claimedAt ?? startedAt`), so the store fails
   * exactly the runs the gate already shows as interrupted, plus a queued run whose job never came.
   * `UPDATE ... SET status='failed', ... WHERE run_id=? AND status IN ('queued','running')
   * AND COALESCE(claimed_at, started_at) < ?`.
   */
  failStaleRun(id: string, staleBeforeIso: string, patch: FailPatch): Promise<boolean>;
  /**
   * Sets the record fields the patch names and keeps the others (one statement: `UPDATE runs SET
   * record_attachment_id = COALESCE(?, record_attachment_id), ... WHERE run_id = ?`). A run that does
   * not exist is left alone.
   */
  setRunRecord(id: string, patch: RecordPatch): Promise<void>;
  /**
   * Records `jobId` as the run's record job (ruling F23; plan 2, Task 13); true when this call did.
   * False, and nothing changes, when the run already holds this job id (a redelivered record event,
   * which must not attach a second file) or does not exist. A different job id replaces the one held:
   * each request of a record is its own job. The job id is not part of Run. `UPDATE runs SET
   * record_job_id = ? WHERE run_id = ? AND (record_job_id IS NULL OR record_job_id <> ?)`.
   */
  claimRecordJob(id: string, jobId: string): Promise<boolean>;
  /**
   * Writes each result over the run's stored result of the same object (type and name), one upsert
   * per object, so writing the same set twice leaves one set. The results carry the run's id.
   */
  replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void>;
  /** The run's rows ordered by seq, without `audit` and `truncated` (a Forge SQL response is limited to 4 MiB). */
  listObjectRows(runId: string): Promise<ObjectRow[]>;
  /** The stored result, its audit exactly as written; null when the run holds no such object. */
  getObjectResult(runId: string, objType: ObjType, objName: string): Promise<ObjectResult | null>;
  /** Appends a decision. Append-only: a stored decision never changes; appending an id that exists may throw and changes nothing. */
  appendDecision(d: Decision): Promise<void>;
  /** The run's decisions ordered by decidedAt, then id (the latest last, as domain/gate.ts latestDecisions reads them). */
  listDecisions(runId: string): Promise<Decision[]>;
  /**
   * At most `limit` done runs other than excludeRunId, of any issue, that hold an object of this type
   * and name, newest finishedAt first (ties: the greater run id first); each with the run's demo flag
   * and step, the object's verdict in that run and its latest decision there (greatest decidedAt, then
   * id), or nulls.
   */
  objectHistory(objType: ObjType, objName: string, excludeRunId: string, limit: number): Promise<HistoryEntry[]>;
  /**
   * The Confluence page ids of the issue's record pages (plan 3, Task 4, ruling P3-7): the runs of the
   * issue whose recordPageId is neither null nor "", newest startedAt first (ties: the greater run id
   * first), at most `limit` runs, each id once. A limit below 1 answers [] without a read.
   * `SELECT record_page_id FROM runs WHERE issue_id = ? AND record_page_id IS NOT NULL AND
   * record_page_id <> '' ORDER BY started_at DESC, run_id DESC LIMIT n`.
   */
  recordPageIds(issueId: string, limit: number): Promise<string[]>;
  /**
   * Appends a version of the run's record (plan 3, Task 7; domain/recordChain.ts): true when this call
   * stored it; false, and nothing changes, when the run already holds a version of that number (the
   * primary key `(run_id, version)`: `INSERT INTO record_versions ...`, a duplicate key answered false).
   * Append-only: a stored version never changes. Never sent twice: an error is passed on.
   */
  appendRecordVersion(v: RecordVersion): Promise<boolean>;
  /** The run's record versions ordered by version, the first first; [] for a run without any. */
  listRecordVersions(runId: string): Promise<RecordVersion[]>;
  /** The project's settings; a project without saved settings has independentApproval and allowDemoRuns true and confluenceSpaceId null. */
  getSettings(projectId: string): Promise<Settings>;
  /**
   * Writes the settings `patch` names and nothing else (ruling P24: one upsert that changes only the
   * patched columns, so that two settings changed at once never undo each other; the Confluence space
   * since plan 3, Task 3, where null clears it); a project without saved settings gets the defaults for
   * the rest. A patch that names nothing writes nothing.
   */
  updateSettings(projectId: string, patch: SettingsPatch): Promise<void>;
}

/** What the mirror says about the current run besides its gate (final fix wave, I1 (b)): demo data, and identical archives. */
export interface MirrorMarks { isDemo: boolean; identicalInputs: boolean }

export interface JiraGateway {
  /** The work item's attachments. */
  listAttachments(issueId: string): Promise<AttachmentInfo[]>;
  /** The bytes of an attachment; throws when it cannot be read (deleted, replaced, not permitted). */
  downloadAttachment(attachmentId: string): Promise<Uint8Array>;
  /** Writes the gate state and the run's marks to the work item's mirror (the issue property aiGate); the store stays the truth. */
  mirrorGate(issueId: string, gate: GateState, marks: MirrorMarks): Promise<void>;
  /** Attaches a text file to the work item and returns the new attachment's id. */
  attachText(issueId: string, filename: string, text: string): Promise<string>;
  /**
   * Links the work item to a web page (plan 3, Task 3: the record's Confluence page) as a remote link
   * with `title`, created or, when the work item has a remote link of this `globalId`, updated; throws
   * when Jira refuses (for example without the "Link issues" permission) or cannot be reached.
   */
  linkRecord(issueId: string, url: string, title: string, globalId: string): Promise<void>;
}

/**
 * The job queue. A record job carries its own `jobId` (ruling F23), so that a redelivered event is
 * recognised (Store.claimRecordJob), and the work item's project as the request's context named it
 * (plan 3, Task 3, ruling F10), whose settings the record applies.
 */
export interface JobQueue {
  enqueueRun(runId: string): Promise<void>;
  enqueueRecord(runId: string, lang: Language, jobId: string, projectId: string): Promise<void>;
}
/** ISO 8601, UTC, milliseconds. */
export interface Clock { now(): string }
/** 32 lower-case hex characters. */
export interface Ids { next(): string }

/** The bundled demo archives (ruling F4a): demo step 1 audits `old` against `new`, step 2 `old` against `fixed`, the "corrected code" wave. */
export interface DemoArchives { old: Uint8Array; new: Uint8Array; fixed: Uint8Array }

/**
 * Whether the user of the current invocation may browse a work item (ruling F11's shape; added in plan
 * 2, Task 7 as a security fix of the object history). The adapter reads the issue as the user
 * (`asUser()`, never as the app) and answers its ref, or null when it cannot: not permitted, not found,
 * or any exception. The argument is an issue id or key, as Jira's REST API takes either; the history
 * passes the stored issue id, which survives a move and is never reused. In a queue consumer there is
 * no user, so every check answers null.
 */
export interface IssueAccess { browse(issueIdOrKey: string): Promise<IssueRef | null> }

/**
 * Where the use cases report what went wrong (ruling F18, added in plan 2, Task 6): an event name and
 * string fields that name the error (its name, message and stack) and the run or the work item. Never
 * archive content: no source text, no excerpt, no audit. The Forge adapter writes one line to the
 * function's log.
 */
export interface Logger { error(event: string, fields: Readonly<Record<string, string>>): void }

/** A Confluence space as the settings page offers it (plan 3, Task 1): its id (the v2 API's), its key and its name. */
export interface SpaceInfo { id: string; key: string; name: string }
/** A page the app wrote: its id and its link (absolute when Confluence's answer names its base URL, else as Confluence wrote it). */
export interface PageRef { id: string; url: string }
/** A page a search found. */
export interface PageHit { id: string; title: string; url: string; lastModified: string }
/** A work item a search found (plan 3, Task 4's shape). */
export interface IssueHit { key: string; summary: string; status: string; updated: string }

/**
 * Confluence as the app (plan 3, Task 1; ruling F5: the ports are split by principal). Used by the
 * record job, which runs in a queue consumer without a user. The Forge adapter calls every method as
 * the app (`api.asApp()`), never as a user; test/app/jiraBinding.test.ts pins it.
 * - connected(): whether Confluence is connected to this installation (domain/products.ts over the
 *   installation's contexts); false when that cannot be read, so the app then works as a Jira-only
 *   app. Never throws. The panel's `confluence` state comes from here (ruling F25), never from the
 *   frontend.
 * - createPage: a new current page in the space `spaceId` (the v2 id), its body in storage format.
 * - updatePage: the page's next version with this title, body and version message.
 * - findPageByTitle: the current page of exactly this title in the space, or null.
 * The writing methods throw when Confluence refuses or cannot be reached; the record job (Task 3)
 * catches that and keeps the Markdown attachment.
 */
export interface ConfluenceGateway {
  connected(): boolean;
  createPage(spaceId: string, title: string, storageBody: string): Promise<PageRef>;
  updatePage(pageId: string, title: string, storageBody: string, message: string): Promise<PageRef>;
  findPageByTitle(spaceId: string, title: string): Promise<PageRef | null>;
}

/**
 * Searches as the user of the current invocation (plan 3, Task 1; ruling F5), in the shape of
 * IssueAccess: built per invocation by the resolvers only, so that a search never shows a space, page
 * or work item the reader may not see. The default of every other invocation (a queue consumer, the
 * workflow validator, and the actions, which get no search at all) may do nothing (deps.ts
 * denyAllSearch: fail closed): since plan 3, Task 6 (the Task 1 minor) its three searches throw the
 * NO_USER error instead of answering an empty list, which a caller could not tell from "nothing
 * found"; a caller that may meet it refuses (isNoUser), as the plan's rule says: when the caller's
 * access cannot be verified as the user, the tool refuses. The three
 * searches throw when the request fails or is refused, a missing consent included (so that the platform
 * asks the user to allow access); the caller decides what a failure shows.
 * - listSpaces(): the current spaces the user may view, sorted by name, at most a bounded number.
 * - searchPages(cql, limit): at most `limit` pages for a CQL query (v1 search, the only one there is).
 * - searchIssues(jql, limit): at most `limit` work items for a JQL query.
 * - canCreatePages(spaceId) (plan 3, Task 3, a security fix): whether the user may create pages in the
 *   space (its v2 id). The record job writes there as the app, so a project admin may choose only a
 *   space where that admin may create pages (no confused deputy). True only when the check says so; any
 *   failure answers false (refused), except a missing consent, which passes on as above.
 */
/** The `code` of the error a search without a user throws (deps.ts denyAllSearch; plan 3, Task 6). */
export const NO_USER = "no_user" as const;

/** The error of a search made where no user can be verified: `code` NO_USER. */
export function noUserError(what: string): Error & { code: typeof NO_USER } {
  return Object.assign(new Error(`${what}: this invocation has no user to search as, so nothing may be searched`), { code: NO_USER });
}

/** Whether an error carries NO_USER as its `code`. */
export function isNoUser(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === NO_USER;
}

/**
 * The `name` of the error a request as the user throws when the user has not allowed the app access:
 * Forge's NeedsAuthenticationError (@forge/api), which the as-user adapters pass on so that the
 * platform asks the user to allow access. A use case, which imports nothing from Forge, recognises it
 * by this name (isConsentMissing; plan 3, Task 4; test/app/context.test.ts checks it against the class).
 */
export const CONSENT_MISSING = "NEEDS_AUTHENTICATION_ERR" as const;

/** Whether an error is the missing-consent error of a request as the user, which a use case passes on. */
export function isConsentMissing(err: unknown): boolean {
  return err instanceof Error && err.name === CONSENT_MISSING;
}

export interface UserSearch {
  listSpaces(): Promise<SpaceInfo[]>;
  searchPages(cql: string, limit: number): Promise<PageHit[]>;
  searchIssues(jql: string, limit: number): Promise<IssueHit[]>;
  canCreatePages(spaceId: string): Promise<boolean>;
}

/**
 * The ports of a use case. `access` and `search` are the user's (deny-all by default, replaced per
 * invocation by the resolvers and, for `access`, the Rovo actions); `jira` and `confluence` act as
 * the app.
 */
export interface Deps {
  store: Store; jira: JiraGateway; queue: JobQueue; clock: Clock; ids: Ids; demo: DemoArchives; log: Logger; access: IssueAccess;
  confluence: ConfluenceGateway; search: UserSearch;
}
