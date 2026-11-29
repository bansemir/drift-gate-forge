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
//   EXCERPT_KEEP code points (a longer one is cut and ends with CUT_MARK);
// - and (the cut B exit check, the Task 6 review's minor 3) the whole answer is at most
//   MAX_ANSWER_BYTES as JSON: the findings that fit, in that order, each in full or compact (its texts
//   cut to COMPACT_KEEP), with `findings_note` ("Shown N of M findings") whenever not every finding is
//   listed.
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
import { EXCERPT_KEEP, firstCodePoints, jsonBytes } from "../domain/storageFit";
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
/** What ends an excerpt or detail text that was cut to EXCERPT_KEEP (or COMPACT_KEEP) code points. */
export const CUT_MARK = " [shortened]";

/**
 * The most UTF-8 bytes the answer of a single-object check has as JSON (the cut B exit check, the Task 6
 * review's minor 3). Claude Code's documentation ("MCP output limits and warnings",
 * https://code.claude.com/docs/en/mcp, read 2026-11-27): "the default maximum is 25,000 tokens"
 * (MAX_MCP_OUTPUT_TOKENS), and a text result "longer than 50,000 characters" is saved to a file
 * "whatever its token count"; above either the answer reaches the agent as a file. A character is at
 * least one UTF-8 byte, so an answer of N bytes has at most N characters; and, assuming that each token
 * stands for at least one byte of text (true of byte-level tokenizers, not documented for Claude's), at
 * most N tokens. 20,000 bytes is a conservative bound with a margin of 5,000 tokens, under that
 * assumption, for what the platform wraps around the answer. Measured on the site before this bound, an
 * answer with 50 ordinary findings had 22,003 and 29,972 characters; such an answer now lists fewer
 * findings, with the total and findings_note.
 */
export const MAX_ANSWER_BYTES = 20_000;
/** The code points each text of a finding keeps when the finding does not fit the answer in full. */
export const COMPACT_KEEP = 200;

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
    /** `findings_note` is there only when findings_shown is less than findings_total (findingsNote). */
    findings_total: number; findings_shown: number; findings_note?: string; scope_note: string; method_note: string;
  }
  | { ok: false; message: string };

/** A rule of the list. */
export interface ToolRule { rule_id: string; severity: FindingSeverity; title: string; category: string }

/** What every answer of the single-object check says about the method (the brief's text; handoff section 7). */
export const METHOD_NOTE: AgentText = {
  en: "Deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness. A PASS means that no rule found drift in this file.",
  de: "Deterministisches Heuristik-Audit mit REVIEW-Eskalation. Es ist kein Beweis f\u00fcr Korrektheit. Ein PASS bedeutet, dass keine Regel in dieser Datei Drift gefunden hat.",
};

/**
 * Added to the scope note when the old source is empty (catalog 2026-11-29.1). In an archive run a new
 * object is always REVIEW (DR-OBJ-002); here the engine sees a changed file with nothing to compare,
 * and a PASS would stand for code nobody looked at.
 */
