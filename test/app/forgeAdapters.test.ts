// The Forge wiring of plan 2, Task 8 without Forge: the job queue's event bodies, the clock and the
// ids, the wiring of the ports (the Jira gateway and the deny-all access check since Task 9), the
// consumer's dispatch, the dev-only diag resolver (its Task 9 checks too) and the cost job, each
// against the in-memory store and fakes.
import { describe, expect, test, vi } from "vitest";
import { ForgeJobQueue, type JobBody } from "../../src/app/adapters/jobQueue";
import { consoleLog, randomIds, systemClock } from "../../src/app/adapters/system";
import { SqlStore } from "../../src/app/adapters/sqlStore";
import { makeRunJob } from "../../src/app/forge/consumers";
import { createHash } from "node:crypto";
import { costShape, COST_SHAPE_IDS, COST_SHAPES, mixedWave, noiseComment, sourceBytes } from "../../src/app/forge/costShapes";
import { runCostJob, timedStore, type CostEnv } from "../../src/app/forge/costJob";
import { ForgeJiraGateway, type UploadVariant } from "../../src/app/adapters/jiraGateway";
import { denyAllAccess, denyAllSearch, makeForgeDeps } from "../../src/app/forge/deps";
import { OBJECT_COST_SHAPES } from "../../src/app/forge/costShapes";
import { DEV_QUEUE, enqueueObjectCost } from "../../src/app/adapters/jobQueue";
import { SWEEP_SIZES } from "../../src/app/forge/objectCost";
import { MAX_SOURCE_CHARS } from "../../src/app/usecases/objectCheck";
import { isNoUser, NO_USER } from "../../src/app/ports";
import { isConfluenceNotConnected } from "../../src/app/domain/products";
import { ForgeConfluenceGateway } from "../../src/app/adapters/confluenceGateway";
import { DIAG_ATTACH_TEXT, runDiag, type DiagConfluence, type DiagContext, type DiagEnv } from "../../src/app/forge/diag";
import { MAX_PAGE_REQUEST_BYTES } from "../../src/app/domain/recordPage";
import { nextRecordVersion } from "../../src/app/domain/recordChain";
import type { Run } from "../../src/app/domain/types";
import type { Deps } from "../../src/app/ports";
import { fakeConfluence, makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { fitForStorage, jsonBytes, MAX_OBJECT_BYTES, requestBytes } from "../../src/app/domain/storageFit";
import { DEFAULT_LIMITS, defaultWaveConfig, runAudit, validateArchive } from "../../src/engine";

const DEV = { environmentType: "DEVELOPMENT", accountId: "acct-dev", extension: { issue: { id: "10001", key: "CCR-1" }, project: { id: "10000" } } };

function queuedRun(deps: Deps, over: Partial<Run> = {}): Run {
  return {
    id: "cost-0001", issueId: "cost-0001", issueKey: "COST-1", projectId: "cost-project", status: "queued", isDemo: true, demoStep: 1,
    startedBy: "acct-dev", startedAt: deps.clock.now(), claimedAt: null, finishedAt: null, config: defaultWaveConfig(),
    oldAttachmentId: null, newAttachmentId: null, oldName: "o.zip", newName: "n.zip", sha256Old: "", sha256New: "", identicalInputs: false,
    catalogVersion: "c", engineVersion: "e", waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "",
    recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "", ...over,
  };
}

describe("queue, clock, ids", () => {
  test("the job queue pushes one event whose body carries ids only", async () => {
    const pushed: { body: JobBody }[] = [];
    const q = new ForgeJobQueue({ push: async (e) => void pushed.push(e) });
    await q.enqueueRun("r1");
    await q.enqueueRecord("r1", "de", "job-1", "10000");
    await q.enqueueCost("cost-1", "wave400");
    expect(pushed).toEqual([
      { body: { kind: "run", runId: "r1" } },
      { body: { kind: "record", runId: "r1", lang: "de", jobId: "job-1", projectId: "10000" } },
      { body: { kind: "cost", runId: "cost-1", shape: "wave400" } },
    ]);
  });

  test("ids are 32 lower-case hex characters and differ; the clock writes ISO 8601 UTC with milliseconds", () => {
    const ids = Array.from({ length: 50 }, () => randomIds.next());
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(ids).size).toBe(50);
    expect(systemClock.now()).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  test("the log writes one JSON line per entry, a stack's line breaks inside it", () => {
    const lines: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void lines.push(args);
    try {
      consoleLog.error("run_failed_unexpectedly", { runId: "r1", errorStack: "Error: x\n    at y" });
    } finally {
      console.error = original;
    }
    expect(lines).toHaveLength(1);
    expect(String(lines[0]![0])).not.toContain("\n");
    expect(JSON.parse(String(lines[0]![0]))).toEqual({ event: "run_failed_unexpectedly", runId: "r1", errorStack: "Error: x\n    at y" });
  });
});

describe("the wiring of the ports", () => {
  test("the access check without a user denies every work item (fail closed)", async () => {
    expect(await denyAllAccess.browse("10001")).toBeNull();
    expect(await denyAllAccess.browse("CCR-1")).toBeNull();
  });

  test("the searches without a user refuse with the recognisable no_user error, never an empty answer (fail closed; plan 3, Task 6, the Task 1 minor)", async () => {
    for (const call of [() => denyAllSearch.listSpaces(), () => denyAllSearch.searchPages("type = page", 5), () => denyAllSearch.searchIssues("project = SAP", 5)]) {
      const err = await call().then(() => null, (e: unknown) => e);
      expect(isNoUser(err)).toBe(true);
      expect(err).toMatchObject({ code: NO_USER });
      expect(isConfluenceNotConnected(err)).toBe(false);
    }
    // without a user nobody may create pages anywhere: a refusal as before
    expect(await denyAllSearch.canCreatePages("98306")).toBe(false);
    expect(isNoUser(new Error("other"))).toBe(false);
    expect(isNoUser(null)).toBe(false);
    expect(isNoUser({ code: "no_user" })).toBe(true);
  });

  test("makeForgeDeps wires the SQL store, the Jira gateway, the job queue, the bundled demo, the deny-all access check and searches, and Confluence as the app", () => {
    const deps = makeForgeDeps();
    expect(deps.store).toBeInstanceOf(SqlStore);
    expect(deps.jira).toBeInstanceOf(ForgeJiraGateway);
    expect(deps.queue).toBeInstanceOf(ForgeJobQueue);
    expect(deps.access).toBe(denyAllAccess);
    expect(deps.search).toBe(denyAllSearch);
    expect(deps.confluence).toBeInstanceOf(ForgeConfluenceGateway);
    expect(deps.demo.old.length > 0 && deps.demo.new.length > 0 && deps.demo.fixed.length > 0).toBe(true);
    const store = new MemoryStore();
    expect(makeForgeDeps({ store }).store).toBe(store);
  });
});

describe("the consumer", () => {
  test("a run job executes the run: the bundled demo ends done with its recorded verdict, and a redelivery changes nothing", async () => {
    const deps = makeDeps();
    await deps.store.createRun(queuedRun(deps, { id: "r1", issueId: "10001" }));
    const job = makeRunJob(() => deps);
    await job({ body: { kind: "run", runId: "r1" }, queueName: "drift-gate-jobs", jobId: "j", eventId: "e" });
    expect(await deps.store.getRun("r1")).toMatchObject({ status: "done", waveVerdict: "fail" });
    const rows = await deps.store.listObjectRows("r1");
    await job({ body: { kind: "run", runId: "r1" }, queueName: "drift-gate-jobs", jobId: "j", eventId: "e", retryContext: { retryCount: 1, retryReason: "x", retryData: null } });
    expect(await deps.store.listObjectRows("r1")).toEqual(rows);
  });

  test("a record job attaches the record of its run once; its redelivery attaches nothing (plan 2, Task 13; ruling F23)", async () => {
    const deps = makeDeps();
    await deps.store.createRun(queuedRun(deps, { id: "r1", issueId: "10001" }));
    const job = makeRunJob(() => deps);
    await job({ body: { kind: "run", runId: "r1" }, queueName: "drift-gate-jobs", jobId: "j", eventId: "e" });
    const record: JobBody = { kind: "record", runId: "r1", lang: "de", jobId: "job-7", projectId: "10000" };
    await job({ body: record, queueName: "drift-gate-jobs", jobId: "j2", eventId: "e2" });
    await job({ body: record, queueName: "drift-gate-jobs", jobId: "j2", eventId: "e2", retryContext: { retryCount: 1, retryReason: "x", retryData: null } });
    expect(deps.jira.attached.map((a) => [a.issueId, a.filename])).toEqual([["10001", "drift-gate-record-r1.md"]]);
    expect(deps.jira.attached[0]!.text).toContain("## Entscheidungen");
    expect((await deps.store.getRun("r1"))!.recordAttachmentId).toBe(deps.jira.attached[0]!.id);
  });

  test("a record job applies the settings of the project its event names, and the run's project for an event without one (plan 3, Task 3, ruling F10)", async () => {
    const deps = makeDeps();
    await deps.store.createRun(queuedRun(deps, { id: "r1", issueId: "10001", projectId: "10000", isDemo: true, demoStep: 1 }));
    const job = makeRunJob(() => deps);
    await job({ body: { kind: "run", runId: "r1" }, queueName: "drift-gate-jobs", jobId: "j", eventId: "e" });
    await deps.store.updateSettings("20000", { allowDemoRuns: false });
    await job({ body: { kind: "record", runId: "r1", lang: "en", jobId: "job-1", projectId: "20000" }, queueName: "drift-gate-jobs", jobId: "j2", eventId: "e2" });
    expect(deps.jira.attached.at(-1)!.text).toContain("demo runs are switched off for this project");
    await job({ body: { kind: "record", runId: "r1", lang: "en", jobId: "job-2" } as unknown as JobBody, queueName: "drift-gate-jobs", jobId: "j3", eventId: "e3" });
    expect(deps.jira.attached.at(-1)!.text).not.toContain("demo runs are switched off for this project");
    // a project that is not a string counts as none
    await job({ body: { kind: "record", runId: "r1", lang: "en", jobId: "job-3", projectId: 20000 } as unknown as JobBody, queueName: "drift-gate-jobs", jobId: "j4", eventId: "e4" });
    expect(deps.jira.attached).toHaveLength(3);
    expect(deps.jira.attached.at(-1)!.text).not.toContain("demo runs are switched off for this project");
  });

  test("a record job without a language or a job id, an unknown kind and a body without a run id are dropped without an exception", async () => {
    let made = 0;
    const job = makeRunJob(() => {
      made += 1;
      return makeDeps();
    });
    await job({ body: { kind: "record", runId: "r1", lang: "en" } as unknown as JobBody, queueName: "q", jobId: "j", eventId: "e" });
    await job({ body: { kind: "record", runId: "r1", lang: "fr", jobId: "j1" } as unknown as JobBody, queueName: "q", jobId: "j", eventId: "e" });
    await job({ body: { kind: "record", lang: "en", jobId: "j1" } as unknown as JobBody, queueName: "q", jobId: "j", eventId: "e" });
    await job({ body: { kind: "other" } as unknown as JobBody, queueName: "q", jobId: "j", eventId: "e" });
    await job({ body: { kind: "run" } as unknown as JobBody, queueName: "q", jobId: "j", eventId: "e" });
    await job(undefined);
    expect(made).toBe(0);
  });

  test("a store that fails before the claim passes its error on, so the platform redelivers the event", async () => {
    const deps = makeDeps();
    deps.store.getRun = async () => {
      throw new Error("Forge SQL is not reachable");
    };
    await expect(makeRunJob(() => deps)({ body: { kind: "run", runId: "r1" }, queueName: "q", jobId: "j", eventId: "e" })).rejects.toThrow(/not reachable/);
  });

  test("a contexts job logs the installation as the consumer sees it, and whether Confluence counts as connected (plan 3, Task 1)", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => void lines.push(String(line)));
    try {
      const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
      const job = makeRunJob(() => deps, runCostJob, () => ({ contexts: [{ resourceOwner: "confluence", toString: () => "ari:cloud:confluence::site/c1" }] }));
      await job({ body: { kind: "contexts" }, queueName: "q", jobId: "j", eventId: "e" });
      const failing = makeRunJob(() => deps, runCostJob, () => { throw new Error("no runtime"); });
      await failing({ body: { kind: "contexts" }, queueName: "q", jobId: "j", eventId: "e" });
    } finally {
      spy.mockRestore();
    }
    const parsed = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(parsed[0]).toMatchObject({ event: "contexts_probe", connected: true, installation: { present: true, confluence: true, contexts: [{ resourceOwner: "confluence" }] } });
    expect(parsed[1]).toMatchObject({ event: "contexts_probe", connected: true, installation: { error: "Error: no runtime" } });
    expect(parsed).toHaveLength(2);
  });

  test("the contexts probe's event body names its kind only", async () => {
    const pushed: unknown[] = [];
    await new ForgeJobQueue({ push: async (e) => void pushed.push(e) }).enqueueContextsProbe();
    expect(pushed).toEqual([{ body: { kind: "contexts" } }]);
  });

  test("a cost job goes to the cost runner with its shape", async () => {
    const seen: string[] = [];
    const job = makeRunJob(() => makeDeps(), async (_deps, runId, shape) => void seen.push(`${runId}:${shape}`));
    await job({ body: { kind: "cost", runId: "cost-1", shape: "demo" }, queueName: "q", jobId: "j", eventId: "e" });
    expect(seen).toEqual(["cost-1:demo"]);
  });
});

