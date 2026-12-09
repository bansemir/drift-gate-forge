// Executing an audit run (plan 2, Task 6; spec 5.3 item 2): the job of the run queue, working as the
// app. It claims the queued run, so that the run is marked as started before the engine is called
// (the engine call is synchronous and may never return: README "What the caller must do", handoff 8.2
// rule 2); obtains both archives; runs the engine; stores one result per entry of the audit; finishes
// the run; and mirrors the gate. A redelivered event never runs the engine again (ruling F2): a run
// that is already running is left to its worker, or failed when it is stale. Since plan 3, Task 5 a run
// that ends done first takes over the decisions of the work item's previous done run on the REVIEW
// objects that did not change (domain/carryOver.ts), before it is finished, so that its first gate counts
// them. No Forge import (test/app/layering.test.ts).
import { EngineInputError, objectFileHashes, runAudit } from "../../engine";
import type { FindingSeverity, ObjectAudit, WaveAudit } from "../../engine";
import { carryOver, findingsHash } from "../domain/carryOver";
import { objectKey } from "../domain/gate";
import { fitsObjName, MAX_OBJ_NAME, runIsStale } from "../domain/inputs";
import { RUN_ERROR_ACTIONS } from "../domain/messages";
import type { RunErrorCode } from "../domain/messages";
import { fitForStorage, fitHeaderForStorage, resultFitsReadBack, rowOfResult } from "../domain/storageFit";
import type { ObjectFit } from "../domain/storageFit";
import type { AuditHeader, ObjectResult, Run } from "../domain/types";
import type { Deps, FinishPatch } from "../ports";
import { errorFields, failIfStale, failPatch, mirrorIssueGate, safeErrorFields } from "./common";

/**
 * `done`: this call finished the run as done. `failed`: the run ended failed, by this call or, when
 * this call's finish found the run already ended, by another (a stale-fail by a new start or a
 * redelivered event, which stands; ruling F23). `skipped`: this call changed nothing.
 */
export type ExecuteResult = "done" | "failed" | "skipped";

/** What the audit of a claimed run comes to: the patch to finish it with, and the results to store first (none for a failure). */
interface Outcome { patch: FinishPatch; results: ObjectResult[] }

/**
 * Executes the run `runId`. In order:
 * - a missing run, or one that is done or failed, is skipped (a redelivered event);
 * - a running run belongs to the worker that claimed it: it is skipped while fresh, and failed as
 *   `run_interrupted` once stale (that worker died in a platform limit); the engine is not called;
 * - a queued run whose event comes when it is already stale is failed as `run_not_started` (the gate
 *   and the panel show it so since it went stale; ledger ruling P12);
 * - otherwise the run is claimed (a claim that fails: another worker has it, skipped) and audited.
 * The audit ends the run `done`, or `failed` with an actionable text: `attachment_unavailable`, an
 * engine input error (its message followed by what to do, ruling F6), `result_too_large` (ruling F8;
 * since the final fix wave, I2, also a result whose rows or panel answer could not be read back),
 * `object_name_too_long` (an object name over the store's MAX_OBJ_NAME characters, which the store
 * could not insert; plan 2, Task 10), or `internal_error` for anything else, which is logged and not
 * rethrown. A run that was failed
 * while it was audited (as stale) keeps that end (ruling F23). The gate is mirrored after every end,
 * best effort (ruling F3).
 */
export async function executeRun(deps: Deps, runId: string): Promise<ExecuteResult> {
  const run = await deps.store.getRun(runId);
  if (!run) return "skipped";
  const now = deps.clock.now();
  if (run.status === "running" || (run.status === "queued" && runIsStale(run, now))) {
    if (!(await failIfStale(deps, run, now))) return "skipped";
    await mirrorIssueGate(deps, { id: run.issueId, key: run.issueKey }, run.id);
    return "failed";
  }
  if (run.status !== "queued") return "skipped";
  if (!(await deps.store.claimRun(run.id, now))) return "skipped";

  let status: "done" | "failed";
  let finished: boolean;
  try {
    const outcome = await auditClaimed(deps, run);
    // the results first: a done run must never be seen without them, as the gate reads them
    if (outcome.results.length > 0) await deps.store.replaceObjectResults(run.id, outcome.results);
    // then the carried decisions, before the finish, so that the run's first gate counts them (ruling F12)
    if (outcome.patch.status === "done") await carryDecisions(deps, run, outcome.results);
    status = outcome.patch.status;
    finished = await deps.store.finishRun(run.id, outcome.patch);
  } catch (err) {
    deps.log.error("run_failed_unexpectedly", { runId: run.id, issueKey: run.issueKey, ...errorFields(err) });
    status = "failed";
    try {
      finished = await deps.store.finishRun(run.id, failedFinish("internal_error", deps.clock.now()));
    } catch (finishErr) {
      // the run stays running until it is stale, and the gate shows it as interrupted then
      deps.log.error("run_finish_failed", { runId: run.id, issueKey: run.issueKey, ...errorFields(finishErr) });
      throw finishErr;
    }
  }
  if (!finished) {
    // failed meanwhile as stale, by a new start or a redelivered event: that end stands (ruling F23)
    deps.log.error("run_ended_meanwhile", { runId: run.id, issueKey: run.issueKey });
    status = "failed";
  }
  await mirrorIssueGate(deps, { id: run.issueId, key: run.issueKey }, run.id);
  return status;
}

