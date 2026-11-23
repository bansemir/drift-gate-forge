// The single-object check and the rule list as tools (plan 3, Task 6; spec 5.8; rulings F16, F17).
// The first four tests are the brief's, with its umlauts written as escapes (the ASCII rule, F8).
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { checkObjectPair, DRIFT_RULES, EngineInputError } from "../../src/engine";
import { EXCERPT_KEEP } from "../../src/app/domain/storageFit";
import {
  checkObjectTool, CUT_MARK, listRulesTool, MAX_SOURCE_CHARS, MAX_TOOL_FINDINGS, METHOD_NOTE, NAME_REQUIRED, nameTooLong, rulesAnswer, RULES_NOTE,
  tooLarge, type ToolFinding,
} from "../../src/app/usecases/objectCheck";
import { MAX_OBJ_NAME } from "../../src/app/domain/inputs";

const OLD = "REPORT zdemo.\nAUTHORITY-CHECK OBJECT 'Z' ID 'ACTVT' FIELD '03'.\nWRITE 'x'.\n";
const NEW = "REPORT zdemo.\nWRITE 'x'.\n";

test("a single object pair is audited with the caller's own code in the answer", () => {
  const r = checkObjectTool({ objectType: "prog", objectName: "zdemo", oldSource: OLD, newSource: NEW });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.verdict).not.toBe("pass");
  expect(r.findings.length).toBeGreaterThan(0);
  expect(r.findings.some((f) => f.old_excerpt.includes("AUTHORITY-CHECK"))).toBe(true);
  expect(r.scope_note).toContain("Single-file check");
  expect(r.method_note).toContain("not a proof of correctness");
});

test("unchanged source passes; German is available", () => {
  expect(checkObjectTool({ objectType: "PROG", objectName: "ZDEMO", oldSource: OLD, newSource: OLD })).toMatchObject({ ok: true, verdict: "pass", findings: [] });
  const de = checkObjectTool({ objectType: "PROG", objectName: "ZDEMO", oldSource: OLD, newSource: NEW, language: "de" });
  expect(de.ok && de.scope_note).toContain("Einzeldatei-Pr\u00fcfung");
});

test("bad input is refused with a usable message", () => {
  expect(checkObjectTool({ objectType: "FUGR", objectName: "ZFG", oldSource: "", newSource: "" })).toMatchObject({ ok: false });
  expect(checkObjectTool({ objectType: "PROG", objectName: " ", oldSource: OLD, newSource: NEW })).toEqual({ ok: false, message: "objectName is required." });
  const big = checkObjectTool({ objectType: "PROG", objectName: "ZDEMO", oldSource: "x".repeat(MAX_SOURCE_CHARS + 1), newSource: NEW });
  expect(big).toEqual({ ok: false, message: tooLarge("en") });
});

test("the rule list contains exactly the active rules", () => {
  const rules = listRulesTool();
  expect(rules).toHaveLength(12);
  expect(rules.map((r) => r.rule_id)).toContain("DR-SUP-001");
  expect(listRulesTool("de").find((r) => r.rule_id === "DR-SUP-001")!.title).toBe("Neue Pr\u00fcfungs-Unterdr\u00fcckung hinzugef\u00fcgt");
});

/** The engine's own refusal of `call`, in both languages. */
function engineRefusal(call: () => unknown): { en: string; de: string } {
  try {
    call();
  } catch (e) {
    if (e instanceof EngineInputError) return { en: e.message_en, de: e.message_de };
  }
  throw new Error("the engine did not refuse");
}

