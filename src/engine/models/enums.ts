// String unions with the reference's enum values (app/models/enums.py).

export type Language = "en" | "de";

export type ObjType = "CLAS" | "INTF" | "PROG" | "FUGR" | "UNKNOWN";

export type FileRole =
  | "main_abap"
  | "locals_def"
  | "locals_imp"
  | "macros"
  | "testclasses"
  | "metadata_xml"
  | "metadata_aff_json"
  | "screen"
  | "fm_abap"
  | "include_abap"
  | "include_xml"
  | "i18n"
  | "other";

export type ObjectChange = "changed" | "new" | "deleted" | "unchanged";

export type ContainerMatchKind = "matched" | "renamed" | "added" | "removed";

export type MatchConfidence = "exact" | "unique" | "ambiguous" | "unmatched";

export type FindingSeverity = "info" | "review" | "fail";

export type ObjectVerdict = "pass" | "review" | "fail";

export type Producer =
  | "sap_ccm_agent"
  | "joule_abap_ai"
  | "smartshift"
  | "panaya"
  | "copilot_generic"
  | "other"
  | "unknown";

export type TargetRelease =
  | "pce_2022"
  | "pce_2023"
  | "pce_2025"
  | "cloud_latest"
  | "btp"
  | "pre_2022_or_ecc";

export type RulePhase = "1" | "2" | "3";