describe("diag (ruling F28)", () => {
  type Env = DiagEnv & {
    forged: { issueId: string; value: unknown }[]; deleted: string[]; costs: string[]; uploads: { variant: UploadVariant; issueId: string; filename: string; text: string }[];
    /** The spaces asked for by the Confluence probe's read (null: the first space), and the consumer probes enqueued (plan 3, Task 1). */
    spaceReads: (string | null)[]; contextProbes: number[];
    /** The object cost events enqueued, as `shape:chars` and, for a sweep, `shape:chars>next,...` (plan 3, Task 6). */
    objectCosts: string[];
  };
  /** The user of the context may edit and transition; the gateway records uploads and answers a mirror. */
  function env(deps: TestDeps, over: Partial<DiagEnv> = {}): Env {
    const deleted: string[] = [];
    const costs: string[] = [];
    const uploads: Env["uploads"] = [];
    const forged: Env["forged"] = [];
    const spaceReads: Env["spaceReads"] = [];
    const contextProbes: Env["contextProbes"] = [];
    const objectCosts: string[] = [];
    return {
      forged, deleted, costs, uploads, spaceReads, contextProbes, objectCosts,
      enqueueObjectCost: async (shape, chars, next) => void objectCosts.push(next.length === 0 ? `${shape}:${chars}` : `${shape}:${chars}>${next.join(",")}`),
      // plan 3, Task 1: the deps' Confluence (a FakeConfluence, not connected unless a test says so) with the space DGR = 98306
      confluence: () => ({
        connected: () => deps.confluence.connected(),
        createPage: (spaceId, title, body) => deps.confluence.createPage(spaceId, title, body),
        updatePage: (pageId, title, body, message) => deps.confluence.updatePage(pageId, title, body, message),
        findPageByTitle: (spaceId, title) => deps.confluence.findPageByTitle(spaceId, title),
        spaceAsApp: async (space) => {
          spaceReads.push(space);
          return space === null || space === "DGR" || space === "98306" ? { id: "98306", key: "DGR", name: "Drift Gate records" } : null;
        },
      }),
      installation: () => ({ contexts: [{ resourceOwner: "jira", cloudId: "c1", toString: () => "ari:cloud:jira::site/c1" }] }),
      enqueueContextsProbe: async () => void contextProbes.push(contextProbes.length + 1),
      actor: async (context: DiagContext) => ({ accountId: String(context.accountId ?? ""), canEdit: true, canTransition: true }),
      gateway: (variant) => ({
        attachText: async (issueId, filename, text) => {
          uploads.push({ variant, issueId, filename, text });
          return String(30000 + uploads.length);
        },
        readMirror: async (issueId) => ({ status: "none", reason: "no_run", issueId }),
        writeMirrorValue: async (issueId, value) => void forged.push({ issueId, value }),
      }),
      deps: () => deps,
      contractStore: () => new MemoryStore(),
      enqueueCost: async (runId, shape) => void costs.push(`${runId}:${shape}`),
      deleteByPrefix: async (prefix) => {
        deleted.push(prefix);
        return { runs: 0 };
      },
      sql: { select: async () => [], update: async () => 1 },
      listMigrations: async () => [],
      projectAdminRead: async () => ({ administerProjects: true, administerJira: true, answer: "ADMINISTER_PROJECTS=true ADMINISTER=true", error: null }),
      projectAdmin: async () => true,
      probe: () => {
        throw new Error("the probe is tested in readProbe.test.ts");
      },
      variables: () => ({ DRIFT_GATE_DEV_CHECKS: "on" }),
      ...over,
    };
  }

  test("every check refuses outside the development environment, and without DRIFT_GATE_DEV_CHECKS=on (M14); nothing is read or written", async () => {
    const deps = makeDeps();
    const e = env(deps);
    const off = { ok: false, error: "diag is available in the development environment only, with DRIFT_GATE_DEV_CHECKS=on" };
    const checks = [
      "storeContract", "queue", "run", "cost", "sizeProbe", "readProbe", "varcharProbe", "migrations", "cleanup", "actor", "mirror", "attach", "forgeMirror", "projectAdmin",
      "contexts", "confluenceProbe", "pageRenderProbe", "objectCost", "objectCostSweep", "recordChain",
    ];
    for (const environmentType of ["PRODUCTION", "STAGING", "development", undefined]) {
      for (const check of checks) expect(await runDiag({ check, shape: "demo", runId: "r" }, { ...DEV, environmentType }, e)).toEqual(off);
    }
    // DEVELOPMENT alone is not enough: the variable must be exactly "on"
    for (const variables of [{}, { DRIFT_GATE_DEV_CHECKS: "true" }, { DRIFT_GATE_DEV_CHECKS: "ON" }, { DRIFT_GATE_DEV_CHECKS: "" }]) {
      for (const check of checks) expect(await runDiag({ check, shape: "demo", runId: "r" }, DEV, env(deps, { variables: () => variables }))).toEqual(off);
    }
    expect(await runDiag({ check: "queue" }, undefined, e)).toMatchObject({ ok: false });
    expect(deps.queue.runs).toEqual([]);
    expect(e.deleted).toEqual([]);
    expect(e.costs).toEqual([]);
    expect(e.uploads).toEqual([]);
    expect(e.spaceReads).toEqual([]);
    expect(e.contextProbes).toEqual([]);
    expect(e.objectCosts).toEqual([]);
    expect(deps.confluence.created).toEqual([]);
  });

  test("recordChain reads the record versions of the work item's latest run, or of runId, and verifies them (plan 3, Task 7)", async () => {
    const deps = makeDeps();
    const e = env(deps);
    expect(await runDiag({ check: "recordChain" }, DEV, e)).toEqual({ ok: true, found: false });
    const run: Run = {
      id: "r7", issueId: "10001", issueKey: "CCR-1", projectId: "10000", status: "done", isDemo: false, demoStep: null, startedBy: "a",
      startedAt: "2026-12-01T10:00:00.000Z", claimedAt: null, finishedAt: "2026-12-01T10:01:00.000Z", config: defaultWaveConfig(),
      oldAttachmentId: null, newAttachmentId: null, oldName: "o.zip", newName: "n.zip", sha256Old: "a", sha256New: "b", identicalInputs: false,
      catalogVersion: "c", engineVersion: "e", waveVerdict: "review", auditHeader: null, objectsTotal: 0, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "",
      recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "",
    };
    await deps.store.createRun(run);
    expect(await runDiag({ check: "recordChain" }, DEV, e)).toEqual({ ok: true, found: true, runId: "r7", chain: { ok: true }, versions: [], latestMatchesCurrentDecisions: null });
    const v1 = nextRecordVersion("r7", [], [], "2026-12-01T10:02:00.000Z");
    await deps.store.appendRecordVersion(v1);
    expect(await runDiag({ check: "recordChain" }, DEV, e)).toMatchObject({ chain: { ok: true }, versions: [v1], latestMatchesCurrentDecisions: true });
    await deps.store.appendDecision({
      id: "d1", runId: "r7", objType: "CLAS", objName: "ZCL_A", decision: "approved", accountId: "a", decidedAt: "2026-12-01T10:03:00.000Z", comment: "", selfApproval: false, carriedFrom: null,
    });
    await deps.store.appendRecordVersion({ ...v1, version: 3, prevDigest: v1.digest });
    expect(await runDiag({ check: "recordChain", runId: "r7" }, DEV, e)).toMatchObject({ chain: { ok: false, brokenAt: 3 }, latestMatchesCurrentDecisions: false });
    expect(await runDiag({ check: "recordChain", runId: "x".repeat(65) }, DEV, e)).toEqual({ ok: false, error: "runId must be a run id" });
  });

  test("objectCost enqueues one event per shape of the single-object check at MAX_SOURCE_CHARS, or the one shape and size asked for (plan 3, Task 6; ruling F17)", async () => {
    const e = env(makeDeps());
    const ids = OBJECT_COST_SHAPES.map((x) => x.id);
    expect(ids).toEqual(["execsql", "renamed", "longkeys", "suppress", "statement", "forms"]);
    expect(await runDiag({ check: "objectCost" }, DEV, e)).toMatchObject({ ok: true, enqueued: ids, chars: MAX_SOURCE_CHARS });
    expect(e.objectCosts).toEqual(ids.map((id) => `${id}:${MAX_SOURCE_CHARS}`));
    expect(await runDiag({ check: "objectCost", shape: "renamed", chars: 20_000 }, DEV, e)).toMatchObject({ ok: true, enqueued: ["renamed"], chars: 20_000 });
    expect(e.objectCosts.at(-1)).toBe("renamed:20000");
    const before = e.objectCosts.length;
    for (const chars of [999, MAX_SOURCE_CHARS + 1, 1.5, "5000", null]) {
      expect(await runDiag({ check: "objectCost", chars }, DEV, e), String(chars)).toEqual({ ok: false, error: `chars must be a whole number from 1000 to ${MAX_SOURCE_CHARS}` });
    }
    for (const shape of ["nope", "", 7, null]) expect(await runDiag({ check: "objectCost", shape }, DEV, e)).toMatchObject({ ok: false });
    expect(e.objectCosts).toHaveLength(before);
  });

  test("objectCostSweep starts one chain per slow shape at the first size, the rest as its next sizes (phase 2a)", async () => {
    const e = env(makeDeps());
    const chain = SWEEP_SIZES.slice(1).join(",");
    expect(await runDiag({ check: "objectCostSweep" }, DEV, e)).toMatchObject({ ok: true, shapes: ["execsql", "renamed"], sizes: SWEEP_SIZES });
    expect(e.objectCosts).toEqual([`execsql:${SWEEP_SIZES[0]}>${chain}`, `renamed:${SWEEP_SIZES[0]}>${chain}`]);
    expect(await runDiag({ check: "objectCostSweep", sizes: [25_000, 50_000, 100_000] }, DEV, e)).toMatchObject({ ok: true, sizes: [25_000, 50_000, 100_000] });
    expect(e.objectCosts.slice(-2)).toEqual(["execsql:25000>50000,100000", "renamed:25000>50000,100000"]);
    expect(await runDiag({ check: "objectCostSweep", sizes: [30_000] }, DEV, e)).toMatchObject({ ok: true });
    expect(e.objectCosts.slice(-2)).toEqual(["execsql:30000", "renamed:30000"]);
    const before = e.objectCosts.length;
    for (const sizes of [[], [50_000, 25_000], [500], "25000", 25_000]) {
      expect(await runDiag({ check: "objectCostSweep", sizes }, DEV, e), JSON.stringify(sizes)).toMatchObject({ ok: false });
    }
    expect(e.objectCosts).toHaveLength(before);
  });

  test("an object cost event's body names the kind, the shape, the size and the sizes after it (plan 3, Task 6)", async () => {
    const pushed: unknown[] = [];
    await enqueueObjectCost("execsql", 5_000, [], { push: async (x) => void pushed.push(x) });
    await enqueueObjectCost("renamed", 5_000, [6_000, 7_000], { push: async (x) => void pushed.push(x) });
    expect(pushed).toEqual([
      { body: { kind: "objectCost", shape: "execsql", chars: 5_000, next: [] } },
      { body: { kind: "objectCost", shape: "renamed", chars: 5_000, next: [6_000, 7_000] } },
    ]);
    expect(DEV_QUEUE).toBe("drift-gate-dev-checks");
  });

  test("projectAdmin answers what the settings page's admin check sees for this context, reading only (plan 2, Task 13)", async () => {
    const seen: string[] = [];
    const e = env(makeDeps(), {
      projectAdminRead: async (projectId) => ((seen.push(projectId)), { administerProjects: false, administerJira: true, answer: "ADMINISTER_PROJECTS=false ADMINISTER=true", error: null }),
      projectAdmin: async () => false,
    });
    expect(await runDiag({ check: "projectAdmin" }, { ...DEV, accountType: "licensed" }, e)).toEqual({
      ok: true, accountType: "licensed", extensionType: null, projectId: "10000",
      read: { administerProjects: false, administerJira: true, answer: "ADMINISTER_PROJECTS=false ADMINISTER=true", error: null }, projectAdmin: false,
    });
    expect(await runDiag({ check: "projectAdmin" }, DEV, e)).toMatchObject({ ok: true, accountType: "(missing)" });
    expect(seen).toEqual(["10000", "10000"]);
    expect(await runDiag({ check: "projectAdmin" }, { ...DEV, extension: {} }, e)).toEqual({ ok: false, error: "the context names no project" });
  });

  test("cleanup deletes the rows of the contract, the cost runs and the read-back probe", async () => {
    const e = env(makeDeps());
    expect(await runDiag({ check: "cleanup" }, DEV, e)).toEqual({ ok: true, contract: { runs: 0 }, cost: { runs: 0 }, probe: { runs: 0 } });
    expect(e.deleted).toEqual(["contract-", "cost-", "rprobe-"]);
  });

  test("an unknown check is refused", async () => {
    expect(await runDiag({ check: "drop" }, DEV, env(makeDeps()))).toEqual({ ok: false, error: 'unknown check "drop"' });
    expect(await runDiag(null, DEV, env(makeDeps()))).toEqual({ ok: false, error: "unknown check null" });
  });

  test("storeContract runs the contract against the store, then deletes the contract's rows", async () => {
    const e = env(makeDeps());
    const r = (await runDiag({ check: "storeContract" }, DEV, e)) as { ok: boolean; checks: number; failed: unknown[] };
    expect(r.ok).toBe(true);
    expect(r.checks).toBeGreaterThanOrEqual(24);
    expect(r.failed).toEqual([]);
    expect(e.deleted).toEqual(["contract-"]);
  });

  test("queue starts a demo run for the current work item, enqueues its job; run reads it back after the consumer ran it", async () => {
    const deps = makeDeps();
    const e = env(deps);
    const started = (await runDiag({ check: "queue" }, DEV, e)) as { ok: boolean; runId: string; step: number };
    expect(started).toMatchObject({ ok: true, step: 1 });
    expect(deps.queue.runs).toEqual([started.runId]);
    expect(await deps.store.getRun(started.runId)).toMatchObject({ issueId: "10001", issueKey: "CCR-1", projectId: "10000", isDemo: true, demoStep: 1, startedBy: "acct-dev" });
    expect(await runDiag({ check: "queue" }, DEV, e)).toMatchObject({ ok: false, reason: "run_in_progress" });
    await makeRunJob(() => deps)({ body: { kind: "run", runId: started.runId }, queueName: "q", jobId: "j", eventId: "e" });
    expect(await runDiag({ check: "run", runId: started.runId }, DEV, e)).toMatchObject({
      ok: true, found: true, status: "done", waveVerdict: "fail", objects: 11, verdicts: { fail: 6, review: 3, pass: 2 }, runSeconds: 0,
    });
    expect(await runDiag({ check: "run", runId: "nope" }, DEV, e)).toEqual({ ok: true, found: false, runId: "nope" });
    expect(await runDiag({ check: "run" }, DEV, e)).toMatchObject({ ok: false });
  });

  test("queue needs a work item from the context", async () => {
    expect(await runDiag({ check: "queue" }, { environmentType: "DEVELOPMENT" }, env(makeDeps()))).toMatchObject({ ok: false });
  });

  // Task 9: the development shortcut (an actor with both permissions) is gone; queue asks actorFor.
  test("queue is refused for a user without the permissions, like the startDemo resolver, and queues nothing", async () => {
    const deps = makeDeps();
    const e = env(deps, { actor: async () => ({ accountId: "acct-dev", canEdit: false, canTransition: false }) });
    expect(await runDiag({ check: "queue" }, DEV, e)).toEqual({ ok: false, reason: "not_permitted", step: 1 });
    expect(deps.queue.runs).toEqual([]);
  });

  test("actor answers the context's account type and the actor", async () => {
    const r = await runDiag({ check: "actor" }, { ...DEV, accountType: "licensed" }, env(makeDeps()));
    expect(r).toEqual({ ok: true, accountType: "licensed", actor: { accountId: "acct-dev", canEdit: true, canTransition: true } });
    expect(await runDiag({ check: "actor" }, DEV, env(makeDeps()))).toMatchObject({ ok: true, accountType: null });
  });

  test("mirror reads the issue property of the context's work item next to the store's gate", async () => {
    const deps = makeDeps();
    const r = await runDiag({ check: "mirror" }, DEV, env(deps));
    expect(r).toEqual({
      ok: true, issueKey: "CCR-1", property: "aiGate", mirror: { status: "none", reason: "no_run", issueId: "10001" },
      store: { status: "none", reason: "no_run", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 },
    });
    expect(await runDiag({ check: "mirror" }, { environmentType: "DEVELOPMENT" }, env(deps))).toMatchObject({ ok: false });
  });

  test("forgeMirror writes {status: cleared} to the work item's aiGate property, and the validator's decision does not follow it (plan 2, Task 11)", async () => {
    const deps = makeDeps();
    const e = env(deps);
    const r = await runDiag({ check: "forgeMirror" }, DEV, e);
    expect(e.forged).toEqual([{ issueId: "10001", value: { status: "cleared" } }]);
    expect(r).toMatchObject({
      ok: true, issueKey: "CCR-1", property: "aiGate", written: { status: "cleared" },
      store: { status: "none", reason: "no_run" }, validator: { result: false, reason: "no_run" },
    });
    expect(await runDiag({ check: "forgeMirror" }, { environmentType: "DEVELOPMENT" }, e)).toMatchObject({ ok: false });
    expect(e.forged).toHaveLength(1);
    const viewer = env(deps, { actor: async () => ({ accountId: "acct-dev", canEdit: false, canTransition: true }) });
    expect(await runDiag({ check: "forgeMirror" }, DEV, viewer)).toEqual({ ok: false, reason: "not_permitted" });
    expect(viewer.forged).toEqual([]);
  });

  test("attach uploads the fixed text to the context's work item in the variant asked for, and refuses any other variant", async () => {
    const e = env(makeDeps());
    expect(await runDiag({ check: "attach", variant: "buffer" }, DEV, e)).toEqual({
      ok: true, issueKey: "CCR-1", variant: "buffer", filename: "drift-gate-diag-buffer.md", attachmentId: "30001",
      bytes: new TextEncoder().encode(DIAG_ATTACH_TEXT).length,
    });
    expect(await runDiag({ check: "attach", variant: "formdata" }, DEV, e)).toMatchObject({ ok: true, variant: "formdata", attachmentId: "30002" });
    for (const variant of [undefined, "FormData", "multipart", 1]) {
      expect(await runDiag({ check: "attach", variant }, DEV, e)).toEqual({ ok: false, error: 'variant must be "buffer" or "formdata"' });
    }
    expect(await runDiag({ check: "attach", variant: "buffer" }, { environmentType: "DEVELOPMENT" }, e)).toMatchObject({ ok: false });
    expect(e.uploads.map((u) => [u.variant, u.issueId, u.filename, u.text])).toEqual([
      ["buffer", "10001", "drift-gate-diag-buffer.md", DIAG_ATTACH_TEXT],
      ["formdata", "10001", "drift-gate-diag-formdata.md", DIAG_ATTACH_TEXT],
    ]);
    // the text is small and holds characters outside ASCII, so that the site shows UTF-8 arriving
    expect(DIAG_ATTACH_TEXT.length).toBeLessThan(400);
    expect(/[^\x00-\x7f]/.test(DIAG_ATTACH_TEXT)).toBe(true);
  });

  // The Task 9 review: mirror and attach act as the app, so they need the actor's canEdit, as queue does.
  test("mirror and attach are refused as not_permitted for a user who may not edit, and nothing is read or uploaded", async () => {
    const mirrorReads: string[] = [];
    const deps = makeDeps();
    const base = env(deps);
    const gateway = (variant: UploadVariant) => ({
      ...base.gateway(variant),
      readMirror: async (issueId: string) => void mirrorReads.push(issueId),
    });
    const viewer = env(deps, { actor: async () => ({ accountId: "acct-dev", canEdit: false, canTransition: true }), gateway });
    expect(await runDiag({ check: "mirror" }, DEV, viewer)).toEqual({ ok: false, reason: "not_permitted" });
    for (const variant of ["buffer", "formdata"]) {
      expect(await runDiag({ check: "attach", variant }, DEV, viewer)).toEqual({ ok: false, reason: "not_permitted" });
    }
    expect(viewer.uploads).toEqual([]);
    expect(mirrorReads).toEqual([]);
    // canEdit is the gate: an editor without the transition permission may still use both
    const editor = env(deps, { actor: async () => ({ accountId: "acct-dev", canEdit: true, canTransition: false }) });
    expect(await runDiag({ check: "mirror" }, DEV, editor)).toMatchObject({ ok: true });
    expect(await runDiag({ check: "attach", variant: "buffer" }, DEV, editor)).toMatchObject({ ok: true, attachmentId: "30001" });
  });

  test("an upload that fails answers its error", async () => {
    const e = env(makeDeps(), {
      gateway: () => ({
        attachText: async () => {
          throw new Error("Jira upload to 10001: HTTP 415 Unsupported Media Type");
        },
        readMirror: async () => null,
        writeMirrorValue: async () => undefined,
      }),
    });
    expect(await runDiag({ check: "attach", variant: "formdata" }, DEV, e)).toEqual({ ok: false, error: "Error: Jira upload to 10001: HTTP 415 Unsupported Media Type" });
  });

  test("cost creates a queued cost run on its own work item and enqueues the shape; an unknown shape is refused", async () => {
    const deps = makeDeps();
    const e = env(deps);
    const r = (await runDiag({ check: "cost", shape: "wave400" }, DEV, e)) as { ok: boolean; runId: string };
    expect(r.ok).toBe(true);
    expect(r.runId).toMatch(/^cost-[0-9a-f]{16}$/);
    expect(e.costs).toEqual([`${r.runId}:wave400`]);
    expect(await deps.store.getRun(r.runId)).toMatchObject({ status: "queued", issueId: r.runId, isDemo: true, demoStep: 1 });
    expect(await runDiag({ check: "cost", shape: "huge" }, DEV, e)).toMatchObject({ ok: false });
    expect(e.costs).toHaveLength(1);
  });

  test("a check that throws answers its error instead of failing the invocation", async () => {
    const e = env(makeDeps(), { listMigrations: async () => { throw new Error("DDL limit"); } });
    expect(await runDiag({ check: "migrations" }, DEV, e)).toEqual({ ok: false, error: "Error: DDL limit" });
  });

  // plan 3, Task 1 (brief Step 5, ruling F24 item 2): the installation's contexts as the function sees
  // them, as the resolver's own context carries them, and (through a logged consumer job) as a queue
  // consumer sees them; reads only.
  test("contexts answers the installation as getAppContext and the resolver context give it, and enqueues the consumer's probe", async () => {
    const e = env(makeDeps());
    const context = { ...DEV, installation: { contexts: [{ cloudId: "c1", toString: () => "ari:cloud:confluence::site/c1" }] } };
    const r = (await runDiag({ check: "contexts" }, context, e)) as Record<string, unknown>;
    expect(r).toMatchObject({
      ok: true, connected: false,
      appContext: { present: true, confluence: false, contexts: [{ resourceOwner: "jira", string: "ari:cloud:jira::site/c1", cloudId: "c1" }] },
      requestContext: { present: true, confluence: true, contexts: [{ resourceOwner: null, string: "ari:cloud:confluence::site/c1" }] },
      consumer: "enqueued: the consumer logs the line contexts_probe (npx forge logs -e development)",
    });
    expect(r.contextKeys).toEqual(["environmentType", "accountId", "extension", "installation"]);
    expect(e.contextProbes).toEqual([1]);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  test("contexts reports an unreadable installation and a refused enqueue instead of failing", async () => {
    const e = env(makeDeps(), {
      installation: () => { throw new Error("Forge runtime not found."); },
      enqueueContextsProbe: async () => { throw new Error("queue full"); },
    });
    expect(await runDiag({ check: "contexts" }, DEV, e)).toMatchObject({
      ok: true, appContext: { error: "Error: Forge runtime not found." }, requestContext: { present: false, contexts: [] }, consumer: "not enqueued: Error: queue full",
    });
  });

  // plan 3, Task 1 (ruling F11): may the app write pages? As the app, in the space the payload names,
  // one page is created and updated once; nothing else is written, nothing deleted.
  test("confluenceProbe with a space reads it as the app, creates one page in it and updates that page once", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    const e = env(deps);
    const r = await runDiag({ check: "confluenceProbe", space: " DGR " }, DEV, e);
    expect(r).toEqual({
      ok: true, connected: true, space: "DGR",
      read: { ok: true, space: { id: "98306", key: "DGR", name: "Drift Gate records" } },
      create: { ok: true, id: "90001", url: "https://example.atlassian.net/wiki/spaces/QA/pages/90001", title: "Drift Gate probe 2026-12-01T10:00:00.000Z" },
      update: { ok: true, id: "90001", url: "https://example.atlassian.net/wiki/spaces/QA/pages/90001" },
    });
    expect(e.spaceReads).toEqual(["DGR"]);
    expect(deps.confluence.created.map((c) => [c.spaceId, c.title])).toEqual([["98306", "Drift Gate probe 2026-12-01T10:00:00.000Z"]]);
    expect(deps.confluence.updated.map((u) => [u.pageId, u.version, u.message])).toEqual([["90001", 2, "Drift Gate development probe: one update"]]);
    expect(deps.confluence.created[0]!.storageBody).toMatch(/^<p>Drift Gate development probe/);
    // nothing else: no attachment, no mirror, no run
    expect(deps.jira.attached).toEqual([]);
    expect(deps.jira.mirrored).toEqual([]);
    expect(await deps.store.latestRunForIssue("10001")).toBeNull();
  });

  test("confluenceProbe without a space only reads, so that it shows what Confluence answers before it is connected", async () => {
    const deps = makeDeps();
    const failing = env(deps, {
      confluence: () => ({
        ...env(deps).confluence(),
        spaceAsApp: async () => {
          throw Object.assign(new Error("Forge platform failed to process runtime HTTP request - 403 - INVALID_PRODUCT"), { name: "PROXY_ERR", status: 403, errorCode: "INVALID_PRODUCT" });
        },
      }),
    });
    expect(await runDiag({ check: "confluenceProbe" }, DEV, failing)).toEqual({
      ok: true, connected: false, space: null,
      read: { ok: false, error: { name: "PROXY_ERR", message: "Forge platform failed to process runtime HTTP request - 403 - INVALID_PRODUCT", status: 403, errorCode: "INVALID_PRODUCT" } },
      create: "skipped: no space given", update: "skipped: no page created",
    });
    const reading = env(deps);
    expect(await runDiag({ check: "confluenceProbe", space: "" }, DEV, reading)).toMatchObject({ read: { ok: true }, create: "skipped: no space given" });
    expect(reading.spaceReads).toEqual([null]);
    expect(deps.confluence.created).toEqual([]);
  });

  test("confluenceProbe reports the not-connected code of a failed step", async () => {
    const deps = makeDeps();
    const e = env(deps, {
      confluence: () => ({
        ...env(deps).confluence(),
        spaceAsApp: async () => {
          throw Object.assign(new Error("Confluence is not connected to this installation: HTTP 403"), { status: 403, code: "confluence_not_connected" });
        },
      }),
    });
    expect(await runDiag({ check: "confluenceProbe" }, DEV, e)).toMatchObject({
      read: { ok: false, error: { name: "Error", status: 403, code: "confluence_not_connected" } },
    });
  });

  test("confluenceProbe stops at the first step Confluence refuses, and writes nothing for a space it cannot find", async () => {
    const unknown = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    expect(await runDiag({ check: "confluenceProbe", space: "NOPE" }, DEV, env(unknown))).toMatchObject({
      read: { ok: true, space: null }, create: "skipped: the space was not found", update: "skipped: no page created",
    });
    const refused = makeDeps({ confluence: fakeConfluence({ connected: true, failCreate: true }) });
    expect(await runDiag({ check: "confluenceProbe", space: "98306" }, DEV, env(refused))).toMatchObject({
      read: { ok: true }, create: { ok: false, error: { name: "Error", message: "fakeConfluence: the space 98306 refused the page" } }, update: "skipped: no page created",
    });
    const noUpdate = makeDeps({ confluence: fakeConfluence({ connected: true, failUpdate: true }) });
    expect(await runDiag({ check: "confluenceProbe", space: "DGR" }, DEV, env(noUpdate))).toMatchObject({ create: { ok: true }, update: { ok: false } });
    expect(noUpdate.confluence.created).toHaveLength(1);
    for (const d of [unknown, refused]) expect(d.confluence.created).toEqual([]);
  });

  test("confluenceProbe needs a user who may edit the work item (it writes as the app) and a plain space id or key", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    const viewer = env(deps, { actor: async () => ({ accountId: "acct-dev", canEdit: false, canTransition: true }) });
    expect(await runDiag({ check: "confluenceProbe", space: "DGR" }, DEV, viewer)).toEqual({ ok: false, reason: "not_permitted" });
    expect(viewer.spaceReads).toEqual([]);
    const e = env(deps);
    for (const space of ["a/b", "x".repeat(256), 7, "DG R"]) {
      expect(await runDiag({ check: "confluenceProbe", space }, DEV, e)).toEqual({ ok: false, error: "space must be a Confluence space id or key" });
    }
    expect(e.spaceReads).toEqual([]);
    expect(deps.confluence.created).toEqual([]);
  });
});

