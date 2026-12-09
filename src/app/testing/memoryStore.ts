// An in-memory Store for the unit tests (plan 2, Task 5), with the rules of the Forge SQL store; the
// store contract (testing/storeContract.ts) pins them for both. Every method does its work without
// an await in between, as one statement would, and values go in and out as JSON copies (the JSON
// columns hold text), so that a caller cannot change a stored row through an object it holds. The
// fields are protected so that a test can derive a deliberately broken store from this one.
import type { ObjType } from "../../engine";
import { objectKey } from "../domain/gate";
import type { AuditHeader, Decision, ObjectResult, ObjectRow, RecordVersion, Run, RunStatus, Settings, SettingsPatch } from "../domain/types";
import type { CreateRunResult, FailPatch, FinishPatch, HistoryEntry, RecordPatch, Store } from "../ports";

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isActive = (status: RunStatus): boolean => status === "queued" || status === "running";
const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byTimeThenId = (a: Decision, b: Decision): number => byString(a.decidedAt, b.decidedAt) || byString(a.id, b.id);
/** A run as getRun gives it: a copy without its header, which only getRunHeader reads (final fix wave, I2). */
const withoutHeader = (run: Run): Run => ({ ...copy(run), auditHeader: null });

function rowOf(r: ObjectResult): ObjectRow {
  return {
    runId: r.runId, seq: r.seq, objType: r.objType, objName: r.objName, change: r.change, verdict: r.verdict,
    fails: r.fails, reviews: r.reviews, infos: r.infos, notAudited: r.notAudited, fileHashOld: r.fileHashOld, fileHashNew: r.fileHashNew,
    findingsHash: r.findingsHash,
  };
}

export class MemoryStore implements Store {
  protected readonly runs = new Map<string, Run>();
  /** Per run id, the results keyed by objectKey(objType, objName), exact. */
  protected readonly results = new Map<string, Map<string, ObjectResult>>();
  /** By decision id, in the order of appending. */
  protected readonly decisions = new Map<string, Decision>();
  protected readonly settings = new Map<string, Settings>();
  /** Per run id, the record job id it holds (the column record_job_id; not part of Run). */
  protected readonly recordJobs = new Map<string, string>();
  /** Per run id, its record versions by number (plan 3, Task 7; the table record_versions). */
  protected readonly recordVersions = new Map<string, Map<number, RecordVersion>>();

  async ready(): Promise<boolean> {
    return true;
  }

  async createRun(run: Run): Promise<CreateRunResult> {
    if (this.runs.has(run.id)) throw new Error(`MemoryStore: a run with the id ${run.id} exists`);
    // the unique key on active_issue_id: an active run's issue id, NULL (no entry) for any other run
    if (isActive(run.status) && [...this.runs.values()].some((r) => r.issueId === run.issueId && isActive(r.status))) {
      return { ok: false, reason: "run_in_progress" };
    }
    this.runs.set(run.id, copy(run));
    return { ok: true };
  }

  async getRun(id: string): Promise<Run | null> {
    const run = this.runs.get(id);
    return run ? withoutHeader(run) : null;
  }

  async getRunHeader(id: string): Promise<AuditHeader | null> {
    const header = this.runs.get(id)?.auditHeader ?? null;
    return header === null ? null : copy(header);
  }

  async latestRunForIssue(issueId: string): Promise<Run | null> {
    let latest: Run | null = null;
    for (const r of this.runs.values()) {
      if (r.issueId !== issueId) continue;
      if (!latest || (byString(r.startedAt, latest.startedAt) || byString(r.id, latest.id)) > 0) latest = r;
    }
    return latest ? withoutHeader(latest) : null;
  }

  async previousDoneRun(issueId: string, beforeRunId: string): Promise<Run | null> {
    const before = this.runs.get(beforeRunId);
    if (!before || before.issueId !== issueId) return null;
    const order = (a: Run, b: Run): number => byString(a.startedAt, b.startedAt) || byString(a.id, b.id);
    let found: Run | null = null;
    for (const r of this.runs.values()) {
      if (r.issueId !== issueId || r.status !== "done" || order(r, before) >= 0) continue;
      if (!found || order(r, found) > 0) found = r;
    }
    return found ? withoutHeader(found) : null;
  }

  async claimRun(id: string, nowIso: string): Promise<boolean> {
    const run = this.runs.get(id);
    if (!run || run.status !== "queued") return false;
    run.status = "running";
    run.claimedAt = nowIso;
    return true;
  }

  async finishRun(id: string, patch: FinishPatch): Promise<boolean> {
    const run = this.runs.get(id);
    if (!run || run.status !== "running") return false;
    const p = copy(patch);
    run.status = p.status;
    run.finishedAt = p.finishedAt;
    run.sha256Old = p.sha256Old;
    run.sha256New = p.sha256New;
    run.identicalInputs = p.identicalInputs;
    run.waveVerdict = p.waveVerdict;
    run.auditHeader = p.auditHeader;
    run.objectsTotal = p.objectsTotal;
    run.readerWarnings = p.readerWarnings;
    run.errorCode = p.errorCode;
    run.errorEn = p.errorEn;
    run.errorDe = p.errorDe;
    return true;
  }

  async failStaleRun(id: string, staleBeforeIso: string, patch: FailPatch): Promise<boolean> {
    const run = this.runs.get(id);
    if (!run || !isActive(run.status) || !((run.claimedAt ?? run.startedAt) < staleBeforeIso)) return false;
    run.status = "failed";
    run.finishedAt = patch.finishedAt;
    run.errorCode = patch.errorCode;
    run.errorEn = patch.errorEn;
    run.errorDe = patch.errorDe;
    return true;
  }

