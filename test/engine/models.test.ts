import { expect, test } from "vitest";
import { newEvidence, newFinding, newObjectAudit, newWaveAudit } from "../../src/engine/models/audit";
import { defaultWaveConfig } from "../../src/engine/models/request";
import { familyKey } from "../../src/engine/models/parsed";
import { ENGINE_VERSION } from "../../src/engine";
import { loadCalls } from "./helpers/golden";

test("factories fill the reference's defaults", () => {
  const f = newFinding({ rule_id: "DR-X-001", severity: "info", title_en: "t", title_de: "t" });
  expect(f).toEqual({
    rule_id: "DR-X-001", severity: "info", title_en: "t", title_de: "t", detail_en: "", detail_de: "",
    match_confidence: null, derived_rule: false, anchors: [], tags: [],
    evidence: { old_excerpt: "", new_excerpt: "", file: "", line_start: 0, line_end: 0 },
  });
  expect(newFinding({ rule_id: "a", severity: "fail", title_en: "", title_de: "" }).tags).not.toBe(f.tags);
  expect(newEvidence({ file: "x" }).file).toBe("x");
  const w = newWaveAudit();
  expect(w.wave_verdict).toBe("pass");
  expect(w.policy_result).toEqual({ profile_name: "default", dropped: [] });
  expect(w.footer.app_version).toBe(ENGINE_VERSION);
  expect(w.stats.objects_total).toBe(0);
  expect(defaultWaveConfig()).toEqual({
    wave_name: "wave", producer: "unknown", target_release: "pce_2023", policy_profile: "default", language: "en",
  });
  expect(familyKey("CLAS", "ZCL_T")).toBe("CLAS\u0000ZCL_T");
});

test("factories build objects with the reference's field order (the reference's JSON key order)", () => {
  const audits = loadCalls("run_audit").filter((c) => c.raises === null);
  const wave = audits[0]!.result as Record<string, unknown>;
  expect(Object.keys(newWaveAudit())).toEqual(Object.keys(wave));
  expect(Object.keys(newWaveAudit().stats)).toEqual(Object.keys(wave.stats as object));
  expect(Object.keys(newWaveAudit().footer)).toEqual(Object.keys(wave.footer as object));
  const obj = audits.flatMap((c) => (c.result as { objects: unknown[] }).objects)[0] as Record<string, unknown>;
  expect(Object.keys(newObjectAudit({ obj_type: "CLAS", obj_name: "A", change: "new", verdict: "pass" }))).toEqual(Object.keys(obj));
  const finding = audits
    .flatMap((c) => (c.result as { objects: { findings: unknown[] }[] }).objects)
    .flatMap((o) => o.findings)[0] as Record<string, unknown> | undefined;
  expect(finding).toBeDefined();
  expect(Object.keys(newFinding({ rule_id: "r", severity: "fail", title_en: "", title_de: "" }))).toEqual(Object.keys(finding!));
  expect(Object.keys(newEvidence())).toEqual(Object.keys(finding!.evidence as object));
});
