// The resolvers of plan 2, Task 9 without Forge: resolverHandlers over the in-memory fakes, with
// actorFor reading the permissions from a stand-in for mypermissions. The work item comes from the
// context, never from the payload; the actor's permissions come from the user's permission read; a
// payload that does not validate reaches no use case (`invalid_input`); and a user who may only view
// is refused by the backend (plan 2, Review Focus 5; Task 9 step 4's code path).
import { NeedsAuthenticationError } from "@forge/api";
import { describe, expect, test } from "vitest";
import type { PermissionReadResult } from "../../src/app/adapters/jiraGateway";
import { actorFor, contextOf, issueFromContext, languageOf, projectAdminFor, projectFromContext, type ResolverContext } from "../../src/app/forge/context";
import { handler, INVALID_INPUT, MAX_COMMENT_INPUT, MAX_OBJ_NAME, resolverHandlers, type ResolverEnv } from "../../src/app/forge/resolvers";
import { denyAllSearch } from "../../src/app/forge/deps";
import { cqlForObject, jqlForObject, MAX_TERM } from "../../src/app/domain/search";
import { buildWaveConfig } from "../../src/app/domain/inputs";
import type { AttachmentInfo } from "../../src/app/domain/types";
import { fakeConfluence, fakeJira, fakeLog, fakeSearch, makeDeps, type FakeLog, type TestDeps } from "../../src/app/testing/fakes";
import { executeRun } from "../../src/app/usecases/executeRun";
import { defaultWaveConfig } from "../../src/engine";
import { DEV_CHECKS_VARIABLE, devChecksOn } from "../../src/app/forge/devChecks";

const ALICE = "acct-alice";
const VIEWER = "acct-viewer";
const BOB = "acct-bob";
/** A Jira administrator (global ADMINISTER) without ADMINISTER_PROJECTS on CCR, as the site's admin was (ruling P22). */
const CAROL = "acct-carol";

/** The issue panel's context on CCR-1 for `accountId` (licensed unless said otherwise). */
function ctx(accountId: string | undefined = ALICE, over: Partial<ResolverContext> = {}): ResolverContext {
  return {
    accountId, accountType: "licensed", environmentType: "DEVELOPMENT",
    extension: { issue: { id: "10001", key: "CCR-1" }, project: { id: "10000" } }, ...over,
  };
}

/**
 * The project settings page's context on project CCR (10000) for `accountId`, in the documented shape
 * (the resolver reference's Context and the module's extension data): a project and no work item. It
 * carries `accountType: "licensed"`, as SITE step 5 of plan 2, Task 13 showed on the demo site, although
 * the documentation marks the field optional. `over` replaces any field (`accountType: undefined`
 * removes it).
 */
function settingsCtx(accountId: string = ALICE, over: Record<string, unknown> = {}): ResolverContext {
  return {
    accountId, accountType: "licensed", cloudId: "cloud-1", localId: "local-1", environmentId: "env-1", environmentType: "DEVELOPMENT",
    moduleKey: "drift-gate-settings",
    siteUrl: "https://example.atlassian.net", installContext: "ari:cloud:jira::site/cloud-1",
    extension: {
      type: "jira:projectSettingsPage", project: { id: "10000", key: "CCR", type: "software" },
      location: "https://example.atlassian.net/jira/software/projects/CCR/settings/apps/app/env",
    },
    ...over,
  } as ResolverContext;
}

/**
 * Alice and Bob may edit and transition; the viewer may do neither; every read is recorded by issue
 * id. Alice has ADMINISTER_PROJECTS on every project, Carol is a Jira administrator (global ADMINISTER)
 * without it, nobody else has either; every project permission read is recorded as
 * `admin:<account>@<project>` (plan 2, Task 13).
 */
function setup(
  deps: TestDeps = makeDeps(), perms: Record<string, PermissionReadResult> = {}, admins: readonly string[] = [ALICE], jiraAdmins: readonly string[] = [CAROL],
  variables: Readonly<Record<string, string>> = { DRIFT_GATE_DEV_CHECKS: "on" },
) {
  const reads: string[] = [];
  const log: FakeLog = fakeLog();
  const table: Record<string, PermissionReadResult> = {
    [ALICE]: { canEdit: true, canTransition: true, error: null },
    [BOB]: { canEdit: true, canTransition: true, error: null },
    [VIEWER]: { canEdit: false, canTransition: false, error: null },
    ...perms,
  };
  const diagCalls: { payload: unknown; context: ResolverContext }[] = [];
  const notes: { event: string; fields: Record<string, string> }[] = [];
  const env: ResolverEnv = {
    deps: () => deps,
    actor: (context) =>
      actorFor(context, async (issueId) => {
        reads.push(`${String(context.accountId)}@${issueId}`);
        return table[String(context.accountId)] ?? { canEdit: false, canTransition: false, error: null };
      }, log),
    projectAdmin: (context) =>
      projectAdminFor(context, async (projectId) => {
        reads.push(`admin:${String(context.accountId)}@${projectId}`);
        const project = admins.includes(String(context.accountId));
        const jira = jiraAdmins.includes(String(context.accountId));
        return { administerProjects: project, administerJira: jira, answer: `ADMINISTER_PROJECTS=${project} ADMINISTER=${jira}`, error: null };
      }, log, (event, fields) => void notes.push({ event, fields: { ...fields } })),
    diag: async (payload, context) => {
      diagCalls.push({ payload, context });
      return { ok: true, diag: true };
    },
    devChecks: (context) => devChecksOn(context.environmentType, variables),
    log,
  };
  return { deps, reads, log, notes, diagCalls, h: resolverHandlers(env) };
}

/** Two Confluence spaces with v2 ids, as the user may view them (plan 3, Task 3). */
const QA = { id: "4259844", key: "QA", name: "QA" };
const OPS = { id: "98306", key: "OPS", name: "Ops" };

const ZIPS: AttachmentInfo[] = [
  { id: "20001", filename: "before.zip", size: 9500, created: "2026-11-23T01:00:00.000Z" },
  { id: "20002", filename: "after.zip", size: 9600, created: "2026-11-23T01:01:00.000Z" },
];

