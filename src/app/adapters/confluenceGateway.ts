// The Confluence adapter as the app (plan 3, Task 1; ruling F5: the ports are split by principal, as
// RF5 did for Jira). ForgeConfluenceGateway implements the ConfluenceGateway port on Confluence's REST
// API v2 with every call `api.asApp().requestConfluence` (test/app/jiraBinding.test.ts pins it): the
// record job that uses it (Task 3) runs in a queue consumer, which has no user. The user's own
// searches are adapters/userSearch.ts.
//
// - connected(): whether the installation's contexts name Confluence (domain/products.ts), read from
//   `getAppContext().installation.contexts` (the live app-context page: one ContextAri per context the
//   app is installed in, with an optional `resourceOwner`, "such as Jira or Confluence"). A context
//   list that cannot be read counts as not connected and is logged (`confluence_contexts_unreadable`).
// - createPage: `POST /wiki/api/v2/pages` (scope write:page:confluence), a current page in the space,
//   its body in storage format; Confluence answers 200 with the page.
// - updatePage: `GET /wiki/api/v2/pages/{id}` (read:page:confluence) for the current version number,
//   then `PUT /wiki/api/v2/pages/{id}` with that number plus one (write:page:confluence). A 409 (the
//   version moved in between) reads the version again and retries once (ruling F5). A page whose
//   status is not `current` (trashed, archived) is not written and answers like a missing page (status
//   404; plan 3, Task 3): the live reference says a PUT to a trashed page restores it without updating
//   its body, so the record job writes a new page instead.
// - findPageByTitle: `GET /wiki/api/v2/pages?space-id=...&title=...&status=current`
//   (read:page:confluence), then the exact title among the answers.
// Every other status throws, with Confluence's own error text (never page content) in the message.
// What a request answers while Confluence is not connected is not documented (plan 3, F24 item 5);
// the demo site answered HTTP 403 "The app is not installed on this instance" (dev-only `diag` probe,
// 2026-11-23), so that answer throws an error whose `code` is CONFLUENCE_NOT_CONNECTED
// (domain/products.ts), and every other 403 a plain one. The request function and the context reader
// are injected, so that test/app/confluenceGateway.test.ts runs without Forge.
import api, { getAppContext, route } from "@forge/api";
import type { APIResponse, RequestInit, Route } from "@forge/api";
import { CONFLUENCE_NOT_CONNECTED, isConfluenceContext, isNotInstalledAnswer, type ProductContext } from "../domain/products";
import type { ConfluenceGateway, Logger, PageRef, SpaceInfo } from "../ports";
import { consoleLog } from "./system";

/** A Confluence request of `@forge/api`: `api.asApp().requestConfluence` or `api.asUser().requestConfluence`. */
export type ConfluenceRequest = (path: Route, init?: RequestInit) => Promise<APIResponse>;

const asApp: ConfluenceRequest = (path, init) => api.asApp().requestConfluence(path, init);

/** The installation of the current invocation as the runtime hands it over (`getAppContext().installation`); throws outside Forge. */
export const readInstallation = (): unknown => getAppContext().installation;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The contexts of an installation value: its `contexts` when that is an array, else none. */
export function contextsOf(installation: unknown): unknown[] {
  return isObject(installation) && Array.isArray(installation.contexts) ? installation.contexts : [];
}

/** At most this many characters of any string a description or an error message carries. */
const TEXT_CHARS = 300;

const clip = (s: string): string => (s.length > TEXT_CHARS ? `${s.slice(0, TEXT_CHARS)}...` : s);

function stringOf(v: unknown): string {
  try {
    return clip(String(v));
  } catch (err) {
    return `(no string form: ${err instanceof Error ? err.message : "?"})`;
  }
}

function jsonOf(v: unknown): string {
  try {
    return clip(JSON.stringify(v) ?? "undefined");
  } catch (err) {
    return `(not JSON: ${err instanceof Error ? err.message : "?"})`;
  }
}

/** What one context of the installation holds, as plain JSON for the dev-only checks (plan 3, Task 1, brief Step 5). */
export interface ContextView { type: string; string: string; resourceOwner: string | null; cloudId: string | null; keys: string[]; json: string }

/** What the installation holds (its ARI, its fields and its contexts), as plain JSON; nothing is left out that the runtime gives. */
export interface InstallationView { present: boolean; type: string; ari: string; keys: string[]; contexts: ContextView[]; confluence: boolean }

