// The searches of the current invocation's user (plan 3, Task 1; ruling F5): the UserSearch port with
// every call as the user (`api.asUser()` without an account id, never as the app, never an offline
// impersonation; test/app/jiraBinding.test.ts pins it). Built per invocation by the resolvers only;
// every other invocation gets deps.ts denyAllSearch. A search made as the app would show spaces,
// pages and work items the reader may not see (the class of plan 2's Task 7 security fix).
//
// - listSpaces: `GET /wiki/api/v2/spaces?status=current&sort=name&limit=250` (read:space:confluence;
//   "only spaces that the user has permission to view"), following the answer's `_links.next` cursor
//   up to MAX_SPACES spaces and at most MAX_SPACE_REQUESTS requests (plan 3, Task 3: a page filtered
//   by permissions can come back empty and still name a next one). A space beyond either bound is not
//   listed, so the settings page cannot offer it and setConfluenceSpace refuses it (ruling F6).
// - searchPages: `GET /wiki/rest/api/search?cql=...&limit=...` (v1, the only CQL search; classic scope
//   search:confluence). Each result's content id, title, link (made absolute with the answer's
//   `_links.base`) and lastModified.
// - searchIssues: `POST /rest/api/3/search/jql` with the JQL, maxResults and the fields summary,
//   status and updated (read:jira-work), as Jira's search endpoint after the old one's removal.
// A status other than 200 throws with the product's own error text; Confluence's not-connected answer
// throws with the code CONFLUENCE_NOT_CONNECTED (confluenceGateway.ts confluenceFailure); a missing
// consent passes as Forge's NeedsAuthenticationError, so that the platform asks the user to allow
// access. The request functions are injected, so that test/app/confluenceGateway.test.ts runs without
// Forge.
import api, { route } from "@forge/api";
import type { APIResponse } from "@forge/api";
import type { IssueHit, PageHit, SpaceInfo, UserSearch } from "../ports";
import { confluenceFailure, type ConfluenceRequest } from "./confluenceGateway";
import type { JiraRequest } from "./jiraGateway";

const confluenceAsUser: ConfluenceRequest = (path, init) => api.asUser().requestConfluence(path, init);
const jiraAsUser: JiraRequest = (path, init) => api.asUser().requestJira(path, init);

/** The most spaces listSpaces returns (four pages of 250). */
export const MAX_SPACES = 1000;
/** The page size of listSpaces (the v2 API's maximum). */
const SPACES_PAGE = 250;
/**
 * The most requests one listSpaces makes: twice the four full pages MAX_SPACES needs, so that pages a
 * permission filter left short still reach the bound, and a chain of empty pages that each name a next
 * one ends (the Task 1 review's minor).
 */
export const MAX_SPACE_REQUESTS = 8;
/** The most hits one search returns, whatever the caller asks for. */
export const MAX_HITS = 25;
/** At most this many characters of a product's error text go into an error message. */
const ERROR_BODY_CHARS = 300;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

async function failure(what: string, res: APIResponse): Promise<Error> {
  let body = "";
  try {
    body = (await res.text()).slice(0, ERROR_BODY_CHARS);
  } catch {
    body = "";
  }
  const status = res.statusText ? `HTTP ${res.status} ${res.statusText}` : `HTTP ${res.status}`;
  return Object.assign(new Error(`${what}: ${status}${body === "" ? "" : ` ${body}`}`), { status: res.status });
}

/** A limit between 1 and MAX_HITS (a non-number or a value below 1 asks for one hit). */
const boundedLimit = (limit: number): number => (Number.isFinite(limit) ? Math.min(MAX_HITS, Math.max(1, Math.floor(limit))) : 1);

/** The `cursor` of a `_links.next` URL, or null when there is no next page. */
function nextCursor(body: unknown): string | null {
  const next = isObject(body) && isObject(body._links) && typeof body._links.next === "string" ? body._links.next : "";
  if (next === "") return null;
  try {
    return new URL(next, "https://confluence.invalid").searchParams.get("cursor");
  } catch {
    return null;
  }
}