/**
 * Appends to the run, which is still running, the decisions that carry over from the work item's
 * previous done run (domain/carryOver.ts; plan 3, Task 5, ruling F12): that run's rows, its decisions
 * and the project's settings are read, and each carried decision is appended. Anything that fails here
 * is logged as `carry_over_failed`, with the run, the work item and the error's kind only (no object
 * name, no comment, no product text: safeErrorFields), and the run is finished without the decisions
 * that were not appended yet. The store is append-only, so a decision appended before the failure
 * stays; each one met every rule on its own.
 */
async function carryDecisions(deps: Deps, run: Run, results: readonly ObjectResult[]): Promise<void> {
  try {
    const prev = await deps.store.previousDoneRun(run.issueId, run.id);
    if (!prev || prev.isDemo !== run.isDemo) return;
    const [prevObjects, prevDecisions, settings] = await Promise.all([
      deps.store.listObjectRows(prev.id), deps.store.listDecisions(prev.id), deps.store.getSettings(run.projectId),
    ]);
    const carried = carryOver({ prevRun: prev, prevObjects, prevDecisions, newRun: run, newObjects: results.map(rowOfResult), settings, ids: deps.ids });
    for (const d of carried) await deps.store.appendDecision(d);
  } catch (err) {
    deps.log.error("carry_over_failed", { runId: run.id, issueKey: run.issueKey, ...safeErrorFields(err) });
  }
}

/** A finish patch that fails the run with `code`; `en` and `de` default to the code's texts. */
function failedFinish(code: RunErrorCode, finishedAt: string, en?: string, de?: string): FinishPatch {
  const p = failPatch(code, finishedAt);
  return {
    status: "failed", finishedAt, sha256Old: "", sha256New: "", identicalInputs: false, waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null,
    errorCode: p.errorCode, errorEn: en ?? p.errorEn, errorDe: de ?? p.errorDe,
  };
}

const failed = (patch: FinishPatch): Outcome => ({ patch, results: [] });

/** The engine's message, then what to do (ruling F6). */
function engineFailure(err: EngineInputError, finishedAt: string): FinishPatch {
  const action = Object.hasOwn(RUN_ERROR_ACTIONS, err.code) ? RUN_ERROR_ACTIONS[err.code] : null;
  const en = action ? `${err.message_en} ${action.en}` : err.message_en;
  const de = action ? `${err.message_de} ${action.de}` : err.message_de;
  return failedFinish(err.code, finishedAt, en, de);
}

/** The run's two archives: the bundled demo's, or the two attachments; null when an attachment cannot be read (logged). */
async function obtainArchives(deps: Deps, run: Run): Promise<{ old: Uint8Array; new: Uint8Array } | null> {
  if (run.isDemo) {
    if (run.demoStep !== 1 && run.demoStep !== 2) throw new Error(`the demo run ${run.id} has no demo step`);
    return { old: deps.demo.old, new: run.demoStep === 2 ? deps.demo.fixed : deps.demo.new };
  }
  if (run.oldAttachmentId === null || run.newAttachmentId === null) throw new Error(`the run ${run.id} names no attachment`);
  let attachmentId = run.oldAttachmentId;
  try {
    const oldBytes = await deps.jira.downloadAttachment(attachmentId);
    attachmentId = run.newAttachmentId;
    const newBytes = await deps.jira.downloadAttachment(attachmentId);
    return { old: oldBytes, new: newBytes };
  } catch (err) {
    deps.log.error("attachment_unavailable", { runId: run.id, issueKey: run.issueKey, attachmentId, ...errorFields(err) });
    return null;
  }
}

function headerOf(wave: WaveAudit, finishedAt: string): AuditHeader {
  return {
    wave_name: wave.wave_name, producer_declared: wave.producer_declared, wave_verdict: wave.wave_verdict,
    stats: wave.stats, policy_result: wave.policy_result,
    // the engine leaves the time to the caller; the run's finish time (ruling F22)
    footer: { ...wave.footer, timestamp_utc: finishedAt },
  };
}

