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
//   the agent's access check is made as the user, never as the app.
import { beforeEach, describe, expect, test, vi } from "vitest";

const fake = vi.hoisted(() => {
  const calls: { as: "user" | "app"; path: string; method: string }[] = [];
  const answer = (path: string): Response => {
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
    return new Response(null, { status: 404 });
  };
  const requester = (as: "user" | "app") => ({
    requestJira: async (route: { value: string }, init?: { method?: string }) => {
      calls.push({ as, path: route.value, method: init?.method ?? "GET" });
      return answer(route.value);
    },
  });
  // mock.calls records the arguments a caller passes, although these stand-ins declare none
  const asUser = vi.fn(() => requester("user"));
  const asApp = vi.fn(() => requester("app"));
  return { calls, asUser, asApp };
});

vi.mock("@forge/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@forge/api")>();
  return { ...actual, default: { ...actual.default, asUser: fake.asUser, asApp: fake.asApp }, asUser: fake.asUser, asApp: fake.asApp };
});

// imported after the mock is declared (vi.mock is hoisted above every import)
import { ForgeJiraGateway, readMyPermissions, readProjectAdmin, UserIssueAccess } from "../../src/app/adapters/jiraGateway";
import { actorFor, projectAdminFor } from "../../src/app/forge/context";
import { forgeResolverEnv } from "../../src/app/forge/resolvers";
import { actionHandlers, forgeActionEnv } from "../../src/app/forge/actions";
import { MemoryStore } from "../../src/app/testing/memoryStore";

const GATE = { status: "none", reason: "no_run", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 } as const;
const CONTEXT = { accountId: "acct-alice", accountType: "licensed", extension: { issue: { id: "10001", key: "CCR-1" }, project: { id: "10000" } } };

beforeEach(() => {
  fake.calls.length = 0;
  fake.asUser.mockClear();
  fake.asApp.mockClear();
});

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
    expect(fake.calls.map((c) => `${c.as} ${c.method}`)).toEqual(["app GET", "app GET", "app PUT", "app GET", "app POST", "app POST"]);
    expect(fake.asUser).not.toHaveBeenCalled();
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
    for (const k of ["jira", "queue", "ids", "demo"]) expect((d as unknown as Record<string, unknown>)[k], k).toBeUndefined();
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
