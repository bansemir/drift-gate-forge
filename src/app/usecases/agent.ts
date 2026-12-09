// The Rovo agent's five read-only actions as use cases (plan 2, Task 12; spec 5.8; ruling F11). The
// Forge handlers (src/app/forge/actions.ts) only translate the payload into the arguments below.
//
// - agentGateStatus: the gate of a work item, why, its counts, the wave verdict, whether its run is
//   demo data, and the objects that hold the gate (FAIL, then REVIEW without an approval).
// - agentObjectFindings: one object of the work item's current run (agentViews.AgentObject).
// - agentOpenReviews: the REVIEW objects of the current run that no person has approved.
// - agentExplainRule: a rule of the catalog. It touches no stored data, so it checks no access.
// - agentObjectHistory: an object's earlier acceptances, only from work items the user may browse.
//
// The access rule (the brief; ruling F11): an action that reads a work item's stored data first reads
// the work item as the user (`deps.access`, IssueAccess.browse: asUser inside the adapter, never as the
// app) and continues only with the id that check answers; a check that denies, answers anything but a
// ref with a string id, or throws (logged) gives the access refusal and nothing is read. The history
// checks each distinct work item of its result, at most ten, through the panel's own filter
// (history.ts visibleHistory) and drops the others.
//
// Read-only by construction: the ports these use cases get are the store's seven reads (since the
// final fix wave the settings and the header too, which readCurrentRun's gate may read), the access
// check, the log and the clock; no store write, no Jira gateway, no queue (AgentDeps). No action
// decides, approves or changes anything; that is a human action in the panel only.
//
// What an answer carries is the agentViews' allow-list: never evidence, a detail text, a decision's
// comment or a run's stored error message (which quotes the engine and so the archives); a failed
// run's code and the app's own action text instead. Every object name in an answer passes agentName
// and every file path agentFile (the Task 12 review: an archive member name is data from the party the
// gate distrusts, so a name that is not abapGit-shaped becomes a flagged placeholder). Lists are cut to a bound, with the total. A store
// that fails after the check gives `unavailable` (logged, ruling F18). No Forge import
// (test/app/layering.test.ts).
import { DRIFT_RULES } from "../../engine";
import type { Language, ObjectVerdict, ObjType } from "../../engine";
import {
  AGENT_MESSAGES, AGENT_NOTE, agentName, agentText, GATE_REASON_TEXTS, HISTORY_NOTE, parseIssueKey, plainObjectName, toAgentObject, toAgentRule,
  UNUSUAL_NAME,
} from "../domain/agentViews";
import type { AgentObject, AgentRefusal, AgentRule } from "../domain/agentViews";
import { approvalNotCounted, latestDecisions, objectKey } from "../domain/gate";
import type { GateRules } from "../domain/gate";
import { MAX_OBJ_NAME } from "../domain/inputs";
import { RUN_ERROR_ACTIONS } from "../domain/messages";
import type { RunErrorCode } from "../domain/messages";
import type { DecisionKind, GateReason, GateState, GateStatus, ObjectRow, Run, RunStatus } from "../domain/types";
import type { Clock, HistoryEntry, IssueAccess, Logger, Store } from "../ports";
import { errorFields, readCurrentRun } from "./common";
import type { IssueScope } from "./common";
import { browseAsUser, HISTORY_LIMIT, visibleHistory } from "./history";

/** The store's reads the actions use; no write is reachable through this type. */
export type AgentStore = Pick<
  Store, "latestRunForIssue" | "listObjectRows" | "listDecisions" | "getObjectResult" | "objectHistory" | "getSettings" | "getRunHeader"
>;
/** The ports of the actions: the store's reads, the access check as the user, the log and the clock. */
export interface AgentDeps { store: AgentStore; access: IssueAccess; log: Logger; clock: Clock }

/**
 * A store limited to the seven reads at run time too (the Task 12 review: read-only structurally, not
 * only by type): an object that holds exactly these functions, each calling the store.
 */
