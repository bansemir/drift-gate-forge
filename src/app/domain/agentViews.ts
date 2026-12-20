// What the Rovo agent's actions return (plan 2, Task 12; spec 5.8): views of the stored results that
// carry no customer code. A finding becomes its rule id, severity, the rule's title from the catalog,
// file, line range and match confidence; an object becomes its type, name, change, verdict, decision
// state and those findings. Never the evidence (the code excerpts), never the detail texts (they quote
// statements), never a decision's comment. The texts the actions add (why a gate is in its state, the
// refusals, the note on what the audit is) are the agent's own, in English and German (ruling F27);
// they follow the wording rules of handoff section 7 (ruling F29).
//
// Names and paths are data from the archive, whose producer is the party the gate distrusts (the
// Task 12 review): an object name and a finding's file path reach an answer only when they have the
// shape abapGit writes (plainObjectName, plainFilePath); any other is replaced by a placeholder and
// flagged (`unusual_name`, `unusual_file`), so that no sentence, line break or instruction from an
// archive member name reaches the agent. Pure; no Forge import (test/app/layering.test.ts).
import { DOC_REFERENCES, RULES_BY_ID } from "../../engine";
import type { Finding, FindingSeverity, Language, ObjectChange, ObjectVerdict, ObjType } from "../../engine";
import type { Decision, DecisionKind, GateReason, ObjectResult } from "./types";

export interface AgentFinding {
  rule_id: string; severity: FindingSeverity; title: string; file: string; line_start: number; line_end: number;
  match_confidence: Finding["match_confidence"];
  /** Present (true) only when the file path was not abapGit-shaped and `file` is the placeholder. */
  unusual_file?: true;
}
/**
 * An object's change in an answer: the engine's change, or "not_compared" for a file of a type the
 * engine does not compare that is present on both sides (agentChange).
 */
export type AgentChange = ObjectChange | "not_compared";
export interface AgentObject {
  type: ObjType; name: string; change: AgentChange; verdict: ObjectVerdict; decision: DecisionKind | null; decided_by: string | null;
  findings: AgentFinding[];
  /** Present (true) only when the object name was not abapGit-shaped and `name` is the placeholder. */
  unusual_name?: true;
  /**
   * Present (true) only when the decision is an approval that the gate does not count: independent approval
   * is on in the work item's project and the person who started the run made it (fix round of 2026-12, G2).
   * The object is an open review then, whatever `decision` says.
   */
  approval_not_counted?: true;
  /**
   * Present only when the object's decision was carried over from an earlier run (plan 3, Task 5,
   * ruling F14, its optional item): the id of the run the person made it in.
   */
  carried_over_from_run?: string;
}
export interface AgentRule {
  rule_id: string; severity: FindingSeverity; title: string; rationale: string; references: { label: string; url: string }[];
}

/** A text in the agent's two languages. */
export interface AgentText { en: string; de: string }

const pick = (lang: Language, t: AgentText): string => (lang === "de" ? t.de : t.en);

/**
 * The refusal of every action that touches stored data when the access check as the user does not
 * grant the work item (the brief's text). Since the final fix wave (M7) it ends with the way out of a
 * missing consent, which the check cannot tell from a denial: the app reads the work item as the user
 * only after the user allowed access, which the Drift Gate panel asks for the first time it opens.
 */
export const ACCESS_REFUSAL =
  "I could not verify your access to this work item, so I cannot show its acceptance data. Open the work item in Jira and ask again from there. " +
  "If you have not opened the Drift Gate panel on a work item yet, open it once and allow access.";
/** ACCESS_REFUSAL in German (ruling F27). */
export const ACCESS_REFUSAL_DE =
  "Ich konnte deinen Zugriff auf diesen Vorgang nicht pr\u00fcfen und kann daher seine Abnahmedaten nicht zeigen. \u00d6ffne den Vorgang in Jira und frage dort erneut. " +
  "Hast du das Drift-Gate-Panel noch an keinem Vorgang ge\u00f6ffnet, \u00f6ffne es einmal und erlaube den Zugriff.";

