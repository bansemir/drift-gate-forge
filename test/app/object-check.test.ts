// The single-object check and the rule list as tools (plan 3, Task 6; spec 5.8; rulings F16, F17).
// The first four tests are the brief's, with its umlauts written as escapes (the ASCII rule, F8).
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { checkObjectPair, DRIFT_RULES, EngineInputError } from "../../src/engine";
import { EXCERPT_KEEP } from "../../src/app/domain/storageFit";
import {
  checkObjectTool, COMPACT_KEEP, CUT_MARK, fitFindings, listRulesTool, MAX_ANSWER_BYTES, MAX_SOURCE_CHARS, MAX_TOOL_FINDINGS, METHOD_NOTE, NAME_REQUIRED,
  nameTooLong, rulesAnswer, RULES_NOTE, tooLarge, type ToolFinding,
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

test("an empty old source: the scope note says that a new object cannot be audited here", () => {
  // In an archive run a new object is always REVIEW (DR-OBJ-002). This tool compares two sources:
  // against an empty one the engine sees a changed file and finds nothing to compare, so the
  // answer would read as a PASS for code nobody looked at (review of 2026-11-29, finding 4).
  const fresh = "REPORT znew.\nDELETE FROM zpm_order.\nCOMMIT WORK.\n";
  for (const [lang, phrase] of [["en", "cannot audit a new object"], ["de", "kann ein neues Objekt nicht pr\u00fcfen"]] as const) {
    for (const oldSource of ["", "  \n"]) {
      const r = checkObjectTool({ objectType: "PROG", objectName: "ZNEW", oldSource, newSource: fresh, language: lang });
      if (!r.ok) throw new Error(r.message);
      expect(r.scope_note).toContain(phrase);
      expect(r.scope_note).toContain("DR-OBJ-002");
      expect(r.scope_note).toBe(`${lang === "de" ? "Einzeldatei" : "Single-file"}${r.scope_note.slice(11)}`); // the engine's note stays first
    }
    const changed = checkObjectTool({ objectType: "PROG", objectName: "ZNEW", oldSource: "REPORT znew.\n", newSource: fresh, language: lang });
    if (!changed.ok) throw new Error(changed.message);
    expect(changed.scope_note).not.toContain("DR-OBJ-002");
  }
});

test("the rule list contains exactly the active rules", () => {
  const rules = listRulesTool();
  expect(rules).toHaveLength(14);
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
  test("the bound is 100,000 characters (ruling P3-6, amending F17) and the size refusal is the brief's text with it, in both languages", () => {
    expect(MAX_SOURCE_CHARS).toBe(100_000);
    expect(tooLarge("en")).toBe("Each source may be at most 100,000 characters. Check the object as part of an archive pair instead.");
    expect(tooLarge("de")).toBe("Jeder Quelltext darf h\u00f6chstens 100.000 Zeichen lang sein. Pr\u00fcfe das Objekt stattdessen als Teil eines Archivpaars.");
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
    const input = {
      objectType: "PROG", objectName: "z", oldSource: `REPORT z.\nDATA lv TYPE i.\n${forms("f")}${lines(60, false)}`, newSource: `REPORT z.\nDATA lv TYPE i.\n${forms("g")}${lines(60, true)}`,
    };
    // the count bound alone, without the size budget (cut B exit check)
    const r = checkObjectTool(input, Number.POSITIVE_INFINITY);
    if (!r.ok) throw new Error(r.message);
    expect(r.findings_total).toBe(63);
    expect(r.findings_shown).toBe(MAX_TOOL_FINDINGS);
    expect(r.findings).toHaveLength(MAX_TOOL_FINDINGS);
    expect(r.findings.every((f) => f.severity === "fail")).toBe(true);
    expect(r.findings_note).toBe("Shown 50 of 63 findings, FAIL first. Check the object as part of an archive pair on a Jira work item to see all of them.");
    // with the budget, 50 such findings (about 430 bytes each) do not all fit: fewer, still FAIL first
    const b = checkObjectTool(input);
    if (!b.ok) throw new Error(b.message);
    expect(b.findings_shown).toBeLessThan(MAX_TOOL_FINDINGS);
    expect(b.findings).toEqual(r.findings.slice(0, b.findings_shown));
    expect(b.findings_note).toBe(`Shown ${b.findings_shown} of 63 findings, FAIL first. Check the object as part of an archive pair on a Jira work item to see all of them.`);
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

// cut B exit check (the Task 6 review's minor 3): the answer had per-field bounds only, about 300,000
// code points in the worst case, while Claude Code hands an MCP tool answer above 25,000 tokens (its
// default) or 50,000 characters over as a file. The answer now has a total budget in UTF-8 bytes.
describe("the answer's total size (MAX_ANSWER_BYTES)", () => {
  /** A finding of the tool's shape with `text` as its detail and both excerpts. */
  const synthetic = (i: number, text: string): ToolFinding => ({
    rule_id: "DR-SUP-001", severity: "fail", title: "New check suppression added", detail: text, file: "src/z.prog.abap",
    line_start: i, line_end: i, old_excerpt: text, new_excerpt: text,
  });
  const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

  test("the budget is 20,000 bytes and a compact finding keeps 200 code points of each text", () => {
    expect(MAX_ANSWER_BYTES).toBe(20_000);
    expect(COMPACT_KEEP).toBe(200);
  });

  test("fitFindings keeps a prefix in order, each in full while it fits, else compact; it stops at the first that fits in neither", () => {
    const small = [1, 2, 3].map((i) => synthetic(i, "x"));
    expect(fitFindings(100, small, 100_000)).toEqual(small);
    // exactly at the budget: base + the findings + the commas between them
    const exact = 100 + small.reduce((n, f) => n + bytes(f), 0) + 2;
    expect(fitFindings(100, small, exact)).toEqual(small);
    expect(fitFindings(100, small, exact - 1)).toHaveLength(2);
    // a finding too large in full is shown compact, its texts cut with the mark; the next small one still follows
    const huge = synthetic(1, "\u0001".repeat(EXCERPT_KEEP));
    expect(bytes(huge)).toBeGreaterThan(MAX_ANSWER_BYTES);
    const fitted = fitFindings(1_000, [huge, synthetic(2, "y")]);
    expect(fitted).toHaveLength(2);
    for (const s of [fitted[0]!.detail, fitted[0]!.old_excerpt, fitted[0]!.new_excerpt]) {
      expect(Array.from(s)).toHaveLength(COMPACT_KEEP);
      expect(s.endsWith(CUT_MARK)).toBe(true);
    }
    expect(fitted[0]).toMatchObject({ rule_id: "DR-SUP-001", line_start: 1, file: "src/z.prog.abap" });
    expect(fitted[1]).toEqual(synthetic(2, "y"));
    // nothing fits: no finding at all, never a later one out of order
    expect(fitFindings(MAX_ANSWER_BYTES, [huge, synthetic(2, "y")])).toEqual([]);
  });

  test("an answer with many long findings stays within the budget, FAIL first, with the total and a note", () => {
    const stmt = (i: number) => `AUTHORITY-CHECK OBJECT 'Z${i}' ID 'ACTVT' FIELD '${"\u00e4".repeat(1_900)}'.\n`;
    const old = `REPORT z.\n${Array.from({ length: 30 }, (_, i) => stmt(i)).join("")}WRITE 'x'.\n`;
    const r = checkObjectTool({ objectType: "PROG", objectName: "z", oldSource: old, newSource: "REPORT z.\nWRITE 'x'.\n" });
    if (!r.ok) throw new Error(r.message);
    expect(bytes(r)).toBeLessThanOrEqual(MAX_ANSWER_BYTES);
    expect(r.findings_total).toBe(30);
    expect(r.findings_shown).toBe(r.findings.length);
    expect(r.findings_shown).toBeGreaterThan(0);
    expect(r.findings_shown).toBeLessThan(30);
    expect(r.findings_note).toBe(`Shown ${r.findings_shown} of 30 findings, FAIL first. Check the object as part of an archive pair on a Jira work item to see all of them.`);
    // the shown findings are the first ones of the fail-first order
    const all = checkObjectPair("PROG", "z", old, "REPORT z.\nWRITE 'x'.\n").object.findings;
    expect(r.findings.map((f) => f.line_start)).toEqual(all.slice(0, r.findings_shown).map((f) => f.evidence.line_start));
    const de = checkObjectTool({ objectType: "PROG", objectName: "z", oldSource: old, newSource: "REPORT z.\nWRITE 'x'.\n", language: "de" });
    if (!de.ok) throw new Error(de.message);
    expect(bytes(de)).toBeLessThanOrEqual(MAX_ANSWER_BYTES);
    expect(de.findings_note).toBe(`${de.findings_shown} von 30 Befunden gezeigt, FAIL zuerst. Pr\u00fcfe das Objekt als Teil eines Archivpaars an einem Jira-Vorgang, um alle zu sehen.`);
  });

  test("the answer never exceeds the budget it was asked to fit, also when 10 or more findings are shown (two digits in findings_shown)", () => {
    const stmt = (i: number) => `AUTHORITY-CHECK OBJECT 'Z${i}' ID 'ACTVT' FIELD '03'.\n`;
    const old = `REPORT z.\n${Array.from({ length: 30 }, (_, i) => stmt(i)).join("")}WRITE 'x'.\n`;
    let twoDigits = 0;
    for (let budget = 6_000; budget <= 9_000; budget += 1) {
      const r = checkObjectTool({ objectType: "PROG", objectName: "z", oldSource: old, newSource: "REPORT z.\nWRITE 'x'.\n" }, budget);
      if (!r.ok) throw new Error(r.message);
      if (r.findings_shown >= 10) twoDigits += 1;
      expect(bytes(r), `budget ${budget}`).toBeLessThanOrEqual(budget);
    }
    expect(twoDigits).toBeGreaterThan(100);
  }, 120_000); // 3,001 tool runs: the default 5 s limit is too tight when the machine is busy

  test("an answer that shows every finding has no note", () => {
    const r = checkObjectTool({ objectType: "PROG", objectName: "zdemo", oldSource: OLD, newSource: NEW });
    if (!r.ok) throw new Error(r.message);
    expect(r.findings_shown).toBe(r.findings_total);
    expect("findings_note" in r).toBe(false);
  });

  test("the answer for the longest name the tool takes fits the budget", () => {
    const name = "Z".repeat(MAX_OBJ_NAME);
    const r = checkObjectTool({ objectType: "PROG", objectName: name, oldSource: OLD, newSource: NEW });
    if (!r.ok) throw new Error(r.message);
    expect(bytes(r)).toBeLessThanOrEqual(MAX_ANSWER_BYTES);
    expect(r.findings_shown).toBeGreaterThan(0);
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
      expect(rulesAnswer(lang)).toEqual({ ok: true, rules: listRulesTool(lang), rules_total: 14, note: RULES_NOTE[lang] });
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
    // the Task 6 review's minor 1 (cut B exit check): an answer without a verdict is no check
    expect(flat).toContain("if `check-object` answers `ok: false`");
    expect(flat).toContain("or the call fails (for example on its time limit), the object was not checked. Tell the user the message, do not report the change as done or as checked, and point to an archive pair on the Jira work item.");
    expect(flat).toContain(METHOD_NOTE.en.replace("Deterministic heuristic audit with REVIEW escalation. ", ""));
    expect(flat).toContain("deterministic heuristic audit with REVIEW escalation");
    // the bound as the tool applies it (ruling P3-6)
    expect(flat).toContain(`at most ${MAX_SOURCE_CHARS.toString().replace(/\B(?=(\d{3})+$)/g, ",")} characters each`);
    expect(skill).not.toMatch(/guarantee|verified correct|AI-powered/i);
    expect(skill.match(/\b[A-Z][A-Z0-9_]*-[1-9][0-9]*\b/g) ?? []).toEqual([]);
    expect(/^[\x00-\x7f]*$/.test(skill)).toBe(true);
  });
});