  async setRunRecord(id: string, patch: RecordPatch): Promise<void> {
    const run = this.runs.get(id);
    if (!run) return;
    if (patch.recordAttachmentId !== undefined) run.recordAttachmentId = patch.recordAttachmentId;
    if (patch.recordPageId !== undefined) run.recordPageId = patch.recordPageId;
    if (patch.recordPageUrl !== undefined) run.recordPageUrl = patch.recordPageUrl;
    if (patch.recordNotice !== undefined) run.recordNotice = patch.recordNotice;
  }

  async claimRecordJob(id: string, jobId: string): Promise<boolean> {
    if (!this.runs.has(id) || this.recordJobs.get(id) === jobId) return false;
    this.recordJobs.set(id, jobId);
    return true;
  }

  async replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void> {
    let stored = this.results.get(runId);
    if (!stored) {
      stored = new Map();
      this.results.set(runId, stored);
    }
    for (const r of results) stored.set(objectKey(r.objType, r.objName), { ...copy(r), runId });
  }

  async listObjectRows(runId: string): Promise<ObjectRow[]> {
    const stored = [...(this.results.get(runId)?.values() ?? [])];
    return stored.sort((a, b) => a.seq - b.seq || byString(objectKey(a.objType, a.objName), objectKey(b.objType, b.objName))).map(rowOf);
  }

  async getObjectResult(runId: string, objType: ObjType, objName: string): Promise<ObjectResult | null> {
    const r = this.results.get(runId)?.get(objectKey(objType, objName));
    return r ? copy(r) : null;
  }

  async appendDecision(d: Decision): Promise<void> {
    if (this.decisions.has(d.id)) throw new Error(`MemoryStore: a decision with the id ${d.id} exists`);
    this.decisions.set(d.id, copy(d));
  }

  async listDecisions(runId: string): Promise<Decision[]> {
    return [...this.decisions.values()].filter((d) => d.runId === runId).sort(byTimeThenId).map(copy);
  }

  async objectHistory(objType: ObjType, objName: string, excludeRunId: string, limit: number): Promise<HistoryEntry[]> {
    const key = objectKey(objType, objName);
    const entries: HistoryEntry[] = [];
    for (const run of this.runs.values()) {
      if (run.status !== "done" || run.id === excludeRunId) continue;
      const obj = this.results.get(run.id)?.get(key);
      if (!obj) continue;
      const latest = [...this.decisions.values()]
        .filter((d) => d.runId === run.id && objectKey(d.objType, d.objName) === key)
        .sort(byTimeThenId)
        .at(-1);
      entries.push({
        runId: run.id, issueId: run.issueId, issueKey: run.issueKey, finishedAt: run.finishedAt ?? "", isDemo: run.isDemo, demoStep: run.demoStep,
        verdict: obj.verdict, decision: latest?.decision ?? null, decidedBy: latest?.accountId ?? null, decidedAt: latest?.decidedAt ?? null,
        selfApproval: latest?.selfApproval ?? false,
      });
    }
    entries.sort((a, b) => byString(b.finishedAt, a.finishedAt) || byString(b.runId, a.runId));
    return entries.slice(0, Math.max(0, Math.trunc(limit)));
  }

  async recordPageIds(issueId: string, limit: number): Promise<string[]> {
    const n = Math.trunc(limit);
    if (!Number.isSafeInteger(n) || n < 1) return [];
    const runs = [...this.runs.values()]
      .filter((r) => r.issueId === issueId && r.recordPageId !== null && r.recordPageId !== "")
      .sort((a, b) => byString(b.startedAt, a.startedAt) || byString(b.id, a.id))
      .slice(0, n);
    return [...new Set(runs.map((r) => r.recordPageId as string))];
  }

  async appendRecordVersion(v: RecordVersion): Promise<boolean> {
    let versions = this.recordVersions.get(v.runId);
    if (!versions) {
      versions = new Map();
      this.recordVersions.set(v.runId, versions);
    }
    // the primary key (run_id, version)
    if (versions.has(v.version)) return false;
    versions.set(v.version, copy(v));
    return true;
  }

  async listRecordVersions(runId: string): Promise<RecordVersion[]> {
    return [...(this.recordVersions.get(runId)?.values() ?? [])].sort((a, b) => a.version - b.version).map(copy);
  }

  async getSettings(projectId: string): Promise<Settings> {
    return this.settingsOf(projectId);
  }

  /** The project's settings as stored, or the defaults (a copy). */
  protected settingsOf(projectId: string): Settings {
    const s = this.settings.get(projectId);
    return s ? copy(s) : { projectId, independentApproval: true, allowDemoRuns: true, confluenceSpaceId: null };
  }

  /** Changes only the patched settings (the Forge SQL store's one upsert, ruling P24); a space of null clears it. */
  async updateSettings(projectId: string, patch: SettingsPatch): Promise<void> {
    const s = this.settingsOf(projectId);
    let changed = false;
    if (typeof patch.independentApproval === "boolean") {
      s.independentApproval = patch.independentApproval;
      changed = true;
    }
    if (typeof patch.allowDemoRuns === "boolean") {
      s.allowDemoRuns = patch.allowDemoRuns;
      changed = true;
    }
    if (typeof patch.confluenceSpaceId === "string" || patch.confluenceSpaceId === null) {
      s.confluenceSpaceId = patch.confluenceSpaceId;
      changed = true;
    }
    if (changed) this.settings.set(projectId, s);
  }
}
