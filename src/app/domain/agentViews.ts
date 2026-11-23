// What the Rovo agent's actions return (plan 2, Task 12; spec 5.8): views of the stored results that
// carry no customer code. A finding becomes its rule id, severity, the rule's title from the catalog,
// file, line range and match confidence; an object becomes its type, name, change, verdict, decision
// state and those findings. Never the evidence (the code excerpts), never the detail texts (they quote
// statements), never a decision's comment. The texts the actions add (why a gate is in its state, the
// refusals, the note on what the audit is) are the agent's own, in English and German (ruling F27);
// they follow the wording rules of handoff section 7 (ruling F29). Pure; no Forge import
// (test/app/layering.test.ts).
import { DOC_REFERENCES, RULES_BY_ID } from "../../engine";
import type { Finding, FindingSeverity, Language, ObjectChange, ObjectVerdict, ObjType } from "../../engine";
import type { Decision, DecisionKind, GateReason, ObjectResult } from "./types";

export interface AgentFinding {
  rule_id: string; severity: FindingSeverity; title: string; file: string; line_start: number; line_end: number;
  match_confidence: Finding["match_confidence"];
}
export interface AgentObject {
  type: ObjType; name: string; change: ObjectChange; verdict: ObjectVerdict; decision: DecisionKind | null; decided_by: string | null;
  findings: AgentFinding[];
}
export interface AgentRule {
  rule_id: string; severity: FindingSeverity; title: string; rationale: string; references: { label: string; url: string }[];
}

/** A text in the agent's two languages. */
export interface AgentText { en: string; de: string }

const pick = (lang: Language, t: AgentText): string => (lang === "de" ? t.de : t.en);

/** The refusal of every action that touches stored data when the access check as the user does not grant the work item (the brief's text). */
export const ACCESS_REFUSAL = "I could not verify your access to this work item, so I cannot show its acceptance data. Open the work item in Jira and ask again from there.";
/** ACCESS_REFUSAL in German (ruling F27). */
export const ACCESS_REFUSAL_DE =
  "Ich konnte deinen Zugriff auf diesen Vorgang nicht pr\u00fcfen und kann daher seine Abnahmedaten nicht zeigen. \u00d6ffne den Vorgang in Jira und frage dort erneut.";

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

/** A finding as the agent sees it: rule, severity, title, location and match confidence; exactly these seven fields. */
export function toAgentFinding(f: Finding, lang: Language): AgentFinding {
  return {
    rule_id: f.rule_id, severity: f.severity, title: ruleTitle(f.rule_id, lang), file: f.evidence.file,
    line_start: f.evidence.line_start, line_end: f.evidence.line_end, match_confidence: f.match_confidence,
  };
}

/**
 * An object as the agent sees it. `d` is the object's latest decision in the result's run (or null); a
 * decision of another run, type or object is not this object's and counts as none (fail closed). The
 * decision's comment is never part of the view.
 */