export function agentStoreOf(store: AgentStore): AgentStore {
  return {
    latestRunForIssue: (issueId) => store.latestRunForIssue(issueId),
    listObjectRows: (runId) => store.listObjectRows(runId),
    listDecisions: (runId) => store.listDecisions(runId),
    getObjectResult: (runId, objType, objName) => store.getObjectResult(runId, objType, objName),
    objectHistory: (objType, objName, excludeRunId, limit) => store.objectHistory(objType, objName, excludeRunId, limit),
    getSettings: (projectId) => store.getSettings(projectId),
    getRunHeader: (runId) => store.getRunHeader(runId),
  };
}

/** The most findings one object-findings answer lists (fail first); the total is given. */
export const MAX_AGENT_FINDINGS = 50;
/** The most objects one answer lists (attention, reviews, an unknown object's list); the total is given. */
export const MAX_AGENT_OBJECTS = 50;
/** The longest rule id an explain-rule input may be. */
const MAX_RULE_ID = 64;
/** Every object type, for a history without a type (ruling F11). */
const OBJ_TYPES: readonly ObjType[] = ["CLAS", "INTF", "PROG", "FUGR", "UNKNOWN"];

/** Which work item an issue-scoped action is about: the payload context's work item and the `issueKey` input. */
export interface AgentIssueQuery {
  /** The work item the user is viewing (the payload's `context.jira`), as a key or id; null when there is none. */
  contextIssue: string | null;
  /** The action's `issueKey` input as the agent filled it in: any value. */
  issueKey: unknown;
}

export interface AgentRefused { ok: false; reason: AgentRefusal; message: string }
export interface AgentGateView {
  status: GateStatus; reason: GateReason; explanation: string; wave_verdict: ObjectVerdict | null;
  fail_objects: number; rejected_reviews: number; open_reviews: number;
}
export interface AgentRunView {
  status: RunStatus; is_demo: boolean; demo_step: Run["demoStep"]; started_at: string; finished_at: string | null;
  object_counts: { total: number; fail: number; review: number; pass: number } | null;
  error_code: string | null; error_action: string | null;
}
/** An object in a list: `unusual_name` is present (true) only when `name` is agentName's placeholder. */
export interface AgentObjectRef { type: ObjType; name: string; verdict: ObjectVerdict; unusual_name?: true }
/** `approval_not_counted` (true) only for an approval the gate does not count (independent approval, fix round of 2026-12, G2): the object is open. */
export interface AgentAttention extends AgentObjectRef { decision: DecisionKind | null; approval_not_counted?: true }
export interface AgentRunMark { is_demo: boolean; demo_step: Run["demoStep"] }

export type GateStatusAnswer =
  | { ok: true; issue_key: string; gate: AgentGateView; run: AgentRunView | null; attention: AgentAttention[]; attention_total: number; note: string }
  | AgentRefused;
export type ObjectFindingsAnswer =
  | { ok: true; issue_key: string; run: AgentRunMark; object: AgentObject; findings_total: number; findings_shown: number; note: string }
  | (AgentRefused & { reason: "no_finished_run"; issue_key: string; gate: Pick<AgentGateView, "status" | "reason" | "explanation"> })
  | (AgentRefused & { reason: "unknown_object"; issue_key: string; objects: AgentObjectRef[]; objects_total: number })
  | (AgentRefused & { reason: "ambiguous_object"; issue_key: string; candidates: AgentObjectRef[] })
  | AgentRefused;
export type OpenReviewsAnswer =
  | {
    ok: true; issue_key: string; run: AgentRunMark; gate: AgentGateView; reviews: { type: ObjType; name: string; decision: "rejected" | null; unusual_name?: true; approval_not_counted?: true }[];
    reviews_total: number; fail_object_count: number; wave_acknowledgement_needed: boolean; note: string;
  }
  | (AgentRefused & { reason: "no_finished_run"; issue_key: string; gate: Pick<AgentGateView, "status" | "reason" | "explanation"> })
  | AgentRefused;