type Panel = {
  ready: boolean; dev: boolean; gate: { status: string; reason: string }; run: { id: string; status: string; isDemo: boolean } | null;
  can: { start: boolean; decide: boolean; record: boolean }; demoRunsAllowed: boolean;
};
type Ok = { ok: true; runId: string };

/** The settings page of a project without saved settings on an installation without Confluence (plan 3, Task 3 adds the last three fields). */
const TOGGLES_ON = { ready: true, independentApproval: true, allowDemoRuns: true, confluence: "not_connected", space: null, spaces: null } as const;

describe("the resolver keys", () => {
  test("exactly the panel's and the settings page's resolvers and diag (exportRecord since Task 13, ruling F10)", () => {
    expect(Object.keys(setup().h).sort()).toEqual([
      "decide", "diag", "exportRecord", "getContext", "getObject", "getPanel", "getSettings", "saveSettings", "startDemo", "startRun",
    ]);
    expect(typeof handler).toBe("function");
  });
});

describe("getPanel", () => {
  test("on a work item without runs: gate none, the reader may start, and `dev` says the environment", async () => {
    const { h, reads } = setup();
    const p = (await h.getPanel!({ payload: { locale: "en-US" }, context: ctx() })) as Panel;
    expect(p).toMatchObject({ ready: true, dev: true, run: null, gate: { status: "none", reason: "no_run" }, can: { start: true, decide: false } });
    expect(reads).toEqual([`${ALICE}@10001`]);
    expect(((await h.getPanel!({ payload: {}, context: ctx(ALICE, { environmentType: "PRODUCTION" }) })) as Panel).dev).toBe(false);
  });

  test("`dev` needs the development environment and DRIFT_GATE_DEV_CHECKS=on (final fix wave, M14)", async () => {
    const off = setup(makeDeps(), {}, [ALICE], [CAROL], {});
    expect(((await off.h.getPanel!({ payload: {}, context: ctx() })) as Panel).dev).toBe(false);
    const other = setup(makeDeps(), {}, [ALICE], [CAROL], { DRIFT_GATE_DEV_CHECKS: "yes" });
    expect(((await other.h.getPanel!({ payload: {}, context: ctx() })) as Panel).dev).toBe(false);
    expect(devChecksOn("DEVELOPMENT", { DRIFT_GATE_DEV_CHECKS: "on" })).toBe(true);
    expect(devChecksOn("PRODUCTION", { DRIFT_GATE_DEV_CHECKS: "on" })).toBe(false);
    expect(devChecksOn("DEVELOPMENT", {})).toBe(false);
    expect(DEV_CHECKS_VARIABLE).toBe("DRIFT_GATE_DEV_CHECKS");
  });

  test("the work item comes from the context: a payload that names another work item changes nothing", async () => {
    const { h, deps } = setup();
    const started = (await h.startDemo!({ payload: { locale: "en", step: 1, issueId: "99999", issue: { id: "99999", key: "X-1" } }, context: ctx() })) as Ok;
    expect(await deps.store.getRun(started.runId)).toMatchObject({ issueId: "10001", issueKey: "CCR-1", projectId: "10000" });
    const p = (await h.getPanel!({ payload: { issueId: "99999", extension: { issue: { id: "99999" } } }, context: ctx() })) as Panel;
    expect(p.run?.id).toBe(started.runId);
    expect(await deps.store.latestRunForIssue("99999")).toBeNull();
  });

  test("startDemo, then getPanel until done: the gate is mirrored at the start and at the end", async () => {
    const { h, deps } = setup();
    const started = (await h.startDemo!({ payload: { locale: "en-US", step: 1 }, context: ctx() })) as Ok;
    expect(started.ok).toBe(true);
    expect(deps.queue.runs).toEqual([started.runId]);
    expect(((await h.getPanel!({ payload: {}, context: ctx() })) as Panel).run).toMatchObject({ status: "queued", isDemo: true });
    await executeRun(deps, started.runId);
    const p = (await h.getPanel!({ payload: {}, context: ctx() })) as Panel;
    expect(p).toMatchObject({ run: { status: "done" }, gate: { status: "blocked", reason: "fail_objects" } });
    expect(deps.jira.mirrored.map((m) => [m.issueId, m.gate.status, m.gate.reason])).toEqual([
      ["10001", "blocked", "run_in_progress"],
      ["10001", "blocked", "fail_objects"],
    ]);
  });

  test("a context without a work item is an error of the invocation: refused, logged and passed on", async () => {
    const { h, log } = setup();
    await expect(h.getPanel!({ payload: {}, context: ctx(ALICE, { extension: {} }) })).rejects.toThrow(/names no work item/);
    await expect(h.startDemo!({ payload: { step: 1 }, context: undefined })).rejects.toThrow(/names no work item/);
    expect(log.entries.map((e) => [e.event, e.fields.resolver])).toEqual([["resolver_failed", "getPanel"], ["resolver_failed", "startDemo"]]);
  });

  test("an error of a use case is logged with the resolver and the work item and passed on; a missing consent passes unlogged", async () => {
    const deps = makeDeps();
    deps.store.ready = async () => {
      throw new Error("Forge SQL is not reachable");
    };
    const { h, log } = setup(deps);
    await expect(h.getPanel!({ payload: {}, context: ctx() })).rejects.toThrow(/not reachable/);
    expect(log.entries).toEqual([
      expect.objectContaining({ event: "resolver_failed", fields: expect.objectContaining({ resolver: "getPanel", issueKey: "CCR-1", errorMessage: "Forge SQL is not reachable" }) }),
    ]);
    const consent = new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    const env2: ResolverEnv = {
      deps: () => makeDeps(), actor: async () => { throw consent; }, projectAdmin: async () => { throw consent; }, diag: async () => null, devChecks: () => false,
      log: fakeLog(),
    };
    await expect(resolverHandlers(env2).getPanel!({ payload: {}, context: ctx() })).rejects.toBe(consent);
    expect((env2.log as FakeLog).entries).toEqual([]);
  });
});

