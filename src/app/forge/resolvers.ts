// The resolvers of the issue panel (plan 2, Task 9). Each one reads the viewed work item and its
// project from the Forge context (`context.extension.issue`, `context.extension.project`), never from
// the payload; identifies the user (actorFor: the user's permissions on the work item, read as the
// user before anything is queued or written); validates the payload's own fields; and calls one use
// case. The payload carries `locale` (the frontend's; the resolver context has none) and the fields
// below. A payload that does not validate is refused as `invalid_input` and reaches no use case.
//
// - getPanel {locale} -> the PanelState (Task 7) and `dev` (the panel's developer checks, Task 9, are
//   shown only in the development environment with DRIFT_GATE_DEV_CHECKS=on; final fix wave, M14).
// - startRun {locale, oldAttachmentId, newAttachmentId, waveName, producer} -> startRun's result. The
//   configuration is built from the two typed values only (buildWaveConfig, ruling F7); a config object
//   in the payload is never read.
// - startDemo {locale, step: 1 | 2} -> startDemoRun's result (defaultWaveConfig() exactly, ruling F7).
// - getObject {locale, runId, objType, objName} -> {ok: true, detail} or {ok: false, reason: "unknown_object"}.
// - decide {locale, runId, objType, objName, decision: "approved" | "rejected", comment} -> decide's result.
// - exportRecord {locale, runId} -> requestRecord's result (plan 2, Task 13; ruling F10): the record of
//   the run is enqueued in the reader's language, after the backend's checks.
// - diag -> the dev-only checks (diag.ts; ruling F28: always defined, refused outside DEVELOPMENT).
// The project settings page (plan 2, Task 13) shares this resolver function; its context names the
// project only (`context.extension.project.id`), never a work item:
// - getSettings {locale} -> getSettingsPage's state for the context's project.
// - saveSettings {locale, and exactly one of independentApproval: boolean, allowDemoRuns: boolean} ->
//   setIndependentApproval's or setAllowDemoRuns' result (the second since the final fix wave, I1): the
//   project is the context's, never the payload's, and only a user who may administer it in Jira, read
//   as the user (projectAdminFor: ADMINISTER_PROJECTS on it or the global ADMINISTER, ruling P22), may
//   change it. Each writes only its own setting (ruling P24).
//
// An error of a use case (the store or Jira cannot be reached) is logged (`resolver_failed`, ruling F18)
// and passed on, so that the panel's invoke fails; a missing consent passes unlogged, as the platform
// then asks the user to allow access.
import Resolver from "@forge/resolver";
import { NeedsAuthenticationError } from "@forge/api";
import type { ObjType } from "../../engine";
import { UserIssueAccess } from "../adapters/jiraGateway";
import { ForgeUserSearch } from "../adapters/userSearch";
import { consoleLog } from "../adapters/system";
import { buildWaveConfig, MAX_OBJ_NAME } from "../domain/inputs";
import type { Actor, DecisionKind, IssueRef } from "../domain/types";
import type { Deps, Logger } from "../ports";
import { errorFields } from "../usecases/common";
import { decide } from "../usecases/decide";
import { getObjectDetail } from "../usecases/objectDetail";
import { getPanelState } from "../usecases/panel";
import { startDemoRun, startRun } from "../usecases/startRun";
import { requestRecord } from "../usecases/record";
import { getSettingsPage, setAllowDemoRuns, setIndependentApproval } from "../usecases/settings";
import { actorFor, contextOf, idOf, issueFromContext, languageOf, projectAdminFor, projectFromContext, type ResolverContext } from "./context";
import { makeForgeDeps } from "./deps";
import { devChecksOn } from "./devChecks";
import { runDiag } from "./diag";

export { actorFor, projectAdminFor } from "./context";