export type ExplainRuleAnswer = { ok: true; rule: AgentRule } | (AgentRefused & { reason: "unknown_rule"; known_rule_ids: string[] }) | AgentRefused;
export interface AgentAcceptance {
  issue_key: string; object_type: ObjType; finished_at: string; is_demo: boolean; demo_step: Run["demoStep"]; verdict: ObjectVerdict;
  decision: DecisionKind | null; decided_by: string | null; decided_at: string | null;
}
export type ObjectHistoryAnswer =
  | { ok: true; object_name: string; unusual_name?: true; object_type: ObjType | null; acceptances: AgentAcceptance[]; note: string }
  | AgentRefused;

const refused = (reason: AgentRefusal, lang: Language): AgentRefused => ({ ok: false, reason, message: agentText(AGENT_MESSAGES[reason], lang) });

/**
 * The work item an issue-scoped action is about: a well-formed key in the `issueKey` input (the user
 * named a work item; parseIssueKey), else the work item the user is viewing, else none. The input
 * wins over the context because both are checked as the user, so neither can widen what the user
 * sees, and a question about another work item than the open one must be answered about that one.
 * Exported so that the handler can log the work item asked about (actions.ts).
 */
export function chooseIssue(q: AgentIssueQuery): string | null {
  const named = parseIssueKey(q.issueKey);
  if (named) return named;
  const c = q.contextIssue;
  return typeof c === "string" && c !== "" && c.length <= 255 ? c : null;
}

/** An object name input: a string, blanks around it ignored, of 1 to MAX_OBJ_NAME code points; else null. */
function objectNameOf(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 4 * MAX_OBJ_NAME) return null;
  const name = v.trim();
  return name !== "" && Array.from(name).length <= MAX_OBJ_NAME ? name : null;
}

/** An object type input, any case; anything else (a phrase such as "class", nothing) is no type. */
function objectTypeOf(v: unknown): ObjType | null {
  if (typeof v !== "string") return null;
  const t = v.trim().toUpperCase();
  return (OBJ_TYPES as readonly string[]).includes(t) ? (t as ObjType) : null;
}

type Checked = { ok: true; issue: IssueScope; key: string } | { ok: false; answer: AgentRefused };

/**
 * The access rule: the chosen work item read as the user, or the refusal. The answer carries the work item as
 * the gate reads it: with the project Jira gave, or, when Jira's answer carried no project id, "asked and unknown"
 * (`projectUnknown`), exactly as the workflow validator reads it (transition.ts), so that the agent and the MCP
 * tools cannot say "cleared" where the validator blocks: independent approval then counts as on.
 */
async function checkedIssue(deps: AgentDeps, q: AgentIssueQuery, lang: Language): Promise<Checked> {
  const which = chooseIssue(q);
  if (which === null) return { ok: false, answer: refused("no_work_item", lang) };
  const issue = await browseAsUser(deps, which, { issueKey: which });
  if (!issue) return { ok: false, answer: refused("access_not_verified", lang) };
  const scope: IssueScope = issue.projectId !== "" ? { id: issue.id, projectId: issue.projectId } : { id: issue.id, projectUnknown: true };
  return { ok: true, issue: scope, key: issue.key !== "" ? issue.key : which };
}

/** Runs `body` and turns a failure (the store, after the access check) into `unavailable`, logged with the action and the work item. */
async function guarded<T>(deps: AgentDeps, action: string, fields: Record<string, string>, lang: Language, body: () => Promise<T>): Promise<T | AgentRefused> {
  try {
    return await body();
  } catch (err) {
    deps.log.error("agent_action_failed", { action, ...fields, ...errorFields(err) });
    return refused("unavailable", lang);
  }
}

function gateView(gate: GateState, lang: Language): AgentGateView {
  return {
    status: gate.status, reason: gate.reason, explanation: agentText(GATE_REASON_TEXTS[gate.reason], lang), wave_verdict: gate.waveVerdict,
    fail_objects: gate.fails, rejected_reviews: gate.rejected, open_reviews: gate.openReviews,
  };
}

const errorAction = (code: string | null, lang: Language): string | null =>
  code !== null && Object.hasOwn(RUN_ERROR_ACTIONS, code) ? agentText(RUN_ERROR_ACTIONS[code as RunErrorCode], lang) : null;

