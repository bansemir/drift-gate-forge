// The job queue on Forge async events (plan 2, Task 8): one queue, `drift-gate-jobs`, whose consumer
// is the 900-second function `run-consumer` (src/app/forge/consumers.ts runJob). An event carries
// ids only, never archive content (an event of a consumer with more than 55 seconds is limited to
// 100 KB, limits-async-events). Delivery is at least once: the consumer is idempotent (executeRun's
// guarded claim, ruling F2; a record job's own job id and Store.claimRecordJob, ruling F23).
import { Queue } from "@forge/events";
import type { Language } from "../../engine";
import type { JobQueue } from "../ports";

export const JOB_QUEUE = "drift-gate-jobs";

/**
 * The body of a job event. A `record` job carries the work item's project as the request's context
 * named it (plan 3, Task 3, ruling F10); an event queued before that version has none. `cost` is the dev-only cost measurement of ruling F12 (`diag`), which runs
 * in the same consumer so that it has the same time and memory as an audit. `contexts` (plan 3, Task 1,
 * dev-only through `diag`) logs the installation's contexts as a queue consumer sees them (ruling F24
 * item 2: the record job reads whether Confluence is connected there).
 */
export type JobBody =
  | { kind: "run"; runId: string }
  | { kind: "record"; runId: string; lang: Language; jobId: string; projectId?: string }
  | { kind: "cost"; runId: string; shape: string }
  | { kind: "contexts" };

/** What the adapter needs of a Forge queue (its push), so that a test can stand in for it. */
export interface QueuePush { push(event: { body: JobBody }): Promise<unknown> }

export class ForgeJobQueue implements JobQueue {
  constructor(private readonly queue: QueuePush = new Queue<JobBody>({ key: JOB_QUEUE })) {}

  async enqueueRun(runId: string): Promise<void> {
    await this.queue.push({ body: { kind: "run", runId } });
  }

  /** A record job; `jobId` lets the consumer recognise a redelivered event (ruling F23); `projectId` is the work item's (ruling F10). */
  async enqueueRecord(runId: string, lang: Language, jobId: string, projectId: string): Promise<void> {
    await this.queue.push({ body: { kind: "record", runId, lang, jobId, projectId } });
  }

  /** The dev-only cost job (ruling F12); `diag` checks the environment before it calls this. */
  async enqueueCost(runId: string, shape: string): Promise<void> {
    await this.queue.push({ body: { kind: "cost", runId, shape } });
  }

  /** The dev-only contexts probe (plan 3, Task 1); `diag` checks the environment before it calls this. */
  async enqueueContextsProbe(): Promise<void> {
    await this.queue.push({ body: { kind: "contexts" } });
  }
}

/**
 * The queue of the dev-only checks that must run in a function of an action's size (plan 3, Task 6,
 * ruling F17): its consumer `dev-check` declares no timeout and no memory, so it has an action's 55
 * seconds and 512 MB (src/app/forge/objectCost.ts). `diag` checks the environment before it pushes.
 */
export const DEV_QUEUE = "drift-gate-dev-checks";

/**
 * The body of a dev-check event: one shape of the single-object check's cost check at `chars`
 * characters per source, and in a sweep chain the sizes still to measure after it (`next`, ascending;
 * phase 2a of Task 6).
 */
export type DevCheckBody = { kind: "objectCost"; shape: string; chars: number; next: number[] };

/** What the dev queue needs of a Forge queue (its push), so that a test can stand in for it. */
export interface DevQueuePush { push(event: { body: DevCheckBody }): Promise<unknown> }

/** Enqueues one object cost event (`diag` objectCost and objectCostSweep, and the sweep's next size). */
export async function enqueueObjectCost(
  shape: string, chars: number, next: number[], queue: DevQueuePush = new Queue<DevCheckBody>({ key: DEV_QUEUE }),
): Promise<void> {
  await queue.push({ body: { kind: "objectCost", shape, chars, next } });
}
