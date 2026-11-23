// The Rovo agent's five actions on Forge (plan 2, Task 12; digest 9.2, checked against the live module
// page "Action" of 2026-11-23). Each handler only translates arguments: an action function receives
// `(payload, context)`, the declared inputs at the top level of `payload` and, when the user is viewing
// a work item, `payload.context.jira` with its `issueKey` and `issueId` (the documentation's sample
// shows them as numbers, so a number is read as its decimal string). The use cases in
// usecases/agent.ts decide everything else (ruling F11). The invocation's `context.principal` is not
// read: no action acts for anyone, and the access check is made as the user by the adapter.
//
// Every invocation gets its own ports with the user's access check (UserIssueAccess: the work item read
// as the user, never as the app), like the resolvers; test/app/jiraBinding.test.ts pins that. The
// language input (ruling F27) is "de" for a German question: `de`, `de-DE`, `de_CH` (languageOf) or the
// words German and Deutsch, any case; anything else is English. One log line per invocation: the
// action, the work item asked about when it looks like a key, the language, the outcome and the time
// (no other payload content, as the validator's line).
import type { Language } from "../../engine";
import { UserIssueAccess } from "../adapters/jiraGateway";
import {
  agentExplainRule, agentGateStatus, agentObjectFindings, agentObjectHistory, agentOpenReviews, chooseIssue,
  type AgentDeps, type AgentIssueQuery,
} from "../usecases/agent";
import { languageOf } from "./context";
import { makeForgeDeps } from "./deps";

/** What the handlers need from outside, replaceable in the unit tests. */
export interface ActionEnv {
  /** The ports for one invocation; on Forge with the IssueAccess of the invocation's user. */
  deps: () => AgentDeps;
  /** Milliseconds, monotonic, for the duration in the log line. */
  nowMs: () => number;
  log: (line: string) => void;
}

/** The Forge wiring: a fresh set of ports per invocation, the user's access check built for it. */
export const forgeActionEnv = (): ActionEnv => ({
  deps: () => makeForgeDeps({ access: new UserIssueAccess() }),
  nowMs: () => performance.now(),
  log: (line) => console.log(line),
});

type Fields = Record<string, unknown>;
const fieldsOf = (v: unknown): Fields => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Fields) : {});

/** A key or id of the context: a non-empty string, or a finite number as its decimal string; else null. */
function contextValue(v: unknown): string | null {
  if (typeof v === "string") return v !== "" ? v : null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/** The work item the user is viewing: `payload.context.jira.issueKey`, else its `issueId`, else null. */
function contextIssue(payload: Fields): string | null {
  const jira = fieldsOf(fieldsOf(payload.context).jira);
  return contextValue(jira.issueKey) ?? contextValue(jira.issueId);
}

/** The language input (ruling F27). */
export function actionLanguage(v: unknown): Language {
  if (typeof v === "string" && /^(german|deutsch)$/i.test(v.trim())) return "de";
  return languageOf(v);
}

const issueQuery = (p: Fields): AgentIssueQuery => ({ contextIssue: contextIssue(p), issueKey: p.issueKey });

/** A key in the log line only when it looks like one: the line must never carry anything else of the payload. */
const loggable = (key: string | null): string => (key !== null && /^[A-Za-z0-9_-]{1,64}$/.test(key) ? key : "none");

export type ActionHandler = (payload: unknown, context?: unknown) => Promise<unknown>;
export type ActionHandlers = Record<"actGateStatus" | "actObjectFindings" | "actOpenReviews" | "actExplainRule" | "actObjectHistory", ActionHandler>;

/** The five handlers over `env` (a test passes fakes). */
export function actionHandlers(env: ActionEnv = forgeActionEnv()): ActionHandlers {
  const run = (action: string, issueOf: (p: Fields) => string | null, call: (deps: AgentDeps, p: Fields, lang: Language) => Promise<unknown> | unknown): ActionHandler =>
    async (payload) => {
      const t0 = env.nowMs();
      const p = fieldsOf(payload);
      const lang = actionLanguage(p.language);
      const answer = fieldsOf(await call(env.deps(), p, lang));
      const outcome = answer.ok === true ? "ok" : String(answer.reason);
      env.log(`drift-gate-action action=${action} issue=${loggable(issueOf(p))} lang=${lang} ok=${answer.ok === true} reason=${loggable(outcome)} ms=${Math.round(env.nowMs() - t0)}`);
      return answer;
    };
  const asked = (p: Fields): string | null => chooseIssue(issueQuery(p));
  const none = (): null => null;
  return {
    actGateStatus: run("gate-status", asked, (deps, p, lang) => agentGateStatus(deps, issueQuery(p), lang)),
    actObjectFindings: run("object-findings", asked, (deps, p, lang) =>
      agentObjectFindings(deps, issueQuery(p), { objectName: p.objectName, objectType: p.objectType }, lang)),
    actOpenReviews: run("open-reviews", asked, (deps, p, lang) => agentOpenReviews(deps, issueQuery(p), lang)),
    actExplainRule: run("explain-rule", none, (_deps, p, lang) => agentExplainRule({ ruleId: p.ruleId }, lang)),
    actObjectHistory: run("object-history", none, (deps, p, lang) => agentObjectHistory(deps, { objectName: p.objectName, objectType: p.objectType }, lang)),
  };
}

const handlers = actionHandlers();
export const actGateStatus = handlers.actGateStatus;
export const actObjectFindings = handlers.actObjectFindings;
export const actOpenReviews = handlers.actOpenReviews;
export const actExplainRule = handlers.actExplainRule;
export const actObjectHistory = handlers.actObjectHistory;