export const NEW_OBJECT_NOTE: AgentText = {
  en: "The old source is empty: this tool compares two sources and cannot audit a new object. In an acceptance run on an archive pair a new object is always REVIEW (rule DR-OBJ-002). Do not report this result as a PASS for new code.",
  de: "Der alte Quelltext ist leer: Dieses Werkzeug vergleicht zwei Quelltexte und kann ein neues Objekt nicht pr\u00fcfen. In einem Abnahmelauf auf einem Archivpaar ist ein neues Objekt immer REVIEW (Regel DR-OBJ-002). Dieses Ergebnis nicht als PASS f\u00fcr neuen Code melden.",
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

/** `s` when it has at most `keep` code points, else its start and CUT_MARK, `keep` code points in all. */
function cut(s: string, keep: number = EXCERPT_KEEP): string {
  if (!longerThan(s, keep)) return s;
  return firstCodePoints(s, keep - CUT_MARK.length)! + CUT_MARK;
}

/** The note of an answer that lists `shown` of `total` findings (the cut B exit check). */
export function findingsNote(shown: number, total: number, lang: Language): string {
  return lang === "de"
    ? `${shown} von ${total} Befunden gezeigt, FAIL zuerst. Pr\u00fcfe das Objekt als Teil eines Archivpaars an einem Jira-Vorgang, um alle zu sehen.`
    : `Shown ${shown} of ${total} findings, FAIL first. Check the object as part of an archive pair on a Jira work item to see all of them.`;
}

/** `f` compact: its detail and both excerpts cut to COMPACT_KEEP code points. */
const compact = (f: ToolFinding): ToolFinding => ({
  ...f, detail: cut(f.detail, COMPACT_KEEP), old_excerpt: cut(f.old_excerpt, COMPACT_KEEP), new_excerpt: cut(f.new_excerpt, COMPACT_KEEP),
});

/**
 * The findings of `findings` that fit into an answer of at most `budget` bytes (jsonBytes) whose other
 * fields take `baseBytes` (its empty findings list included): in the given order, each in full when it
 * fits, else compact; the list ends at the first finding that fits in neither form, so it is always a
 * prefix of `findings`. Each finding after the first adds one byte for its comma.
 */
export function fitFindings(baseBytes: number, findings: readonly ToolFinding[], budget: number = MAX_ANSWER_BYTES): ToolFinding[] {
  const out: ToolFinding[] = [];
  let used = baseBytes;
  for (const f of findings) {
    const comma = out.length === 0 ? 0 : 1;
    let next = f;
    let size = jsonBytes(next) + comma;
    if (used + size > budget) {
      next = compact(f);
      size = jsonBytes(next) + comma;
      if (used + size > budget) break;
    }
    out.push(next);
    used += size;
  }
  return out;
}

function toolFinding(f: Finding, lang: Language): ToolFinding {
  return {
    rule_id: f.rule_id, severity: f.severity, title: ruleTitle(f.rule_id, lang), detail: cut(lang === "de" ? f.detail_de : f.detail_en),
    file: f.evidence.file, line_start: f.evidence.line_start, line_end: f.evidence.line_end,
    old_excerpt: cut(f.evidence.old_excerpt), new_excerpt: cut(f.evidence.new_excerpt),
  };
}

/**
 * check-object: one source file of one object, old against new (see the header). `budget` is the
 * answer's size in bytes (MAX_ANSWER_BYTES; the tests pass another to check the other bounds alone).
 */
export function checkObjectTool(input: CheckObjectInput, budget: number = MAX_ANSWER_BYTES): CheckObjectAnswer {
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
  // an empty old source is "no state before the change": the tool says that it cannot audit that
  const oldEmpty = typeof input.oldSource === "string" && input.oldSource.trim() === "";
  const scopeNote = (lang === "de" ? check.scope_note_de : check.scope_note_en) + (oldEmpty ? ` ${agentText(NEW_OBJECT_NOTE, lang)}` : "");
  const ordered = failFirst(o.findings);
  const candidates = ordered.slice(0, MAX_TOOL_FINDINGS).map((f) => toolFinding(f, lang));
  const answer = (findings: ToolFinding[], note: string | null): CheckObjectAnswer => ({
    ok: true, object_type: o.obj_type, object_name: o.obj_name, verdict: o.verdict, change: o.change,
    findings, findings_total: ordered.length, findings_shown: findings.length, ...(note === null ? {} : { findings_note: note }),
    scope_note: scopeNote, method_note: agentText(METHOD_NOTE, lang),
  });
  // the base reserves the longest note it can carry and the most digits findings_shown can take (as many as
  // MAX_TOOL_FINDINGS), so that an answer showing 10 or more findings is not a byte over the budget
  const base = jsonBytes({ ...answer([], findingsNote(MAX_TOOL_FINDINGS, ordered.length, lang)), findings_shown: MAX_TOOL_FINDINGS });
  const findings = fitFindings(base, candidates, budget);
  return answer(findings, findings.length < ordered.length ? findingsNote(findings.length, ordered.length, lang) : null);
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
