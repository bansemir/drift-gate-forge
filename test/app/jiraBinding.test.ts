// Which principal each Jira adapter calls as (the Task 9 review; plan 2, Review Focus 5). The other
// tests inject the request function, so the binding lives only in the defaults; here `@forge/api` is
// replaced (its real `route` and errors kept) by a fake whose `asUser()` and `asApp()` record every
// request. The permission model rests on these four facts:
// - readMyPermissions and UserIssueAccess call as the user only, without an account id (the user of
//   the invocation, never an impersonation), and never as the app;
// - ForgeJiraGateway calls as the app only;
// - the resolvers' Forge wiring gives every invocation a UserIssueAccess and reads the actor's
//   permissions through readMyPermissions as the user, and the project admin permission of the
//   settings page (plan 2, Task 13) through readProjectAdmin as the user;
// - the Rovo actions' Forge wiring (plan 2, Task 12) gives every invocation a UserIssueAccess too, so
//   the agent's access check is made as the user, never as the app;
// - plan 3, Task 1 (ruling F5, the RF5 precedent): ForgeConfluenceGateway calls Confluence as the app
//   only, and ForgeUserSearch calls Confluence and Jira as the user only, without an account id; the
//   resolvers give every invocation a fresh ForgeUserSearch, and everything else finds nothing;
// - plan 3, Task 4 (ruling F5, the Task 1 minor): the Context tab's resolver getContext searches Jira
//   and Confluence as the user of the invocation only, never as the app, and makes no other request.
import { beforeEach, describe, expect, test, vi } from "vitest";

const fake = vi.hoisted(() => {
  const calls: { as: "user" | "app"; path: string; method: string }[] = [];
  /** The product of each recorded call, by index (plan 3, Task 1). */
  const products: ("jira" | "confluence")[] = [];
  const PAGE = { id: "65601", title: "t", spaceId: "98306", version: { number: 1 }, _links: { webui: "/spaces/DGR/pages/65601" } };
  const answer = (path: string): Response => {
    if (path.startsWith("/wiki/api/v2/pages?")) return Response.json({ results: [PAGE] });
    if (path.startsWith("/wiki/api/v2/pages")) return Response.json(PAGE);
    if (path.startsWith("/wiki/api/v2/spaces")) return Response.json({ results: [{ id: "98306", key: "DGR", name: "Drift Gate records" }] });
    if (path.startsWith("/wiki/rest/api/search")) return Response.json({ results: [] });
    if (path.startsWith("/rest/api/3/search/jql")) return Response.json({ issues: [] });
    if (path.startsWith("/rest/api/3/mypermissions?projectId=")) {
      return Response.json({ permissions: { ADMINISTER_PROJECTS: { havePermission: true }, ADMINISTER: { havePermission: false } } });
    }
    if (path.startsWith("/rest/api/3/mypermissions")) {
      return Response.json({ permissions: { EDIT_ISSUES: { havePermission: true }, TRANSITION_ISSUES: { havePermission: true } } });
    }
    if (path.includes("?fields=project")) return Response.json({ id: "10002", key: "CCR-2", fields: { project: { id: "10000" } } });
    if (path.includes("?fields=attachment")) return Response.json({ id: "10001", fields: { attachment: [] } });
    if (path.startsWith("/rest/api/3/attachment/content/")) return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    if (path.endsWith("/attachments")) return Response.json([{ id: "30001", filename: "f.md", size: 1, created: "2026-11-23T00:00:00.000Z" }]);
    if (path.includes("/properties/")) return Response.json({ key: "aiGate", value: { status: "none" } });
    if (path.endsWith("/remotelink")) return Response.json({ id: 10000, self: "https://x/rest/api/3/issue/10001/remotelink/10000" }, { status: 201 });
    return new Response(null, { status: 404 });
  };
  const requester = (as: "user" | "app") => ({
    requestJira: async (route: { value: string }, init?: { method?: string }) => {
      calls.push({ as, path: route.value, method: init?.method ?? "GET" });
      products.push("jira");
      return answer(route.value);
    },
    requestConfluence: async (route: { value: string }, init?: { method?: string }) => {
      calls.push({ as, path: route.value, method: init?.method ?? "GET" });
      products.push("confluence");
      return answer(route.value);
    },
  });
  // mock.calls records the arguments a caller passes, although these stand-ins declare none
  const asUser = vi.fn(() => requester("user"));
  const asApp = vi.fn(() => requester("app"));
  // the installation of the invocation: Jira and a connected Confluence
  const getAppContext = vi.fn(() => ({
    installation: { contexts: [{ resourceOwner: "jira", toString: () => "ari:cloud:jira::site/c1" }, { resourceOwner: "confluence", toString: () => "ari:cloud:confluence::site/c1" }] },
  }));
  return { calls, products, asUser, asApp, getAppContext };
});

