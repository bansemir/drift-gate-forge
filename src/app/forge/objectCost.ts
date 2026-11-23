// The dev-only cost check of the single-object check (plan 3, Task 6; ruling F17): does
// checkObjectTool finish on the README's worst shapes at MAX_SOURCE_CHARS characters per source in a
// function of an action's size? `diag({check: "objectCost", shape?, chars?})` enqueues one event per
// shape into the queue DEV_QUEUE; its consumer, the function `dev-check`, has an action's runtime
// limits because it declares none of its own: 55 seconds (the default of an async-event function,
// limits-invocation, the same as the action module's maximum) and 512 MB (the default memory, which
// act-check-object has too; test/app/manifest.test.ts pins that the two functions declare the same).
// Each event runs one shape once, so each gets its own 55 seconds. The job logs `object_cost_start`
// before the engine call and `object_cost` after it, with the time, the answer's verdict, findings
// and size, and the memory. Nothing is stored or read.
//
// The site (6.5.0, 2026-11-24) showed that the platform keeps no log line of an invocation it stops
// for time: `execsql` and `renamed` at 200,000 characters left only "Function timed out. Limit of 55.00
// seconds", three times (the event's retries), and no start line. So a stopped event cannot be told by
// its shape. Phase 2a adds the sweep, `diag({check: "objectCostSweep", sizes?})`: for each of
// SWEEP_SHAPES one chain of events at ascending sizes (SWEEP_SIZES unless the request names its own),
// each event carrying the sizes after its own in `next`; an event that finishes logs its line and
// enqueues the next size of its shape. A chain therefore ends at the first size that did not finish,
// which is the size after the last `object_cost` line of that shape.
//
// It runs only where `diag` runs (devChecks.ts: the development environment and
// DRIFT_GATE_DEV_CHECKS=on), checked again here, as an event could be queued in one deployment and
// delivered in the next. The platform may deliver an event again after a stopped run; its lines carry
// the retry count.
import type { AsyncEvent } from "@forge/events";
import { enqueueObjectCost, type DevCheckBody } from "../adapters/jobQueue";
import { checkObjectTool, MAX_SOURCE_CHARS } from "../usecases/objectCheck";
import { forgeEnvironmentType, memorySnapshot } from "./costJob";
import { objectCostShape } from "./costShapes";
import { devChecksOn } from "./devChecks";

/** The fewest characters per source the check takes (smaller sources say nothing about the bound). */
export const MIN_COST_CHARS = 1_000;

/** `chars` of a request: undefined is MAX_SOURCE_CHARS; else a whole number from MIN_COST_CHARS to MAX_SOURCE_CHARS, or null. */
export function costChars(v: unknown): number | null {
  if (v === undefined) return MAX_SOURCE_CHARS;
  return typeof v === "number" && Number.isInteger(v) && v >= MIN_COST_CHARS && v <= MAX_SOURCE_CHARS ? v : null;
}

/** The shapes that did not finish at 200,000 characters on the site (6.5.0): the sweep measures them alone. */
export const SWEEP_SHAPES: readonly string[] = ["execsql", "renamed"];

/** The sweep's sizes, in characters per source, ascending and within MAX_SOURCE_CHARS. */
export const SWEEP_SIZES: readonly number[] = [10_000, 15_000, 20_000, 25_000, 30_000, 40_000, 50_000, 75_000, 100_000, 150_000].filter((n) => n <= MAX_SOURCE_CHARS);

/** The most sizes one request or chain may name. */
const MAX_SIZES = 20;

/** A list of sizes: 1 to MAX_SIZES sizes, each valid for costChars, strictly ascending; anything else (none included) null. */
export function costSizes(v: unknown): number[] | null {
  if (v === undefined || !Array.isArray(v) || v.length === 0 || v.length > MAX_SIZES) return v === undefined ? [] : null;
  const out: number[] = [];
  for (const x of v) {
    if (typeof x !== "number" || costChars(x) === null || (out.length > 0 && x <= out[out.length - 1]!)) return null;
    out.push(x);
  }
  return out;
}

export interface ObjectCostEnv {
  /** DEVELOPMENT, STAGING or PRODUCTION, or null. */
  environmentType: () => string | null;
  /** The function's environment variables (process.env on Forge), for DRIFT_GATE_DEV_CHECKS. */
  variables: () => Readonly<Record<string, string | undefined>>;
  /** Milliseconds, monotonic. */
  nowMs: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
  memory: () => Record<string, number>;
  /** Enqueues the next event of a sweep chain (enqueueObjectCost on Forge). */
  enqueue: (shape: string, chars: number, next: number[]) => Promise<void>;
}

const forgeObjectCostEnv: ObjectCostEnv = {
  environmentType: forgeEnvironmentType,
  variables: () => process.env,
  nowMs: () => performance.now(),
  log: (event, fields) => console.log(JSON.stringify({ event, ...fields })),
  memory: memorySnapshot,
  enqueue: (shape, chars, next) => enqueueObjectCost(shape, chars, next),
};

/** The consumer of DEV_QUEUE over `env` (a test passes fakes). Never throws: a refused or unknown event is logged and dropped. */
export function makeDevCheckJob(env: ObjectCostEnv = forgeObjectCostEnv) {
  return async (event: AsyncEvent<DevCheckBody> | undefined): Promise<void> => {
    const body = (event?.body ?? {}) as Partial<Record<string, unknown>>;
    const retry = event?.retryContext?.retryCount ?? 0;
    if (!devChecksOn(env.environmentType(), env.variables())) {
      env.log("dev_check_refused", { kind: typeof body.kind === "string" ? body.kind : "", reason: "development environment with DRIFT_GATE_DEV_CHECKS=on only", retry });
      return;
    }
    const shape = body.kind === "objectCost" && typeof body.shape === "string" ? objectCostShape(body.shape) : null;
    const chars = costChars(body.chars);
    // the sizes after this one in a sweep chain: none, or ascending sizes above this one
    const next = Array.isArray(body.next) && body.next.length === 0 ? [] : costSizes(body.next);
    if (shape === null || chars === null || next === null || (next.length > 0 && next[0]! <= chars)) {
      env.log("dev_check_dropped", { kind: typeof body.kind === "string" ? body.kind : "", retry });
      return;
    }
    const t0 = env.nowMs();
    const { old: oldSource, new: newSource } = shape.build(chars);
    const buildMs = Math.round(env.nowMs() - t0);
    const sizes = { shape: shape.id, chars, oldChars: oldSource.length, newChars: newSource.length };
    env.log("object_cost_start", { ...sizes, buildMs, retry, memory: env.memory() });
    const t1 = env.nowMs();
    const answer = checkObjectTool({ objectType: "PROG", objectName: "Z", oldSource, newSource });
    const ms = Math.round(env.nowMs() - t1);
    const outcome = answer.ok
      ? { ok: true, verdict: answer.verdict, change: answer.change, findingsTotal: answer.findings_total, findingsShown: answer.findings_shown }
      : { ok: false, message: answer.message };
    env.log("object_cost", { ...sizes, ms, ...outcome, answerChars: JSON.stringify(answer).length, retry, memory: env.memory() });
    if (next.length === 0) return;
    try {
      await env.enqueue(shape.id, next[0]!, next.slice(1));
      env.log("object_cost_next", { shape: shape.id, chars: next[0], remaining: next.length - 1 });
    } catch (err) {
      env.log("object_cost_next_failed", { shape: shape.id, chars: next[0], error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
    }
  };
}

/** The handler `index.runDevCheck` of the function `dev-check`. */
export const runDevCheck = makeDevCheckJob();
