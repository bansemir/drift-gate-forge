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
 * allow demo runs.
 */
export type GateReason =
  | "no_run"
  | "run_in_progress"
  | "run_failed"
  | "run_inconsistent"
  | "demo_disabled"
  | "nothing_audited"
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
  /** A RunErrorCode (domain/messages.ts) when the run failed; the two texts are what the panel shows. */
  errorCode: string | null; errorEn: string; errorDe: string;
  recordAttachmentId: string | null; recordPageId: string | null;
}

/** One entry of the audit's `objects`, UNKNOWN inventory entries included; `fails`/`reviews`/`infos` count findings. */
export interface ObjectRow {
  runId: string; seq: number; objType: ObjType; objName: string; change: ObjectChange; verdict: ObjectVerdict;
  fails: number; reviews: number; infos: number; notAudited: boolean; fileHashOld: string; fileHashNew: string;
}
export interface ObjectResult extends ObjectRow { audit: ObjectAudit; truncated: boolean }

/** Append-only. The wave-level acknowledgement of a run that audited nothing has objType "UNKNOWN" and objName "" (domain/gate.ts). */
export interface Decision {
  id: string; runId: string; objType: ObjType; objName: string; decision: DecisionKind;
  accountId: string; decidedAt: string; comment: string; selfApproval: boolean;
}

/** `fails` counts FAIL objects, `rejected` and `openReviews` REVIEW objects (not findings). */
export interface GateState {
  status: GateStatus; reason: GateReason; runId: string | null; waveVerdict: ObjectVerdict | null;
  fails: number; rejected: number; openReviews: number;
}
/**
 * A project's settings. `independentApproval` (plan 2, Task 13) and `allowDemoRuns` (final fix wave,
 * I1: the user's decision, on by default) are the settings page's two toggles; the Confluence space is
 * plan 3's.
 */
export interface Settings { projectId: string; independentApproval: boolean; allowDemoRuns: boolean; confluenceSpaceId: string | null }
/** What the settings page's toggles change: each setter writes only its own column (ruling P24). */
export type SettingsPatch = Partial<Pick<Settings, "independentApproval" | "allowDemoRuns">>;
export interface Actor { accountId: string; canEdit: boolean; canTransition: boolean }
export interface IssueRef { id: string; key: string; projectId: string }
export interface AttachmentInfo { id: string; filename: string; size: number; created: string }