vi.mock("@forge/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@forge/api")>();
  return {
    ...actual, default: { ...actual.default, asUser: fake.asUser, asApp: fake.asApp }, asUser: fake.asUser, asApp: fake.asApp, getAppContext: fake.getAppContext,
  };
});

// imported after the mock is declared (vi.mock is hoisted above every import)
import { ForgeJiraGateway, readMyPermissions, readProjectAdmin, UserIssueAccess } from "../../src/app/adapters/jiraGateway";
import { ForgeConfluenceGateway } from "../../src/app/adapters/confluenceGateway";
import { ForgeUserSearch } from "../../src/app/adapters/userSearch";
import { denyAllSearch, makeForgeDeps } from "../../src/app/forge/deps";
import { actorFor, projectAdminFor } from "../../src/app/forge/context";
import { forgeResolverEnv, resolverHandlers } from "../../src/app/forge/resolvers";
import { actionHandlers, forgeActionEnv } from "../../src/app/forge/actions";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { makeDeps } from "../../src/app/testing/fakes";
import { startDemoRun } from "../../src/app/usecases/startRun";

const GATE = { status: "none", reason: "no_run", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 } as const;
const CONTEXT = { accountId: "acct-alice", accountType: "licensed", extension: { issue: { id: "10001", key: "CCR-1" }, project: { id: "10000" } } };

beforeEach(() => {
  fake.calls.length = 0;
  fake.products.length = 0;
  fake.asUser.mockClear();
  fake.asApp.mockClear();
  fake.getAppContext.mockClear();
});

/** Each recorded request as "<principal> <product> <method>". */
const requests = (): string[] => fake.calls.map((c, i) => `${c.as} ${fake.products[i]} ${c.method}`);

/** The principals of the recorded requests. */
const principals = (): string[] => [...new Set(fake.calls.map((c) => c.as))];