function runView(run: Run, rows: readonly ObjectRow[], lang: Language): AgentRunView {
  const done = run.status === "done";
  const count = (v: ObjectVerdict) => rows.filter((r) => r.verdict === v).length;
  return {
    status: run.status, is_demo: run.isDemo, demo_step: run.demoStep, started_at: run.startedAt, finished_at: run.finishedAt,
    object_counts: done ? { total: rows.length, fail: rows.length - count("pass") - count("review"), review: count("review"), pass: count("pass") } : null,
    error_code: run.status === "failed" ? run.errorCode : null,
    error_action: run.status === "failed" ? errorAction(run.errorCode, lang) : null,
  };
}

/** A verdict the gate counts as FAIL: anything but pass and review (fail closed, as computeGate). */
const isFail = (v: ObjectVerdict): boolean => v !== "pass" && v !== "review";

/** The objects that hold the gate: FAIL objects, then REVIEW objects whose latest decision is not an approval, each in the engine's order. */
function attention(run: Run | null, rows: readonly ObjectRow[], latest: ReturnType<typeof latestDecisions>, rules: GateRules, lang: Language): AgentAttention[] {
  const latestOf = (r: ObjectRow) => latest.get(objectKey(r.objType, r.objName));
  const decisionOf = (r: ObjectRow) => latestOf(r)?.decision ?? null;
  // an approval the gate does not count (independent approval, G2) leaves the object open; the answer says so
  const uncounted = (r: ObjectRow): boolean => run !== null && approvalNotCounted(run, latestOf(r), rules);
  const fails = rows.filter((r) => isFail(r.verdict)).map((r) => ({ ...objectRef(r, lang), decision: null }));
  const reviews = rows
    .filter((r) => r.verdict === "review" && (decisionOf(r) !== "approved" || uncounted(r)))
    .map((r) => ({ ...objectRef(r, lang), decision: decisionOf(r), ...(uncounted(r) ? { approval_not_counted: true as const } : {}) }));
  return [...fails, ...reviews];
}

const runMark = (run: Run): AgentRunMark => ({ is_demo: run.isDemo, demo_step: run.demoStep });
/** An object for a list, its name through agentName. */
function objectRef(r: ObjectRow, lang: Language): AgentObjectRef {
  const { name, unusual_name } = agentName(r.objType, r.objName, lang);
  return { type: r.objType, name, verdict: r.verdict, ...(unusual_name ? { unusual_name } : {}) };
}

/** gate-status: the work item's gate as the store has it now (the panel's and the validator's gate). */
export async function agentGateStatus(deps: AgentDeps, q: AgentIssueQuery, lang: Language): Promise<GateStatusAnswer> {
  const checked = await checkedIssue(deps, q, lang);
  if (!checked.ok) return checked.answer;
  return guarded(deps, "gate-status", { issueKey: checked.key }, lang, async () => {
    const { run, rows, decisions, gate, rules } = await readCurrentRun(deps, checked.issue);
    const all = attention(run, rows, latestDecisions(decisions.filter((d) => d.runId === run?.id)), rules, lang);
    return {
      ok: true as const, issue_key: checked.key, gate: gateView(gate, lang), run: run ? runView(run, rows, lang) : null,
      attention: all.slice(0, MAX_AGENT_OBJECTS), attention_total: all.length, note: agentText(AGENT_NOTE, lang),
    };
  });
}

/** The refusal of an action that needs a finished run, with the gate that says why there is none. */
function noFinishedRun(key: string, gate: GateState, lang: Language) {
  const g = gateView(gate, lang);
  return { ...refused("no_finished_run", lang), reason: "no_finished_run" as const, issue_key: key, gate: { status: g.status, reason: g.reason, explanation: g.explanation } };
}

/**
 * The refusal of an object the run does not hold: the run's objects, at most MAX_AGENT_OBJECTS, and how
 * many it holds (plan 3, Task 6, the Task 12 minor: on a 400-object run only 50 are listed, and without
 * the total the agent may conclude that the object is absent).
 */
