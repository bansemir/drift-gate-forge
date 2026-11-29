import { expect, test } from "vitest";
import { CATALOG_VERSION, DOC_REFERENCES, DRIFT_RULES, POLICY_PROFILES, REPORT_TEXTS, SUPPRESSION_CATALOG } from "../../src/engine/rules/catalogs";

const KEYS = ["db_order_by", "db_where_conjunct", "sig_fugr", "auth_count", "txn_commit_in_select",
  "lock_count", "sup_new", "hyg_encoding", "hyg_family", "str_renamed", "side_deleted", "met_changed",
  "db_unpaired", "side_new"];

test("catalog matches the pinned reference", () => {
  expect(CATALOG_VERSION).toBe("2026-11-29.1");
  expect(DRIFT_RULES).toHaveLength(27);
  expect(DRIFT_RULES.filter((r) => r.detector_key !== null).map((r) => r.detector_key).sort()).toEqual([...KEYS].sort());
  expect(DRIFT_RULES.find((r) => r.rule_id === "DR-SUP-001")!.title_de).toBe("Neue Pr\u00fcfungs-Unterdr\u00fcckung hinzugef\u00fcgt");
});

test("the five catalogs have the pinned sizes", () => {
  expect(DRIFT_RULES).toHaveLength(27);
  expect(DRIFT_RULES.filter((r) => r.detector_key !== null)).toHaveLength(14);
  expect(DOC_REFERENCES.size).toBe(17);
  expect(SUPPRESSION_CATALOG).toHaveLength(11);
  expect(POLICY_PROFILES).toHaveLength(1);
  expect(REPORT_TEXTS.size).toBe(86);
});

test("rule ids are unique and every anchor resolves", () => {
  expect(new Set(DRIFT_RULES.map((r) => r.rule_id)).size).toBe(DRIFT_RULES.length);
  for (const r of DRIFT_RULES) for (const a of r.anchor_refs) expect(DOC_REFERENCES.has(a), `${r.rule_id}:${a}`).toBe(true);
});

test("every English text has a German twin", () => {
  const rows: Record<string, unknown>[] = [...DRIFT_RULES, ...DOC_REFERENCES.values(), ...SUPPRESSION_CATALOG, ...POLICY_PROFILES, ...REPORT_TEXTS.values()] as never;
  for (const row of rows) for (const [k, v] of Object.entries(row)) {
    if (!k.endsWith("_en")) continue;
    expect(String(v).trim(), k).not.toBe("");
    expect(String(row[k.slice(0, -3) + "_de"] ?? "").trim(), k).not.toBe("");
  }
});

test("the default policy allows only the cosmetic suppressions", () => {
  expect(POLICY_PROFILES.find((p) => p.name === "default")!.allowed_suppressions).toEqual(["NO_TEXT", "NEEDED", "NOTEXT"]);
});

test("catalog 2026-11-29.1: two review rules, and two known ids that are reviewed, never failed", () => {
  for (const id of ["DR-DB-005", "DR-OBJ-002"]) {
    const rule = DRIFT_RULES.find((r) => r.rule_id === id)!;
    expect(rule.default_severity, id).toBe("review");
    expect(rule.detector_key, id).not.toBeNull();
    expect(rule.derived, id).toBe(false);
  }
  expect(SUPPRESSION_CATALOG.filter((e) => e.review_only).map((e) => e.ident).sort()).toEqual(["FM_SUBRC_OK", "NO_HANDLER"]);
  for (const e of SUPPRESSION_CATALOG) expect(typeof e.review_only, e.ident).toBe("boolean");
});
