// Audit result model (app/models/audit.py). The factories fill every default exactly as the
// pydantic defaults do and build objects in the reference's field order, which is the key order
// of the reference's JSON output.
import type {
  ContainerMatchKind,
  FindingSeverity,
  MatchConfidence,
  ObjectChange,
  ObjectVerdict,
  ObjType,
} from "./enums";
import { ENGINE_VERSION } from "../version";

export interface Evidence {
  old_excerpt: string; // raw statement/text slice, may be ""
  new_excerpt: string;
  file: string; // repo-relative filename the finding anchors to
  line_start: number; // in the NEW file when present, else OLD
  line_end: number;
}

export interface Finding {
  rule_id: string; // e.g. "DR-DB-001"
  severity: FindingSeverity;
  title_en: string;
  title_de: string;
  detail_en: string; // instance-specific detail
  detail_de: string;
  match_confidence: MatchConfidence | null;
  derived_rule: boolean; // true only for DR-DB-002 findings
  anchors: string[]; // doc_references keys
  tags: string[]; // machine-readable, e.g. "sup:CI_NOORDER"
  evidence: Evidence;
}

export interface FormatDriftNote {
  file: string;
  note_en: string;
  note_de: string;
  downgrade: boolean; // true (serializer_version mismatch): downgrade this object's FAIL findings to REVIEW
}

export interface DroppedFinding {
  rule_id: string;
  tag: string;
  obj_name: string;
}

export interface PolicyResult {
  profile_name: string;
  dropped: DroppedFinding[];
}

export interface ContainerNote {
  name: string;
  kind: string;
  match: ContainerMatchKind;
}

export interface ObjectAudit {
  obj_type: ObjType;
  obj_name: string;
  change: ObjectChange;
  verdict: ObjectVerdict;
  findings: Finding[];
  format_drift: FormatDriftNote[];
  containers: ContainerNote[];
  files_old: string[];
  files_new: string[];
  not_audited_reason_en: string;
  not_audited_reason_de: string;
}

export interface WaveStats {
  objects_total: number;
  objects_changed: number;
  objects_new: number;
  objects_deleted: number;
  objects_unchanged: number;
  objects_not_audited: number;
  findings_fail: number;
  findings_review: number;
  findings_info: number;
}

export interface AuditFooter {
  app_version: string;
  rule_catalog_version: string;
  input_sha256_old: string;
  input_sha256_new: string;
  timestamp_utc: string; // ISO 8601, set by the route
  serializer_warnings_en: string[];
  serializer_warnings_de: string[];
}

export interface WaveAudit {
  wave_name: string;
  producer_declared: string; // echoed as DECLARED, never verified
  wave_verdict: ObjectVerdict;
  objects: ObjectAudit[];
  stats: WaveStats;
  policy_result: PolicyResult;
  footer: AuditFooter;
}

export function newEvidence(init: Partial<Evidence> = {}): Evidence {
  return {
    old_excerpt: init.old_excerpt ?? "",
    new_excerpt: init.new_excerpt ?? "",
    file: init.file ?? "",
    line_start: init.line_start ?? 0,
    line_end: init.line_end ?? 0,
  };
}

type FindingRequired = "rule_id" | "severity" | "title_en" | "title_de";

export function newFinding(init: Pick<Finding, FindingRequired> & Partial<Omit<Finding, FindingRequired>>): Finding {
  return {
    rule_id: init.rule_id,
    severity: init.severity,
    title_en: init.title_en,
    title_de: init.title_de,
    detail_en: init.detail_en ?? "",
    detail_de: init.detail_de ?? "",
    match_confidence: init.match_confidence ?? null,
    derived_rule: init.derived_rule ?? false,
    anchors: init.anchors ?? [],
    tags: init.tags ?? [],
    evidence: init.evidence ?? newEvidence(),
  };
}

type ObjectAuditRequired = "obj_type" | "obj_name" | "change" | "verdict";

export function newObjectAudit(
  init: Pick<ObjectAudit, ObjectAuditRequired> & Partial<Omit<ObjectAudit, ObjectAuditRequired>>,
): ObjectAudit {
  return {
    obj_type: init.obj_type,
    obj_name: init.obj_name,
    change: init.change,
    verdict: init.verdict,
    findings: init.findings ?? [],
    format_drift: init.format_drift ?? [],
    containers: init.containers ?? [],
    files_old: init.files_old ?? [],
    files_new: init.files_new ?? [],
    not_audited_reason_en: init.not_audited_reason_en ?? "",
    not_audited_reason_de: init.not_audited_reason_de ?? "",
  };
}

export function newWaveStats(init: Partial<WaveStats> = {}): WaveStats {
  return {
    objects_total: init.objects_total ?? 0,
    objects_changed: init.objects_changed ?? 0,
    objects_new: init.objects_new ?? 0,
    objects_deleted: init.objects_deleted ?? 0,
    objects_unchanged: init.objects_unchanged ?? 0,
    objects_not_audited: init.objects_not_audited ?? 0,
    findings_fail: init.findings_fail ?? 0,
    findings_review: init.findings_review ?? 0,
    findings_info: init.findings_info ?? 0,
  };
}

export function newPolicyResult(init: Partial<PolicyResult> = {}): PolicyResult {
  return {
    profile_name: init.profile_name ?? "default",
    dropped: init.dropped ?? [],
  };
}

export function newAuditFooter(init: Partial<AuditFooter> = {}): AuditFooter {
  return {
    app_version: init.app_version ?? ENGINE_VERSION,
    rule_catalog_version: init.rule_catalog_version ?? "",
    input_sha256_old: init.input_sha256_old ?? "",
    input_sha256_new: init.input_sha256_new ?? "",
    timestamp_utc: init.timestamp_utc ?? "",
    serializer_warnings_en: init.serializer_warnings_en ?? [],
    serializer_warnings_de: init.serializer_warnings_de ?? [],
  };
}

export function newWaveAudit(init: Partial<WaveAudit> = {}): WaveAudit {
  return {
    wave_name: init.wave_name ?? "",
    producer_declared: init.producer_declared ?? "",
    wave_verdict: init.wave_verdict ?? "pass",
    objects: init.objects ?? [],
    stats: init.stats ?? newWaveStats(),
    policy_result: init.policy_result ?? newPolicyResult(),
    footer: init.footer ?? newAuditFooter(),
  };
}
