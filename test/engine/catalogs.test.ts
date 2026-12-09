import { expect, test } from "vitest";
import { CATALOG_VERSION, DOC_REFERENCES, DRIFT_RULES, POLICY_PROFILES, REPORT_TEXTS, SUPPRESSION_CATALOG } from "../../src/engine/rules/catalogs";

const KEYS = ["db_order_by", "db_where_conjunct", "sig_fugr", "auth_count", "txn_commit_in_select",
  "lock_count", "sup_new", "hyg_encoding", "hyg_family", "str_renamed", "side_deleted", "met_changed",
  "db_unpaired", "side_new"];

test("catalog matches the pinned reference", () => {
  expect(CATALOG_VERSION).toBe("2026-12-09.1");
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

test("catalog 2026-12-09.1: the texts of the round (generated from the reference, pinned here)", () => {
  // DR-SIG-001 names the input parameters: a new EXPORTING parameter no longer breaks a caller
  const sig = DRIFT_RULES.find((r) => r.rule_id === "DR-SIG-001")!;
  expect(sig.rationale_en).toContain("new mandatory input parameter");
  expect(sig.rationale_de).toContain("neuer Pflicht-Eingabeparameter");
  // four documentation labels, keys and URLs kept
  expect(DOC_REFERENCES.get("note_1785057")!.label_en).toBe("SAP Note 1785057 (recommendations for migrating suite systems to SAP HANA)");
  expect(DOC_REFERENCES.get("note_1912445")!.label_en).toBe("SAP Note 1912445 (ABAP custom code migration for SAP HANA)");
  expect(DOC_REFERENCES.get("cva_1160")!.label_en).toBe("SAP KBA 3357888 (check failures during ATC check with check variant SLIN_SEC)");
  expect(DOC_REFERENCES.get("cva_1160")!.url).toBe("https://me.sap.com/notes/3357888");
  expect(DOC_REFERENCES.get("arxiv_2601_15188")!.label_en).toContain("background on AI-generated ABAP, not specific to one rule");
  // two German report labels
  const text = (key: string) => REPORT_TEXTS.get(key)!;
  expect(text("producer_declared_label").text_de).toBe("Erzeuger (deklariert)");
  expect(text("format_drift_downgrade_marker").text_de).toBe("FEHLGESCHLAGEN\u2192PR\u00dcFEN herabgestuft");
  // the closing sentence names no regulation
  expect(text("disclaimer_art4").text_en).toBe(
    "This report is a record of the human review of an AI-assisted code change, for internal AI governance. It does not establish compliance with any regulation.",
  );
  expect(text("disclaimer_art4").text_de).toBe(
    "Dieser Bericht dokumentiert die menschliche Pr\u00fcfung einer mit KI-Unterst\u00fctzung vorgenommenen Code-\u00c4nderung f\u00fcr die interne KI-Governance. Er ist kein Nachweis der Einhaltung gesetzlicher Vorschriften.",
  );
});