describe("a user who may view but not edit (Task 9 step 4; Review Focus 5)", () => {
  test("getPanel says can.start false; startDemo, startRun and decide are refused by the backend as not_permitted", async () => {
    const deps = makeDeps({ jira: fakeJira(ZIPS) });
    const { h } = setup(deps);
    const started = (await h.startDemo!({ payload: { step: 1 }, context: ctx(ALICE) })) as Ok;
    await executeRun(deps, started.runId);
    const review = (await deps.store.listObjectRows(started.runId)).find((r) => r.verdict === "review")!;
    const viewer = ctx(VIEWER);
    expect(((await h.getPanel!({ payload: {}, context: viewer })) as Panel).can).toEqual({ start: false, decide: false, record: false });
    expect(await h.startDemo!({ payload: { step: 1 }, context: viewer })).toEqual({ ok: false, reason: "not_permitted" });
    expect(await h.startRun!({ payload: { oldAttachmentId: "20001", newAttachmentId: "20002", waveName: "w", producer: "unknown" }, context: viewer }))
      .toEqual({ ok: false, reason: "not_permitted" });
    expect(await h.decide!({ payload: { runId: started.runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "" }, context: viewer }))
      .toEqual({ ok: false, reason: "not_permitted" });
    expect(deps.queue.runs).toEqual([started.runId]);
    expect(await deps.store.listDecisions(started.runId)).toEqual([]);
  });

  test("an unlicensed, customer or anonymous account, or one without an id, gets no permission read and may not start", async () => {
    for (const over of [{ accountType: "unlicensed" }, { accountType: "customer" }, { accountType: "anonymous" }, { accountType: undefined }, { accountType: "Licensed" }]) {
      const { h, reads } = setup();
      expect(((await h.getPanel!({ payload: {}, context: ctx(ALICE, over) })) as Panel).can.start, JSON.stringify(over)).toBe(false);
      expect(await h.startDemo!({ payload: { step: 1 }, context: ctx(ALICE, over) })).toEqual({ ok: false, reason: "not_permitted" });
      expect(reads).toEqual([]);
    }
    const { h, reads } = setup();
    // a default parameter would turn ctx(undefined) into Alice's context: override the field instead
    for (const accountId of [undefined, "", 7]) {
      expect(await h.startDemo!({ payload: { step: 1 }, context: ctx(ALICE, { accountId }) })).toEqual({ ok: false, reason: "not_permitted" });
    }
    expect(reads).toEqual([]);
  });

  test("a failed permission read denies and is logged", async () => {
    const { h, log } = setup(makeDeps(), { [ALICE]: { canEdit: false, canTransition: false, error: "HTTP 500" } });
    expect(await h.startDemo!({ payload: { step: 1 }, context: ctx() })).toEqual({ ok: false, reason: "not_permitted" });
    expect(log.entries).toEqual([{ event: "permission_check_failed", fields: { issueId: "10001", error: "HTTP 500" } }]);
  });

  test("edit without transition, or transition without edit, may not start", async () => {
    for (const p of [{ canEdit: true, canTransition: false }, { canEdit: false, canTransition: true }]) {
      const { h } = setup(makeDeps(), { [ALICE]: { ...p, error: null } });
      expect(await h.startDemo!({ payload: { step: 1 }, context: ctx() })).toEqual({ ok: false, reason: "not_permitted" });
    }
  });
});