function unknownObject(key: string, rows: readonly ObjectRow[], lang: Language) {
  return {
    ...refused("unknown_object", lang), reason: "unknown_object" as const, issue_key: key,
    objects: rows.slice(0, MAX_AGENT_OBJECTS).map((r) => objectRef(r, lang)), objects_total: rows.length,
  };
}

const SEVERITY_RANK: Readonly<Record<string, number>> = { fail: 0, review: 1, info: 2 };
const rank = (s: string): number => (Object.hasOwn(SEVERITY_RANK, s) ? SEVERITY_RANK[s]! : 0);

/**
 * `findings` fail first, then review, then info, each group in the given order (a severity outside
 * the three counts as fail: fail closed). A new array; the argument is not changed. Shared with the
 * single-object check (objectCheck.ts, plan 3, Task 6).
 */
export function failFirst<T extends { severity: string }>(findings: readonly T[]): T[] {
  return findings.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f.severity) - rank(b.f.severity) || a.i - b.i).map((x) => x.f);
}

/**
 * object-findings: one object of the work item's current run, by its name (exactly, else regardless of
 * case) and, when given, its type. Its findings fail first, then review, then info, each in the
 * engine's order, at most MAX_AGENT_FINDINGS.
 */
export async function agentObjectFindings(
  deps: AgentDeps,
  q: AgentIssueQuery,
  input: { objectName: unknown; objectType: unknown },
  lang: Language,
): Promise<ObjectFindingsAnswer> {
  const name = objectNameOf(input.objectName);
  if (name === null) return refused("invalid_input", lang);
  const type = objectTypeOf(input.objectType);
  const checked = await checkedIssue(deps, q, lang);
  if (!checked.ok) return checked.answer;
  return guarded(deps, "object-findings", { issueKey: checked.key }, lang, async (): Promise<ObjectFindingsAnswer> => {
    const { run, rows, decisions, gate, rules } = await readCurrentRun(deps, checked.issue);
    if (!run || run.status !== "done") return noFinishedRun(checked.key, gate, lang);
    const ofType = rows.filter((r) => type === null || r.objType === type);
    let matches = ofType.filter((r) => r.objName === name);
    if (matches.length === 0) matches = ofType.filter((r) => r.objName.toUpperCase() === name.toUpperCase());
    if (matches.length === 0) {
      return unknownObject(checked.key, rows, lang);
    }
    if (matches.length > 1) {
      return { ...refused("ambiguous_object", lang), reason: "ambiguous_object", issue_key: checked.key, candidates: matches.slice(0, MAX_AGENT_OBJECTS).map((r) => objectRef(r, lang)) };
    }
    const row = matches[0]!;
    const result = await deps.store.getObjectResult(run.id, row.objType, row.objName);
    if (!result) return unknownObject(checked.key, rows, lang);
    const latest = latestDecisions(decisions.filter((d) => d.runId === run.id)).get(objectKey(row.objType, row.objName)) ?? null;
    const view = toAgentObject(result, latest, lang, approvalNotCounted(run, latest, rules));
    const ordered = failFirst(view.findings);
    const shown = ordered.slice(0, MAX_AGENT_FINDINGS);
    return {
      ok: true, issue_key: checked.key, run: runMark(run), object: { ...view, findings: shown },
      findings_total: ordered.length, findings_shown: shown.length, note: agentText(AGENT_NOTE, lang),
    };
  });
}