/** What the resolvers need from outside: the ports of one invocation, the actor, the project admin check, the dev-only checks and the log. */
export interface ResolverEnv {
  /** The ports for one invocation; on Forge with the IssueAccess and the UserSearch of the invocation's user. */
  deps(): Deps;
  actor(context: ResolverContext): Promise<Actor>;
  /** Whether the user administers the context's project (plan 2, Task 13). */
  projectAdmin(context: ResolverContext): Promise<boolean>;
  diag(payload: unknown, context: ResolverContext): Promise<unknown>;
  /** Whether the developer checks are on for this invocation (devChecksOn over the function's variables on Forge). */
  devChecks(context: ResolverContext): boolean;
  log: Logger;
}

/** The Forge wiring: a fresh set of ports per invocation, the user's access check and searches built for it (ruling F5). */
export const forgeResolverEnv = (): ResolverEnv => ({
  deps: () => makeForgeDeps({ access: new UserIssueAccess(), search: new ForgeUserSearch() }),
  actor: (context) => actorFor(context),
  projectAdmin: (context) => projectAdminFor(context),
  diag: (payload, context) => runDiag(payload, context),
  devChecks: (context) => devChecksOn(context.environmentType),
  log: consoleLog,
});

/** The refusal of a payload that does not validate. */
export const INVALID_INPUT = Object.freeze({ ok: false, reason: "invalid_input" } as const);
export type InvalidInput = typeof INVALID_INPUT;

/** The object types a payload may name (the engine's ObjType). A Record over the union, so the compiler reports a missing one. */
const OBJ_TYPE_NAMES: Readonly<Record<ObjType, true>> = { CLAS: true, INTF: true, PROG: true, FUGR: true, UNKNOWN: true };
/** The longest object name the store holds, in characters (code points); defined in the domain since plan 2, Task 10. */
export { MAX_OBJ_NAME } from "../domain/inputs";
/** The longest comment a decide payload may carry, in UTF-16 code units; decide stores at most MAX_COMMENT code points of it. */
export const MAX_COMMENT_INPUT = 10_000;

const fields = (payload: unknown): Record<string, unknown> =>
  typeof payload === "object" && payload !== null && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
const objTypeOf = (v: unknown): ObjType | null => (typeof v === "string" && Object.hasOwn(OBJ_TYPE_NAMES, v) ? (v as ObjType) : null);
/** An object name: a string of at most MAX_OBJ_NAME code points; the empty name is the wave-level acknowledgement's. */
const objNameOf = (v: unknown): string | null => (typeof v === "string" && v.length <= 4 * MAX_OBJ_NAME && Array.from(v).length <= MAX_OBJ_NAME ? v : null);
const decisionOf = (v: unknown): DecisionKind | null => (v === "approved" || v === "rejected" ? v : null);

/** The project of the context; a context without one is an error of the invocation, not of the user's input. */
function requireProject(context: ResolverContext): string {
  const projectId = projectFromContext(context);
  if (!projectId) throw new Error("Drift Gate: the invocation's context names no project");
  return projectId;
}

/** The work item of the context; a context without one is an error of the invocation, not of the user's input. */
function requireIssue(context: ResolverContext): IssueRef {
  const issue = issueFromContext(context);
  if (!issue) throw new Error("Drift Gate: the invocation's context names no work item");
  return issue;
}

type Request = { payload?: unknown; context?: unknown };
type Handler = (request: Request) => Promise<unknown>;