/**
 * An object name of the four types the engine audits (CLAS, INTF, PROG, FUGR) as abapGit writes it,
 * once the engine has unescaped it (filenameLogic.ts): upper-case ASCII letters, digits, `_` and the
 * namespace slashes (`/NS/`); at most 40 characters (TADIR's OBJ_NAME). Narrowed in plan 3, Task 6
 * (ruling F16, the final review's carry before the tools are exposed over MCP, where coding agents
 * with tools read the answers): until then the guard also let through the characters abapGit escapes
 * in file names (`# % . < = > ?`) and `$ & ! -`, so a name shaped like an HTML tag or a run of symbols
 * passed. No real-shaped name needs them: in the golden corpus (5,115 records) the only object names
 * outside `[A-Z0-9_/]` are the filename-escape cases of `unescape_name` (`ZCL_A=B`, `#NS#CL_Y`, a
 * backslash), hazard inputs of the report and parser tests (blanks, line breaks, Markdown, HTML,
 * characters outside ASCII, lower case, over-long names) and file paths of UNKNOWN entries; every name
 * of the demo's two steps and of the site's own pair is `[A-Z0-9_]`. A name with any other character
 * is a flagged placeholder (agentName), and the panel still shows it.
 */
const OBJECT_NAME_RE = /^[A-Z0-9_/]{1,40}$/;
/**
 * A file path inside an abapGit archive: ASCII letters, digits, `_`, `-`, `.`, `/` (folders), `#`
 * (a namespace), `%` (an escape), `(` `)` (the AFF namespace form `(ns)`), `$ & !`; at most 260
 * characters. abapGit writes lower case; upper case passes too, as it cannot form a sentence without
 * blanks either.
 */
