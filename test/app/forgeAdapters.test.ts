// The Forge wiring of plan 2, Task 8 without Forge: the job queue's event bodies, the clock and the
// ids, the placeholder Jira gateway and access check, the consumer's dispatch, the dev-only diag
// resolver and the cost job, each against the in-memory store and fakes.
import { describe, expect, test } from "vitest";
import { ForgeJobQueue, type JobBody } from "../../src/app/adapters/jobQueue";
import { consoleLog, randomIds, systemClock } from "../../src/app/adapters/system";
import { SqlStore } from "../../src/app/adapters/sqlStore";
import { makeRunJob } from "../../src/app/forge/consumers";
import { costShape, COST_SHAPE_IDS, COST_SHAPES } from "../../src/app/forge/costShapes";
import { runCostJob, timedStore, type CostEnv } from "../../src/app/forge/costJob";
import { denyAllAccess, makeForgeDeps, notWiredJira } from "../../src/app/forge/deps";
import { runDiag, type DiagEnv } from "../../src/app/forge/diag";
import type { Run } from "../../src/app/domain/types";
import type { Deps } from "../../src/app/ports";
import { makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { fitForStorage, jsonBytes, MAX_OBJECT_BYTES, requestBytes } from "../../src/app/domain/storageFit";
import { defaultWaveConfig, runAudit, validateArchive } from "../../src/engine";

const DEV = { environmentType: "DEVELOPMENT", accountId: "acct-dev", extension: { issue: { id: "10001", key: "CCR-1" }, project: { id: "10000" } } };

function queuedRun(deps: Deps, over: Partial<Run> = {}): Run {
  return {
    id: "cost-0001", issueId: "cost-0001", issueKey: "COST-1", projectId: "cost-project", status: "queued", isDemo: true, demoStep: 1,
    startedBy: "acct-dev", startedAt: deps.clock.now(), claimedAt: null, finishedAt: null, config: defaultWaveConfig(),
    oldAttachmentId: null, newAttachmentId: null, oldName: "o.zip", newName: "n.zip", sha256Old: "", sha256New: "", identicalInputs: false,
    catalogVersion: "c", engineVersion: "e", waveVerdict: null, auditHeader: null, errorCode: null, errorEn: "", errorDe: "",
    recordAttachmentId: null, recordPageId: null, ...over,
  };
}

describe("queue, clock, ids", () => {
  test("the job queue pushes one event whose body carries ids only", async () => {
    const pushed: { body: JobBody }[] = [];
    const q = new ForgeJobQueue({ push: async (e) => void pushed.push(e) });
    await q.enqueueRun("r1");
    await q.enqueueRecord("r1", "de");
    await q.enqueueCost("cost-1", "wave400");
    expect(pushed).toEqual([
      { body: { kind: "run", runId: "r1" } },
      { body: { kind: "record", runId: "r1", lang: "de" } },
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

describe("the placeholders of Task 8", () => {
  test("the Jira gateway reads and uploads nothing yet, and its mirror is a no-op", async () => {
    await expect(notWiredJira.listAttachments("1")).rejects.toThrow(/not wired yet/);
    await expect(notWiredJira.downloadAttachment("1")).rejects.toThrow(/not wired yet/);
    await expect(notWiredJira.attachText("1", "f.md", "x")).rejects.toThrow(/not wired yet/);
    await expect(notWiredJira.mirrorGate("1", { status: "none", reason: "no_run", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 })).resolves.toBeUndefined();
  });

  test("the access check denies every work item (fail closed)", async () => {
    expect(await denyAllAccess.browse("10001")).toBeNull();
    expect(await denyAllAccess.browse("CCR-1")).toBeNull();
  });

  test("makeForgeDeps wires the SQL store, the job queue, the bundled demo and the placeholders", () => {
    const deps = makeForgeDeps();
    expect(deps.store).toBeInstanceOf(SqlStore);
    expect(deps.queue).toBeInstanceOf(ForgeJobQueue);
    expect(deps.jira).toBe(notWiredJira);
    expect(deps.access).toBe(denyAllAccess);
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

  test("a record job, an unknown kind and a body without a run id are dropped without an exception", async () => {
    let made = 0;
    const job = makeRunJob(() => {
      made += 1;
      return makeDeps();
    });
    await job({ body: { kind: "record", runId: "r1", lang: "en" }, queueName: "q", jobId: "j", eventId: "e" });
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

  test("a cost job goes to the cost runner with its shape", async () => {
    const seen: string[] = [];
    const job = makeRunJob(() => makeDeps(), async (_deps, runId, shape) => void seen.push(`${runId}:${shape}`));
    await job({ body: { kind: "cost", runId: "cost-1", shape: "demo" }, queueName: "q", jobId: "j", eventId: "e" });
    expect(seen).toEqual(["cost-1:demo"]);
  });
});

describe("diag (ruling F28)", () => {
  function env(deps: TestDeps, over: Partial<DiagEnv> = {}): DiagEnv & { deleted: string[]; costs: string[] } {
    const deleted: string[] = [];
    const costs: string[] = [];
    return {
      deleted, costs,
      deps: () => deps,
      contractStore: () => new MemoryStore(),
      enqueueCost: async (runId, shape) => void costs.push(`${runId}:${shape}`),
      deleteByPrefix: async (prefix) => {
        deleted.push(prefix);
        return { runs: 0 };
      },
      sql: { select: async () => [], update: async () => 1 },
      listMigrations: async () => [],
      ...over,
    };
  }

  test("every check refuses outside the development environment, and nothing is read or written", async () => {
    const deps = makeDeps();
    const e = env(deps);
    for (const environmentType of ["PRODUCTION", "STAGING", "development", undefined]) {
      for (const check of ["storeContract", "queue", "run", "cost", "sizeProbe", "migrations", "cleanup"]) {
        expect(await runDiag({ check, shape: "demo", runId: "r" }, { ...DEV, environmentType }, e)).toEqual({ ok: false, error: "diag is available in the development environment only" });
      }
    }
    expect(await runDiag({ check: "queue" }, undefined, e)).toMatchObject({ ok: false });
    expect(deps.queue.runs).toEqual([]);
    expect(e.deleted).toEqual([]);
    expect(e.costs).toEqual([]);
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
      ok: true, found: true, status: "done", waveVerdict: "fail", objects: 11, verdicts: { fail: 6, review: 2, pass: 3 }, runSeconds: 0,
    });
    expect(await runDiag({ check: "run", runId: "nope" }, DEV, e)).toEqual({ ok: true, found: false, runId: "nope" });
    expect(await runDiag({ check: "run" }, DEV, e)).toMatchObject({ ok: false });
  });

  test("queue needs a work item and a user from the context", async () => {
    expect(await runDiag({ check: "queue" }, { environmentType: "DEVELOPMENT" }, env(makeDeps()))).toMatchObject({ ok: false });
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
});
