// The app's domain types: a run of the engine on two attachments of a Jira work item, the stored rows of
// its objects, the human decisions on them and the gate state computed from all three. Pure types; this
// folder imports nothing from Forge (test/app/layering.test.ts). Times are ISO 8601 UTC strings as
// Date.prototype.toISOString writes them, so that they compare as strings.
import type { ObjectAudit, ObjectChange, ObjectVerdict, ObjType, WaveAudit, WaveConfig } from "../../engine";

export type RunStatus = "queued" | "running" | "done" | "failed";
export type DecisionKind = "approved" | "rejected";
export type GateStatus = "none" | "blocked" | "cleared";
/** Why the gate is in its state. computeGate gives the first reason that applies, in this order. */
export type GateReason =
  | "no_run"
  | "run_in_progress"
  | "run_failed"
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
  waveVerdict: ObjectVerdict | null; auditHeader: AuditHeader | null;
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
export interface Settings { projectId: string; independentApproval: boolean; confluenceSpaceId: string | null }
export interface Actor { accountId: string; canEdit: boolean; canTransition: boolean }
export interface IssueRef { id: string; key: string; projectId: string }
export interface AttachmentInfo { id: string; filename: string; size: number; created: string }
