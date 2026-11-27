// The consumer of the job queue `drift-gate-jobs` (plan 2, Task 8): the function `run-consumer`
// (900 s, 1,024 MB), which no other module uses, so that its timeout applies (function module
// reference). It dispatches on the event body's kind:
// - `run`: executeRun as the app. executeRun returns for every outcome of the audit and throws only
//   when the store fails before the claim (the run stays queued, and the platform's redelivery is
//   safe) or cannot finish the run after an unexpected error; such an error is passed on, so the
//   platform redelivers the event and the guarded claim makes the retry harmless (ruling F2).
// - `record` (plan 2, Task 13): exportRecord as the app, with the event's `jobId` (ruling F23: a
//   redelivered event attaches nothing) and, since plan 3, Task 3, its `projectId` (ruling F10: the
//   work item's project, whose settings the record applies; none in an event queued before, or one
//   that is not a string, and the run's project applies). An error of a read before the job's claim
//   is passed on, so the platform redelivers the event; a failed upload is logged by exportRecord and
//   not retried. A body without a run id, a language `en` or `de` or a job id is dropped.
// - `cost`: the dev-only cost job of ruling F12 (costJob.ts).
// - `contexts` (plan 3, Task 1): the dev-only contexts probe. One log line `contexts_probe` with
//   whether the Confluence gateway counts Confluence as connected and the installation as this
//   function sees it (confluenceGateway.ts describeInstallation), so that the site shows whether a
//   queue consumer, where the record job runs, reads the same contexts as a resolver (ruling F24 item 2).
// Anything else is logged and dropped: an exception would only make the platform redeliver it.
import type { AsyncEvent } from "@forge/events";
import { describeInstallation, readInstallation } from "../adapters/confluenceGateway";
import type { JobBody } from "../adapters/jobQueue";
import type { Deps } from "../ports";
import { executeRun } from "../usecases/executeRun";
import { exportRecord } from "../usecases/record";
import { memorySnapshot, runCostJob } from "./costJob";
import { makeForgeDeps } from "./deps";

let invocations = 0;

const log = (event: string, fields: Record<string, unknown>): void => console.log(JSON.stringify({ event, ...fields }));

/** The installation as describeInstallation reads it, or the error that kept it from being read. */
function installationOrError(installation: () => unknown): ReturnType<typeof describeInstallation> | { error: string } {
  try {
    return describeInstallation(installation());
  } catch (err) {
    return { error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  }
}

/**
 * The consumer for `deps` (a factory, so that every event gets its own ports, and a test its fakes);
 * `installation` reads the invocation's installation for the contexts probe (getAppContext on Forge).
 */
export function makeRunJob(deps: () => Deps, cost: typeof runCostJob = runCostJob, installation: () => unknown = readInstallation) {
  return async (event: AsyncEvent<JobBody> | undefined): Promise<void> => {
    invocations += 1;
    const body = (event?.body ?? {}) as Partial<Record<string, unknown>>;
    const retry = event?.retryContext?.retryCount ?? 0;
    const runId = typeof body.runId === "string" ? body.runId : "";
    switch (body.kind) {
      case "run": {
        if (runId === "") break;
        const t0 = performance.now();
        const result = await executeRun(deps(), runId);
        log("run_job", { runId, result, ms: Math.round(performance.now() - t0), retry, invocation: invocations, memory: memorySnapshot() });
        return;
      }
      case "record": {
        const lang = body.lang === "en" || body.lang === "de" ? body.lang : null;
        const jobId = typeof body.jobId === "string" ? body.jobId : "";
        if (runId === "" || lang === null || jobId === "") break;
        const projectId = typeof body.projectId === "string" && body.projectId !== "" ? body.projectId : null;
        const result = await exportRecord(deps(), runId, lang, jobId, projectId);
        log("record_job", { runId, jobId, projectId, result, retry });
        return;
      }
      case "cost":
        if (runId === "" || typeof body.shape !== "string") break;
        await cost(deps(), runId, body.shape);
        return;
      case "contexts":
        log("contexts_probe", { connected: deps().confluence.connected(), installation: installationOrError(installation), retry });
        return;
      default:
        break;
    }
    log("job_dropped", { kind: typeof body.kind === "string" ? body.kind : "", runId, retry });
  };
}

/** The handler `index.runJob` of the function `run-consumer`. */
export const runJob = makeRunJob(() => makeForgeDeps());
