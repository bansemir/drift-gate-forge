// The dev-only cost job of ruling F12 (plan 2, Task 8): `diag({check: "cost", shape})` creates a run
// queued (a demo-type run on a `cost-` work item that does not exist) and enqueues `{kind: "cost"}`
// into the audit consumer, so that the job has the consumer's 900 seconds and its memory. The job
// builds the shape's archives in memory, then runs the very executeRun of an audit on them (the
// archives stand in for the bundled demo), and logs the time and the memory of each phase. Only the
// log carries the figures; the run row keeps its status and times for `diag({check: "run"})`, and
// the run's object rows are deleted afterwards, so that the shapes' objects never appear in an object
// history. A redelivered event finds its run no longer queued and never builds or audits again.
import { getAppContext } from "@forge/api";
import { deleteRunResults } from "../adapters/sqlStore";
import type { Deps, Store } from "../ports";
import { executeRun } from "../usecases/executeRun";
import { COST_PREFIX, costShape, sourceBytes } from "./costShapes";

const MB = 1024 * 1024;

/** The process's memory now, in MB: rss, heap and external from memoryUsage, and the process's peak resident set so far. */
export function memorySnapshot(): Record<string, number> {
  const m = process.memoryUsage();
  const r = (n: number) => Math.round((n / MB) * 10) / 10;
  let maxRss = -1;
  try {
    maxRss = r(process.resourceUsage().maxRSS * 1024);
  } catch {
    // not offered by this runtime
  }
  return { rssMB: r(m.rss), heapUsedMB: r(m.heapUsed), heapTotalMB: r(m.heapTotal), externalMB: r(m.external), arrayBuffersMB: r(m.arrayBuffers), maxRssMB: maxRss };
}

/** The environment of this invocation (DEVELOPMENT, STAGING, PRODUCTION), or null when it cannot be read. */
export function forgeEnvironmentType(): string | null {
  try {
    return getAppContext().environmentType;
  } catch {
    return null;
  }
}

/** `store` with the time and the number of its calls counted in `acc`. */
export function timedStore(store: Store, acc: { ms: number; calls: number }): Store {
  return new Proxy(store, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const t0 = performance.now();
        try {
          return await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        } finally {
          acc.ms += performance.now() - t0;
          acc.calls += 1;
        }
      };
    },
  });
}

const log = (event: string, fields: Record<string, unknown>): void => console.log(JSON.stringify({ event, ...fields }));
const ms = (t0: number): number => Math.round(performance.now() - t0);

export interface CostEnv {
  environmentType: () => string | null;
  /** Deletes the run's object rows after the measurement. */
  deleteResults: (runId: string) => Promise<unknown>;
}

const forgeCostEnv: CostEnv = { environmentType: forgeEnvironmentType, deleteResults: (runId) => deleteRunResults(runId) };

/**
 * The cost job of run `runId` for shape `shapeId` ("demo": the bundled demo's step 1). Never throws
 * for a refused or redelivered job. It refuses a run whose id does not start with COST_PREFIX, so
 * that it can never audit over a real run or delete a real run's rows.
 */
export async function runCostJob(deps: Deps, runId: string, shapeId: string, env: CostEnv = forgeCostEnv): Promise<void> {
  if (!runId.startsWith(COST_PREFIX)) {
    log("cost_refused", { runId, shape: shapeId, reason: `not a cost run (its id does not start with ${COST_PREFIX})` });
    return;
  }
  if (env.environmentType() !== "DEVELOPMENT") {
    log("cost_refused", { runId, shape: shapeId, reason: "development environment only" });
    return;
  }
  const run = await deps.store.getRun(runId);
  if (!run) {
    log("cost_unknown_run", { runId, shape: shapeId });
    return;
  }
  if (run.status !== "queued") {
    // a redelivered event (the first attempt ran into the time or memory limit): executeRun leaves a
    // fresh running run alone and fails a stale one, without the engine
    const result = await executeRun(deps, runId);
    log("cost_redelivered", { runId, shape: shapeId, status: run.status, result });
    return;
  }
  const shape = shapeId === "demo" ? null : costShape(shapeId);
  if (shapeId !== "demo" && !shape) {
    log("cost_unknown_shape", { runId, shape: shapeId });
    return;
  }
  const before = memorySnapshot();
  const t0 = performance.now();
  const input = shape ? shape.build() : { old: deps.demo.old, new: deps.demo.new };
  const buildMs = ms(t0);
  log("cost_built", {
    runId, shape: shapeId, oldBytes: input.old.length, newBytes: input.new.length, oldSourceBytes: sourceBytes(input.old),
    newSourceBytes: sourceBytes(input.new), buildMs, before, after: memorySnapshot(),
  });

  const acc = { ms: 0, calls: 0 };
  const measured: Deps = { ...deps, store: timedStore(deps.store, acc), demo: { old: input.old, new: input.new, fixed: input.new } };
  const t1 = performance.now();
  const result = await executeRun(measured, runId);
  const totalMs = ms(t1);
  const storeMs = Math.round(acc.ms);
  const end = await deps.store.getRun(runId);
  const stats = (await deps.store.getRunHeader(runId))?.stats;
  log("cost_executed", {
    runId, shape: shapeId, result, totalMs, storeMs, storeCalls: acc.calls, engineAndRestMs: totalMs - storeMs,
    status: end?.status ?? "", waveVerdict: end?.waveVerdict ?? "", errorCode: end?.errorCode ?? "",
    objects: stats?.objects_total ?? -1, fail: stats?.findings_fail ?? -1, review: stats?.findings_review ?? -1, info: stats?.findings_info ?? -1,
    memory: memorySnapshot(),
  });
  const t2 = performance.now();
  try {
    const deleted = await env.deleteResults(runId);
    log("cost_cleaned", { runId, deleted, ms: ms(t2) });
  } catch (err) {
    log("cost_clean_failed", { runId, errorMessage: err instanceof Error ? err.message : String(err) });
  }
}