/** open-reviews: the REVIEW objects of the current run whose latest decision is not an approval (none, or a rejection). */
export async function agentOpenReviews(deps: AgentDeps, q: AgentIssueQuery, lang: Language): Promise<OpenReviewsAnswer> {
  const checked = await checkedIssue(deps, q, lang);
  if (!checked.ok) return checked.answer;
  return guarded(deps, "open-reviews", { issueKey: checked.key }, lang, async (): Promise<OpenReviewsAnswer> => {
    const { run, rows, decisions, gate, rules } = await readCurrentRun(deps, checked.issue);
    if (!run || run.status !== "done") return noFinishedRun(checked.key, gate, lang);
    const all = attention(run, rows, latestDecisions(decisions.filter((d) => d.runId === run.id)), rules, lang)
      .filter((o) => o.verdict === "review")
      .map((o) => ({
        type: o.type, name: o.name, decision: o.decision === "rejected" ? ("rejected" as const) : null, ...(o.unusual_name ? { unusual_name: o.unusual_name } : {}),
        ...(o.approval_not_counted ? { approval_not_counted: true as const } : {}),
      }));
    return {
      ok: true, issue_key: checked.key, run: runMark(run), gate: gateView(gate, lang), reviews: all.slice(0, MAX_AGENT_OBJECTS), reviews_total: all.length,
      fail_object_count: rows.filter((r) => isFail(r.verdict)).length, wave_acknowledgement_needed: gate.reason === "nothing_audited" || gate.reason === "reader_warnings",
      note: agentText(AGENT_NOTE, lang),
    };
  });
}

/** explain-rule: the catalog's explanation of a rule id (blanks ignored, any case). No stored data, so no access check. */
export function agentExplainRule(input: { ruleId: unknown }, lang: Language): ExplainRuleAnswer {
  if (typeof input.ruleId !== "string" || input.ruleId.length > MAX_RULE_ID) return refused("invalid_input", lang);
  const id = input.ruleId.trim().toUpperCase();
  if (id === "") return refused("invalid_input", lang);
  const rule = toAgentRule(id, lang);
  if (!rule) return { ...refused("unknown_rule", lang), reason: "unknown_rule", known_rule_ids: DRIFT_RULES.map((r) => r.rule_id) };
  return { ok: true, rule };
}

type TypedEntry = HistoryEntry & { objType: ObjType };

/**
 * object-history: the object's earlier acceptances in any work item, newest first, at most
 * HISTORY_LIMIT, of which only those in work items the user may browse are kept (visibleHistory with
 * no viewed work item: every work item is checked, at most ten, the others dropped). Without a type
 * every type is queried and the items of all of them share the one budget of ten checks. When the
 * exact name has no history in any of them, the name is tried once more upper-cased (ABAP names are).
 */
export async function agentObjectHistory(deps: AgentDeps, input: { objectName: unknown; objectType: unknown }, lang: Language): Promise<ObjectHistoryAnswer> {
  const name = objectNameOf(input.objectName);
  if (name === null) return refused("invalid_input", lang);
  const type = objectTypeOf(input.objectType);
  const types = type ? [type] : OBJ_TYPES;
  return guarded(deps, "object-history", {}, lang, async (): Promise<ObjectHistoryAnswer> => {
    const read = async (n: string): Promise<TypedEntry[]> =>
      (await Promise.all(types.map(async (t) => (await deps.store.objectHistory(t, n, "", HISTORY_LIMIT)).map((e) => ({ ...e, objType: t }))))).flat();
    let used = name;
    let entries = await read(name);
    if (entries.length === 0 && name.toUpperCase() !== name) {
      used = name.toUpperCase();
      entries = await read(used);
    }
    // newest first across the types, as the store orders one type: finishedAt, then the greater run id
    entries.sort((a, b) => (a.finishedAt < b.finishedAt ? 1 : a.finishedAt > b.finishedAt ? -1 : a.runId < b.runId ? 1 : a.runId > b.runId ? -1 : 0));
    const visible = await visibleHistory(deps, entries.slice(0, HISTORY_LIMIT), null);
    // the name echoed is the input's, yet it passes agentName as well: a name copied from elsewhere stays data too
    const plain = plainObjectName(type ?? "CLAS", used) || plainObjectName("UNKNOWN", used);
    const echo = plain ? { object_name: used } : { object_name: agentText(UNUSUAL_NAME, lang), unusual_name: true as const };
    return {
      ok: true, ...echo, object_type: type,
      acceptances: visible.map((e) => ({
        issue_key: e.issueKey, object_type: e.objType, finished_at: e.finishedAt, is_demo: e.isDemo, demo_step: e.demoStep, verdict: e.verdict,
        decision: e.decision, decided_by: e.decidedBy, decided_at: e.decidedAt,
      })),
      note: agentText(HISTORY_NOTE, lang),
    };
  });
}
