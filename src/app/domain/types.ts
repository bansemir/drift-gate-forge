// The app's domain types: a run of the engine on two attachments of a Jira work item, the stored rows of
// its objects, the human decisions on them and the gate state computed from all three. Pure types; this
// folder imports nothing from Forge (test/app/layering.test.ts). Times are ISO 8601 UTC strings as
// Date.prototype.toISOString writes them, so that they compare as strings.
import type { ObjectAudit, ObjectChange, ObjectVerdict, ObjType, WaveAudit, WaveConfig } from "../../engine";

export type RunStatus = "queued" | "running" | "done" | "failed";
export type DecisionKind = "approved" | "rejected";
export type GateStatus = "none" | "blocked" | "cleared";
/**
 * Why the gate is in its state. computeGate gives the first reason that applies, in this order.
 * `run_inconsistent` (final fix wave, M16): a done run whose stored rows do not agree with its own
 * figures. `demo_disabled` (final fix wave, I1, ruling P23): a done demo run while the project does not
 * allow demo runs. `reader_warnings` (fix round after the reality check of 2026-12-09, handoff 8.2 rule 1): a done
 * run that audited something but whose archive reader left files out or could not read them stays blocked
 * until the wave-level acknowledgement is approved, as for `nothing_audited`.
 */
export type GateReason =
  | "no_run"
  | "run_in_progress"
  | "run_failed"
  | "run_inconsistent"
  | "demo_disabled"
  | "nothing_audited"
  | "reader_warnings"
  | "fail_objects"
  | "review_rejected"
  | "reviews_open"
  | "cleared";
export type AuditHeader = Omit<WaveAudit, "objects">;

export interface Run {
  id: string; issueId: string; issueKey: string; projectId: string;
  status: RunStatus;
  /** The bundled demo, not the user's code; `demoStep` 1 is the recorded demo, 2 the "corrected code" wave, null a run on attachments. */
  isDemo: boolean; demoStep: 1 | 2 | null;
  startedBy: string; startedAt: string; claimedAt: string | null; finishedAt: string | null;
  config: WaveConfig;
  oldAttachmentId: string | null; newAttachmentId: string | null; oldName: string; newName: string;
  sha256Old: string; sha256New: string; identicalInputs: boolean;
  catalogVersion: string; engineVersion: string;
  waveVerdict: ObjectVerdict | null;
  /**
   * The wave's header (the audit without its objects). getRun and latestRunForIssue answer it as null:
   * they never read the column, so that one large header cannot block a start, a decision or the
   * validator (final fix wave, I2); Store.getRunHeader reads it.
   */
  auditHeader: AuditHeader | null;
  /**
   * The engine's object count of a done run (its stats' `objects_total`), stored in its own column so
   * that the gate can check the rows it reads against it without the header (final fix wave, M16); null
   * before the run is done (and for a run stored before the column existed).
   */
  objectsTotal: number | null;
  /**
   * How many of the run's serializer warnings are the archive reader's own (files it left out or could not
   * read, a missing or unreadable .abapgit.xml), that is all but the format-drift notes: the engine lists
   * the reader's warnings first and then one note per entry of each object's `format_drift`, so the app
   * counts the notes from the objects and keeps the rest. Stored in its own column so that the gate needs
   * no header. null for a run stored before the column existed and while the run is not done; the gate
   * treats null as none (that run was gated by the rules of its time).
   */
  readerWarnings: number | null;
  /** A RunErrorCode (domain/messages.ts) when the run failed; the two texts are what the panel shows. */
  errorCode: string | null; errorEn: string; errorDe: string;
  /**
   * The run's acceptance record: the attachment id of the last Markdown file, and (plan 3, Task 3) the
   * id and the link of its Confluence page, the link as Confluence wrote it (never built from the title,
   * whose characters Confluence rewrites in the link), and what the last record job says about the page.
   */
  recordAttachmentId: string | null; recordPageId: string | null; recordPageUrl: string | null; recordNotice: RecordPageNotice;
}

