// The resolvers of plan 2, Task 9 without Forge: resolverHandlers over the in-memory fakes, with
// actorFor reading the permissions from a stand-in for mypermissions. The work item comes from the
// context, never from the payload; the actor's permissions come from the user's permission read; a
// payload that does not validate reaches no use case (`invalid_input`); and a user who may only view
// is refused by the backend (plan 2, Review Focus 5; Task 9 step 4's code path).
import { NeedsAuthenticationError } from "@forge/api";
import { describe, expect, test } from "vitest";
import type { PermissionReadResult } from "../../src/app/adapters/jiraGateway";
import { actorFor, contextOf, issueFromContext, languageOf, type ResolverContext } from "../../src/app/forge/context";
import { handler, INVALID_INPUT, MAX_COMMENT_INPUT, MAX_OBJ_NAME, resolverHandlers, type ResolverEnv } from "../../src/app/forge/resolvers";
import { buildWaveConfig } from "../../src/app/domain/inputs";
import type { AttachmentInfo } from "../../src/app/domain/types";
import { fakeJira, fakeLog, makeDeps, type FakeLog, type TestDeps } from "../../src/app/testing/fakes";
import { executeRun } from "../../src/app/usecases/executeRun";
import { defaultWaveConfig } from "../../src/engine";

const ALICE = "acct-alice";
const VIEWER = "acct-viewer";
const BOB = "acct-bob";

/** The issue panel's context on CCR-1 for `accountId` (licensed unless said otherwise). */
function ctx(accountId: string | undefined = ALICE, over: Partial<ResolverContext> = {}): ResolverContext {
  return {
    accountId, accountType: "licensed", environmentType: "DEVELOPMENT",
    extension: { issue: { id: "10001", key: "CCR-1" }, project: { id: "10000" } }, ...over,
  };
}

/** Alice and Bob may edit and transition; the viewer may do neither; every read is recorded by issue id. */
function setup(deps: TestDeps = makeDeps(), perms: Record<string, PermissionReadResult> = {}) {
  const reads: string[] = [];
  const log: FakeLog = fakeLog();
  const table: Record<string, PermissionReadResult> = {
    [ALICE]: { canEdit: true, canTransition: true, error: null },
    [BOB]: { canEdit: true, canTransition: true, error: null },
    [VIEWER]: { canEdit: false, canTransition: false, error: null },
    ...perms,
  };
  const diagCalls: { payload: unknown; context: ResolverContext }[] = [];
  const env: ResolverEnv = {
    deps: () => deps,
    actor: (context) =>
      actorFor(context, async (issueId) => {
        reads.push(`${String(context.accountId)}@${issueId}`);
        return table[String(context.accountId)] ?? { canEdit: false, canTransition: false, error: null };
      }, log),
    diag: async (payload, context) => {
      diagCalls.push({ payload, context });
      return { ok: true, diag: true };
    },
    log,
  };
  return { deps, reads, log, diagCalls, h: resolverHandlers(env) };
}

const ZIPS: AttachmentInfo[] = [
  { id: "20001", filename: "before.zip", size: 9500, created: "2026-11-23T01:00:00.000Z" },
  { id: "20002", filename: "after.zip", size: 9600, created: "2026-11-23T01:01:00.000Z" },
];

type Panel = { ready: boolean; dev: boolean; gate: { status: string; reason: string }; run: { id: string; status: string; isDemo: boolean } | null; can: { start: boolean; decide: boolean } };
type Ok = { ok: true; runId: string };

describe("the resolver keys", () => {
  test("exactly the panel's resolvers and diag: the spike is gone, and exportRecord waits for Task 13 (ruling F10)", () => {
    expect(Object.keys(setup().h).sort()).toEqual(["decide", "diag", "getObject", "getPanel", "startDemo", "startRun"]);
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
    const env2: ResolverEnv = { deps: () => makeDeps(), actor: async () => { throw consent; }, diag: async () => null, log: fakeLog() };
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
    expect(((await h.getPanel!({ payload: {}, context: viewer })) as Panel).can).toEqual({ start: false, decide: false });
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