describe("diag pageRenderProbe (plan 3, Task 3: the record page on the site)", () => {
  /** The diag environment of the describe above, rebuilt here: the deps' Confluence with the space DGR = 98306, an actor who may edit. */
  function probeEnv(deps: TestDeps, canEdit = true): DiagEnv {
    return {
      confluence: (): DiagConfluence => ({
        connected: () => deps.confluence.connected(),
        createPage: (spaceId, title, body) => deps.confluence.createPage(spaceId, title, body),
        updatePage: (pageId, title, body, message) => deps.confluence.updatePage(pageId, title, body, message),
        findPageByTitle: (spaceId, title) => deps.confluence.findPageByTitle(spaceId, title),
        spaceAsApp: async (space) => (space === "DGR" || space === "98306" ? { id: "98306", key: "DGR", name: "Drift Gate records" } : null),
      }),
      actor: async (context: DiagContext) => ({ accountId: String(context.accountId ?? ""), canEdit, canTransition: true }),
      deps: () => deps,
      variables: () => ({ DRIFT_GATE_DEV_CHECKS: "on" }),
    } as unknown as DiagEnv;
  }

  test("writes one page built by buildRecordPage from the synthetic fixture into the given space, as the app; the same variant again updates it", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    const first = await runDiag({ check: "pageRenderProbe", space: "DGR", language: "abap" }, DEV, probeEnv(deps));
    expect(first).toMatchObject({
      ok: true, action: "created", space: { id: "98306", key: "DGR" }, style: { codeLanguage: "abap", person: "mention" }, level: "full",
      page: { id: "90001", url: "https://example.atlassian.net/wiki/spaces/QA/pages/90001" },
    });
    const page = deps.confluence.created[0]!;
    expect(page.spaceId).toBe("98306");
    expect((first as { title: string }).title).toBe(page.title);
    expect(page.title).toMatch(/^Drift Gate record \u2014 CCR-1 \u2014 Render probe abap mention: <&> "q" \u00fc\u00df \u2014 /);
    const body = page.storageBody;
    // the fixture: an excerpt holding the CDATA end marker, a bidi control (shown as its marker), umlauts and quotes
    expect(body).toContain("]]]]><![CDATA[>");
    expect(body).toContain("<U+202E>");
    expect(body).toContain("Gr\u00fc\u00dfe");
    expect(body).toContain("&quot;");
    // every lozenge: the gate BLOCKED, the verdicts FAIL, REVIEW and PASS, the decisions APPROVED and REJECTED
    for (const [colour, title] of [["Red", "BLOCKED"], ["Red", "FAIL"], ["Yellow", "REVIEW"], ["Green", "PASS"], ["Green", "APPROVED"], ["Red", "REJECTED"]]) {
      expect(body, title).toContain(`<ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${title}</ac:parameter>`);
    }
    // a decision with a mention of the person who ran the probe; the code blocks with the probe's language
    expect(body).toContain('<ac:link><ri:user ri:account-id="acct-dev"/></ac:link>');
    expect(body).toContain('<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">abap</ac:parameter><ac:plain-text-body>');
    expect((first as { requestBytes: number }).requestBytes).toBeGreaterThan(body.length);
    const again = await runDiag({ check: "pageRenderProbe", space: "98306", language: "abap" }, DEV, probeEnv(deps));
    expect(again).toMatchObject({ ok: true, action: "updated", page: { id: "90001" } });
    expect(deps.confluence.created).toHaveLength(1);
    expect(deps.confluence.updated.map((u) => [u.pageId, u.version, u.title])).toEqual([["90001", 2, page.title]]);
    // nothing else: no attachment, no link, no run
    expect([deps.jira.attached, deps.jira.linked, deps.jira.mirrored]).toEqual([[], [], []]);
    expect(await deps.store.latestRunForIssue("10001")).toBeNull();
  });

  test("the variants: code language text or none, the person as a profile macro or as the account id; each its own page", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    const e = probeEnv(deps);
    await runDiag({ check: "pageRenderProbe", space: "DGR", language: "text" }, DEV, e);
    await runDiag({ check: "pageRenderProbe", space: "DGR", language: "none" }, DEV, e);
    await runDiag({ check: "pageRenderProbe", space: "DGR", language: "none", person: "profile" }, DEV, e);
    await runDiag({ check: "pageRenderProbe", space: "DGR", person: "text" }, DEV, e);
    const [text, none, profile, plain] = deps.confluence.created.map((c) => c.storageBody);
    expect(new Set(deps.confluence.created.map((c) => c.title)).size).toBe(4);
    expect(text).toContain('<ac:parameter ac:name="language">text</ac:parameter>');
    expect(none).not.toContain('ac:name="language"');
    expect(profile).toContain('<ac:structured-macro ac:name="profile"><ac:parameter ac:name="user"><ri:user ri:account-id="acct-dev"/></ac:parameter></ac:structured-macro>');
    expect(plain).not.toContain("ri:user");
    expect(plain).not.toContain('ac:name="language"');
  });

  test("the size probe writes one full page of about the requested request bytes, without the budget's fallback", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    const r = (await runDiag({ check: "pageRenderProbe", space: "DGR", targetBytes: 600_000 }, DEV, probeEnv(deps))) as { requestBytes: number; level: string; title: string };
    expect(r).toMatchObject({ ok: true, action: "created", level: "full", targetBytes: 600_000 });
    expect(Math.abs(r.requestBytes - 600_000)).toBeLessThan(2_000);
    expect(r.title).toContain("Size probe 600000");
    // over the record job's budget too: the probe writes it in full, so that the site shows Confluence's own limit
    const big = (await runDiag({ check: "pageRenderProbe", space: "DGR", targetBytes: 4_900_000 }, DEV, probeEnv(deps))) as { requestBytes: number; level: string };
    expect(big.level).toBe("full");
    expect(big.requestBytes).toBeGreaterThan(MAX_PAGE_REQUEST_BYTES);
  });

  test("refused: no space or a space that is not found, a language, person or size outside the list, and a user who may not edit", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    const e = probeEnv(deps);
    const bad = [
      [{}, "space must be a Confluence space id or key"], [{ space: "a/b" }, "space must be a Confluence space id or key"],
      [{ space: "DGR", language: "java" }, "language must be abap, text or none"], [{ space: "DGR", person: "name" }, "person must be mention, profile or text"],
      [{ space: "DGR", targetBytes: 99_999 }, "targetBytes must be a whole number from 100000 to 6000000"],
      [{ space: "DGR", targetBytes: 6_000_001 }, "targetBytes must be a whole number from 100000 to 6000000"],
      [{ space: "DGR", targetBytes: "1e6" }, "targetBytes must be a whole number from 100000 to 6000000"],
    ] as const;
    for (const [payload, error] of bad) expect(await runDiag({ check: "pageRenderProbe", ...payload }, DEV, e), JSON.stringify(payload)).toEqual({ ok: false, error });
    expect(await runDiag({ check: "pageRenderProbe", space: "NOPE" }, DEV, e)).toEqual({ ok: false, error: "the space NOPE was not found" });
    expect(await runDiag({ check: "pageRenderProbe", space: "DGR" }, DEV, probeEnv(deps, false))).toEqual({ ok: false, reason: "not_permitted" });
    expect(deps.confluence.created).toEqual([]);
  });

  test("a write that Confluence refuses is reported with its status", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }) });
    deps.confluence.createPage = async () => {
      throw Object.assign(new Error("Confluence page in space 98306: HTTP 413 too large"), { status: 413 });
    };
    expect(await runDiag({ check: "pageRenderProbe", space: "DGR", targetBytes: 5_500_000 }, DEV, probeEnv(deps))).toMatchObject({
      ok: false, action: "create", error: { status: 413, message: "Confluence page in space 98306: HTTP 413 too large" },
    });
  });
});