describe("the as-user adapters call as the user of the invocation only", () => {
  test("readMyPermissions, with its default request", async () => {
    expect(await readMyPermissions("10001")).toEqual({ canEdit: true, canTransition: true, error: null });
    expect(principals()).toEqual(["user"]);
    expect(fake.calls.map((c) => c.path)).toEqual(["/rest/api/3/mypermissions?issueId=10001&permissions=EDIT_ISSUES,TRANSITION_ISSUES"]);
    expect(fake.asApp).not.toHaveBeenCalled();
    // asUser() without an account id: the invocation's user, never an offline impersonation
    for (const args of fake.asUser.mock.calls) expect(args).toEqual([]);
  });

  test("new UserIssueAccess().browse, with its default request", async () => {
    expect(await new UserIssueAccess().browse("10002")).toEqual({ id: "10002", key: "CCR-2", projectId: "10000" });
    expect(principals()).toEqual(["user"]);
    expect(fake.asApp).not.toHaveBeenCalled();
    for (const args of fake.asUser.mock.calls) expect(args).toEqual([]);
  });

  test("readProjectAdmin and projectAdminFor, with their default request, ask mypermissions as the user (plan 2, Task 13)", async () => {
    expect(await readProjectAdmin("10000")).toEqual({ administerProjects: true, administerJira: false, answer: "ADMINISTER_PROJECTS=true ADMINISTER=false", error: null });
    expect(await projectAdminFor(CONTEXT, undefined, undefined, () => undefined)).toBe(true);
    // a context without an account type is read too (the field is optional in the documentation)
    const page = { ...CONTEXT, accountType: undefined };
    expect(await projectAdminFor(page, undefined, undefined, () => undefined)).toBe(true);
    expect(fake.calls).toEqual([1, 2, 3].map(() => ({ as: "user", path: "/rest/api/3/mypermissions?projectId=10000&permissions=ADMINISTER_PROJECTS,ADMINISTER", method: "GET" })));
    expect(fake.asApp).not.toHaveBeenCalled();
    for (const args of fake.asUser.mock.calls) expect(args).toEqual([]);
  });

  test("actorFor with its default reader asks mypermissions as the user", async () => {
    expect(await actorFor(CONTEXT)).toEqual({ accountId: "acct-alice", canEdit: true, canTransition: true });
    expect(fake.calls).toEqual([{ as: "user", path: "/rest/api/3/mypermissions?issueId=10001&permissions=EDIT_ISSUES,TRANSITION_ISSUES", method: "GET" }]);
    expect(fake.asApp).not.toHaveBeenCalled();
  });
});

describe("the Jira gateway calls as the app only", () => {
  test("new ForgeJiraGateway(), every method with its default request", async () => {
    const g = new ForgeJiraGateway();
    await g.listAttachments("10001");
    await g.downloadAttachment("20001");
    await g.mirrorGate("10001", GATE, { isDemo: false, identicalInputs: false });
    await g.readMirror("10001");
    await g.attachText("10001", "f.md", "x");
    await new ForgeJiraGateway({ upload: "formdata" }).attachText("10001", "f.md", "x");
    // plan 3, Task 3: the record page's remote link, from the record job, which has no user
    await g.linkRecord("10001", "https://x/wiki/spaces/QA/pages/1/T", "T", "drift-gate-record-r1");
    expect(fake.calls.map((c) => `${c.as} ${c.method}`)).toEqual(["app GET", "app GET", "app PUT", "app GET", "app POST", "app POST", "app POST"]);
    expect(fake.asUser).not.toHaveBeenCalled();
  });
});

describe("Confluence and the user's searches (plan 3, Task 1; ruling F5)", () => {
  test("new ForgeConfluenceGateway(): every request as the app, to Confluence; connected() reads the installation and requests nothing", async () => {
    const g = new ForgeConfluenceGateway();
    expect(g.connected()).toBe(true);
    expect(fake.getAppContext).toHaveBeenCalledTimes(1);
    expect(fake.calls).toEqual([]);
    await g.createPage("98306", "t", "<p>x</p>");
    await g.updatePage("65601", "t", "<p>y</p>", "m");
    await g.findPageByTitle("98306", "t");
    await g.spaceAsApp("DGR");
    expect(requests()).toEqual([
      "app confluence POST", "app confluence GET", "app confluence PUT", "app confluence GET", "app confluence GET",
    ]);
    expect(fake.asUser).not.toHaveBeenCalled();
  });

  test("new ForgeUserSearch(): every request as the user of the invocation, without an account id", async () => {
    const s = new ForgeUserSearch();
    await s.listSpaces();
    await s.searchPages('type = page AND text ~ "\\"ZCL_A\\""', 5);
    await s.searchIssues('text ~ "\\"ZCL_A\\""', 5);
    // plan 3, Task 3 (security fix): may the user create pages in the space they choose? Read as the user, never as the app
    await s.canCreatePages("98306");
    expect(requests()).toEqual(["user confluence GET", "user confluence GET", "user jira POST", "user confluence GET"]);
    expect(fake.asApp).not.toHaveBeenCalled();
    for (const args of fake.asUser.mock.calls) expect(args).toEqual([]);
  });

  test("makeForgeDeps' searches refuse (no_user) and request nothing; its Confluence gateway is the app's", async () => {
    const d = makeForgeDeps();
    expect(d.search).toBe(denyAllSearch);
    await expect(d.search.listSpaces()).rejects.toMatchObject({ code: "no_user" });
    await expect(d.search.searchPages("type = page", 5)).rejects.toMatchObject({ code: "no_user" });
    // without a user nobody may create pages anywhere (fail closed)
    expect(await d.search.canCreatePages("98306")).toBe(false);
    await expect(d.search.searchIssues("project = SAP", 5)).rejects.toMatchObject({ code: "no_user" });
    expect(d.confluence).toBeInstanceOf(ForgeConfluenceGateway);
    expect(fake.calls).toEqual([]);
  });
});