function objectResult(runId: string, seq: number, o: ObjectAudit, fitted: ObjectFit, hashesOld: Map<string, string>, hashesNew: Map<string, string>): ObjectResult {
  const counts: Record<FindingSeverity, number> = { fail: 0, review: 0, info: 0 };
  for (const f of o.findings) counts[f.severity] += 1;
  // objectFileHashes keys an object as objectKey does; an unknown file and a side without the object have no hash
  const key = objectKey(o.obj_type, o.obj_name);
  return {
    runId, seq, objType: o.obj_type, objName: o.obj_name, change: o.change, verdict: o.verdict,
    fails: counts.fail, reviews: counts.review, infos: counts.info, notAudited: o.not_audited_reason_en !== "",
    fileHashOld: hashesOld.get(key) ?? "", fileHashNew: hashesNew.get(key) ?? "",
    // over the engine's findings, before fitting: a shortened excerpt must not make equal findings differ (ruling F12)
    findingsHash: findingsHash(o.findings),
    audit: fitted.audit, truncated: fitted.truncated,
  };
}

/** How many characters of a name that is too long the error text quotes. */
const NAME_PREVIEW = 80;

/**
 * The finish of a run with an object whose name the store cannot hold (plan 2, Task 10): the code's
 * texts, then the object's type, the first NAME_PREVIEW characters of its name and its length, so
 * that the user can find it in the archive. Before, the insert failed and the run ended
 * `internal_error`, which said nothing useful.
 */
function nameTooLong(o: ObjectAudit, finishedAt: string): FinishPatch {
  const chars = Array.from(o.obj_name);
  const preview = `${chars.slice(0, NAME_PREVIEW).join("")}\u2026`;
  const text = RUN_ERROR_ACTIONS.object_name_too_long;
  return failedFinish(
    "object_name_too_long", finishedAt,
    `${text.en} Object: ${o.obj_type} ${preview} (${chars.length} characters, at most ${MAX_OBJ_NAME}).`,
    `${text.de} Objekt: ${o.obj_type} ${preview} (${chars.length} Zeichen, h\u00f6chstens ${MAX_OBJ_NAME}).`,
  );
}

/**
 * How many of the wave's serializer warnings are the archive reader's own (the fix round of 2026-12,
 * handoff 8.2 rule 1). The engine builds the list as the reader's warnings of both sides first and then one
 * note per entry of each object's `format_drift` (pipeline.ts), so the count is the list's length less those
 * notes: by structure, not by the wording of a warning.
 */
export function readerWarningCount(wave: Pick<WaveAudit, "objects" | "footer">): number {
  const notes = wave.objects.reduce((sum, o) => sum + o.format_drift.length, 0);
  return Math.max(0, wave.footer.serializer_warnings_en.length - notes);
}

/** The audit of a claimed run. Throws only for what is not an input error (the caller's internal_error). */
async function auditClaimed(deps: Deps, run: Run): Promise<Outcome> {
  const archives = await obtainArchives(deps, run);
  if (!archives) return failed(failedFinish("attachment_unavailable", deps.clock.now()));
  let wave: WaveAudit;
  let hashesOld: Map<string, string>;
  let hashesNew: Map<string, string>;
  try {
    // runAudit validates the config, then the old and the new archive (validateArchive with
    // DEFAULT_LIMITS), before it reads anything; so both archives are validated, as objectFileHashes
    // requires, without a second pass of the archive guard
    wave = runAudit(archives.old, archives.new, run.config);
    hashesOld = objectFileHashes(archives.old);
    hashesNew = objectFileHashes(archives.new);
  } catch (err) {
    if (err instanceof EngineInputError) return failed(engineFailure(err, deps.clock.now()));
    throw err;
  }
  const finishedAt = deps.clock.now();
  // every entry of the audit, inventory entries of unknown types included (ruling F29), in the engine's order
  const results: ObjectResult[] = [];
  for (const [seq, o] of wave.objects.entries()) {
    if (!fitsObjName(o.obj_name)) return failed(nameTooLong(o, finishedAt));
    const fitted = fitForStorage(o);
    if (!fitted.fits) {
      const text = RUN_ERROR_ACTIONS.result_too_large;
      return failed(failedFinish("result_too_large", finishedAt, `${text.en} Object: ${o.obj_type} ${o.obj_name}.`, `${text.de} Objekt: ${o.obj_type} ${o.obj_name}.`));
    }
    results.push(objectResult(run.id, seq, o, fitted, hashesOld, hashesNew));
  }
  const header = fitHeaderForStorage(headerOf(wave, finishedAt));
  if (!header.fits) return failed(failedFinish("result_too_large", finishedAt));
  // every reader must be able to read the finished run back (final fix wave, I2): else it fails here, and the work item stays usable
  if (!resultFitsReadBack(results.map(rowOfResult), header.header)) return failed(failedFinish("result_too_large", finishedAt));
  const sha256Old = wave.footer.input_sha256_old;
  const sha256New = wave.footer.input_sha256_new;
  return {
    patch: {
      status: "done", finishedAt, sha256Old, sha256New, identicalInputs: sha256Old === sha256New, waveVerdict: wave.wave_verdict,
      auditHeader: header.header, objectsTotal: wave.stats.objects_total, readerWarnings: readerWarningCount(wave), errorCode: null, errorEn: "", errorDe: "",
    },
    results,
  };
}