describe("payload validation", () => {
  test("startDemo takes step 1 or 2 only; anything else is invalid_input and queues nothing", async () => {
    const { h, deps } = setup();
    for (const step of [undefined, 0, 3, "1", 1.5, null, [1]]) {
      expect(await h.startDemo!({ payload: { step }, context: ctx() }), String(step)).toEqual(INVALID_INPUT);
    }
    expect(await h.startDemo!({ payload: null, context: ctx() })).toEqual(INVALID_INPUT);
    expect(deps.queue.runs).toEqual([]);
    const two = (await h.startDemo!({ payload: { step: 2 }, context: ctx() })) as Ok;
    expect(await deps.store.getRun(two.runId)).toMatchObject({ isDemo: true, demoStep: 2 });
  });

  test("startDemo uses defaultWaveConfig() exactly, whatever the locale or a payload config says (ruling F7)", async () => {
    const { h, deps } = setup();
    const r = (await h.startDemo!({ payload: { locale: "de-DE", step: 1, config: { policy_profile: "lenient", wave_name: "x" } }, context: ctx() })) as Ok;
    expect((await deps.store.getRun(r.runId))!.config).toEqual(defaultWaveConfig());
  });

  test("startRun builds the configuration from the wave name, the producer and the locale only; a payload config is never read (ruling F7)", async () => {
    const deps = makeDeps({ jira: fakeJira(ZIPS) });
    const { h } = setup(deps);
    const payload = {
      locale: "de-DE", oldAttachmentId: "20001", newAttachmentId: "20002", waveName: "  Welle 7  ", producer: "joule_abap_ai",
      config: { policy_profile: "lenient", target_release: "x", language: "en", wave_name: "evil" }, policy_profile: "lenient",
    };
    const r = (await h.startRun!({ payload, context: ctx() })) as Ok;
    expect(r.ok).toBe(true);
    const run = (await deps.store.getRun(r.runId))!;
    expect(run.config).toEqual(buildWaveConfig({ waveName: "  Welle 7  ", producer: "joule_abap_ai" }, "de"));
    expect(run.config).toEqual({ ...defaultWaveConfig(), wave_name: "Welle 7", producer: "joule_abap_ai", language: "de" });
    expect(run).toMatchObject({ oldAttachmentId: "20001", newAttachmentId: "20002", oldName: "before.zip", newName: "after.zip", isDemo: false });
  });

  test("startRun refuses a missing or bad field as invalid_input before any permission read", async () => {
    const deps = makeDeps({ jira: fakeJira(ZIPS) });
    const { h, reads } = setup(deps);
    const good = { oldAttachmentId: "20001", newAttachmentId: "20002", waveName: "w", producer: "unknown" };
    const bad = [
      { ...good, producer: "chatgpt" }, { ...good, producer: undefined }, { ...good, waveName: undefined }, { ...good, waveName: 7 },
      { ...good, waveName: "x".repeat(121) }, { ...good, waveName: "a\nb" }, { ...good, oldAttachmentId: undefined }, { ...good, newAttachmentId: "" },
      { ...good, oldAttachmentId: 20001 }, { ...good, newAttachmentId: "9".repeat(256) },
    ];
    for (const payload of bad) expect(await h.startRun!({ payload, context: ctx() }), JSON.stringify(payload)).toEqual(INVALID_INPUT);
    expect(reads).toEqual([]);
    expect(deps.queue.runs).toEqual([]);
    // an attachment that is not on the work item is the use case's refusal, after the permission read
    expect(await h.startRun!({ payload: { ...good, oldAttachmentId: "29999" }, context: ctx() })).toEqual({ ok: false, reason: "attachment_not_on_issue" });
  });

  test("getObject validates the run id, the object type and the name; an unknown object is unknown_object", async () => {
    const { h, deps } = setup();
    const started = (await h.startDemo!({ payload: { step: 1 }, context: ctx() })) as Ok;
    await executeRun(deps, started.runId);
    const review = (await deps.store.listObjectRows(started.runId)).find((r) => r.verdict === "review")!;
    const ok = (await h.getObject!({ payload: { runId: started.runId, objType: review.objType, objName: review.objName }, context: ctx() })) as {
      ok: boolean; detail: { object: { objName: string }; decide: { ok: boolean } };
    };
    expect(ok).toMatchObject({ ok: true, detail: { object: { objName: review.objName }, decide: { ok: true } } });
    for (const payload of [
      { runId: started.runId, objType: "clas", objName: review.objName }, { runId: started.runId, objType: "TABL", objName: review.objName },
      { runId: started.runId, objType: review.objType }, { runId: started.runId, objType: review.objType, objName: "x".repeat(MAX_OBJ_NAME + 1) },
      { objType: review.objType, objName: review.objName }, { runId: 5, objType: review.objType, objName: review.objName },
      { runId: started.runId, objType: "toString", objName: review.objName },
    ]) {
      expect(await h.getObject!({ payload, context: ctx() }), JSON.stringify(payload).slice(0, 80)).toEqual(INVALID_INPUT);
    }
    expect(await h.getObject!({ payload: { runId: started.runId, objType: review.objType, objName: "ZCL_NOT_THERE" }, context: ctx() })).toEqual({ ok: false, reason: "unknown_object" });
    // the run belongs to CCR-1: the same ids from another work item's panel open nothing
    const other = ctx(ALICE, { extension: { issue: { id: "10002", key: "CCR-2" }, project: { id: "10000" } } });
    expect(await h.getObject!({ payload: { runId: started.runId, objType: review.objType, objName: review.objName }, context: other })).toEqual({ ok: false, reason: "unknown_object" });
    // a name of exactly MAX_OBJ_NAME code points outside the BMP passes the validation
    const long = "\u{1F600}".repeat(MAX_OBJ_NAME);
    expect(await h.getObject!({ payload: { runId: started.runId, objType: "UNKNOWN", objName: long }, context: ctx() })).toEqual({ ok: false, reason: "unknown_object" });
  });

  test("getContext validates the object type and the name exactly as getObject does, before any search (plan 3, Task 4; ruling F15)", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ issues: [{ key: "CCR-7", summary: "s", status: "Done", updated: "T" }] }) });
    const { h, reads } = setup(deps);
    for (const payload of [
      { objType: "clas", objName: "ZCL_PM_UTIL" }, { objType: "TABL", objName: "ZCL_PM_UTIL" }, { objType: "CLAS" }, { objName: "ZCL_PM_UTIL" },
      { objType: "CLAS", objName: "x".repeat(MAX_OBJ_NAME + 1) }, { objType: "CLAS", objName: 5 }, { objType: "toString", objName: "ZCL_PM_UTIL" }, {},
    ]) {
      expect(await h.getContext!({ payload, context: ctx() }), JSON.stringify(payload).slice(0, 80)).toEqual(INVALID_INPUT);
    }
    expect(deps.search.searched).toEqual([]);
    // a name of exactly MAX_OBJ_NAME code points outside the BMP passes the validation, as for getObject; it
    // is longer than MAX_TERM, so it is answered as not searched (cut B exit check), and nothing is searched
    const long = "\u{1D400}".repeat(MAX_OBJ_NAME);
    expect(await h.getContext!({ payload: { objType: "CLAS", objName: long }, context: ctx() })).toMatchObject({ ok: true, context: { term: null } });
    expect(deps.search.searched).toEqual([]);
    // a name within MAX_TERM is searched
    const searched = "\u{1D400}".repeat(MAX_TERM);
    expect(await h.getContext!({ payload: { objType: "CLAS", objName: searched }, context: ctx() })).toMatchObject({ ok: true, context: { term: searched } });
    // no permission read: the searches show only what the user may view
    expect(reads).toEqual([]);
  });

  test("getContext searches for the context's work item, never the payload's, and answers the use case's context (plan 3, Task 4)", async () => {
    const hit = { key: "CCR-7", summary: "Mentions ZCL_PM_UTIL", status: "Done", updated: "2026-11-24T01:00:00.000Z" };
    const page = { id: "4", title: "Notes", url: "https://x.atlassian.net/wiki/spaces/DGR/pages/4", lastModified: "2026-11-24T01:00:00.000Z" };
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ issues: [hit], pages: [page] }) });
    const { h, log } = setup(deps);
    const payload = { objType: "CLAS", objName: "ZCL_PM_UTIL", issueKey: "CCR-9", issueId: "10009", locale: "de-DE" };
    expect(await h.getContext!({ payload, context: ctx() })).toEqual({
      ok: true, context: { term: "ZCL_PM_UTIL", issues: [hit], pages: [page], confluence: "connected", jira: "ok" },
    });
    expect(deps.search.searched).toEqual([
      { kind: "issues", query: jqlForObject("ZCL_PM_UTIL", "CCR-1"), limit: 5 },
      { kind: "pages", query: cqlForObject("ZCL_PM_UTIL"), limit: 5 },
    ]);
    expect(log.entries).toEqual([]);
    // a context without a work item is an error of the invocation
    await expect(h.getContext!({ payload, context: ctx(ALICE, { extension: {} }) })).rejects.toThrow(/names no work item/);
  });

  test("getContext's resolver_failed line names the error by its kind only, never its message (fix round 1, the Task 4 review's Important 1)", async () => {
    // a consent error of another @forge/api copy: the use case passes it on by its name, but it is no instance of this copy's class
    const foreign = Object.assign(new Error('Authentication Required for text ~ "ZCL_SECRET_NAME"'), { name: "NEEDS_AUTHENTICATION_ERR", status: 401 });
    const deps = makeDeps({ search: fakeSearch() });
    deps.search.searchIssues = async () => {
      throw foreign;
    };
    const { h, log } = setup(deps);
    await expect(h.getContext!({ payload: { objType: "CLAS", objName: "ZCL_SECRET_NAME" }, context: ctx() })).rejects.toBe(foreign);
    expect(log.entries).toEqual([{
      event: "resolver_failed",
      fields: { resolver: "getContext", issueKey: "CCR-1", projectId: "10000", errorName: "NEEDS_AUTHENTICATION_ERR", status: "401", errorCode: "" },
    }]);
    expect(JSON.stringify(log.entries)).not.toMatch(/secret/i);
    // the other resolvers keep the full error fields
    const failing = makeDeps();
    failing.store.ready = async () => {
      throw new Error("Forge SQL is not reachable");
    };
    const other = setup(failing);
    await expect(other.h.getPanel!({ payload: {}, context: ctx() })).rejects.toThrow(/not reachable/);
    expect(other.log.entries[0]!.fields).toMatchObject({ resolver: "getPanel", errorMessage: "Forge SQL is not reachable" });
  });

  test("getContext without a user to search as refuses (no_user); a missing consent passes on unlogged (the Task 1 minor)", async () => {
    const deps = { ...makeDeps({ confluence: fakeConfluence({ connected: true }) }), search: denyAllSearch };
    const { h, log } = setup(deps as unknown as TestDeps);
    expect(await h.getContext!({ payload: { objType: "CLAS", objName: "ZCL_PM_UTIL" }, context: ctx() })).toEqual({ ok: false, reason: "no_user" });
    // Confluence not connected: the Jira search alone refuses too
    const off = { ...makeDeps(), search: denyAllSearch };
    expect(await setup(off as unknown as TestDeps).h.getContext!({ payload: { objType: "CLAS", objName: "ZCL_PM_UTIL" }, context: ctx() }))
      .toEqual({ ok: false, reason: "no_user" });
    expect(log.entries).toEqual([]);
    const consent = new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    const asking = makeDeps({ search: fakeSearch() });
    asking.search.searchIssues = async () => {
      throw consent;
    };
    const s = setup(asking);
    await expect(s.h.getContext!({ payload: { objType: "CLAS", objName: "ZCL_PM_UTIL" }, context: ctx() })).rejects.toBe(consent);
    expect(s.log.entries).toEqual([]);
  });

  test("decide validates the decision kind and the comment before decide is called; a valid decision is appended", async () => {
    const { h, deps } = setup();
    const started = (await h.startDemo!({ payload: { step: 1 }, context: ctx() })) as Ok;
    await executeRun(deps, started.runId);
    const review = (await deps.store.listObjectRows(started.runId)).find((r) => r.verdict === "review")!;
    const base = { runId: started.runId, objType: review.objType, objName: review.objName };
    for (const payload of [
      { ...base, decision: "approve", comment: "" }, { ...base, decision: undefined, comment: "" }, { ...base, decision: "APPROVED", comment: "" },
      { ...base, decision: "approved" }, { ...base, decision: "approved", comment: 5 }, { ...base, decision: "approved", comment: null },
      { ...base, decision: "approved", comment: "x".repeat(MAX_COMMENT_INPUT + 1) }, { ...base, objType: "XYZ", decision: "approved", comment: "" },
    ]) {
      expect(await h.decide!({ payload, context: ctx(BOB) }), JSON.stringify(payload).slice(0, 120)).toEqual(INVALID_INPUT);
    }
    expect(await deps.store.listDecisions(started.runId)).toEqual([]);
    const r = (await h.decide!({ payload: { ...base, decision: "approved", comment: "x".repeat(MAX_COMMENT_INPUT) }, context: ctx(BOB) })) as { ok: boolean; gate: { status: string } };
    expect(r).toMatchObject({ ok: true, gate: { status: "blocked" } });
    const [d] = await deps.store.listDecisions(started.runId);
    expect(d).toMatchObject({ accountId: BOB, decision: "approved", objName: review.objName });
    expect(d!.comment).toHaveLength(2000);
    // the run of CCR-1 decided from CCR-2's panel: unknown_run, nothing appended
    const other = ctx(BOB, { extension: { issue: { id: "10002", key: "CCR-2" }, project: { id: "10000" } } });
    expect(await h.decide!({ payload: { ...base, decision: "rejected", comment: "" }, context: other })).toEqual({ ok: false, reason: "unknown_run" });
    expect(await deps.store.listDecisions(started.runId)).toHaveLength(1);
  });
});