const FILE_PATH_RE = /^[A-Za-z0-9_/#%.()$&!-]{1,260}$/;

/** Whether `name` of an object of type `type` has abapGit's shape; an UNKNOWN inventory entry is named by its file path. */
export function plainObjectName(type: ObjType, name: string): boolean {
  return type === "UNKNOWN" ? FILE_PATH_RE.test(name) : OBJECT_NAME_RE.test(name);
}

/** Whether a finding's file path has abapGit's shape; the empty path (no file) is plain. */
export function plainFilePath(path: string): boolean {
  return path === "" || FILE_PATH_RE.test(path);
}

/** What replaces a name that is not abapGit-shaped. */
export const UNUSUAL_NAME: AgentText = {
  en: "(unusual name - see the Drift Gate panel)",
  de: "(ungew\u00f6hnlicher Name - siehe Drift-Gate-Panel)",
};
/** What replaces a file path that is not abapGit-shaped. */
export const UNUSUAL_FILE: AgentText = {
  en: "(unusual file path - see the Drift Gate panel)",
  de: "(ungew\u00f6hnlicher Dateipfad - siehe Drift-Gate-Panel)",
};

/** An object's name for an answer: as stored when plain, else the placeholder and the flag `unusual_name`. */
export function agentName(type: ObjType, name: string, lang: Language): { name: string; unusual_name?: true } {
  return plainObjectName(type, name) ? { name } : { name: pick(lang, UNUSUAL_NAME), unusual_name: true };
}

/** A finding's file for an answer: as stored when plain, else the placeholder and the flag `unusual_file`. */
export function agentFile(path: string, lang: Language): { file: string; unusual_file?: true } {
  return plainFilePath(path) ? { file: path } : { file: pick(lang, UNUSUAL_FILE), unusual_file: true };
}

/**
 * The rule's title from the catalog, in `lang`; for a rule id the catalog does not hold, the id itself.
 * Never a text of the finding: the title is looked up by the id (the brief), so a stored finding cannot
 * bring any text of its own into an answer. A cut header's count line (rule id "\u2026", Task 6) is no
 * rule and is its own title too.
 */
export function ruleTitle(ruleId: string, lang: Language): string {
  const rule = RULES_BY_ID.get(ruleId);
  return rule ? (lang === "de" ? rule.title_de : rule.title_en) : ruleId;
}

/**
 * A finding as the agent sees it: rule, severity, title, location and match confidence; exactly these
 * seven fields, and `unusual_file` when the path was replaced (agentFile).
 */
export function toAgentFinding(f: Finding, lang: Language): AgentFinding {
  const { file, unusual_file } = agentFile(f.evidence.file, lang);
  return {
    rule_id: f.rule_id, severity: f.severity, title: ruleTitle(f.rule_id, lang), file,
    line_start: f.evidence.line_start, line_end: f.evidence.line_end, match_confidence: f.match_confidence,
    ...(unusual_file ? { unusual_file } : {}),
  };
}

/**
 * The change of an object for an answer. A file of a type the engine does not compare (`UNKNOWN`),
 * present on both sides, is called "unchanged" by the engine without its content having been compared,
 * so the answer says "not_compared", never "unchanged" (plan 2, Task 14). The same rule as the panel's
 * `notCompared` (src/frontend/panel/view.ts, final fix wave M5); test/app/agent-views.test.ts pins
 * that the two agree for every type and change. On one side only, the file keeps its change.
 */
export const agentChange = (type: ObjType, change: ObjectChange): AgentChange =>
  type === "UNKNOWN" && change === "unchanged" ? "not_compared" : change;

/**
 * An object as the agent sees it. `d` is the object's latest decision in the result's run (or null); a
 * decision of another run, type or object is not this object's and counts as none (fail closed). The
 * decision's comment is never part of the view. `approvalNotCounted`: the gate does not count that decision. The name passes through agentName, the change through
 * agentChange.
 */
export function toAgentObject(o: ObjectResult, d: Decision | null, lang: Language, approvalNotCounted = false): AgentObject {
  const own = d !== null && d.runId === o.runId && d.objType === o.objType && d.objName === o.objName ? d : null;
  const { name, unusual_name } = agentName(o.objType, o.objName, lang);
  return {
    type: o.objType, name, change: agentChange(o.objType, o.change), verdict: o.verdict, decision: own?.decision ?? null, decided_by: own?.accountId ?? null,
    findings: o.audit.findings.map((f) => toAgentFinding(f, lang)),
    ...(unusual_name ? { unusual_name } : {}),
    ...(own !== null && own.carriedFrom !== null && own.carriedFrom !== "" ? { carried_over_from_run: own.carriedFrom } : {}),
    ...(own !== null && approvalNotCounted ? { approval_not_counted: true as const } : {}),
  };
}

/**
 * The catalog's explanation of a rule in `lang`: its default severity, title, rationale and documentation
 * references (each anchor the catalog resolves, label and URL). Null for an id that is not exactly a
 * catalog id (no case folding here: the action normalises its input).
 */
export function toAgentRule(ruleId: string, lang: Language): AgentRule | null {
  const rule = RULES_BY_ID.get(ruleId);
  if (!rule) return null;
  const references: AgentRule["references"] = [];
  for (const key of rule.anchor_refs) {
    const ref = DOC_REFERENCES.get(key);
    if (ref) references.push({ label: lang === "de" ? ref.label_de : ref.label_en, url: ref.url });
  }
  return {
    rule_id: rule.rule_id, severity: rule.default_severity, title: lang === "de" ? rule.title_de : rule.title_en,
    rationale: lang === "de" ? rule.rationale_de : rule.rationale_en, references,
  };
}

/**
 * A Jira work item key the user named, upper-cased, or null: a project key (a letter, then letters,
 * digits or underscores), a hyphen and a number from 1 with at most 18 digits; blanks around it are
 * ignored. Anything else (a phrase such as "this work item", a path, a number) is no key.
 */
export function parseIssueKey(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 255) return null;
  const key = v.trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]*-[1-9][0-9]{0,17}$/.test(key) ? key : null;
}

