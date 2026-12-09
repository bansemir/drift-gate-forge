import { describe, expect, test } from "vitest";
import { renderMarkdown } from "../../src/engine/formatter/output";
import {
  newEvidence,
  newFinding,
  newObjectAudit,
  newWaveAudit,
  type WaveAudit,
} from "../../src/engine/models/audit";
import type { Language } from "../../src/engine/models/enums";
import { loadCalls, replay } from "./helpers/golden";

describe("render_markdown", () => replay("render_markdown", renderMarkdown));

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

function oneFinding(overrides: Record<string, unknown> = {}, objOverrides: Record<string, unknown> = {}): WaveAudit {
  return newWaveAudit({
    wave_name: "w",
    objects: [
      newObjectAudit({
        obj_type: "CLAS",
        obj_name: "ZCL_A",
        change: "changed",
        verdict: "fail",
        findings: [
          newFinding({
            rule_id: "DR-X",
            severity: "fail",
            title_en: "t",
            title_de: "t",
            evidence: newEvidence({ file: "a.abap", line_start: 1, line_end: 1 }),
            ...overrides,
          }),
        ],
        ...objOverrides,
      }),
    ],
  });
}

describe("render_markdown: what a record cannot say", () => {
  const demoRecord = loadCalls("render_markdown").find((r) => r.tag.includes("covers_real_detector_text"))!;
  const demo = demoRecord.args[0] as WaveAudit;

  test("rendering reads the audit and changes nothing: a frozen audit renders, twice, to the same string", () => {
    const frozen = deepFreeze(structuredClone(demo));
    for (const lang of ["en", "de"] as const) {
      const first = renderMarkdown(frozen, lang);
      expect(renderMarkdown(frozen, lang)).toBe(first);
      expect(first).toBe(renderMarkdown(structuredClone(demo), lang));
    }
  });

  test("a language other than en renders the German report, as `lang is Language.EN` does", () => {
    const german = renderMarkdown(demo, "de");
    for (const other of ["fr", "", "EN", "de-DE"]) {
      expect(renderMarkdown(demo, other as Language), other).toBe(german);
    }
  });

  test("a verdict, severity, change or confidence outside the label tables is a KeyError, not rendered text", () => {
    expect(() => renderMarkdown(oneFinding({ severity: "bogus" }), "en")).toThrow(/KeyError: bogus/);
    expect(() => renderMarkdown(oneFinding({ match_confidence: "bogus" }), "en")).toThrow(/KeyError: bogus/);
    expect(() => renderMarkdown(oneFinding({}, { change: "bogus" }), "de")).toThrow(/KeyError: bogus/);
    expect(() => renderMarkdown(oneFinding({}, { verdict: "bogus" }), "de")).toThrow(/KeyError: bogus/);
    expect(() => renderMarkdown(newWaveAudit({ wave_verdict: "bogus" as never }), "en")).toThrow(/KeyError: bogus/);
  });

  test("an object type and a producer outside their tables are echoed as they are", () => {
    const md = renderMarkdown(
      { ...oneFinding({}, { obj_type: "TABL" as never }), producer_declared: "my own tool" },
      "de",
    );
    expect(md).toContain("### TABL ZCL_A");
    expect(md).toContain("| ZCL_A | TABL | ");
    expect(md).toContain("Erzeuger (deklariert): my own tool (");
  });

  test("an unknown anchor renders its key, a name that is a prototype key included", () => {
    const md = renderMarkdown(oneFinding({ anchors: ["no_such_key", "constructor", "__proto__"] }), "en");
    expect(md).toContain("  - unknown reference (no_such_key)\n  - unknown reference (constructor)\n  - unknown reference (__proto__)");
  });

  test("the report escapes nothing: pipes, backticks, headings, HTML and fences go in as they are", () => {
    const hostile = "a|b `c` # d <i>e</i> ```";
    const md = renderMarkdown(
      oneFinding(
        { detail_en: hostile, evidence: newEvidence({ old_excerpt: hostile, new_excerpt: "x\r\ny" }) },
        { obj_name: hostile },
      ),
      "en",
    );
    expect(md).toContain(`| ${hostile} | CLAS | `);
    expect(md).toContain(`### CLAS ${hostile}\n`);
    expect(md).toContain(`\n\n${hostile}\n\n`);
    expect(md).toContain("Evidence (old):\n```abap\n" + hostile + "\n```\nEvidence (new):\n```abap\nx\r\ny\n```");
  });

  test("the corpus holds the extra:report records, both languages of every case", () => {
    const tags = loadCalls("render_markdown")
      .map((r) => r.tag)
      .filter((tag) => tag.startsWith("extra:report:"));
    expect(tags.length).toBeGreaterThanOrEqual(500);
    expect(new Set(tags).size).toBeGreaterThanOrEqual(280);
  });
});

// --- the closing sentence of catalog 2026-12-09.1 (reference tests/test_report.py) ---------------------------

const DISCLAIMER: Record<Language, string> = {
  en:
    "This report is a record of the human review of an AI-assisted code change, for internal AI governance. " +
    "It does not establish compliance with any regulation.",
  de:
    "Dieser Bericht dokumentiert die menschliche Pr\u00fcfung einer mit KI-Unterst\u00fctzung vorgenommenen Code-\u00c4nderung f\u00fcr die interne " +
    "KI-Governance. Er ist kein Nachweis der Einhaltung gesetzlicher Vorschriften.",
};

const cleanAudit = (): WaveAudit =>
  newWaveAudit({
    wave_name: "w1",
    objects: [newObjectAudit({ obj_type: "CLAS", obj_name: "ZCL_A", change: "changed", verdict: "pass" })],
  });

describe("the closing sentence is neutral and names no regulation", () => {
  test("both languages carry it, with the heuristic disclaimer", () => {
    for (const lang of ["en", "de"] as const) {
      const md = renderMarkdown(cleanAudit(), lang);
      expect(md, lang).toContain(DISCLAIMER[lang]);
      expect(md.toLowerCase(), lang).toMatch(/heuristic|heuristisch/);
    }
  });

  test("no regulation and no evidence claim", () => {
    for (const lang of ["en", "de"] as const) {
      const md = renderMarkdown(cleanAudit(), lang);
      expect(md, lang).toContain(DISCLAIMER[lang]);
      for (const word of ["Art. 4", "AI Act", "AI-Act", "Nachweisbaustein", "evidence building block"]) expect(md, `${lang} ${word}`).not.toContain(word);
    }
  });

  test("an empty wave keeps it", () => {
    for (const lang of ["en", "de"] as const) {
      expect(renderMarkdown(newWaveAudit({ wave_name: "empty" }), lang), lang).toContain(DISCLAIMER[lang]);
    }
  });

  test("the proof wording stays out of the report", () => {
    for (const lang of ["en", "de"] as const) {
      const low = renderMarkdown(cleanAudit(), lang).toLowerCase();
      expect(low, lang).not.toContain("proof");
      expect(low, lang).not.toContain("bewiesen");
    }
  });
});