/**
 * What the run's last record job says about the Confluence page (plan 3, Task 3; rulings F4 and F9),
 * which the panel shows with the record. "": the page was written in full, or no page was to be written
 * (Confluence not connected, or no space chosen for the work item's project). `page_pending`: a record
 * job is writing the page now (the panel waits for it). `confluence_failed`: Confluence refused the page
 * or could not be reached. `link_failed`: the page was written, the work item's link to it was not.
 * `page_too_large`: even the shortest page is over the request budget, so none was written.
 * `page_without_excerpts` and `page_findings_only`: the page was written shortened (recordPage.ts levels).
 * `record_conflict` (plan 3, Task 7, ruling P3-9): the record's version could not be reserved in the
 * run's record chain (another record of the run took the number, or the store did not answer), so
 * nothing was written; the person asks for the record again.
 */
export type RecordPageNotice =
  | ""
  | "page_pending"
  | "confluence_failed"
  | "link_failed"
  | "page_too_large"
  | "page_without_excerpts"
  | "page_findings_only"
  | "record_conflict";

/**
 * One entry of the audit's `objects`, UNKNOWN inventory entries included; `fails`/`reviews`/`infos` count findings.
 * `findingsHash` (plan 3, Task 5, preflight ruling F12): the SHA-256 of the canonical JSON of the object's full
 * findings, taken before the audit was fitted for storage (domain/carryOver.ts findingsHash); "" for a row stored
 * before the column existed, which never carries a decision.
 */
export interface ObjectRow {
  runId: string; seq: number; objType: ObjType; objName: string; change: ObjectChange; verdict: ObjectVerdict;
  fails: number; reviews: number; infos: number; notAudited: boolean; fileHashOld: string; fileHashNew: string; findingsHash: string;
}
export interface ObjectResult extends ObjectRow { audit: ObjectAudit; truncated: boolean }

/**
 * Append-only. The wave-level acknowledgement of a run that audited nothing has objType "UNKNOWN" and objName "" (domain/gate.ts).
 * `carriedFrom` (plan 3, Task 5): null for a decision a person made in this run; for a decision carried over from an
 * earlier run onto an unchanged REVIEW object (domain/carryOver.ts), the id of the run the person made it in. A carried
 * decision keeps the person, the time, the comment and the self-approval flag of the one it copies.
 */
export interface Decision {
  id: string; runId: string; objType: ObjType; objName: string; decision: DecisionKind;
  accountId: string; decidedAt: string; comment: string; selfApproval: boolean; carriedFrom: string | null;
}

/**
 * One version of a run's record (plan 3, Task 7; domain/recordChain.ts): the n-th record export of the run
 * (`version`, from 1), its digest (SHA-256 hex over the run, the version, `prevDigest` and the decisions
 * the record showed) and the previous version's digest ("" for version 1), and when the record was
 * written. Append-only, one per version number of a run (Store.appendRecordVersion).
 */
export interface RecordVersion { runId: string; version: number; digest: string; prevDigest: string; createdAt: string }

/** `fails` counts FAIL objects, `rejected` and `openReviews` REVIEW objects (not findings). */
export interface GateState {
  status: GateStatus; reason: GateReason; runId: string | null; waveVerdict: ObjectVerdict | null;
  fails: number; rejected: number; openReviews: number;
}
/**
 * A project's settings. `independentApproval` (plan 2, Task 13) and `allowDemoRuns` (final fix wave,
 * I1: the user's decision, on by default) are the settings page's two toggles; `confluenceSpaceId`
 * (plan 3, Task 3) is the Confluence space (its v2 id) the record pages go to, or null for none.
 */
export interface Settings { projectId: string; independentApproval: boolean; allowDemoRuns: boolean; confluenceSpaceId: string | null }
/** What the settings page changes: each setter writes only its own column (ruling P24; the space since plan 3, Task 3, ruling F6). */
export type SettingsPatch = Partial<Pick<Settings, "independentApproval" | "allowDemoRuns" | "confluenceSpaceId">>;
export interface Actor { accountId: string; canEdit: boolean; canTransition: boolean }
export interface IssueRef { id: string; key: string; projectId: string }
export interface AttachmentInfo { id: string; filename: string; size: number; created: string }
