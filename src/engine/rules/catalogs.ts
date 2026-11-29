// Typed, read-only wrappers over the rule catalogs exported from the reference by
// tools/golden/export_catalogs.py. The texts live only in ./data/*.json; nothing is typed here.
import docReferencesJson from "./data/doc_references.json";
import driftRulesJson from "./data/drift_rules.json";
import policyProfilesJson from "./data/policy_profiles.json";
import reportTextsJson from "./data/report_texts.json";
import suppressionIdsJson from "./data/suppression_ids.json";
import type { FindingSeverity, RulePhase } from "../models/enums";

export interface DriftRule {
  readonly rule_id: string;
  readonly category: string;
  readonly default_severity: FindingSeverity;
  readonly phase: RulePhase;
  readonly detector_key: string | null;
  readonly title_en: string;
  readonly title_de: string;
  readonly rationale_en: string;
  readonly rationale_de: string;
  readonly anchor_refs: readonly string[];
  readonly derived: boolean;
}

export interface DocRef {
  readonly key: string;
  readonly label_en: string;
  readonly label_de: string;
  readonly url: string;
}

export interface SuppressionEntry {
  readonly ident: string;
  readonly kind: string;
  readonly suppressing: boolean;
  readonly note_en: string;
  readonly note_de: string;
  readonly community_sourced: boolean;
  /** A known id that is reported for review and never as a failure (catalog 2026-11-29.1). */
  readonly review_only: boolean;
}

export interface PolicyProfile {
  readonly name: string;
  readonly allowed_suppressions: readonly string[];
  readonly note_en: string;
  readonly note_de: string;
}

export interface ReportText {
  readonly key: string;
  readonly text_en: string;
  readonly text_de: string;
}

/** Freezes every row (and its arrays) so the catalogs cannot be mutated by a consumer. */
function frozen<T extends object>(rows: readonly T[]): readonly T[] {
  for (const row of rows) {
    for (const value of Object.values(row)) if (Array.isArray(value)) Object.freeze(value);
    Object.freeze(row);
  }
  return Object.freeze([...rows]);
}

function byKey<T extends object, K extends keyof T>(rows: readonly T[], key: K): ReadonlyMap<string, T> {
  return new Map(rows.map((row) => [String(row[key]), row]));
}

export const CATALOG_VERSION: string = driftRulesJson.catalog_version;

export const DRIFT_RULES: readonly DriftRule[] = frozen(driftRulesJson.rules as unknown as DriftRule[]);
export const RULES_BY_ID: ReadonlyMap<string, DriftRule> = byKey(DRIFT_RULES, "rule_id");

const docRefs = frozen(docReferencesJson as DocRef[]);
export const DOC_REFERENCES: ReadonlyMap<string, DocRef> = byKey(docRefs, "key");

export const SUPPRESSION_CATALOG: readonly SuppressionEntry[] = frozen(suppressionIdsJson as SuppressionEntry[]);

export const POLICY_PROFILES: readonly PolicyProfile[] = frozen(policyProfilesJson as PolicyProfile[]);
export const PROFILES_BY_NAME: ReadonlyMap<string, PolicyProfile> = byKey(POLICY_PROFILES, "name");

const reportTexts = frozen(reportTextsJson as ReportText[]);
export const REPORT_TEXTS: ReadonlyMap<string, ReportText> = byKey(reportTexts, "key");