describe("the resolvers' Forge wiring", () => {
  test("every invocation's ports carry a fresh UserIssueAccess that calls as the user, and the gateway as the app", async () => {
    const env = forgeResolverEnv();
    const a = env.deps();
    const b = env.deps();
    expect(a.access).toBeInstanceOf(UserIssueAccess);
    expect(b.access).not.toBe(a.access);
    expect(a.jira).toBeInstanceOf(ForgeJiraGateway);
    await a.access.browse("10002");
    expect(principals()).toEqual(["user"]);
    fake.calls.length = 0;
    await a.jira.listAttachments("10001");
    expect(principals()).toEqual(["app"]);
  });

  test("every invocation's ports carry a fresh ForgeUserSearch as the user, and the Confluence gateway as the app (plan 3, Task 1)", async () => {
    const env = forgeResolverEnv();
    const a = env.deps();
    const b = env.deps();
    expect(a.search).toBeInstanceOf(ForgeUserSearch);
    expect(b.search).not.toBe(a.search);
    expect(a.confluence).toBeInstanceOf(ForgeConfluenceGateway);
    await a.search.listSpaces();
    expect(principals()).toEqual(["user"]);
    fake.calls.length = 0;
    await a.confluence.createPage("98306", "t", "<p>x</p>");
    expect(principals()).toEqual(["app"]);
  });

  test("getContext searches Jira and Confluence as the user of the invocation only, and nothing as the app (plan 3, Task 4)", async () => {
    // the store (the app's own database, never a product request) holds a run of the context's work item
    // with a record page, which ruling P3-7 leaves out of the page search; everything else is the Forge wiring
    const store = new MemoryStore();
    const deps = makeDeps({ store });
    const started = await startDemoRun(deps, { accountId: "acct-alice", canEdit: true, canTransition: true }, { id: "10001", key: "CCR-1", projectId: "10000" }, 1);
    if (!started.ok) throw new Error("the demo run was not started");
    await store.setRunRecord(started.runId, { recordPageId: "4456450" });
    const env = forgeResolverEnv();
    const h = resolverHandlers({ ...env, deps: () => ({ ...env.deps(), store }) });
    expect(await h.getContext!({ payload: { objType: "CLAS", objName: "ZCL_PM_UTIL" }, context: CONTEXT })).toEqual({
      ok: true, context: { term: "ZCL_PM_UTIL", issues: [], pages: [], confluence: "connected", jira: "ok" },
    });
    expect(requests().sort()).toEqual(["user confluence GET", "user jira POST"]);
    expect(fake.calls.map((c) => c.path.replace(/\?.*$/, "")).sort()).toEqual(["/rest/api/3/search/jql", "/wiki/rest/api/search"]);
    const page = fake.calls.find((c) => c.path.startsWith("/wiki/rest/api/search"))!;
    expect(new URL(page.path, "https://x.atlassian.net").searchParams.get("cql")).toBe('type = page AND text ~ "\\"ZCL_PM_UTIL\\"" AND id NOT IN (4456450)');
    expect(fake.asApp).not.toHaveBeenCalled();
    for (const args of fake.asUser.mock.calls) expect(args).toEqual([]);
  });

  test("the env's project admin check reads ADMINISTER_PROJECTS through mypermissions as the user (plan 2, Task 13)", async () => {
    expect(await forgeResolverEnv().projectAdmin(CONTEXT)).toBe(true);
    expect(fake.calls).toEqual([{ as: "user", path: "/rest/api/3/mypermissions?projectId=10000&permissions=ADMINISTER_PROJECTS,ADMINISTER", method: "GET" }]);
    expect(fake.asApp).not.toHaveBeenCalled();
  });

  test("the env's actor reads the permissions through mypermissions as the user", async () => {
    expect(await forgeResolverEnv().actor(CONTEXT)).toEqual({ accountId: "acct-alice", canEdit: true, canTransition: true });
    expect(fake.calls).toEqual([{ as: "user", path: "/rest/api/3/mypermissions?issueId=10001&permissions=EDIT_ISSUES,TRANSITION_ISSUES", method: "GET" }]);
    expect(fake.asApp).not.toHaveBeenCalled();
  });
});