const optionalString = (v: unknown): string | null => (typeof v === "string" ? clip(v) : v === undefined || v === null ? null : stringOf(v));

/**
 * A plain JSON view of an installation value, for the dev-only `diag` check `contexts` and the
 * consumer's `contexts_probe` line: whether it is there, its type, the string form of its ARI, its
 * own keys, and for each context its type, string form (the context's ARI by the documentation),
 * `resourceOwner`, `cloudId`, own keys and JSON; and what isConfluenceContext makes of the contexts.
 * Never throws.
 */
export function describeInstallation(installation: unknown): InstallationView {
  const contexts = contextsOf(installation);
  const views = contexts.map((c): ContextView => ({
    type: c === null ? "null" : typeof c,
    string: stringOf(c),
    resourceOwner: isObject(c) ? optionalString(c.resourceOwner) : null,
    cloudId: isObject(c) ? optionalString(c.cloudId) : null,
    keys: isObject(c) ? Object.keys(c) : [],
    json: jsonOf(c),
  }));
  return {
    present: installation !== undefined && installation !== null,
    type: installation === null ? "null" : typeof installation,
    ari: isObject(installation) ? stringOf(installation.ari) : "",
    keys: isObject(installation) ? Object.keys(installation) : [],
    contexts: views,
    // isConfluenceContext reads any value without throwing (domain/products.ts)
    confluence: isConfluenceContext(contexts as ProductContext[] as { toString(): string }[]),
  };
}

const httpStatus = (res: APIResponse): string => (res.statusText ? `HTTP ${res.status} ${res.statusText}` : `HTTP ${res.status}`);

/**
 * An error that names the request, Confluence's status and the start of its error text; for
 * Confluence's not-connected answer (isNotInstalledAnswer) the message says so and `code` is
 * CONFLUENCE_NOT_CONNECTED. Shared with adapters/userSearch.ts.
 */
export async function confluenceFailure(what: string, res: APIResponse): Promise<Error> {
  let body = "";
  try {
    body = await res.text();
  } catch {
    body = "";
  }
  const detail = `${what}: ${httpStatus(res)}${body === "" ? "" : ` ${clip(body)}`}`;
  return isNotInstalledAnswer(res.status, body)
    ? Object.assign(new Error(`Confluence is not connected to this installation: ${detail}`), { status: res.status, code: CONFLUENCE_NOT_CONNECTED })
    : Object.assign(new Error(`Confluence ${detail}`), { status: res.status });
}

const failure = confluenceFailure;

/** The page's link: Confluence's `_links.base` joined to `_links.webui` when both are there, else `webui` as written, else "". */
function pageUrl(links: unknown, base: unknown): string {
  const webui = isObject(links) && typeof links.webui === "string" ? links.webui : "";
  const b = typeof base === "string" && base !== "" ? base : isObject(links) && typeof links.base === "string" ? links.base : "";
  if (webui === "") return "";
  return b !== "" && webui.startsWith("/") ? `${b.replace(/\/+$/, "")}${webui}` : webui;
}

/** The PageRef of a page answer, or an error for an answer without a page id. */
function pageRefOf(body: unknown, what: string, base?: unknown): PageRef {
  const id = isObject(body) && (typeof body.id === "string" || typeof body.id === "number") ? String(body.id) : "";
  if (id === "") throw new Error(`Confluence ${what}: the answer names no page id`);
  return { id, url: pageUrl(isObject(body) ? body._links : undefined, base) };
}

const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json" } as const;
const ACCEPT_JSON = { headers: { Accept: "application/json" } } as const;

export interface ForgeConfluenceGatewayOptions {
  request?: ConfluenceRequest;
  /** The installation of the invocation (readInstallation on Forge). */
  installation?: () => unknown;
  log?: Logger;
}

/** The ConfluenceGateway on Confluence's REST API v2, every call as the app. */
export class ForgeConfluenceGateway implements ConfluenceGateway {
  private readonly request: ConfluenceRequest;
  private readonly installation: () => unknown;
  private readonly log: Logger;

  constructor(options: ForgeConfluenceGatewayOptions = {}) {
    this.request = options.request ?? asApp;
    this.installation = options.installation ?? readInstallation;
    this.log = options.log ?? consoleLog;
  }

  connected(): boolean {
    try {
      return isConfluenceContext(contextsOf(this.installation()) as { toString(): string }[]);
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.log.error("confluence_contexts_unreadable", { errorName: e.name, errorMessage: e.message, errorStack: e.stack ?? "" });
      return false;
    }
  }

