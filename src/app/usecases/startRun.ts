// Starting an audit run (plan 2, Task 6; spec 5.3 item 1). The resolver has identified the user and
// built the configuration from typed values (domain/inputs.ts buildWaveConfig, ruling F7). This use
// case applies the start rules of the domain, creates the run `queued`, enqueues one job that carries
// only the run id, and mirrors the gate. A work item has one active run at a time: of two
// simultaneous starts the store creates one, and the other is refused as `run_in_progress` (the
// coordinator's ruling on F13). No Forge import (test/app/layering.test.ts).
import { CATALOG_VERSION, defaultWaveConfig, ENGINE_VERSION } from "../../engine";
import type { WaveConfig } from "../../engine";
import { checkDemoStart, checkStart } from "../domain/inputs";
import type { DemoStartRefusal, StartRefusal } from "../domain/inputs";
import type { Actor, IssueRef, Run } from "../domain/types";
import type { Deps } from "../ports";
import { errorFields, failIfStale, failPatch, mirrorIssueGate } from "./common";

export type StartResult = { ok: true; runId: string } | { ok: false; reason: StartRefusal };
export type DemoStartResult = { ok: true; runId: string } | { ok: false; reason: DemoStartRefusal };

/** The names a demo run shows for its archives: the bundled DEMO_OLD, DEMO_NEW and DEMO_FIXED. */
export const DEMO_NAMES = { old: "drift-gate-demo-old.zip", new: "drift-gate-demo-new.zip", fixed: "drift-gate-demo-fixed.zip" } as const;

/** What a start decides about its run; createQueued adds the rest. */
type StartFields = Pick<Run, "startedBy" | "isDemo" | "demoStep" | "config" | "oldAttachmentId" | "newAttachmentId" | "oldName" | "newName">;

/** The engine's five configuration fields of `config`: nothing else the caller's object carries is stored or reaches the engine (ruling F7). */
function engineFields(config: WaveConfig): WaveConfig {
  return {
    wave_name: config.wave_name, producer: config.producer, target_release: config.target_release,
    policy_profile: config.policy_profile, language: config.language,
  };
}

/**
 * Starts a run on two attachments of the work item, "before" (`oldAttachmentId`) and "after"
 * (`newAttachmentId`). Refused as the domain's checkStart decides (permission first: a user who may
 * only view the work item is refused here, not only in the panel), and as `run_in_progress` when
 * another start created a run first. Throws when the store or Jira cannot be read, and when the job
 * cannot be queued (the run is then failed at once, so that a new start is possible).
 */
export async function startRun(
  deps: Deps,
  actor: Actor,
  issue: IssueRef,
  input: { oldAttachmentId: string; newAttachmentId: string; config: WaveConfig },
): Promise<StartResult> {
  const now = deps.clock.now();
  const latest = await deps.store.latestRunForIssue(issue.id);
  const attachments = await deps.jira.listAttachments(issue.id);
  const check = checkStart(actor, latest, now, attachments, input.oldAttachmentId, input.newAttachmentId);
  if (!check.ok) return check;
  return createQueued(deps, issue, latest, now, {
    startedBy: actor.accountId, isDemo: false, demoStep: null, config: engineFields(input.config),
    oldAttachmentId: check.old.id, newAttachmentId: check.new.id, oldName: check.old.filename, newName: check.new.filename,
  });
}

/**
 * Starts a run of the bundled demo (ruling F4a): step 1 audits DEMO_OLD against DEMO_NEW, the
 * recorded demo; step 2 audits DEMO_OLD against DEMO_FIXED, the "corrected code" wave. The run is
 * marked as the demo and uses defaultWaveConfig() exactly (ruling F7: the golden record's config).
 * The same permission and in-progress rules as startRun apply, then the work item's project's setting
 * "Allow demo runs" (final fix wave, I1: refused as `demo_disabled` while it is off); no attachment is
 * read.
 */
export async function startDemoRun(deps: Deps, actor: Actor, issue: IssueRef, step: 1 | 2 = 1): Promise<DemoStartResult> {
  if (step !== 1 && step !== 2) throw new TypeError(`startDemoRun: there is no demo step ${String(step)}`);
  const now = deps.clock.now();
  const [latest, settings] = await Promise.all([deps.store.latestRunForIssue(issue.id), deps.store.getSettings(issue.projectId)]);
  const check = checkDemoStart(actor, latest, now, settings);
  if (!check.ok) return check;
  return createQueued(deps, issue, latest, now, {
    startedBy: actor.accountId, isDemo: true, demoStep: step, config: defaultWaveConfig(),
    oldAttachmentId: null, newAttachmentId: null, oldName: DEMO_NAMES.old, newName: step === 2 ? DEMO_NAMES.fixed : DEMO_NAMES.new,
  });
}

/**
 * Creates the run queued, enqueues its job and mirrors the gate (`run_in_progress`, ruling F3). A
 * stale run in progress, which checkStart let pass, is failed first, as interrupted or as never
 * started; that frees the work item for the new run (ledger ruling P12).
 */
async function createQueued(
  deps: Deps,
  issue: IssueRef,
  latest: Run | null,
  now: string,
  fields: StartFields,
): Promise<{ ok: true; runId: string } | { ok: false; reason: "run_in_progress" }> {
  if (latest) await failIfStale(deps, latest, now);
  const run: Run = {
    id: deps.ids.next(), issueId: issue.id, issueKey: issue.key, projectId: issue.projectId, status: "queued",
    ...fields,
    startedAt: now, claimedAt: null, finishedAt: null, sha256Old: "", sha256New: "", identicalInputs: false,
    catalogVersion: CATALOG_VERSION, engineVersion: ENGINE_VERSION, waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null,
    errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "",
  };
  const created = await deps.store.createRun(run);
  if (!created.ok) return created;
  try {
    await deps.queue.enqueueRun(run.id);
  } catch (err) {
    deps.log.error("enqueue_failed", { runId: run.id, issueKey: issue.key, ...errorFields(err) });
    await abandon(deps, issue, run);
    throw err;
  }
  await mirrorIssueGate(deps, issue, run.id);
  return { ok: true, runId: run.id };
}

/**
 * A run whose job could not be queued may never start: it is failed now as `run_not_started`, so that
 * the work item does not stay blocked until the run is stale (ledger ruling P11). The guard "last sign
 * of life before one millisecond after its start" fails it unless a worker claimed it since (the job
 * may have arrived although the queue reported an error). Never throws: a failure here is logged, and
 * the run then ends as stale.
 */
async function abandon(deps: Deps, issue: IssueRef, run: Run): Promise<void> {
  try {
    const justAfterStart = new Date(Date.parse(run.startedAt) + 1).toISOString();
    await deps.store.failStaleRun(run.id, justAfterStart, failPatch("run_not_started", deps.clock.now()));
  } catch (err) {
    deps.log.error("abandon_failed", { runId: run.id, issueKey: issue.key, ...errorFields(err) });
  }
  await mirrorIssueGate(deps, issue, run.id);
}