describe("the cost job (ruling F12)", () => {
  const devEnv = (deleted: string[] = []): CostEnv => ({ environmentType: () => "DEVELOPMENT", deleteResults: async (runId) => void deleted.push(runId) });

  test("the demo shape runs the full executeRun and its rows are deleted afterwards", async () => {
    const deps = makeDeps();
    await deps.store.createRun(queuedRun(deps));
    const deleted: string[] = [];
    await runCostJob(deps, "cost-0001", "demo", devEnv(deleted));
    expect(await deps.store.getRun("cost-0001")).toMatchObject({ status: "done", waveVerdict: "fail" });
    expect(deleted).toEqual(["cost-0001"]);
  });

  test("outside DEVELOPMENT, for an unknown run or shape, and for a redelivered event nothing is built or audited", async () => {
    const deps = makeDeps();
    await deps.store.createRun(queuedRun(deps));
    await runCostJob(deps, "cost-0001", "demo", { ...devEnv(), environmentType: () => "PRODUCTION" });
    await runCostJob(deps, "cost-0001", "nope", devEnv());
    await runCostJob(deps, "cost-9999", "demo", devEnv());
    expect(await deps.store.getRun("cost-0001")).toMatchObject({ status: "queued" });
    await deps.store.claimRun("cost-0001", deps.clock.now());
    const lines: string[] = [];
    const original = console.log;
    console.log = (line: unknown) => void lines.push(String(line));
    try {
      await runCostJob(deps, "cost-0001", "small2000", devEnv());
    } finally {
      console.log = original;
    }
    expect(await deps.store.getRun("cost-0001")).toMatchObject({ status: "running" });
    expect(await deps.store.listObjectRows("cost-0001")).toEqual([]);
    expect(lines.map((l) => (JSON.parse(l) as { event: string }).event)).toEqual(["cost_redelivered"]);
  });

  test("a run whose id is not a cost run's is refused: nothing is built, audited or deleted", async () => {
    const deps = makeDeps();
    await deps.store.createRun(queuedRun(deps, { id: "r-real", issueId: "10001" }));
    const deleted: string[] = [];
    const lines: string[] = [];
    const original = console.log;
    console.log = (line: unknown) => void lines.push(String(line));
    try {
      await runCostJob(deps, "r-real", "demo", devEnv(deleted));
    } finally {
      console.log = original;
    }
    expect(await deps.store.getRun("r-real")).toMatchObject({ status: "queued", claimedAt: null });
    expect(await deps.store.listObjectRows("r-real")).toEqual([]);
    expect(deleted).toEqual([]);
    expect(lines.map((l) => JSON.parse(l) as { event: string; reason: string })).toEqual([
      { event: "cost_refused", runId: "r-real", shape: "demo", reason: "not a cost run (its id does not start with cost-)" },
    ]);
  });

  test("the timed store counts the calls and their time and changes no answer", async () => {
    const acc = { ms: 0, calls: 0 };
    const s = timedStore(new MemoryStore(), acc);
    expect(await s.ready()).toBe(true);
    expect(await s.getRun("x")).toBeNull();
    expect(acc.calls).toBe(2);
    expect(acc.ms).toBeGreaterThanOrEqual(0);
  });

  test("the shape ids are unique and every shape builds archives the engine accepts (the small ones audited here)", () => {
    expect(new Set(COST_SHAPE_IDS).size).toBe(COST_SHAPE_IDS.length);
    expect(COST_SHAPE_IDS[0]).toBe("demo");
    expect(costShape("demo")).toBeNull();
    for (const id of ["wave400", "renamed500", "findings30k", "longkeys200", "backslash200k"]) {
      const input = COST_SHAPES.find((s) => s.id === id)!.build();
      validateArchive(input.old, "old");
      validateArchive(input.new, "new");
      if (id === "backslash200k") {
        const o = runAudit(input.old, input.new, defaultWaveConfig()).objects[0]!;
        expect(o.findings.map((f) => f.rule_id)).toEqual(["DR-DB-002"]);
        expect(jsonBytes(o)).toBeLessThan(MAX_OBJECT_BYTES);
        expect(requestBytes(o)).toBeGreaterThan(1024 * 1024);
        expect(fitForStorage(o)).toMatchObject({ truncated: true, fits: true });
      }
      if (id === "wave400") {
        const audit = runAudit(input.old, input.new, defaultWaveConfig());
        expect(audit.wave_verdict).toBe("fail");
        expect(audit.objects).toHaveLength(400);
      }
    }
  }, 60_000);

  // the final fix wave made waveProgram take its edits: the wave shapes keep their bytes (and so the cost table its inputs)
  test("the wave shapes build the same bytes as before the mixed shapes were added", () => {
    const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
    const wave400 = costShape("wave400")!.build();
    expect([sha(wave400.old), sha(wave400.new)]).toEqual([
      "81b3b3250fa42a8192024bcc44b547bedebea1403d0eca2cf731a9a769aeed9f", "04eb868905d86af6c08e00a4ac5e9c77d27b0e1423957706aac924038a6f3d10",
    ]);
  }, 60_000);

  test("a mixed wave has FAIL, REVIEW and PASS objects in turn, and its comment text changes no verdict", () => {
    for (const noise of [0, 2_000]) {
      const input = mixedWave("t", "zct", 8, noise, "test").build();
      const audit = runAudit(input.old, input.new, defaultWaveConfig());
      expect(audit.objects.map((o) => [o.obj_name, o.verdict, o.change])).toEqual([
        ["ZCT00000", "fail", "changed"], ["ZCT00001", "review", "changed"], ["ZCT00002", "pass", "changed"], ["ZCT00003", "pass", "unchanged"],
        ["ZCT00004", "fail", "changed"], ["ZCT00005", "review", "changed"], ["ZCT00006", "pass", "changed"], ["ZCT00007", "pass", "unchanged"],
      ]);
      expect(audit.objects[1]!.findings.map((f) => f.rule_id)).toEqual(["DR-STR-001"]);
    }
  }, 60_000);

  test("the noise comment is ASCII comment lines of at least the bytes asked for, the same for a seed, different for another", () => {
    const a = noiseComment(7, 1_000);
    expect(a.length).toBeGreaterThanOrEqual(1_000);
    expect(a.length).toBeLessThan(1_000 + 80);
    expect(a.split("\n").filter((l) => l !== "").every((l) => /^\* [A-Za-z0-9+/]{70}$/.test(l))).toBe(true);
    expect(noiseComment(7, 1_000)).toBe(a);
    expect(noiseComment(8, 1_000)).not.toBe(a);
    expect(noiseComment(7, 0)).toBe("");
  });

  test("bulk1000's archives are about 19 MB, below the engine's 20 MiB, with 1,000 programs, and the engine accepts them", () => {
    const input = costShape("bulk1000")!.build();
    for (const [side, zip] of [["old", input.old], ["new", input.new]] as const) {
      expect(zip.length).toBeGreaterThan(18_500_000);
      expect(zip.length).toBeLessThan(DEFAULT_LIMITS.max_zip_bytes);
      expect(sourceBytes(zip)).toBeLessThan(DEFAULT_LIMITS.max_decompressed_bytes);
      validateArchive(zip, side);
    }
  }, 60_000);
});