/** A space of a v2 answer, or null for an entry without an id. */
function spaceOf(s: unknown): SpaceInfo | null {
  if (!isObject(s)) return null;
  const id = str(s.id);
  return id === "" ? null : { id, key: str(s.key), name: str(s.name) };
}

/** A page hit of a v1 search result, or null for a result that is no page with an id. */
function pageHitOf(r: unknown, base: string): PageHit | null {
  if (!isObject(r) || !isObject(r.content)) return null;
  const id = str(r.content.id);
  if (id === "") return null;
  const url = str(r.url);
  return {
    id,
    // the content's own title: the result's title can carry the search's highlight marks
    title: str(r.content.title) || str(r.title),
    url: base !== "" && url.startsWith("/") ? `${base.replace(/\/+$/, "")}${url}` : url,
    lastModified: str(r.lastModified),
  };
}

/** A work item hit of a JQL answer, or null for an entry without a key. */
function issueHitOf(i: unknown): IssueHit | null {
  if (!isObject(i) || str(i.key) === "") return null;
  const f = isObject(i.fields) ? i.fields : {};
  return { key: str(i.key), summary: str(f.summary), status: isObject(f.status) ? str(f.status.name) : "", updated: str(f.updated) };
}

/** The UserSearch of the invocation's user: Confluence and Jira, each as the user. */
export class ForgeUserSearch implements UserSearch {
  constructor(
    private readonly confluence: ConfluenceRequest = confluenceAsUser,
    private readonly jira: JiraRequest = jiraAsUser,
  ) {}

  async listSpaces(): Promise<SpaceInfo[]> {
    const spaces: SpaceInfo[] = [];
    let cursor: string | null = null;
    let requests = 0;
    do {
      requests += 1;
      const path = cursor === null
        ? route`/wiki/api/v2/spaces?status=current&sort=name&limit=${SPACES_PAGE}`
        : route`/wiki/api/v2/spaces?status=current&sort=name&limit=${SPACES_PAGE}&cursor=${cursor}`;
      const res = await this.confluence(path, { headers: { Accept: "application/json" } });
      if (res.status !== 200) throw await confluenceFailure("spaces", res);
      const body: unknown = await res.json();
      const results = isObject(body) && Array.isArray(body.results) ? body.results : [];
      for (const r of results) {
        const sp = spaceOf(r);
        if (sp && spaces.length < MAX_SPACES) spaces.push(sp);
      }
      cursor = nextCursor(body);
    } while (cursor !== null && spaces.length < MAX_SPACES && requests < MAX_SPACE_REQUESTS);
    return spaces;
  }

  async searchPages(cql: string, limit: number): Promise<PageHit[]> {
    const n = boundedLimit(limit);
    const res = await this.confluence(route`/wiki/rest/api/search?cql=${cql}&limit=${n}`, { headers: { Accept: "application/json" } });
    if (res.status !== 200) throw await confluenceFailure("search", res);
    const body: unknown = await res.json();
    const results = isObject(body) && Array.isArray(body.results) ? body.results : [];
    const base = isObject(body) && isObject(body._links) ? str(body._links.base) : "";
    return results.map((r) => pageHitOf(r, base)).filter((h): h is PageHit => h !== null).slice(0, n);
  }

  async searchIssues(jql: string, limit: number): Promise<IssueHit[]> {
    const n = boundedLimit(limit);
    const res = await this.jira(route`/rest/api/3/search/jql`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ jql, maxResults: n, fields: ["summary", "status", "updated"] }),
    });
    if (res.status !== 200) throw await failure("Jira search", res);
    const body: unknown = await res.json();
    const issues = isObject(body) && Array.isArray(body.issues) ? body.issues : [];
    return issues.map(issueHitOf).filter((h): h is IssueHit => h !== null).slice(0, n);
  }
}