describe("the record and the settings (plan 2, Task 13; ruling F10)", () => {
  test("exportRecord enqueues the record of the context's work item's run in the reader's language, after the backend's checks", async () => {
    const deps = makeDeps();
    const { h } = setup(deps);
    const started = (await h.startDemo!({ payload: { step: 1 }, context: ctx(ALICE) })) as Ok;
    // not done yet
    expect(await h.exportRecord!({ payload: { runId: started.runId, locale: "de-DE" }, context: ctx(BOB) })).toEqual({ ok: false, reason: "run_not_done" });
    await executeRun(deps, started.runId);
    expect(await h.exportRecord!({ payload: { runId: started.runId, locale: "de-DE", issueId: "99999" }, context: ctx(BOB) })).toEqual({ ok: true });
    // the work item's project from the context, never the payload's, travels with the job (plan 3, Task 3, ruling F10)
    expect(deps.queue.records).toEqual([{ runId: started.runId, lang: "de", jobId: expect.stringMatching(/^[0-9a-f]{32}$/), projectId: "10000" }]);
    // a viewer, a run of another work item, and a payload that does not validate
    expect(await h.exportRecord!({ payload: { runId: started.runId }, context: ctx(VIEWER) })).toEqual({ ok: false, reason: "not_permitted" });
    const elsewhere = ctx(BOB, { extension: { issue: { id: "10002", key: "CCR-2" }, project: { id: "10000" } } });
    expect(await h.exportRecord!({ payload: { runId: started.runId }, context: elsewhere })).toEqual({ ok: false, reason: "unknown_run" });
    for (const runId of [undefined, "", 7, "x".repeat(300)]) {
      expect(await h.exportRecord!({ payload: { runId }, context: ctx(BOB) }), String(runId)).toEqual(INVALID_INPUT);
    }
    expect(deps.queue.records).toHaveLength(1);
    // the panel offers the record to whoever may edit
    expect(((await h.getPanel!({ payload: {}, context: ctx(BOB) })) as Panel).can.record).toBe(true);
    await expect(h.exportRecord!({ payload: { runId: started.runId }, context: settingsCtx(BOB) })).rejects.toThrow(/names no work item/);
  });

  test("getSettings answers the context's project's setting, and whether the user administers that project", async () => {
    const deps = makeDeps();
    await deps.store.updateSettings("99999", { independentApproval: false, allowDemoRuns: false });
    const { h, reads } = setup(deps);
    expect(await h.getSettings!({ payload: { projectId: "99999" }, context: settingsCtx(ALICE) })).toEqual({ ...TOGGLES_ON, canChange: true });
    expect(await h.getSettings!({ payload: {}, context: settingsCtx(BOB) })).toEqual({ ...TOGGLES_ON, canChange: false });
    expect(reads).toEqual(["admin:acct-alice@10000", "admin:acct-bob@10000"]);
  });

  test("saveSettings: only a project admin, only the context's project, only a boolean", async () => {
    const deps = makeDeps();
    const { h, reads } = setup(deps);
    expect(await h.saveSettings!({ payload: { independentApproval: false }, context: settingsCtx(BOB) })).toEqual({ ok: false, reason: "not_permitted" });
    expect((await deps.store.getSettings("10000")).independentApproval).toBe(true);
    for (const independentApproval of ["false", 0, null, undefined]) {
      expect(await h.saveSettings!({ payload: { independentApproval }, context: settingsCtx(ALICE) }), String(independentApproval)).toEqual(INVALID_INPUT);
    }
    // the payload's validation comes before the permission read
    expect(reads).toEqual(["admin:acct-bob@10000"]);
    expect(await h.saveSettings!({ payload: { independentApproval: false, projectId: "99999" }, context: settingsCtx(ALICE) })).toEqual({ ok: true, setting: "independentApproval", on: false });
    expect(await deps.store.getSettings("10000")).toEqual({ projectId: "10000", independentApproval: false, allowDemoRuns: true, confluenceSpaceId: null });
    expect((await deps.store.getSettings("99999")).independentApproval).toBe(true);
    expect(await h.getSettings!({ payload: {}, context: settingsCtx(BOB) })).toMatchObject({ independentApproval: false, canChange: false });
    // the issue panel's context carries the project too; the admin check applies there alike
    expect(await h.saveSettings!({ payload: { independentApproval: true }, context: ctx(BOB) })).toEqual({ ok: false, reason: "not_permitted" });
  });

  test("saveSettings: allowDemoRuns on its own, exactly one setting per call (final fix wave, I1, ruling P24)", async () => {
    const deps = makeDeps();
    const { h, reads } = setup(deps);
    for (const payload of [{ allowDemoRuns: "false" }, { allowDemoRuns: false, independentApproval: false }, { allowDemoRuns: false, independentApproval: "x" }, {}]) {
      expect(await h.saveSettings!({ payload, context: settingsCtx(ALICE) }), JSON.stringify(payload)).toEqual(INVALID_INPUT);
    }
    expect(reads).toEqual([]);
    expect(await h.saveSettings!({ payload: { allowDemoRuns: false }, context: settingsCtx(BOB) })).toEqual({ ok: false, reason: "not_permitted" });
    expect(await h.saveSettings!({ payload: { allowDemoRuns: false }, context: settingsCtx(ALICE) })).toEqual({ ok: true, setting: "allowDemoRuns", on: false });
    expect(await deps.store.getSettings("10000")).toEqual({ projectId: "10000", independentApproval: true, allowDemoRuns: false, confluenceSpaceId: null });
    expect(await h.getSettings!({ payload: {}, context: settingsCtx(ALICE) })).toMatchObject({ allowDemoRuns: false, independentApproval: true });
    // the panel then offers no demo, and the start is refused
    expect(((await h.getPanel!({ payload: {}, context: ctx(ALICE) })) as Panel).demoRunsAllowed).toBe(false);
    expect(await h.startDemo!({ payload: { step: 1 }, context: ctx(ALICE) })).toEqual({ ok: false, reason: "demo_disabled" });
  });

  test("a settings context without a project is an error of the invocation; a store whose schema is not there shows setting up", async () => {
    const deps = makeDeps();
    const { h, log } = setup(deps);
    await expect(h.getSettings!({ payload: {}, context: settingsCtx(ALICE, { extension: {} }) })).rejects.toThrow(/names no project/);
    await expect(h.saveSettings!({ payload: { independentApproval: true }, context: undefined })).rejects.toThrow(/names no project/);
    expect(log.entries.map((e) => [e.event, e.fields.resolver])).toEqual([["resolver_failed", "getSettings"], ["resolver_failed", "saveSettings"]]);
    deps.store.ready = async () => false;
    expect(await h.getSettings!({ payload: {}, context: settingsCtx(ALICE) })).toEqual({ ...TOGGLES_ON, ready: false, canChange: false });
  });

  test("the settings page's context as the site sends it: a project admin and a Jira administrator may change the setting, nobody else (ruling P22, SITE step 5)", async () => {
    const deps = makeDeps();
    const { h, reads, log, notes } = setup(deps);
    // the site's admin: global ADMINISTER, no ADMINISTER_PROJECTS on the project (the 5.11.0 log line)
    expect(await h.getSettings!({ payload: { locale: "en-US" }, context: settingsCtx(CAROL) })).toEqual({ ...TOGGLES_ON, canChange: true });
    expect(await h.saveSettings!({ payload: { locale: "en-US", independentApproval: false }, context: settingsCtx(CAROL) })).toEqual({ ok: true, setting: "independentApproval", on: false });
    expect((await deps.store.getSettings("10000")).independentApproval).toBe(false);
    // a project admin who is no Jira administrator
    expect(await h.saveSettings!({ payload: { independentApproval: true }, context: settingsCtx(ALICE) })).toEqual({ ok: true, setting: "independentApproval", on: true });
    // neither: denied by the permission read, and the denial is logged with Jira's answer
    expect(await h.saveSettings!({ payload: { independentApproval: false }, context: settingsCtx(BOB) })).toEqual({ ok: false, reason: "not_permitted" });
    expect((await deps.store.getSettings("10000")).independentApproval).toBe(true);
    expect(reads).toEqual(["admin:acct-carol@10000", "admin:acct-carol@10000", "admin:acct-alice@10000", "admin:acct-bob@10000"]);
    const fields = { projectId: "10000", accountType: "licensed", extensionType: "jira:projectSettingsPage" };
    expect(notes).toEqual([
      { event: "project_admin_check", fields: { ...fields, outcome: "granted", answer: "ADMINISTER_PROJECTS=false ADMINISTER=true" } },
      { event: "project_admin_check", fields: { ...fields, outcome: "granted", answer: "ADMINISTER_PROJECTS=false ADMINISTER=true" } },
      { event: "project_admin_check", fields: { ...fields, outcome: "granted", answer: "ADMINISTER_PROJECTS=true ADMINISTER=false" } },
    ]);
    expect(log.entries).toEqual([
      { event: "project_admin_denied", fields: { ...fields, reason: "not_granted", answer: "ADMINISTER_PROJECTS=false ADMINISTER=false" } },
    ]);
  });

  test("getSettings with Confluence connected lists the user's spaces as the user, and names the chosen one (plan 3, Task 3; ruling F25)", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA, OPS] }) });
    await deps.store.updateSettings("10000", { confluenceSpaceId: OPS.id });
    const { h } = setup(deps);
    expect(await h.getSettings!({ payload: {}, context: settingsCtx(ALICE) })).toEqual({
      ready: true, independentApproval: true, allowDemoRuns: true, canChange: true, confluence: "connected", space: { ...OPS, visible: true }, spaces: [QA, OPS],
    });
    expect(deps.search.searched).toEqual([{ kind: "spaces", query: "", limit: 0 }]);
    // without Confluence nothing is listed
    const off = makeDeps();
    expect(await setup(off).h.getSettings!({ payload: {}, context: settingsCtx(ALICE) })).toMatchObject({ confluence: "not_connected", spaces: null });
    expect(off.search.searched).toEqual([]);
  });

  test("getSettings: spaces that cannot be read leave the toggles usable and are logged; a missing consent passes on", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ failSpaces: true }) });
    const { h, log } = setup(deps);
    expect(await h.getSettings!({ payload: {}, context: settingsCtx(ALICE) })).toMatchObject({ ready: true, canChange: true, confluence: "connected", spaces: null });
    expect(log.entries.map((e) => e.event)).toEqual(["spaces_unreadable"]);
    deps.search.listSpaces = async () => {
      throw new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    };
    await expect(h.getSettings!({ payload: {}, context: settingsCtx(ALICE) })).rejects.toBeInstanceOf(NeedsAuthenticationError);
  });

  test("saveSettings: the Confluence space, alone, by a project admin, among the spaces the admin may view; null clears it (ruling F6)", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA, OPS] }) });
    const { h, reads } = setup(deps);
    for (const payload of [
      { confluenceSpaceId: 7 }, { confluenceSpaceId: "" }, { confluenceSpaceId: "x".repeat(65) }, { confluenceSpaceId: "a b" }, { confluenceSpaceId: undefined },
      { confluenceSpaceId: "4259844", independentApproval: true }, { confluenceSpaceId: null, allowDemoRuns: false },
    ]) {
      expect(await h.saveSettings!({ payload, context: settingsCtx(ALICE) }), JSON.stringify(payload)).toEqual(INVALID_INPUT);
    }
    expect(reads).toEqual([]);
    expect(deps.search.searched).toEqual([]);
    // not an admin: refused before the spaces are listed
    expect(await h.saveSettings!({ payload: { confluenceSpaceId: OPS.id }, context: settingsCtx(BOB) })).toEqual({ ok: false, reason: "not_permitted" });
    expect(deps.search.searched).toEqual([]);
    expect(await h.saveSettings!({ payload: { confluenceSpaceId: "9999999" }, context: settingsCtx(ALICE) })).toEqual({ ok: false, reason: "space_not_visible" });
    expect(await h.saveSettings!({ payload: { confluenceSpaceId: OPS.id, projectId: "99999" }, context: settingsCtx(ALICE) })).toEqual({ ok: true, setting: "confluenceSpaceId", spaceId: OPS.id });
    expect(await deps.store.getSettings("10000")).toEqual({ projectId: "10000", independentApproval: true, allowDemoRuns: true, confluenceSpaceId: OPS.id });
    expect((await deps.store.getSettings("99999")).confluenceSpaceId).toBeNull();
    // the second save also asked, as the user, whether the admin may create pages there (the security fix)
    expect(deps.search.searched.map((x) => `${x.kind}:${x.query}`)).toEqual(["spaces:", "spaces:", `operations:${OPS.id}`]);
    expect(await h.saveSettings!({ payload: { confluenceSpaceId: null }, context: settingsCtx(CAROL) })).toEqual({ ok: true, setting: "confluenceSpaceId", spaceId: null });
    expect((await deps.store.getSettings("10000")).confluenceSpaceId).toBeNull();
    // the spaces cannot be read: refused as such, and logged
    deps.search.listSpaces = async () => {
      throw new Error("Confluence spaces: HTTP 500");
    };
    expect(await h.saveSettings!({ payload: { confluenceSpaceId: OPS.id }, context: settingsCtx(ALICE) })).toEqual({ ok: false, reason: "spaces_unreadable" });
    // security fix: a space the admin may see but not create pages in, checked as the user
    const readOnly = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA, OPS], writable: [QA.id] }) });
    expect(await setup(readOnly).h.saveSettings!({ payload: { confluenceSpaceId: OPS.id }, context: settingsCtx(ALICE) })).toEqual({ ok: false, reason: "space_not_writable" });
    expect((await readOnly.store.getSettings("10000")).confluenceSpaceId).toBeNull();
    expect(readOnly.search.searched.map((x) => `${x.kind}:${x.query}`)).toEqual(["spaces:", `operations:${OPS.id}`]);
    // Confluence not connected
    const off = makeDeps({ search: fakeSearch({ spaces: [QA] }) });
    expect(await setup(off).h.saveSettings!({ payload: { confluenceSpaceId: QA.id }, context: settingsCtx(ALICE) })).toEqual({ ok: false, reason: "confluence_not_connected" });
    expect(off.search.searched).toEqual([]);
  });

  test("a context without an account type is read anyway: the documentation marks the field optional", async () => {
    const { h, reads, notes } = setup();
    const page = settingsCtx(ALICE, { accountType: undefined });
    expect(await h.getSettings!({ payload: {}, context: page })).toMatchObject({ canChange: true });
    expect(reads).toEqual(["admin:acct-alice@10000"]);
    expect(notes.map((n) => n.fields.accountType)).toEqual(["(missing)"]);
  });

  test("projectAdminFor: denied without a request for no account, a given account type other than licensed, or no project; every denial is logged with its reason", async () => {
    const granted = { administerProjects: true, administerJira: true, answer: "ADMINISTER_PROJECTS=true ADMINISTER=true", error: null };
    const quiet = () => undefined;
    const answer = (project: boolean, jira: boolean) => async () => ({ administerProjects: project, administerJira: jira, answer: "a", error: null });
    // ruling P22: either permission grants, neither denies
    expect(await projectAdminFor(settingsCtx(ALICE), answer(true, true), fakeLog(), quiet)).toBe(true);
    expect(await projectAdminFor(settingsCtx(ALICE), answer(true, false), fakeLog(), quiet)).toBe(true);
    expect(await projectAdminFor(settingsCtx(ALICE), answer(false, true), fakeLog(), quiet)).toBe(true);
    expect(await projectAdminFor(settingsCtx(ALICE), answer(false, false), fakeLog(), quiet)).toBe(false);
    expect(await projectAdminFor(settingsCtx(ALICE, { accountType: undefined }), async () => granted, fakeLog(), quiet)).toBe(true);
    const cases: [Record<string, unknown>, string][] = [
      [{ accountType: "unlicensed" }, "account_type"], [{ accountType: "customer" }, "account_type"], [{ accountType: "anonymous" }, "account_type"],
      [{ accountType: "Licensed" }, "account_type"], [{ accountType: null }, "account_type"], [{ accountId: "" }, "no_account"], [{ accountId: undefined }, "no_account"],
      [{ extension: {} }, "no_project"], [{ extension: { project: { id: 10000 } } }, "no_project"],
    ];
    for (const [over, reason] of cases) {
      let read = 0;
      const log = fakeLog();
      expect(await projectAdminFor(settingsCtx(ALICE, over), async () => ((read += 1), granted), log, quiet), JSON.stringify(over)).toBe(false);
      expect(read, JSON.stringify(over)).toBe(0);
      expect(log.entries.map((e) => [e.event, e.fields.reason]), JSON.stringify(over)).toEqual([["project_admin_denied", reason]]);
    }
    const log = fakeLog();
    expect(await projectAdminFor(settingsCtx(ALICE), async () => ({ administerProjects: false, administerJira: false, answer: "", error: "HTTP 500" }), log, quiet)).toBe(false);
    expect(await projectAdminFor(settingsCtx(ALICE, { accountType: "customer" }), async () => granted, log, quiet)).toBe(false);
    expect(log.entries).toEqual([
      { event: "project_admin_denied", fields: { projectId: "10000", accountType: "licensed", extensionType: "jira:projectSettingsPage", reason: "read_failed", error: "HTTP 500" } },
      { event: "project_admin_denied", fields: { projectId: "10000", accountType: "customer", extensionType: "jira:projectSettingsPage", reason: "account_type" } },
    ]);
    expect(projectFromContext(ctx())).toBe("10000");
    expect(projectFromContext(undefined)).toBeNull();
  });
});