  async createPage(spaceId: string, title: string, storageBody: string): Promise<PageRef> {
    const res = await this.request(route`/wiki/api/v2/pages`, {
      method: "POST", headers: JSON_HEADERS,
      body: JSON.stringify({ spaceId, status: "current", title, body: { representation: "storage", value: storageBody } }),
    });
    if (res.status !== 200) throw await failure(`page in space ${spaceId}`, res);
    return pageRefOf(await res.json(), `page in space ${spaceId}`);
  }

  /**
   * The page's current version number; throws on any status but 200, with the status 404 for a page
   * whose status is not `current`, and on an answer without a positive integer version.
   */
  private async currentVersion(pageId: string): Promise<number> {
    const res = await this.request(route`/wiki/api/v2/pages/${pageId}`, ACCEPT_JSON);
    if (res.status !== 200) throw await failure(`page ${pageId}`, res);
    const body: unknown = await res.json();
    if (isObject(body) && typeof body.status === "string" && body.status !== "current") {
      throw Object.assign(new Error(`Confluence page ${pageId} is ${clip(body.status)}, not current`), { status: 404 });
    }
    const n = isObject(body) && isObject(body.version) ? body.version.number : undefined;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1) throw new Error(`Confluence page ${pageId}: the answer names no version`);
    return n;
  }

  async updatePage(pageId: string, title: string, storageBody: string, message: string): Promise<PageRef> {
    for (let attempt = 0; ; attempt += 1) {
      const version = await this.currentVersion(pageId);
      const res = await this.request(route`/wiki/api/v2/pages/${pageId}`, {
        method: "PUT", headers: JSON_HEADERS,
        body: JSON.stringify({
          id: pageId, status: "current", title, body: { representation: "storage", value: storageBody }, version: { number: version + 1, message },
        }),
      });
      // the version moved between the read and the write: read it again, once
      if (res.status === 409 && attempt === 0) continue;
      if (res.status !== 200) throw await failure(`update of page ${pageId}`, res);
      return pageRefOf(await res.json(), `update of page ${pageId}`);
    }
  }

  async findPageByTitle(spaceId: string, title: string): Promise<PageRef | null> {
    const res = await this.request(route`/wiki/api/v2/pages?space-id=${spaceId}&title=${title}&status=current&limit=${25}`, ACCEPT_JSON);
    if (res.status !== 200) throw await failure(`pages of space ${spaceId}`, res);
    const body: unknown = await res.json();
    const results = isObject(body) && Array.isArray(body.results) ? body.results : [];
    const base = isObject(body) && isObject(body._links) ? body._links.base : undefined;
    const hit = results.find((p) => isObject(p) && p.title === title && String(p.spaceId ?? spaceId) === spaceId);
    return hit === undefined ? null : pageRefOf(hit, `pages of space ${spaceId}`, base);
  }

  /**
   * The space `spaceIdOrKey` (all digits: a space id, else a key; null: the first space the app may
   * see) as the app sees it: `GET /wiki/api/v2/spaces?ids=...`, `?keys=...` or `?limit=1`
   * (read:space:confluence). Not part of the port: only the dev-only `diag` check `confluenceProbe`
   * uses it, to find the space it writes into and to show what a read answers before and after
   * Confluence is connected. Null when the answer holds no such space; throws on any status but 200.
   */
  async spaceAsApp(spaceIdOrKey: string | null): Promise<SpaceInfo | null> {
    const path = spaceIdOrKey === null
      ? route`/wiki/api/v2/spaces?limit=${1}`
      : /^[0-9]+$/.test(spaceIdOrKey)
        ? route`/wiki/api/v2/spaces?ids=${spaceIdOrKey}&limit=${1}`
        : route`/wiki/api/v2/spaces?keys=${spaceIdOrKey}&limit=${1}`;
    const res = await this.request(path, ACCEPT_JSON);
    if (res.status !== 200) throw await failure(`space ${spaceIdOrKey}`, res);
    const body: unknown = await res.json();
    const first = isObject(body) && Array.isArray(body.results) ? body.results[0] : undefined;
    if (!isObject(first) || (typeof first.id !== "string" && typeof first.id !== "number")) return null;
    return { id: String(first.id), key: typeof first.key === "string" ? first.key : "", name: typeof first.name === "string" ? first.name : "" };
  }
}