/** The resolver functions by key, over `env` (a test passes fakes). */
export function resolverHandlers(env: ResolverEnv = forgeResolverEnv()): Record<string, Handler> {
  const guarded = (name: string, fn: (p: Record<string, unknown>, c: ResolverContext) => Promise<unknown>): Handler => async ({ payload, context }) => {
    const c = contextOf(context);
    try {
      return await fn(fields(payload), c);
    } catch (err) {
      if (!(err instanceof NeedsAuthenticationError)) {
        env.log.error("resolver_failed", {
          resolver: name, issueKey: idOf(c.extension?.issue?.key) ?? "", projectId: projectFromContext(c) ?? "", ...errorFields(err),
        });
      }
      throw err;
    }
  };

  return {
    getPanel: guarded("getPanel", async (_p, c) => {
      const issue = requireIssue(c);
      const actor = await env.actor(c);
      const state = await getPanelState(env.deps(), actor, issue);
      return { ...state, dev: env.devChecks(c) };
    }),

    startRun: guarded("startRun", async (p, c) => {
      const issue = requireIssue(c);
      const oldAttachmentId = idOf(p.oldAttachmentId);
      const newAttachmentId = idOf(p.newAttachmentId);
      const config = buildWaveConfig({ waveName: p.waveName, producer: p.producer }, languageOf(p.locale));
      if (!oldAttachmentId || !newAttachmentId || !config) return INVALID_INPUT;
      return startRun(env.deps(), await env.actor(c), issue, { oldAttachmentId, newAttachmentId, config });
    }),

    startDemo: guarded("startDemo", async (p, c) => {
      const issue = requireIssue(c);
      if (p.step !== 1 && p.step !== 2) return INVALID_INPUT;
      return startDemoRun(env.deps(), await env.actor(c), issue, p.step);
    }),

    getObject: guarded("getObject", async (p, c) => {
      const issue = requireIssue(c);
      const runId = idOf(p.runId);
      const objType = objTypeOf(p.objType);
      const objName = objNameOf(p.objName);
      if (!runId || !objType || objName === null) return INVALID_INPUT;
      const detail = await getObjectDetail(env.deps(), await env.actor(c), issue, runId, objType, objName);
      return detail ? { ok: true, detail } : { ok: false, reason: "unknown_object" };
    }),

    decide: guarded("decide", async (p, c) => {
      const issue = requireIssue(c);
      const runId = idOf(p.runId);
      const objType = objTypeOf(p.objType);
      const objName = objNameOf(p.objName);
      const decision = decisionOf(p.decision);
      const comment = typeof p.comment === "string" && p.comment.length <= MAX_COMMENT_INPUT ? p.comment : null;
      if (!runId || !objType || objName === null || !decision || comment === null) return INVALID_INPUT;
      return decide(env.deps(), await env.actor(c), issue, { runId, objType, objName, decision, comment });
    }),

    exportRecord: guarded("exportRecord", async (p, c) => {
      const issue = requireIssue(c);
      const runId = idOf(p.runId);
      if (!runId) return INVALID_INPUT;
      return requestRecord(env.deps(), await env.actor(c), issue, runId, languageOf(p.locale));
    }),

    getSettings: guarded("getSettings", async (_p, c) => {
      const projectId = requireProject(c);
      return getSettingsPage(env.deps(), await env.projectAdmin(c), projectId);
    }),

    saveSettings: guarded("saveSettings", async (p, c) => {
      const projectId = requireProject(c);
      const independent = typeof p.independentApproval === "boolean" ? p.independentApproval : null;
      const demo = typeof p.allowDemoRuns === "boolean" ? p.allowDemoRuns : null;
      // exactly one setting per call: each toggle saves only its own
      if ((independent === null) === (demo === null) || ("independentApproval" in p && "allowDemoRuns" in p)) return INVALID_INPUT;
      const admin = await env.projectAdmin(c);
      return independent !== null
        ? setIndependentApproval(env.deps(), admin, projectId, independent)
        : setAllowDemoRuns(env.deps(), admin, projectId, demo!);
    }),

    // Development only (ruling F28): always defined, refuses outside DEVELOPMENT or without DRIFT_GATE_DEV_CHECKS=on (diag.ts, M14).
    diag: async ({ payload, context }) => env.diag(payload, contextOf(context)),
  };
}

const resolver = new Resolver();
for (const [key, fn] of Object.entries(resolverHandlers())) resolver.define(key, fn);

export const handler = resolver.getDefinitions();
