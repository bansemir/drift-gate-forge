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
import type { PermissionReadResult } from "../adapters/jiraGateway";
import { readMyPermissions } from "../adapters/jiraGateway";
import { consoleLog } from "../adapters/system";
import type { Actor, IssueRef } from "../domain/types";
import type { Logger } from "../ports";

/** What the resolvers and `diag` read of the resolver context (the live resolver reference's Context type). */
export interface ResolverContext {
  accountId?: unknown;
  /** `licensed`, `unlicensed`, `customer` or `anonymous` (resolver reference). */
  accountType?: unknown;
  environmentType?: unknown;
  extension?: { issue?: { id?: unknown; key?: unknown }; project?: { id?: unknown } };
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
