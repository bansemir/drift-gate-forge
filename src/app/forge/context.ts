// What the resolvers read of a Forge invocation (plan 2, Task 9): the work item and the project from
// the issue panel's context (`context.extension.issue`, `context.extension.project`; never from the
// payload, so that a payload cannot name another work item), the user as an Actor (actorFor), and the
// language of the user's locale, which the frontend sends (the resolver context carries no locale,
// digest surprise 7). A module of its own, so that `diag` and the resolvers share it without importing
// each other; resolvers.ts re-exports actorFor, where the brief puts it.
//
// The resolver context is assembled by the platform: `accountId` comes from the invocation's principal
// (@forge/resolver 2.0.2 sets it from the runtime payload), and the live documentation's page "App
// context security" says that the context parameters of a resolver are "secure, unalterable, and valid
// to be used for authorization" (its resolver reference adds that not every value is; the two values
// that decide anything here, the account and the work item, are checked again as the user through
// mypermissions).
import type { Language } from "../../engine";
import type { PermissionReadResult, ProjectAdminReadResult } from "../adapters/jiraGateway";
import { readMyPermissions, readProjectAdmin } from "../adapters/jiraGateway";
import { consoleLog, consoleNote } from "../adapters/system";
import type { Actor, IssueRef } from "../domain/types";
import type { Logger } from "../ports";

/** What the resolvers and `diag` read of the resolver context (the live resolver reference's Context type). */
export interface ResolverContext {
  accountId?: unknown;
  /**
   * `licensed`, `unlicensed`, `customer` or `anonymous`. The resolver reference marks it optional and
   * the UI bridge's Context type does not list it; on the demo site both the issue panel's and the
   * project settings page's context carry it (plan 2, Task 13, SITE step 5).
   */
  accountType?: unknown;
  environmentType?: unknown;
  /** The module's extension data: `type` (the module type), the work item (issue panel) and the project (both modules). */
  extension?: { type?: unknown; issue?: { id?: unknown; key?: unknown }; project?: { id?: unknown } };
  /**
   * The installation as the resolver context carries it (plan 3, Task 1): read only by the dev-only
   * `diag` check `contexts`, to compare it with getAppContext's. Whether Confluence is connected is
   * the Confluence gateway's answer, never this field's.
   */
  installation?: unknown;
}

/** The longest id, key or locale read from a context or a payload: longer values are no such value. */
const MAX_ID_CHARS = 255;

/** A non-empty string of at most MAX_ID_CHARS characters, or null. */
export const idOf = (v: unknown): string | null => (typeof v === "string" && v !== "" && v.length <= MAX_ID_CHARS ? v : null);

/** The context as an object: anything else reads as an empty context. */
export const contextOf = (context: unknown): ResolverContext =>
  typeof context === "object" && context !== null ? (context as ResolverContext) : {};

/** The viewed work item from the issue panel's context, or null when the context names none. */
export function issueFromContext(context: ResolverContext | undefined): IssueRef | null {
  const id = idOf(context?.extension?.issue?.id);
  const key = idOf(context?.extension?.issue?.key);
  const projectId = idOf(context?.extension?.project?.id);
  return id && key && projectId ? { id, key, projectId } : null;
}

/**
 * The project of the context (the issue panel's and the project settings page's
 * `context.extension.project.id`; plan 2, Task 13), or null when the context names none. Never the payload's.
 */
export function projectFromContext(context: ResolverContext | undefined): string | null {
  return idOf(context?.extension?.project?.id);
}

/** `de` for a German locale (`de`, `de-DE`, `de_CH`, any case), otherwise `en`. */
export function languageOf(locale: unknown): Language {
  return typeof locale === "string" && locale.length <= MAX_ID_CHARS && /^de(?:[-_]|$)/i.test(locale) ? "de" : "en";
}

/** Reads the user's two permissions on a work item (readMyPermissions as the user, or a test's stand-in). */
export type PermissionReader = (issueId: string) => Promise<PermissionReadResult>;