describe("the Rovo actions' Forge wiring (plan 2, Task 12)", () => {
  test("every invocation's ports are read-only: the store's seven reads, the user's access check, the log, the clock", () => {
    const d = forgeActionEnv().deps();
    expect(Object.keys(d).sort()).toEqual(["access", "clock", "log", "store"]);
    expect(Object.keys(d.store).sort()).toEqual([
      "getObjectResult", "getRunHeader", "getSettings", "latestRunForIssue", "listDecisions", "listObjectRows", "objectHistory",
    ]);
    for (const m of ["createRun", "claimRun", "finishRun", "failStaleRun", "setRunRecord", "claimRecordJob", "replaceObjectResults", "appendDecision", "updateSettings"]) {
      expect((d.store as unknown as Record<string, unknown>)[m], m).toBeUndefined();
    }
    // plan 3, Task 6 (the Task 1 minor): no action, inside Jira or over MCP, can reach a search or the Confluence gateway
    for (const k of ["jira", "queue", "ids", "demo", "search", "confluence"]) expect((d as unknown as Record<string, unknown>)[k], k).toBeUndefined();
  });

  test("check-object and list-rules make no request, as the user or as the app (plan 3, Task 6)", async () => {
    const h = actionHandlers(forgeActionEnv());
    expect(await h.actCheckObject({ objectType: "PROG", objectName: "Z", oldSource: "REPORT z.\n", newSource: "REPORT z.\nWRITE 1.\n" })).toMatchObject({ ok: true });
    expect(await h.actListRules({ language: "de" })).toMatchObject({ ok: true, rules_total: 12 });
    expect(fake.calls).toEqual([]);
    expect(fake.asUser).not.toHaveBeenCalled();
    expect(fake.asApp).not.toHaveBeenCalled();
  });

  test("every invocation's ports carry a fresh UserIssueAccess that calls as the user only", async () => {
    const env = forgeActionEnv();
    const a = env.deps();
    const b = env.deps();
    expect(a.access).toBeInstanceOf(UserIssueAccess);
    expect(b.access).not.toBe(a.access);
    expect(await a.access.browse("CCR-2")).toEqual({ id: "10002", key: "CCR-2", projectId: "10000" });
    expect(fake.calls).toEqual([{ as: "user", path: "/rest/api/3/issue/CCR-2?fields=project", method: "GET" }]);
    expect(fake.asApp).not.toHaveBeenCalled();
    for (const args of fake.asUser.mock.calls) expect(args).toEqual([]);
  });

  test("a gate-status action reads the work item as the user and nothing as the app", async () => {
    const h = actionHandlers({ ...forgeActionEnv(), deps: () => ({ ...forgeActionEnv().deps(), store: new MemoryStore() }) });
    expect(await h.actGateStatus({ context: { jira: { issueKey: "CCR-2" } } })).toMatchObject({ ok: true, issue_key: "CCR-2", gate: { status: "none" } });
    expect(principals()).toEqual(["user"]);
    expect(fake.asApp).not.toHaveBeenCalled();
  });
});