/** Why the gate is in its state, for the agent: what the reason means and who acts next, and where. */
export const GATE_REASON_TEXTS: Readonly<Record<GateReason, AgentText>> = {
  no_run: {
    en: 'No acceptance run yet, so the gate is not cleared: a transition that the rule "Drift Gate: acceptance cleared" guards is refused until a run exists and is cleared. A person who may edit the work item starts one in the Drift Gate panel.',
    de: "Noch kein Abnahmelauf, also ist das Gate nicht freigegeben: Ein \u00dcbergang, den die Regel \u201eDrift Gate: acceptance cleared\u201c sch\u00fctzt, wird abgelehnt, bis ein Lauf existiert und freigegeben ist. Wer den Vorgang bearbeiten darf, startet einen im Drift-Gate-Panel.",
  },
  run_in_progress: {
    en: "An acceptance run is in progress. Its result is not known yet.",
    de: "Ein Abnahmelauf l\u00e4uft. Sein Ergebnis ist noch nicht bekannt.",
  },
  run_failed: {
    en: "The last acceptance run failed, so nothing is accepted. A new run has to be started in the Drift Gate panel.",
    de: "Der letzte Abnahmelauf ist fehlgeschlagen, daher ist nichts abgenommen. Im Drift-Gate-Panel muss ein neuer Lauf gestartet werden.",
  },
  run_inconsistent: {
    en: "The stored result of the last run is incomplete, so nothing is accepted. A new run has to be started in the Drift Gate panel.",
    de: "Das gespeicherte Ergebnis des letzten Laufs ist unvollst\u00e4ndig, daher ist nichts abgenommen. Im Drift-Gate-Panel muss ein neuer Lauf gestartet werden.",
  },
  demo_disabled: {
    en: "The last run is a demo run on bundled sample archives, and demo runs are switched off for this project, so it cannot clear the gate. A run on the work item's own archives has to be started in the Drift Gate panel.",
    de: "Der letzte Lauf ist ein Demolauf auf mitgelieferten Beispielarchiven, und Demol\u00e4ufe sind f\u00fcr dieses Projekt ausgeschaltet, daher kann er das Gate nicht freigeben. Im Drift-Gate-Panel muss ein Lauf mit den eigenen Archiven des Vorgangs gestartet werden.",
  },
  nothing_audited: {
    en: "The run audited no object. A person has to check the archives, or acknowledge the run in the Drift Gate panel.",
    de: "Der Lauf hat kein Objekt gepr\u00fcft. Eine Person muss die Archive pr\u00fcfen oder den Lauf im Drift-Gate-Panel best\u00e4tigen.",
  },
  reader_warnings: {
    en: "The archive reader left files out or could not read them, so the code in them was not audited. A person has to check the archives, or acknowledge the run in the Drift Gate panel.",
    de: "Der Archivleser hat Dateien ausgelassen oder nicht lesen k\u00f6nnen, daher wurde der Code darin nicht gepr\u00fcft. Eine Person muss die Archive pr\u00fcfen oder den Lauf im Drift-Gate-Panel best\u00e4tigen.",
  },
  fail_objects: {
    en: "At least one object has the verdict FAIL. A FAIL cannot be approved: it is resolved only by a new run with corrected code.",
    de: "Mindestens ein Objekt hat das Urteil FAIL. Ein FAIL kann nicht freigegeben werden: Es wird nur durch einen neuen Lauf mit korrigiertem Code aufgel\u00f6st.",
  },
  review_rejected: {
    en: "A person rejected at least one REVIEW object. The gate stays blocked until a person approves it in the Drift Gate panel or a new run is started.",
    de: "Eine Person hat mindestens ein REVIEW-Objekt abgelehnt. Das Gate bleibt gesperrt, bis eine Person es im Drift-Gate-Panel freigibt oder ein neuer Lauf gestartet wird.",
  },
  reviews_open: {
    en: "At least one REVIEW object waits for a decision by a person in the Drift Gate panel. While independent approval is on, an approval by the person who started the run does not count, so such an object is open until another person approves it.",
    de: "Mindestens ein REVIEW-Objekt wartet auf die Entscheidung einer Person im Drift-Gate-Panel. Solange die unabh\u00e4ngige Freigabe an ist, z\u00e4hlt eine Freigabe durch die Person, die den Lauf gestartet hat, nicht; ein solches Objekt bleibt offen, bis eine andere Person es freigibt.",
  },
  cleared: {
    en: "Cleared: every object passed or was approved by a person. This is the result of a deterministic heuristic audit with REVIEW escalation, not a proof of correctness.",
    de: "Freigegeben: Jedes Objekt hat bestanden oder wurde von einer Person freigegeben. Das ist das Ergebnis eines deterministischen Heuristik-Audits mit REVIEW-Eskalation, kein Beweis f\u00fcr Korrektheit.",
  },
};