/**
 * The user of the invocation as an Actor (plan 2, Task 9). `accountId` from `context.accountId`; when it
 * is missing, or `context.accountType` is not `licensed`, both permissions are false without a request
 * (an anonymous, unlicensed or customer account may only view). Otherwise the user's EDIT_ISSUES and
 * TRANSITION_ISSUES on the viewed work item come from `mypermissions` as the user; a failed read gives
 * both false and is logged (`permission_check_failed`, ruling F18). Without a work item in the context
 * both are false too. A missing consent is passed on (readMyPermissions), so that the platform asks the
 * user to allow access.
 */
export async function actorFor(context: ResolverContext | undefined, read: PermissionReader = readMyPermissions, log: Logger = consoleLog): Promise<Actor> {
  const accountId = idOf(context?.accountId);
  if (!accountId) return { accountId: "", canEdit: false, canTransition: false };
  const denied: Actor = { accountId, canEdit: false, canTransition: false };
  if (context?.accountType !== "licensed") return denied;
  const issueId = idOf(context.extension?.issue?.id);
  if (!issueId) return denied;
  const p = await read(issueId);
  if (p.error !== null) log.error("permission_check_failed", { issueId, error: p.error });
  return { accountId, canEdit: p.canEdit === true, canTransition: p.canTransition === true };
}

/** Reads the user's ADMINISTER_PROJECTS on a project and global ADMINISTER (readProjectAdmin as the user, or a test's stand-in). */
export type ProjectAdminReader = (projectId: string) => Promise<ProjectAdminReadResult>;

/** Where a granted check is noted (an informational line; consoleNote on Forge). */
export type Note = (event: string, fields: Readonly<Record<string, string>>) => void;

/** The context's account type for the log: its value, or `(missing)`. */
const accountTypeOf = (context: ResolverContext | undefined): string =>
  typeof context?.accountType === "string" ? context.accountType.slice(0, 32) : context?.accountType === undefined ? "(missing)" : "(not a string)";

/**
 * Whether the user of the invocation may administer the context's project in Jira (plan 2, Task 13;
 * rulings F10 and P22): the only users who may change its settings. That is ADMINISTER_PROJECTS on the
 * project or the global ADMINISTER (a Jira administrator may administer every project), both read as
 * the user in one `mypermissions` request (readProjectAdmin). Denied without a request for a context
 * without an account, an account type that is given and is not `licensed` (an unlicensed, customer or
 * anonymous account), or a context without a project. A context without an account type is read
 * anyway, as the documentation marks the field optional; the permission read as the user decides for
 * every account. A missing consent is passed on. Every check leaves one line in the log, never
 * content: a granted one as the note `project_admin_check` (with the answer's permissions), every
 * denial as the error `project_admin_denied` with its reason (`no_account`, `account_type`,
 * `no_project`, `read_failed` with the error, `not_granted` with the answer's permissions), the
 * project and the context's account type and module type.
 */
export async function projectAdminFor(
  context: ResolverContext | undefined,
  read: ProjectAdminReader = readProjectAdmin,
  log: Logger = consoleLog,
  note: Note = consoleNote,
): Promise<boolean> {
  const projectId = projectFromContext(context) ?? "";
  const base = { projectId, accountType: accountTypeOf(context), extensionType: idOf(context?.extension?.type) ?? "" };
  const deny = (reason: string, more: Record<string, string> = {}): false => {
    log.error("project_admin_denied", { ...base, reason, ...more });
    return false;
  };
  if (!idOf(context?.accountId)) return deny("no_account");
  if (context?.accountType !== undefined && context.accountType !== "licensed") return deny("account_type");
  if (projectId === "") return deny("no_project");
  const p = await read(projectId);
  if (p.error !== null) return deny("read_failed", { error: p.error });
  if (p.administerProjects !== true && p.administerJira !== true) return deny("not_granted", { answer: p.answer });
  note("project_admin_check", { ...base, outcome: "granted", answer: p.answer });
  return true;
}