describe("the refusals and the input (ruling F16)", () => {
  test("the size refusal is the brief's text while the bound is 200,000; both texts carry the bound", () => {
    // the brief's exact text; F17 may lower the bound after the site's cost check, and the texts follow it
    if (MAX_SOURCE_CHARS === 200_000) {
      expect(tooLarge("en")).toBe("Each source may be at most 200,000 characters. Check the object as part of an archive pair instead.");
      expect(tooLarge("de")).toBe("Jeder Quelltext darf h\u00f6chstens 200.000 Zeichen lang sein. Pr\u00fcfe das Objekt stattdessen als Teil eines Archivpaars.");
    }
    const en = MAX_SOURCE_CHARS.toString().replace(/\B(?=(\d{3})+$)/g, ",");
    expect(tooLarge("en")).toContain(` ${en} characters.`);
    expect(tooLarge("de")).toContain(` ${en.replaceAll(",", ".")} Zeichen `);
  });

  test("the object type is trimmed and upper-cased; the name comes back as the engine reads it back", () => {
    const r = checkObjectTool({ objectType: " clas\n", objectName: " zcl_demo ", oldSource: "CLASS zcl_demo IMPLEMENTATION.\nENDCLASS.\n", newSource: "CLASS zcl_demo IMPLEMENTATION.\nENDCLASS.\n" });
    expect(r).toMatchObject({ ok: true, object_type: "CLAS", object_name: "ZCL_DEMO", verdict: "pass", change: "unchanged", findings_total: 0, findings_shown: 0 });
    expect(checkObjectTool({ objectType: "Intf", objectName: "zif_x", oldSource: "", newSource: "" })).toMatchObject({ ok: true, object_type: "INTF", object_name: "ZIF_X" });
  });

  test("an unsupported type, a name the engine cannot write and a source that is no text get the engine's texts, in the asked language", () => {
    const fugr = engineRefusal(() => checkObjectPair("FUGR" as never, "ZFG", "", ""));
    expect(fugr.en).toBe("Single-object checks support PROG, CLAS and INTF sources only.");
    for (const lang of ["en", "de"] as const) {
      for (const objectType of ["FUGR", "UNKNOWN", "CLASS", "", 7, undefined]) {
        expect(checkObjectTool({ objectType, objectName: "ZFG", oldSource: "", newSource: "", language: lang }), String(objectType)).toEqual({ ok: false, message: fugr[lang] });
      }
      const name = engineRefusal(() => checkObjectPair("PROG", "Z\u0000X", "", ""));
      expect(checkObjectTool({ objectType: "PROG", objectName: "Z\u0000X", oldSource: "", newSource: "", language: lang })).toEqual({ ok: false, message: name[lang] });
      const source = engineRefusal(() => checkObjectPair("PROG", "Z", undefined as never, ""));
      for (const [oldSource, newSource] of [[undefined, NEW], [OLD, 42], [null, null]]) {
        expect(checkObjectTool({ objectType: "PROG", objectName: "ZDEMO", oldSource, newSource, language: lang })).toEqual({ ok: false, message: source[lang] });
      }
    }
  });

  test("the name is required and bounded, in English and German", () => {
    for (const objectName of ["", "   ", "\n", undefined, null, 5]) {
      expect(checkObjectTool({ objectType: "PROG", objectName, oldSource: OLD, newSource: NEW })).toEqual({ ok: false, message: NAME_REQUIRED.en });
      expect(checkObjectTool({ objectType: "PROG", objectName, oldSource: OLD, newSource: NEW, language: "de" })).toEqual({ ok: false, message: NAME_REQUIRED.de });
    }
    expect(NAME_REQUIRED.de).toBe("objectName ist erforderlich.");
    const longName = "Z".repeat(MAX_OBJ_NAME + 1);
    expect(checkObjectTool({ objectType: "PROG", objectName: longName, oldSource: OLD, newSource: NEW })).toEqual({ ok: false, message: nameTooLong("en") });
    expect(checkObjectTool({ objectType: "PROG", objectName: longName, oldSource: OLD, newSource: NEW, language: "de" })).toEqual({ ok: false, message: nameTooLong("de") });
    expect(nameTooLong("en")).toBe("objectName may be at most 1,024 characters.");
    expect(checkObjectTool({ objectType: "PROG", objectName: "Z".repeat(MAX_OBJ_NAME), oldSource: OLD, newSource: NEW })).toMatchObject({ ok: true });
  });

  test("the language input is read as the actions read it (actionLanguage)", () => {
    for (const language of ["de", "DE", "de-DE", "de_CH", "German", "deutsch"]) {
      expect(checkObjectTool({ objectType: "PROG", objectName: " ", oldSource: OLD, newSource: NEW, language }), language).toEqual({ ok: false, message: NAME_REQUIRED.de });
      expect(listRulesTool(language)[0]!.title, language).toBe(DRIFT_RULES.find((r) => r.detector_key !== null)!.title_de);
    }
    for (const language of ["en", "fr", "", undefined, 42, "germany"]) {
      expect(checkObjectTool({ objectType: "PROG", objectName: " ", oldSource: OLD, newSource: NEW, language }), String(language)).toEqual({ ok: false, message: NAME_REQUIRED.en });
    }
  });

  test("the size bound counts code points and applies to each source", () => {
    const astral = "\u{1F600}";
    const atBound = `*${astral.repeat(MAX_SOURCE_CHARS - 1)}`;
    expect(atBound.length).toBeGreaterThan(MAX_SOURCE_CHARS);
    expect(checkObjectTool({ objectType: "PROG", objectName: "ZDEMO", oldSource: atBound, newSource: NEW })).toMatchObject({ ok: true });
    for (const lang of ["en", "de"] as const) {
      const over = `${atBound}x`;
      expect(checkObjectTool({ objectType: "PROG", objectName: "ZDEMO", oldSource: over, newSource: NEW, language: lang })).toEqual({ ok: false, message: tooLarge(lang) });
      expect(checkObjectTool({ objectType: "PROG", objectName: "ZDEMO", oldSource: NEW, newSource: over, language: lang })).toEqual({ ok: false, message: tooLarge(lang) });
    }
  });
});

