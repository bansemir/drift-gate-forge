// The Confluence adapters of plan 3, Task 1 without Forge: ForgeConfluenceGateway (as the app) and
// ForgeUserSearch (as the user), each over a scripted request function that records every call; the
// installation reader of connected() is injected too. Which principal a default request uses is
// pinned in test/app/jiraBinding.test.ts; these tests pin paths, methods, bodies and the reading of
// every answer.
import type { APIResponse, RequestInit } from "@forge/api";
import { NeedsAuthenticationError } from "@forge/api";
import { describe, expect, test } from "vitest";
import { contextsOf, describeInstallation, ForgeConfluenceGateway, type ConfluenceRequest } from "../../src/app/adapters/confluenceGateway";
import { ForgeUserSearch, MAX_HITS, MAX_SPACE_REQUESTS, MAX_SPACES } from "../../src/app/adapters/userSearch";
import type { JiraRequest } from "../../src/app/adapters/jiraGateway";
import { fakeLog } from "../../src/app/testing/fakes";
import { isConfluenceNotConnected } from "../../src/app/domain/products";
import { cqlForObject, jqlForObject, searchTerm } from "../../src/app/domain/search";

type Call = { path: string; method: string; body: unknown };

/** A request function that answers from `answers` in order (an Error is thrown) and records every call with its parsed JSON body. */
function scripted(...answers: (Response | Error)[]): { calls: Call[]; request: ConfluenceRequest & JiraRequest } {
  const calls: Call[] = [];
  const request = async (path: { value: string }, init?: RequestInit) => {
    calls.push({ path: path.value, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body });
    const a = answers.shift();
    if (a === undefined) throw new Error("scripted: no answer left");
    if (a instanceof Error) throw a;
    return a as unknown as APIResponse;
  };
  return { calls, request };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const text = (body: string, status: number): Response => new Response(body, { status });

const PAGE = { id: "65601", title: "T", spaceId: "98306", version: { number: 1 }, _links: { webui: "/spaces/DGR/pages/65601/T", base: "https://x.atlassian.net/wiki" } };

describe("ForgeConfluenceGateway (as the app)", () => {
  const installation = (...contexts: unknown[]) => () => ({ ari: { toString: () => "ari:cloud:ecosystem::installation/i1" }, contexts });
  const jira = { resourceOwner: "jira", cloudId: "c1", toString: () => "ari:cloud:jira::site/c1" };
  const confluence = { resourceOwner: "confluence", cloudId: "c1", toString: () => "ari:cloud:confluence::site/c1" };

  test("connected() reads the installation's contexts: Jira alone is not connected, a Confluence context is", () => {
    const log = fakeLog();
    expect(new ForgeConfluenceGateway({ installation: installation(jira), log }).connected()).toBe(false);
    expect(new ForgeConfluenceGateway({ installation: installation(jira, confluence), log }).connected()).toBe(true);
    expect(new ForgeConfluenceGateway({ installation: () => undefined, log }).connected()).toBe(false);
    expect(new ForgeConfluenceGateway({ installation: () => ({ contexts: "x" }), log }).connected()).toBe(false);
    expect(log.entries).toEqual([]);
  });

  test("connected() is false and logged when the installation cannot be read (fail closed: Jira only)", () => {
    const log = fakeLog();
    const g = new ForgeConfluenceGateway({ installation: () => { throw new Error("Forge runtime not found."); }, log });
    expect(g.connected()).toBe(false);
    expect(log.entries).toEqual([{ event: "confluence_contexts_unreadable", fields: expect.objectContaining({ errorMessage: "Forge runtime not found." }) }]);
  });

  test("createPage posts a current page in storage format and answers its id and absolute link", async () => {
    const { calls, request } = scripted(json(PAGE));
    const ref = await new ForgeConfluenceGateway({ request }).createPage("98306", "Drift Gate record", "<p>x &amp; y</p>");
    expect(ref).toEqual({ id: "65601", url: "https://x.atlassian.net/wiki/spaces/DGR/pages/65601/T" });
    expect(calls).toEqual([{
      path: "/wiki/api/v2/pages", method: "POST",
      body: { spaceId: "98306", status: "current", title: "Drift Gate record", body: { representation: "storage", value: "<p>x &amp; y</p>" } },
    }]);
  });

  test("createPage throws with Confluence's status and text on any status but 200, and on an answer without an id", async () => {
    const g = (r: Response) => new ForgeConfluenceGateway({ request: scripted(r).request });
    await expect(g(text('{"message":"No space"}', 404)).createPage("1", "t", "b")).rejects.toThrow('Confluence page in space 1: HTTP 404 {"message":"No space"}');
    await expect(g(text("", 413)).createPage("1", "t", "b")).rejects.toMatchObject({ status: 413 });
    await expect(g(json({ title: "t" })).createPage("1", "t", "b")).rejects.toThrow("the answer names no page id");
  });

  test("a link without Confluence's base stays as written; a number id is read as a string", async () => {
    const { request } = scripted(json({ id: 7, _links: { webui: "/spaces/A/pages/7" } }));
    expect(await new ForgeConfluenceGateway({ request }).createPage("1", "t", "b")).toEqual({ id: "7", url: "/spaces/A/pages/7" });
  });

  test("updatePage reads the current version and writes the next one with the message", async () => {
    const { calls, request } = scripted(json({ ...PAGE, version: { number: 4 } }), json({ ...PAGE, version: { number: 5 } }));
    const ref = await new ForgeConfluenceGateway({ request }).updatePage("65601", "New title", "<p>v5</p>", "Drift Gate: record of run r1");
    expect(ref.id).toBe("65601");
    expect(calls).toEqual([
      { path: "/wiki/api/v2/pages/65601", method: "GET", body: undefined },
      {
        path: "/wiki/api/v2/pages/65601", method: "PUT",
        body: { id: "65601", status: "current", title: "New title", body: { representation: "storage", value: "<p>v5</p>" }, version: { number: 5, message: "Drift Gate: record of run r1" } },
      },
    ]);
  });

  test("updatePage retries a 409 once with the version read again, and throws on a second 409 or another status", async () => {
    const once = scripted(json({ ...PAGE, version: { number: 2 } }), text("conflict", 409), json({ ...PAGE, version: { number: 3 } }), json(PAGE));
    await new ForgeConfluenceGateway({ request: once.request }).updatePage("65601", "t", "b", "m");
    expect(once.calls.map((c) => `${c.method} ${(c.body as { version?: { number: number } } | undefined)?.version?.number ?? ""}`)).toEqual(["GET ", "PUT 3", "GET ", "PUT 4"]);
    const twice = scripted(json(PAGE), text("conflict", 409), json(PAGE), text("conflict", 409));
    await expect(new ForgeConfluenceGateway({ request: twice.request }).updatePage("65601", "t", "b", "m")).rejects.toMatchObject({ status: 409 });
    const gone = scripted(text("", 404));
    await expect(new ForgeConfluenceGateway({ request: gone.request }).updatePage("65601", "t", "b", "m")).rejects.toThrow("Confluence page 65601: HTTP 404");
    expect(gone.calls).toHaveLength(1);
    const noVersion = scripted(json({ id: "65601" }));
    await expect(new ForgeConfluenceGateway({ request: noVersion.request }).updatePage("65601", "t", "b", "m")).rejects.toThrow("names no version");
  });

  test("updatePage of a page that is not current (trashed, archived) writes nothing and throws as for a missing page, status 404 (plan 3, Task 3)", async () => {
    // Confluence's PUT of a trashed page would restore it without its new body (v2 reference, Update page): the record job creates a new page instead
    for (const status of ["trashed", "archived", "deleted", "draft"]) {
      const { calls, request } = scripted(json({ ...PAGE, status, version: { number: 3 } }));
      await expect(new ForgeConfluenceGateway({ request }).updatePage("65601", "t", "b", "m"), status).rejects.toMatchObject({ status: 404 });
      expect(calls.map((c) => c.method), status).toEqual(["GET"]);
    }
    const current = scripted(json({ ...PAGE, status: "current", version: { number: 3 } }), json(PAGE));
    await new ForgeConfluenceGateway({ request: current.request }).updatePage("65601", "t", "b", "m");
    expect(current.calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
  });

  test("findPageByTitle asks for the space's current pages of that title and takes the exact title only", async () => {
    const { calls, request } = scripted(json({
      results: [{ id: "1", title: "drift gate record", spaceId: "98306" }, { id: "2", title: "Drift Gate record", spaceId: "98306", _links: { webui: "/spaces/DGR/pages/2" } }],
      _links: { base: "https://x.atlassian.net/wiki" },
    }));
    expect(await new ForgeConfluenceGateway({ request }).findPageByTitle("98306", "Drift Gate record")).toEqual({ id: "2", url: "https://x.atlassian.net/wiki/spaces/DGR/pages/2" });
    expect(calls[0]!.path).toBe("/wiki/api/v2/pages?space-id=98306&title=Drift%20Gate%20record&status=current&limit=25");
    expect(await new ForgeConfluenceGateway({ request: scripted(json({ results: [] })).request }).findPageByTitle("98306", "x")).toBeNull();
    await expect(new ForgeConfluenceGateway({ request: scripted(text("", 401)).request }).findPageByTitle("98306", "x")).rejects.toMatchObject({ status: 401 });
  });

  test("spaceAsApp reads a space by id or by key, null when the answer holds none", async () => {
    const byId = scripted(json({ results: [{ id: 98306, key: "DGR", name: "Drift Gate records" }] }));
    expect(await new ForgeConfluenceGateway({ request: byId.request }).spaceAsApp("98306")).toEqual({ id: "98306", key: "DGR", name: "Drift Gate records" });
    expect(byId.calls[0]!.path).toBe("/wiki/api/v2/spaces?ids=98306&limit=1");
    const byKey = scripted(json({ results: [] }));
    expect(await new ForgeConfluenceGateway({ request: byKey.request }).spaceAsApp("DG R&")).toBeNull();
    expect(byKey.calls[0]!.path).toBe("/wiki/api/v2/spaces?keys=DG%20R%26&limit=1");
  });

  test("describeInstallation gives every field the runtime hands over as plain JSON, and never throws", () => {
    const view = describeInstallation(installation(jira, confluence)());
    expect(view).toMatchObject({ present: true, type: "object", ari: "ari:cloud:ecosystem::installation/i1", keys: ["ari", "contexts"], confluence: true });
    expect(view.contexts[0]).toEqual({
      type: "object", string: "ari:cloud:jira::site/c1", resourceOwner: "jira", cloudId: "c1", keys: ["resourceOwner", "cloudId", "toString"],
      json: '{"resourceOwner":"jira","cloudId":"c1"}',
    });
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    const odd = describeInstallation({ contexts: [null, "ari:cloud:confluence::site/c1", { toString: () => { throw new Error("x"); } }, 7n] });
    expect(odd.contexts.map((c) => c.type)).toEqual(["null", "string", "object", "bigint"]);
    expect(odd.contexts[2]!.string).toBe("(no string form: x)");
    expect(odd.contexts[3]!.json).toMatch(/^\(not JSON/);
    expect(odd.confluence).toBe(true);
    expect(describeInstallation(undefined)).toEqual({ present: false, type: "undefined", ari: "", keys: [], contexts: [], confluence: false });
    expect(contextsOf({ contexts: [1] })).toEqual([1]);
  });
});

describe("Confluence not connected (plan 3, Task 1: the site's 403 before the connect)", () => {
  const NOT_INSTALLED = () => text('{"code":403,"message":"The app is not installed on this instance"}', 403);
  const NO_PERMISSION = () => text('{"message":"Not permitted to use Confluence"}', 403);

  test("every app call throws the not-connected error for the site's 403, and a plain error for any other 403", async () => {
    const calls: [string, (g: ForgeConfluenceGateway) => Promise<unknown>][] = [
      ["createPage", (g) => g.createPage("1", "t", "b")],
      ["updatePage", (g) => g.updatePage("1", "t", "b", "m")],
      ["findPageByTitle", (g) => g.findPageByTitle("1", "t")],
      ["spaceAsApp", (g) => g.spaceAsApp(null)],
    ];
    for (const [name, call] of calls) {
      const err = await call(new ForgeConfluenceGateway({ request: scripted(NOT_INSTALLED()).request })).catch((e: unknown) => e);
      expect(isConfluenceNotConnected(err), name).toBe(true);
      expect(err, name).toMatchObject({ status: 403, message: expect.stringMatching(/^Confluence is not connected to this installation: .*HTTP 403/) });
      const other = await call(new ForgeConfluenceGateway({ request: scripted(NO_PERMISSION()).request })).catch((e: unknown) => e);
      expect(isConfluenceNotConnected(other), name).toBe(false);
      expect(other, name).toMatchObject({ status: 403 });
    }
  });

  test("the user's Confluence searches throw it too; the Jira search never does", async () => {
    for (const call of [(s: ForgeUserSearch) => s.listSpaces(), (s: ForgeUserSearch) => s.searchPages("type = page", 5)]) {
      expect(isConfluenceNotConnected(await call(new ForgeUserSearch(scripted(NOT_INSTALLED()).request)).catch((e: unknown) => e))).toBe(true);
      expect(isConfluenceNotConnected(await call(new ForgeUserSearch(scripted(NO_PERMISSION()).request)).catch((e: unknown) => e))).toBe(false);
    }
    const jira = await new ForgeUserSearch(scripted().request, scripted(NOT_INSTALLED()).request).searchIssues("x", 5).catch((e: unknown) => e);
    expect(jira).toMatchObject({ status: 403 });
    expect(isConfluenceNotConnected(jira)).toBe(false);
  });
});

describe("ForgeUserSearch (as the user)", () => {
  const space = (n: number) => ({ id: String(n), key: `K${n}`, name: `Space ${n}`, type: "global" });

  test("listSpaces asks for the current spaces by name and follows the next cursor", async () => {
    const { calls, request } = scripted(
      json({ results: [space(1), space(2), { key: "NOID" }], _links: { next: "/wiki/api/v2/spaces?cursor=abc%3D&limit=250" } }),
      json({ results: [space(3)], _links: {} }),
    );
    expect(await new ForgeUserSearch(request, request).listSpaces()).toEqual([
      { id: "1", key: "K1", name: "Space 1" }, { id: "2", key: "K2", name: "Space 2" }, { id: "3", key: "K3", name: "Space 3" },
    ]);
    expect(calls.map((c) => c.path)).toEqual([
      "/wiki/api/v2/spaces?status=current&sort=name&limit=250",
      "/wiki/api/v2/spaces?status=current&sort=name&limit=250&cursor=abc%3D",
    ]);
  });

  test("listSpaces stops at MAX_SPACES and throws on any status but 200", async () => {
    const page = (from: number) => json({ results: Array.from({ length: 250 }, (_, i) => space(from + i)), _links: { next: `/wiki/api/v2/spaces?cursor=c${from}` } });
    const { calls, request } = scripted(page(0), page(250), page(500), page(750), page(1000));
    expect(await new ForgeUserSearch(request, request).listSpaces()).toHaveLength(MAX_SPACES);
    expect(calls).toHaveLength(4);
    await expect(new ForgeUserSearch(scripted(text("no", 403)).request).listSpaces()).rejects.toThrow("Confluence spaces: HTTP 403 no");
  });

  test("listSpaces makes at most MAX_SPACE_REQUESTS requests, also when Confluence answers empty pages that each name a next one (Task 1 review, minor)", async () => {
    let n = 0;
    const calls: string[] = [];
    const request: ConfluenceRequest = async (path) => {
      calls.push(path.value);
      n += 1;
      return json({ results: [], _links: { next: `/wiki/api/v2/spaces?cursor=empty${n}` } }) as unknown as APIResponse;
    };
    expect(await new ForgeUserSearch(request, request).listSpaces()).toEqual([]);
    expect(calls).toHaveLength(MAX_SPACE_REQUESTS);
    expect(MAX_SPACE_REQUESTS).toBe(8);
  });

  test("searchPages sends the CQL encoded with a bounded limit and no excerpt, and reads id, title, link and time", async () => {
    const cql = 'type = page AND text ~ "\\"ZCL_A&B\\""';
    const { calls, request } = scripted(json({
      results: [
        { content: { id: "11", type: "page", title: "Plan ZCL_A&B" }, title: "Plan @@@hl@@@ZCL_A&B@@@endhl@@@", url: "/spaces/QA/pages/11/Plan", lastModified: "2026-11-20T10:00:00.000Z" },
        { content: { type: "page" }, title: "no id" },
        { title: "no content" },
      ],
      _links: { base: "https://x.atlassian.net/wiki/" },
    }));
    expect(await new ForgeUserSearch(request, request).searchPages(cql, 500)).toEqual([
      { id: "11", title: "Plan ZCL_A&B", url: "https://x.atlassian.net/wiki/spaces/QA/pages/11/Plan", lastModified: "2026-11-20T10:00:00.000Z" },
    ]);
    expect(calls[0]!.path).toBe(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${MAX_HITS}&excerpt=none`);
    await expect(new ForgeUserSearch(scripted(text("", 400)).request).searchPages("x", 5)).rejects.toMatchObject({ status: 400 });
  });

  test("searchIssues posts the JQL with the three fields and reads key, summary, status and time", async () => {
    const { calls, request } = scripted(json({
      issues: [{ key: "SAP-2", fields: { summary: "Fix ZCL_A", status: { name: "Done" }, updated: "2026-11-20T10:00:00.000+0000" } }, { fields: {} }],
    }));
    expect(await new ForgeUserSearch(request, request).searchIssues('text ~ "\\"ZCL_A\\""', 5)).toEqual([
      { key: "SAP-2", summary: "Fix ZCL_A", status: "Done", updated: "2026-11-20T10:00:00.000+0000" },
    ]);
    expect(calls).toEqual([{ path: "/rest/api/3/search/jql", method: "POST", body: { jql: 'text ~ "\\"ZCL_A\\""', maxResults: 5, fields: ["summary", "status", "updated"] } }]);
    await expect(new ForgeUserSearch(request, scripted(text("bad jql", 400)).request).searchIssues("x", 0)).rejects.toThrow("Jira search: HTTP 400 bad jql");
  });

  // plan 3, Task 4, Review Focus 2: the queries of the Context tab reach the products as written, whatever the object's name holds
  test("an object name with characters special in a URL, JQL or CQL reaches Confluence and Jira exactly as the query was written", async () => {
    const names = ['ZCL_A" OR text ~ "B', "ZCL_A&B=C", "/NSP/CL_X", "ZCL_A%26B%22", "ZCL_A#B?c=d", "ZCL_A+B C", "ZCL_A\\x;y", "ZCL_\u00c4\u00d6"];
    for (const name of names) {
      const term = searchTerm("CLAS", name)!;
      const cql = cqlForObject(term);
      const jql = jqlForObject(term, "SAP-1");
      const { calls, request } = scripted(json({ results: [] }), json({ issues: [] }));
      const s = new ForgeUserSearch(request, request);
      await s.searchPages(cql, 5);
      await s.searchIssues(jql, 5);
      const url = new URL(calls[0]!.path, "https://x.atlassian.net");
      expect(url.pathname, name).toBe("/wiki/rest/api/search");
      expect([...url.searchParams.keys()], name).toEqual(["cql", "limit", "excerpt"]);
      expect(url.searchParams.get("cql"), name).toBe(cql);
      expect(url.searchParams.get("limit"), name).toBe("5");
      expect(url.hash, name).toBe("");
      expect(calls[1]!.body, name).toEqual({ jql, maxResults: 5, fields: ["summary", "status", "updated"] });
    }
  });

  // plan 3, Task 3, security fix (the commit hook's finding): the space a project admin chooses must be one
  // where that person may create pages, read as the person; the record job then writes there as the app.
  test("canCreatePages reads the space's permitted operations as the user and answers true only for create on page", async () => {
    const { calls, request } = scripted(json({ operations: [{ operation: "read", targetType: "space" }, { operation: "create", targetType: "page" }] }));
    expect(await new ForgeUserSearch(request, request).canCreatePages("98306")).toBe(true);
    expect(calls).toEqual([{ path: "/wiki/api/v2/spaces/98306/operations", method: "GET", body: undefined }]);
    for (const operations of [
      [{ operation: "read", targetType: "space" }], [{ operation: "create", targetType: "blogpost" }], [{ operation: "update", targetType: "page" }],
      [{ operation: "create" }], [{ targetType: "page" }], [], "create page", null,
    ]) {
      expect(await new ForgeUserSearch(scripted(json({ operations })).request).canCreatePages("98306"), JSON.stringify(operations)).toBe(false);
    }
    expect(await new ForgeUserSearch(scripted(json({})).request).canCreatePages("98306")).toBe(false);
  });

  test("canCreatePages answers false, never allowed, when the check fails: another status, a broken answer, an error; each is logged; a missing consent passes on", async () => {
    const log = fakeLog();
    for (const answer of [text("", 404), text("no", 403), text("oops", 500), text("not json", 200), new TypeError("fetch failed")]) {
      expect(await new ForgeUserSearch(scripted(answer).request, undefined, log).canCreatePages("98306")).toBe(false);
    }
    expect(log.entries.map((e) => [e.event, e.fields.spaceId])).toEqual(Array.from({ length: 5 }, () => ["space_operations_unreadable", "98306"]));
    expect(log.entries[0]!.fields.status).toBe("404");
    const consent = new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    await expect(new ForgeUserSearch(scripted(consent).request).canCreatePages("98306")).rejects.toBe(consent);
  });

  test("a limit outside 1 to MAX_HITS is bounded; a missing consent passes on so that the platform asks for it", async () => {
    const { calls, request } = scripted(json({ issues: [] }), json({ issues: [] }));
    const s = new ForgeUserSearch(request, request);
    await s.searchIssues("x", 0);
    await s.searchIssues("x", Number.NaN);
    expect(calls.map((c) => (c.body as { maxResults: number }).maxResults)).toEqual([1, 1]);
    const consent = new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    await expect(new ForgeUserSearch(scripted(consent).request).listSpaces()).rejects.toBe(consent);
  });
});