/** Why an action answers `ok: false`. */
export type AgentRefusal =
  | "access_not_verified" | "no_work_item" | "invalid_input" | "no_finished_run" | "unknown_object" | "ambiguous_object" | "unknown_rule" | "unavailable"
  | "internal_error";

/** The message of every refusal; `access_not_verified` is the brief's ACCESS_REFUSAL. */
export const AGENT_MESSAGES: Readonly<Record<AgentRefusal, AgentText>> = {
  access_not_verified: { en: ACCESS_REFUSAL, de: ACCESS_REFUSAL_DE },
  no_work_item: {
    en: "No work item was named and none is open. Ask the user for the work item key: its project key, a hyphen and its number.",
    de: "Es wurde kein Vorgang genannt und keiner ist ge\u00f6ffnet. Frage nach dem Schl\u00fcssel des Vorgangs: Projektschl\u00fcssel, Bindestrich und Nummer.",
  },
  invalid_input: {
    en: "The input was not accepted. Give an object name or a rule id exactly as Drift Gate lists it.",
    de: "Die Eingabe wurde nicht akzeptiert. Gib einen Objektnamen oder eine Regel-ID genau so an, wie Drift Gate sie auflistet.",
  },
  no_finished_run: {
    en: "The work item has no finished acceptance run, so there are no objects to report.",
    de: "Der Vorgang hat keinen abgeschlossenen Abnahmelauf, daher gibt es keine Objekte zu berichten.",
  },
  unknown_object: {
    en: "The current run of this work item holds no object of that name. The objects it holds are listed.",
    de: "Der aktuelle Lauf dieses Vorgangs enth\u00e4lt kein Objekt dieses Namens. Die Objekte, die er enth\u00e4lt, sind aufgef\u00fchrt.",
  },
  ambiguous_object: {
    en: "The current run holds more than one object of that name. Ask again with the object type.",
    de: "Der aktuelle Lauf enth\u00e4lt mehr als ein Objekt dieses Namens. Frage erneut mit dem Objekttyp.",
  },
  unknown_rule: {
    en: "Drift Gate has no rule with that id. The rule ids it has are listed.",
    de: "Drift Gate hat keine Regel mit dieser ID. Die vorhandenen Regel-IDs sind aufgef\u00fchrt.",
  },
  unavailable: {
    en: "The acceptance data could not be read just now. Try again in a moment.",
    de: "Die Abnahmedaten konnten gerade nicht gelesen werden. Versuche es gleich noch einmal.",
  },
  internal_error: {
    en: "Drift Gate could not answer because of an unexpected error. Nothing was changed. Try again, or open the Drift Gate panel on the work item.",
    de: "Drift Gate konnte wegen eines unerwarteten Fehlers nicht antworten. Es wurde nichts ge\u00e4ndert. Versuche es erneut oder \u00f6ffne das Drift-Gate-Panel des Vorgangs.",
  },
};

/** What every issue-scoped answer reminds the agent of: what the audit is, who decides, where the code is. */
export const AGENT_NOTE: AgentText = {
  en: "Drift Gate's audit is a deterministic heuristic audit with REVIEW escalation: rule-based, deterministic, without an LLM. It is not a proof of correctness. Only people decide, in the Drift Gate panel on the work item, which also shows the code.",
  de: "Das Audit von Drift Gate ist ein deterministisches Heuristik-Audit mit REVIEW-Eskalation: regelbasiert, deterministisch, ohne LLM. Es ist kein Beweis f\u00fcr Korrektheit. Nur Personen entscheiden, im Drift-Gate-Panel des Vorgangs, das auch den Code zeigt.",
};

/** What the object-history answer says about what it leaves out (it never says how much). */
export const HISTORY_NOTE: AgentText = {
  en: "Only acceptances in work items you may browse are listed, at most ten work items per question, newest first.",
  de: "Aufgef\u00fchrt sind nur Abnahmen in Vorg\u00e4ngen, die du sehen darfst, h\u00f6chstens zehn Vorg\u00e4nge je Frage, die neuesten zuerst.",
};

/** The text of `t` in `lang`. */
export const agentText = (t: AgentText, lang: Language): string => pick(lang, t);