describe("the answer (ruling F16)", () => {
  const FINDING_KEYS = ["detail", "file", "line_end", "line_start", "new_excerpt", "old_excerpt", "rule_id", "severity", "title"];

  test("the brief's fields and no others; the title from the catalog, the detail from the engine, in the asked language", () => {
    for (const lang of ["en", "de"] as const) {
      const r = checkObjectTool({ objectType: "PROG", objectName: "zdemo", oldSource: OLD, newSource: NEW, language: lang });
      if (!r.ok) throw new Error(r.message);
      expect(Object.keys(r).sort()).toEqual(["change", "findings", "findings_shown", "findings_total", "method_note", "object_name", "object_type", "ok", "scope_note", "verdict"]);
      expect(r).toMatchObject({ object_type: "PROG", object_name: "ZDEMO", change: "changed", verdict: "fail", findings_total: 1, findings_shown: 1, method_note: METHOD_NOTE[lang] });
      const engine = checkObjectPair("PROG", "zdemo", OLD, NEW);
      const f = engine.object.findings[0]!;
      expect(r.scope_note).toBe(lang === "de" ? engine.scope_note_de : engine.scope_note_en);
      const want: ToolFinding = {
        rule_id: "DR-AUTH-001", severity: "fail", title: lang === "de" ? DRIFT_RULES.find((x) => x.rule_id === "DR-AUTH-001")!.title_de : "AUTHORITY-CHECK removed",
        detail: lang === "de" ? f.detail_de : f.detail_en, file: "zdemo.prog.abap", line_start: f.evidence.line_start, line_end: f.evidence.line_end,
        old_excerpt: f.evidence.old_excerpt, new_excerpt: f.evidence.new_excerpt,
      };
      expect(r.findings).toEqual([want]);
      expect(Object.keys(r.findings[0]!).sort()).toEqual(FINDING_KEYS);
      expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    }
  });

  test("the method note follows the wording rules", () => {
    expect(METHOD_NOTE.en).toBe("Deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness. A PASS means that no rule found drift in this file.");
    for (const t of [METHOD_NOTE.en, METHOD_NOTE.de]) expect(t).not.toMatch(/guarantee|verified correct|AI-powered/i);
    expect(METHOD_NOTE.de).toContain("kein Beweis");
  });

  test("FAIL findings come first, then REVIEW, then INFO, each in the engine's order", () => {
    const old = "REPORT z.\nCALL FUNCTION 'ENQUEUE_EZ'.\nlv = 1.\n";
    const neu = "REPORT z.\nlv = 1. \"#EC CI_NOORDER\n";
    // the engine reports the REVIEW finding first here
    expect(checkObjectPair("PROG", "z", old, neu).object.findings.map((f) => f.severity)).toEqual(["review", "fail"]);
    const r = checkObjectTool({ objectType: "PROG", objectName: "z", oldSource: old, newSource: neu });
    expect(r.ok && r.findings.map((f) => [f.rule_id, f.severity])).toEqual([["DR-SUP-001", "fail"], ["DR-LCK-001", "review"]]);
  });

  test("at most MAX_TOOL_FINDINGS findings, FAIL first, with the total", () => {
    expect(MAX_TOOL_FINDINGS).toBe(50);
    const forms = (p: string) => Array.from({ length: 3 }, (_, j) => `FORM ${p}${j}.\n  lv = ${j}.\n  WRITE lv.\nENDFORM.\n`).join("");
    const lines = (n: number, sup: boolean) => Array.from({ length: n }, (_, i) => (sup ? `lv = ${i}. "#EC CI_NOORDER\n` : `lv = ${i}.\n`)).join("");
    // three renamed FORMs (REVIEW) before 60 new suppressions (FAIL)
    const r = checkObjectTool({
      objectType: "PROG", objectName: "z", oldSource: `REPORT z.\nDATA lv TYPE i.\n${forms("f")}${lines(60, false)}`, newSource: `REPORT z.\nDATA lv TYPE i.\n${forms("g")}${lines(60, true)}`,
    });
    if (!r.ok) throw new Error(r.message);
    expect(r.findings_total).toBe(63);
    expect(r.findings_shown).toBe(MAX_TOOL_FINDINGS);
    expect(r.findings).toHaveLength(MAX_TOOL_FINDINGS);
    expect(r.findings.every((f) => f.severity === "fail")).toBe(true);
  });

  test("every excerpt and detail text is at most EXCERPT_KEEP code points; a cut one ends with the mark", () => {
    const longOld = `REPORT z.\nAUTHORITY-CHECK OBJECT 'Z' ID 'ACTVT' FIELD '${"\u00e4".repeat(EXCERPT_KEEP)}\u{1F600}'.\nWRITE 'x'.\n`;
    const r = checkObjectTool({ objectType: "PROG", objectName: "z", oldSource: longOld, newSource: "REPORT z.\nWRITE 'x'.\n" });
    if (!r.ok) throw new Error(r.message);
    const f = r.findings[0]!;
    expect(Array.from(f.old_excerpt)).toHaveLength(EXCERPT_KEEP);
    expect(f.old_excerpt.endsWith(CUT_MARK)).toBe(true);
    expect(f.old_excerpt.startsWith("AUTHORITY-CHECK OBJECT 'Z'")).toBe(true);
    for (const g of r.findings) for (const s of [g.old_excerpt, g.new_excerpt, g.detail]) expect(Array.from(s).length).toBeLessThanOrEqual(EXCERPT_KEEP);
    // a surrogate pair is never split at the cut
    const astral = `REPORT z.\nAUTHORITY-CHECK OBJECT 'Z' ID 'A' FIELD '${"\u{1F600}".repeat(EXCERPT_KEEP)}'.\n`;
    const a = checkObjectTool({ objectType: "PROG", objectName: "z", oldSource: astral, newSource: "REPORT z.\n" });
    if (!a.ok) throw new Error(a.message);
    expect(a.findings[0]!.old_excerpt).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
    expect(Array.from(a.findings[0]!.old_excerpt)).toHaveLength(EXCERPT_KEEP);
  });

  test("the call stores and reads nothing: equal calls give equal answers and change no argument", () => {
    const input = { objectType: "prog", objectName: "zdemo", oldSource: OLD, newSource: NEW };
    const copy = { ...input };
    expect(checkObjectTool(input)).toEqual(checkObjectTool(input));
    expect(input).toEqual(copy);
  });
});

