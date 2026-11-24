// The single-object check and the rule list as tools (plan 3, Task 6; spec 5.8 and goal G9; rulings
// F16 and F17). Both run without any port: no store, no Jira, no Confluence, no access check and no
// work item, so they answer the same inside Jira and from an external MCP client. Pure; no Forge
// import (test/app/layering.test.ts).
//
// checkObjectTool audits one source file of one object, old against new, through the engine's
// checkObjectPair, and answers the verdict, the change, the findings and two notes: the engine's scope
// note ("Single-file check: ...") and METHOD_NOTE. It is the one tool whose answer carries code (the
// plan's Global Constraints): the excerpts and detail texts of its findings quote the two sources the
// caller gave in the same call, and nothing else; nothing is stored. Ruling F16:
// - the object type is trimmed and upper-cased (`prog` is PROG) and the name trimmed; the engine reads
//   the name back as abapGit writes it (upper case), and that is the name in the answer;
// - the language input is read through actionLanguage, as the actions read theirs;
// - a refusal is `{ok: false, message}` in that language: the engine's own texts (the `message_en` and
//   `message_de` of its EngineInputError) for a type it does not check, a name it cannot write as a
//   file name and a source that is no text; this module's for a missing or over-long name and for a
//   source over the bound;
// - the answer is bounded: at most MAX_TOOL_FINDINGS findings, FAIL first, then REVIEW, then INFO,
//   each group in the engine's order, with the total; every excerpt and detail text at most
//   EXCERPT_KEEP code points (a longer one is cut and ends with CUT_MARK).
// Ruling F17: each source is at most MAX_SOURCE_CHARS characters (code points). The engine call is
// synchronous and a few shapes cost worse than quadratic time (README, "What the caller must do"), and
// an action has 55 seconds; the bound was measured on the site by the dev-only cost check
// (src/app/forge/objectCost.ts) and set by ruling P3-6 (below).
//
// listRulesTool lists the rules the audit applies: the catalog's rules that have a detector, in the
// catalog's order, with their default severity, title and category. rulesAnswer is the list-rules
// action's answer around it.
import { checkObjectPair, DRIFT_RULES, EngineInputError } from "../../engine";
import type { Finding, FindingSeverity, Language, ObjectChange, ObjectCheck, ObjectVerdict, ObjType } from "../../engine";
import { agentText, ruleTitle, type AgentText } from "../domain/agentViews";
import { MAX_OBJ_NAME } from "../domain/inputs";
import { actionLanguage } from "../domain/language";
import { EXCERPT_KEEP, firstCodePoints } from "../domain/storageFit";
import { failFirst, MAX_AGENT_FINDINGS } from "./agent";

/**
 * The most characters (code points) each source of a single-object check may have: 100,000 (ruling
 * P3-6, amending F17; the plan said 200,000). Measured on the site (development 6.5.0 and 6.6.0,
 * 2026-11-24) in a function of an action's size (55 s, 512 MB): at 200,000 characters four of the six
 * cost shapes finished in 2.7 s or less, while many identical statements (`execsql`) took 17.0 s at
 * 100,000 and 50.2 s at 150,000 and timed out at 200,000, and small renamed FORM routines (`renamed`)
 * took 14.2 s at 20,000, 21.0 s at 25,000, 31.6 s at 30,000 and 53.1 s at 40,000 and timed out at
 * 50,000. Only the renamed-FORM shape, which no ordinary object has, is slow below 100,000; a bound of
 * 25,000 would refuse ordinary large objects. Such a source above about 30,000 characters can exceed
 * the action's 55 seconds (SETUP's Known limits); it is checked as part of an archive pair instead.
 */
export const MAX_SOURCE_CHARS = 100_000;
/** The most findings one answer lists (fail first); the total is given. The agent's bound (ruling F16). */
export const MAX_TOOL_FINDINGS = MAX_AGENT_FINDINGS;
/** What ends an excerpt or detail text that was cut to EXCERPT_KEEP code points. */
export const CUT_MARK = " [shortened]";

/** A finding of the single-object check: the brief's nine fields. */
export interface ToolFinding {
  rule_id: string; severity: FindingSeverity; title: string; detail: string; file: string; line_start: number; line_end: number;
  old_excerpt: string; new_excerpt: string;
}

/**
 * The tool's input. The brief types the four as strings; the action passes its payload's values as
 * they come, so any value is accepted here and checked.
 */
export interface CheckObjectInput { objectType: unknown; objectName: unknown; oldSource: unknown; newSource: unknown; language?: unknown }

export type CheckObjectAnswer =
  | {
    ok: true; object_type: ObjType; object_name: string; verdict: ObjectVerdict; change: ObjectChange; findings: ToolFinding[];
    findings_total: number; findings_shown: number; scope_note: string; method_note: string;
  }
  | { ok: false; message: string };

/** A rule of the list. */
export interface ToolRule { rule_id: string; severity: FindingSeverity; title: string; category: string }

/** What every answer of the single-object check says about the method (the brief's text; handoff section 7). */
export const METHOD_NOTE: AgentText = {
  en: "Deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness. A PASS means that no rule found drift in this file.",
  de: "Deterministisches Heuristik-Audit mit REVIEW-Eskalation. Es ist kein Beweis f\u00fcr Korrektheit. Ein PASS bedeutet, dass keine Regel in dieser Datei Drift gefunden hat.",
};

