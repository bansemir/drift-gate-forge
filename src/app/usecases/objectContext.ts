// An object's context (plan 3, Task 4; spec 5.6 items 2 and 3, 5.9): the other work items and the
// Confluence pages that mention the object's name, for the object modal's Context tab. Its own history
// is the History tab (ruling F15), not part of this.
//
// Both searches run as the user of the invocation, through the user's port `deps.search` (ruling F5;
// adapters/userSearch.ts, built per invocation by the resolvers), never as the app: a hit is a work
// item or a page the reader may view, and nothing else ever appears. The answer holds keys, summaries,
// statuses, titles, links and times, never a page's body or excerpt. Read-only; no Forge import
// (test/app/layering.test.ts).
//
// - The work item itself is excluded (in the JQL and again here), and each source gives at most
//   CONTEXT_LIMIT hits.
// - The work item's own record pages are excluded too (ruling P3-7, after the site check showed
//   GEC-1's own record page among its hits): the page ids stored on its runs (Store.recordPageIds, at
//   most MAX_EXCLUDED_PAGES of the newest runs) go into the CQL as `AND id NOT IN (...)`, digits-only
//   ids only, so the cut to five stays exact, and every hit with one of the stored ids is removed again.
//   The record pages of other work items stay. The ids are read from the app's store, which may only
//   remove hits, never add any; the search itself stays the user's. The ids are read only when pages are
//   searched; a failed read is logged (`context_own_pages_unreadable`, the error's kind only, as above)
//   and the search goes on without the clause (the own pages may then appear, as they would to the user
//   in Confluence).
// - Confluence not connected: no page is searched, the work items are still shown, and the answer
//   says `not_connected`.
// - A search that fails gives its empty list and the state `failed`, logged as `context_search_failed`
//   (ruling F18) with the search, the work item's key and the error's kind only (safeErrorFields: name,
//   HTTP status, code), never its message or stack, which can quote the query and so the object's name
//   (fix round 1, the Task 4 review's Important 1); never an exception.
// - A search that has no user to search as (deps.ts denyAllSearch throws the NO_USER error) refuses the
//   whole answer (`no_user`; the Task 1 review's minor): when the caller's access cannot be verified as
//   the user, nothing is answered, and an empty list would read as "nothing found".
// - A missing consent passes on (isConsentMissing), so that the platform asks the user to allow access.
import type { ObjType } from "../../engine";
import { cqlForObject, jqlForObject, MAX_EXCLUDED_PAGES, searchTerm } from "../domain/search";
import type { IssueRef } from "../domain/types";
import { isConsentMissing, isNoUser, type Deps, type IssueHit, type PageHit, type Store } from "../ports";
import { safeErrorFields } from "./common";

/** The most work items and the most pages one context shows. */
export const CONTEXT_LIMIT = 5;

/** Whether the pages were searched: Confluence connected (searched, or nothing to search), not connected, or the search failed. */
export type ContextConfluence = "connected" | "not_connected" | "failed";

export interface ObjectContext {
  /** What was searched for (domain/search.ts searchTerm), or null when nothing was: an UNKNOWN entry, or a name too short or without a letter or digit. */
  term: string | null;
  /** At most CONTEXT_LIMIT other work items that mention the term, the most recently updated first; `updated` in ISO 8601 UTC where it parses. */
  issues: IssueHit[];
  /** At most CONTEXT_LIMIT pages that mention the term, in Confluence's order; `lastModified` in ISO 8601 UTC where it parses. */
  pages: PageHit[];
  confluence: ContextConfluence;
  /** `failed` when the work item search failed. */
  jira: "ok" | "failed";
}

/** Why a context is refused: the invocation has no user to search as. */
export type ContextRefusal = "no_user";

/** The context, or the refusal; the resolver getContext answers it as it is. */
export type ContextAnswer = { ok: true; context: ObjectContext } | { ok: false; reason: ContextRefusal };

/** A search's outcome: its hits, a failure, or no user to search as. */
type Outcome<T> = { kind: "ok"; hits: T[] } | { kind: "failed" } | { kind: "no_user" };

/** A Jira time with a colon-less offset (`+0000`, as Jira writes it) gets its colon, so that every browser reads it. */
const JIRA_OFFSET = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)([+-]\d{2})(\d{2})$/;

/** `s` as ISO 8601 UTC (Date.prototype.toISOString), or `s` as it is when it does not parse. */
function isoTime(s: string): string {
  const m = JIRA_OFFSET.exec(s);
  const t = Date.parse(m ? `${m[1]}${m[2]}:${m[3]}` : s);
  return Number.isNaN(t) ? s : new Date(t).toISOString();
}

/**
 * The context of the object `objType` `objName` for the reader of `issue`'s panel (see the head of this
 * file). The two searches run at once; a missing consent from either passes on.
 */
export async function getObjectContext(
  deps: { store: Pick<Store, "recordPageIds"> } & Pick<Deps, "search" | "confluence" | "log">,
  issue: IssueRef,
  objType: ObjType,
  objName: string,
): Promise<ContextAnswer> {
  const connected = deps.confluence.connected();
  const term = searchTerm(objType, objName);
  if (term === null) {
    return { ok: true, context: { term: null, issues: [], pages: [], confluence: connected ? "connected" : "not_connected", jira: "ok" } };
  }

  const attempt = async <T>(search: "issues" | "pages", run: () => Promise<T[]>): Promise<Outcome<T>> => {
    try {
      return { kind: "ok", hits: await run() };
    } catch (err) {
      if (isConsentMissing(err)) throw err;
      if (isNoUser(err)) return { kind: "no_user" };
      deps.log.error("context_search_failed", { search, issueKey: issue.key, ...safeErrorFields(err) });
      return { kind: "failed" };
    }
  };

  /** The page ids of the work item's own record pages; [] when they cannot be read (logged). */
  const ownPages = async (): Promise<string[]> => {
    try {
      return await deps.store.recordPageIds(issue.id, MAX_EXCLUDED_PAGES);
    } catch (err) {
      deps.log.error("context_own_pages_unreadable", { issueId: issue.id, issueKey: issue.key, ...safeErrorFields(err) });
      return [];
    }
  };
  let own: readonly string[] = [];
  const searchPages = async (): Promise<PageHit[]> => {
    own = await ownPages();
    return deps.search.searchPages(cqlForObject(term, own), CONTEXT_LIMIT);
  };

  const [issues, pages] = await Promise.all([
    attempt("issues", () => deps.search.searchIssues(jqlForObject(term, issue.key), CONTEXT_LIMIT)),
    connected ? attempt("pages", searchPages) : Promise.resolve(null),
  ]);
  if (issues.kind === "no_user" || pages?.kind === "no_user") return { ok: false, reason: "no_user" };

  return {
    ok: true,
    context: {
      term,
      issues: issues.kind === "ok"
        ? issues.hits.filter((h) => h.key !== issue.key).slice(0, CONTEXT_LIMIT).map((h) => ({ ...h, updated: isoTime(h.updated) }))
        : [],
      pages: pages?.kind === "ok"
        ? pages.hits.filter((p) => !own.includes(p.id)).slice(0, CONTEXT_LIMIT).map((p) => ({ ...p, lastModified: isoTime(p.lastModified) }))
        : [],
      confluence: pages === null ? "not_connected" : pages.kind === "ok" ? "connected" : "failed",
      jira: issues.kind === "ok" ? "ok" : "failed",
    },
  };
}