export function toAgentObject(o: ObjectResult, d: Decision | null, lang: Language): AgentObject {
  const own = d !== null && d.runId === o.runId && d.objType === o.objType && d.objName === o.objName ? d : null;
  return {
    type: o.objType, name: o.objName, change: o.change, verdict: o.verdict, decision: own?.decision ?? null, decided_by: own?.accountId ?? null,
    findings: o.audit.findings.map((f) => toAgentFinding(f, lang)),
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
    en: "No acceptance run yet. A person who may edit the work item starts one in the Drift Gate panel.",
    de: "Noch kein Abnahmelauf. Wer den Vorgang bearbeiten darf, startet einen im Drift-Gate-Panel.",
  },
  run_in_progress: {
    en: "An acceptance run is in progress. Its result is not known yet.",
    de: "Ein Abnahmelauf l\u00e4uft. Sein Ergebnis ist noch nicht bekannt.",
  },
  run_failed: {
    en: "The last acceptance run failed, so nothing is accepted. A new run has to be started in the Drift Gate panel.",
    de: "Der letzte Abnahmelauf ist fehlgeschlagen, daher ist nichts abgenommen. Im Drift-Gate-Panel muss ein neuer Lauf gestartet werden.",
  },
  nothing_audited: {
    en: "The run audited no object. A person has to check the archives, or acknowledge the run in the Drift Gate panel.",
    de: "Der Lauf hat kein Objekt gepr\u00fcft. Eine Person muss die Archive pr\u00fcfen oder den Lauf im Drift-Gate-Panel best\u00e4tigen.",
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
    en: "At least one REVIEW object waits for a decision by a person in the Drift Gate panel.",
    de: "Mindestens ein REVIEW-Objekt wartet auf die Entscheidung einer Person im Drift-Gate-Panel.",
  },
  cleared: {
    en: "Cleared: every object passed or was approved by a person. This is the result of a deterministic heuristic audit with REVIEW escalation, not a proof of correctness.",
    de: "Freigegeben: Jedes Objekt hat bestanden oder wurde von einer Person freigegeben. Das ist das Ergebnis einer deterministischen heuristischen Pr\u00fcfung mit REVIEW-Eskalation, kein Beweis f\u00fcr Korrektheit.",
  },
};

/** Why an action answers `ok: false`. */
export type AgentRefusal =
  | "access_not_verified" | "no_work_item" | "invalid_input" | "no_finished_run" | "unknown_object" | "ambiguous_object" | "unknown_rule" | "unavailable";

/** The message of every refusal; `access_not_verified` is the brief's ACCESS_REFUSAL. */
export const AGENT_MESSAGES: Readonly<Record<AgentRefusal, AgentText>> = {
  access_not_verified: { en: ACCESS_REFUSAL, de: ACCESS_REFUSAL_DE },
  no_work_item: {
    en: "No work item was named and none is open. Ask the user for the work item key, for example ABC-123.",
    de: "Es wurde kein Vorgang genannt und keiner ist ge\u00f6ffnet. Frage nach dem Schl\u00fcssel des Vorgangs, zum Beispiel ABC-123.",
  },
  invalid_input: {
    en: "The input was not accepted. Give an object name or a rule id as Drift Gate lists it, for example ZCL_EXAMPLE or DR-AUTH-001.",
    de: "Die Eingabe wurde nicht akzeptiert. Gib einen Objektnamen oder eine Regel-ID so an, wie Drift Gate sie auflistet, zum Beispiel ZCL_EXAMPLE oder DR-AUTH-001.",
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
};

/** What every issue-scoped answer reminds the agent of: what the audit is, who decides, where the code is. */
export const AGENT_NOTE: AgentText = {
  en: "Drift Gate's audit is a deterministic heuristic audit with REVIEW escalation: rule-based, deterministic, without an LLM. It is not a proof of correctness. Only people decide, in the Drift Gate panel on the work item, which also shows the code.",
  de: "Die Pr\u00fcfung von Drift Gate ist eine deterministische heuristische Pr\u00fcfung mit REVIEW-Eskalation: regelbasiert, deterministisch, ohne LLM. Sie ist kein Beweis f\u00fcr Korrektheit. Nur Personen entscheiden, im Drift-Gate-Panel des Vorgangs, das auch den Code zeigt.",
};

/** What the object-history answer says about what it leaves out (it never says how much). */
export const HISTORY_NOTE: AgentText = {
  en: "Only acceptances in work items you may browse are listed, at most ten work items per question, newest first.",
  de: "Aufgef\u00fchrt sind nur Abnahmen in Vorg\u00e4ngen, die du sehen darfst, h\u00f6chstens zehn Vorg\u00e4nge je Frage, die neuesten zuerst.",
};

/** The text of `t` in `lang`. */
export const agentText = (t: AgentText, lang: Language): string => pick(lang, t);