/** The refusal of a missing name (the brief's text). */
export const NAME_REQUIRED: AgentText = { en: "objectName is required.", de: "objectName ist erforderlich." };

/** What the rule list says about itself. */
export const RULES_NOTE: AgentText = {
  en: "These are the rules that Drift Gate's deterministic heuristic audit applies, with their default severity. Use the explain-rule tool for what a rule detects and why it matters.",
  de: "Das sind die Regeln, die das deterministische Heuristik-Audit von Drift Gate anwendet, mit ihrem Standard-Schweregrad. Was eine Regel erkennt und warum sie wichtig ist, erkl\u00e4rt das Werkzeug explain-rule.",
};

/** `n` with the language's thousands separator: 200,000 in English, 200.000 in German. */
const thousands = (n: number, lang: Language): string => String(n).replace(/\B(?=(\d{3})+$)/g, lang === "de" ? "." : ",");

/** The refusal of a source over MAX_SOURCE_CHARS (the brief's text, with the bound). */
export function tooLarge(lang: Language): string {
  return lang === "de"
    ? `Jeder Quelltext darf h\u00f6chstens ${thousands(MAX_SOURCE_CHARS, lang)} Zeichen lang sein. Pr\u00fcfe das Objekt stattdessen als Teil eines Archivpaars.`
    : `Each source may be at most ${thousands(MAX_SOURCE_CHARS, lang)} characters. Check the object as part of an archive pair instead.`;
}

/** The refusal of a name over MAX_OBJ_NAME code points (the app's bound on object names). */
export function nameTooLong(lang: Language): string {
  return lang === "de"
    ? `objectName darf h\u00f6chstens ${thousands(MAX_OBJ_NAME, lang)} Zeichen lang sein.`
    : `objectName may be at most ${thousands(MAX_OBJ_NAME, lang)} characters.`;
}

/** Whether `s` has more than `n` code points (in O(n), however long `s` is). */
const longerThan = (s: string, n: number): boolean => firstCodePoints(s, n) !== null;

/** `s` when it has at most EXCERPT_KEEP code points, else its start and CUT_MARK, EXCERPT_KEEP code points in all. */
function cut(s: string): string {
  if (!longerThan(s, EXCERPT_KEEP)) return s;
  return firstCodePoints(s, EXCERPT_KEEP - CUT_MARK.length)! + CUT_MARK;
}

function toolFinding(f: Finding, lang: Language): ToolFinding {
  return {
    rule_id: f.rule_id, severity: f.severity, title: ruleTitle(f.rule_id, lang), detail: cut(lang === "de" ? f.detail_de : f.detail_en),
    file: f.evidence.file, line_start: f.evidence.line_start, line_end: f.evidence.line_end,
    old_excerpt: cut(f.evidence.old_excerpt), new_excerpt: cut(f.evidence.new_excerpt),
  };
}

/** check-object: one source file of one object, old against new (see the header). */
export function checkObjectTool(input: CheckObjectInput): CheckObjectAnswer {
  const lang = actionLanguage(input.language);
  const refuse = (message: string): CheckObjectAnswer => ({ ok: false, message });
  const name = typeof input.objectName === "string" ? input.objectName.trim() : "";
  if (name === "") return refuse(agentText(NAME_REQUIRED, lang));
  if (longerThan(name, MAX_OBJ_NAME)) return refuse(nameTooLong(lang));
  for (const source of [input.oldSource, input.newSource]) {
    if (typeof source === "string" && longerThan(source, MAX_SOURCE_CHARS)) return refuse(tooLarge(lang));
  }
  // anything but a string goes to the engine as it is, which refuses it as an unsupported type
  const type = typeof input.objectType === "string" ? input.objectType.trim().toUpperCase() : input.objectType;
  let check: ObjectCheck;
  try {
    // the engine checks the type and both sources itself (unsupported_object_type, invalid_source)
    check = checkObjectPair(type as ObjType, name, input.oldSource as string, input.newSource as string);
  } catch (err) {
    if (err instanceof EngineInputError) return refuse(lang === "de" ? err.message_de : err.message_en);
    throw err;
  }
  const o = check.object;
  const ordered = failFirst(o.findings);
  const shown = ordered.slice(0, MAX_TOOL_FINDINGS);
  return {
    ok: true, object_type: o.obj_type, object_name: o.obj_name, verdict: o.verdict, change: o.change,
    findings: shown.map((f) => toolFinding(f, lang)), findings_total: ordered.length, findings_shown: shown.length,
    scope_note: lang === "de" ? check.scope_note_de : check.scope_note_en, method_note: agentText(METHOD_NOTE, lang),
  };
}

/** list-rules: the rules with a detector, in the catalog's order (the language input read through actionLanguage). */
export function listRulesTool(language?: unknown): ToolRule[] {
  const lang = actionLanguage(language);
  return DRIFT_RULES.filter((r) => r.detector_key !== null).map((r) => ({
    rule_id: r.rule_id, severity: r.default_severity, title: lang === "de" ? r.title_de : r.title_en, category: r.category,
  }));
}

/** The list-rules action's answer: the rules, their number and RULES_NOTE. */
export function rulesAnswer(language?: unknown): { ok: true; rules: ToolRule[]; rules_total: number; note: string } {
  const rules = listRulesTool(language);
  return { ok: true, rules, rules_total: rules.length, note: agentText(RULES_NOTE, actionLanguage(language)) };
}
