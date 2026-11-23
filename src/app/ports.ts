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
  AttachmentInfo, AuditHeader, Decision, DecisionKind, GateState, IssueRef, ObjectResult, ObjectRow, Run, Settings, SettingsPatch,
} from "./domain/types";

/** What finishRun writes over a running run; `objectsTotal` is the engine's object count of a done run (final fix wave, M16), else null. */
export interface FinishPatch {
  status: "done" | "failed"; finishedAt: string; sha256Old: string; sha256New: string; identicalInputs: boolean;
  waveVerdict: ObjectVerdict | null; auditHeader: AuditHeader | null; objectsTotal: number | null; errorCode: string | null; errorEn: string; errorDe: string;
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
  /** Sets the given record ids of the run and keeps the other one. */
  setRunRecord(id: string, patch: { recordAttachmentId?: string; recordPageId?: string }): Promise<void>;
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
  /** The project's settings; a project without saved settings has independentApproval and allowDemoRuns true and confluenceSpaceId null. */
  getSettings(projectId: string): Promise<Settings>;
  /**
   * Writes the settings `patch` names and nothing else (ruling P24: one upsert that changes only the
   * patched columns, so that two toggles changed at once never undo each other); a project without
   * saved settings gets the defaults for the rest.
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
}

/** The job queue. A record job carries its own `jobId` (ruling F23), so that a redelivered event is recognised (Store.claimRecordJob). */
export interface JobQueue { enqueueRun(runId: string): Promise<void>; enqueueRecord(runId: string, lang: Language, jobId: string): Promise<void> }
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

export interface Deps { store: Store; jira: JiraGateway; queue: JobQueue; clock: Clock; ids: Ids; demo: DemoArchives; log: Logger; access: IssueAccess }