describe("the rule list", () => {
  test("every rule with a detector, in the catalog's order, with its default severity, title and category", () => {
    const active = DRIFT_RULES.filter((r) => r.detector_key !== null);
    for (const lang of ["en", "de"] as const) {
      expect(listRulesTool(lang)).toEqual(active.map((r) => ({ rule_id: r.rule_id, severity: r.default_severity, title: lang === "de" ? r.title_de : r.title_en, category: r.category })));
    }
    expect(listRulesTool().map((r) => r.rule_id)).not.toContain("DR-DB-003");
  });

  test("the action's answer: ok, the rules, the total and a note in the asked language", () => {
    for (const lang of ["en", "de"] as const) {
      expect(rulesAnswer(lang)).toEqual({ ok: true, rules: listRulesTool(lang), rules_total: 12, note: RULES_NOTE[lang] });
    }
    expect(RULES_NOTE.en).toContain("deterministic heuristic audit");
    expect(RULES_NOTE.en).toContain("explain-rule");
  });
});

describe("the open skill file for coding agents (docs/skill/drift-gate/SKILL.md, brief Step 4)", () => {
  const skill = readFileSync("docs/skill/drift-gate/SKILL.md", "utf8");

  test("front matter: the name and a one-line description that says when to use it", () => {
    const m = /^---\nname: drift-gate\ndescription: ([^\n]+)\n---\n/.exec(skill);
    expect(m).not.toBeNull();
    expect(m![1]).toContain("before you report a change to SAP ABAP code as done");
  });

  test("the rule, how to read the result, no approval, and the method note", () => {
    const flat = skill.replace(/\s+/g, " ");
    expect(flat).toContain("call `check-object` with the source before and after your change for every object you edited.");
    expect(flat).toContain("**FAIL**: do not report the change as done. Show the findings");
    expect(flat).toContain("**REVIEW**: you may report the change as done only together with the findings and the statement that a person must decide");
    expect(flat).toContain("**PASS**: report that no rule found drift in this file. Never say that the change is correct");
    expect(flat).toContain("You cannot approve anything. Approval happens in Jira");
    expect(flat).toContain(METHOD_NOTE.en.replace("Deterministic heuristic audit with REVIEW escalation. ", ""));
    expect(flat).toContain("deterministic heuristic audit with REVIEW escalation");
    expect(skill).not.toMatch(/guarantee|verified correct|AI-powered/i);
    expect(skill.match(/\b[A-Z][A-Z0-9_]*-[1-9][0-9]*\b/g) ?? []).toEqual([]);
    expect(/^[\x00-\x7f]*$/.test(skill)).toBe(true);
  });
});