describe("diag and the context helpers", () => {
  test("diag hands the payload and the context to the dev-only checks", async () => {
    const { h, diagCalls } = setup();
    expect(await h.diag!({ payload: { check: "actor" }, context: ctx() })).toEqual({ ok: true, diag: true });
    expect(diagCalls).toEqual([{ payload: { check: "actor" }, context: ctx() }]);
  });

  test("issueFromContext, contextOf and languageOf", () => {
    expect(issueFromContext(ctx())).toEqual({ id: "10001", key: "CCR-1", projectId: "10000" });
    expect(issueFromContext(ctx(ALICE, { extension: { issue: { id: "10001", key: "CCR-1" } } }))).toBeNull();
    expect(issueFromContext(ctx(ALICE, { extension: { issue: { id: 10001, key: "CCR-1" }, project: { id: "10000" } } }))).toBeNull();
    expect(issueFromContext(undefined)).toBeNull();
    expect(contextOf(null)).toEqual({});
    expect(contextOf("x")).toEqual({});
    for (const de of ["de", "de-DE", "de_CH", "DE-at"]) expect(languageOf(de), de).toBe("de");
    for (const en of ["en-US", "en", "fr-FR", "dev", "", undefined, 7, "de".repeat(200)]) expect(languageOf(en), String(en)).toBe("en");
  });

  test("actorFor reads the permissions of the context's work item, as the user named by the context", async () => {
    const seen: string[] = [];
    const actor = await actorFor(ctx(ALICE), async (issueId) => {
      seen.push(issueId);
      return { canEdit: true, canTransition: false, error: null };
    }, fakeLog());
    expect(actor).toEqual({ accountId: ALICE, canEdit: true, canTransition: false });
    expect(seen).toEqual(["10001"]);
    expect(await actorFor(ctx(ALICE, { extension: {} }), async () => ({ canEdit: true, canTransition: true, error: null }), fakeLog()))
      .toEqual({ accountId: ALICE, canEdit: false, canTransition: false });
  });
});
