import { describe, expect, test } from "vitest";
import { objectKey } from "../../src/app/domain/gate";
import type { Decision, GateState, ObjectResult, ObjectRow, RecordVersion, Run, Settings, SettingsPatch } from "../../src/app/domain/types";
import type { CreateRunResult, FailPatch, FinishPatch, HistoryEntry } from "../../src/app/ports";
import { counterIds, fakeJira, fakeQueue, fixedClock, makeDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { runStoreContract } from "../../src/app/testing/storeContract";
import type { ObjType } from "../../src/engine";

test("the in-memory store satisfies the store contract", async () => {
  const results = await runStoreContract(async () => new MemoryStore(), "t-");
  expect(results.length).toBeGreaterThanOrEqual(14);
  expect(results.filter((r) => !r.ok)).toEqual([]);
});

// The contract is not vacuous: a store with one deliberate defect fails the check named for it. Each
// mutant is the MemoryStore with one method changed to what a plausible SQL store might do wrongly.

class SecondActiveRun extends MemoryStore {
  override async createRun(run: Run): Promise<CreateRunResult> {
    this.runs.set(run.id, structuredClone(run));
    return { ok: true };
  }
}
class StaleTakeover extends MemoryStore {
  // the plan's first claim statement: also takes over a running run
  override async claimRun(id: string, nowIso: string): Promise<boolean> {
    const run = this.runs.get(id);
    if (run?.status !== "running") return super.claimRun(id, nowIso);
    run.claimedAt = nowIso;
    return true;
  }
}
class AgeByClaimOnly extends MemoryStore {
  // ruling F2's first SQL shape, `claimed_at < ?`, which a NULL claim never satisfies
  override async failStaleRun(id: string, staleBeforeIso: string, patch: FailPatch): Promise<boolean> {
    return this.runs.get(id)?.claimedAt ? super.failStaleRun(id, staleBeforeIso, patch) : false;
  }
}
class UnguardedFinish extends MemoryStore {
  override async finishRun(id: string, patch: FinishPatch): Promise<boolean> {
    const run = this.runs.get(id);
    if (!run) return false;
    Object.assign(run, structuredClone(patch));
    return true;
  }
}
class RowsWithAudit extends MemoryStore {
  override async listObjectRows(runId: string): Promise<ObjectRow[]> {
    return [...(this.results.get(runId)?.values() ?? [])].sort((a, b) => a.seq - b.seq).map((r) => structuredClone(r));
  }
}
/** Keys objects as a case-insensitive, PAD SPACE collation would compare their names. */
class FoldedNames extends MemoryStore {
  private static fold(objType: ObjType, objName: string): string {
    return objectKey(objType, objName).toLowerCase().trimEnd();
  }
  override async replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void> {
    const stored = this.results.get(runId) ?? new Map<string, ObjectResult>();
    this.results.set(runId, stored);
    for (const r of results) stored.set(FoldedNames.fold(r.objType, r.objName), { ...structuredClone(r), runId });
  }
  override async getObjectResult(runId: string, objType: ObjType, objName: string): Promise<ObjectResult | null> {
    const r = this.results.get(runId)?.get(FoldedNames.fold(objType, objName));
    return r ? structuredClone(r) : null;
  }
}
class HistoryKeepsExcluded extends MemoryStore {
  override async objectHistory(objType: ObjType, objName: string, _excludeRunId: string, limit: number): Promise<HistoryEntry[]> {
    return super.objectHistory(objType, objName, "", limit);
  }
}
/** The brief's first wording of the history check: other issues only (ruling F29: other runs, any issue). */
class HistoryOtherIssuesOnly extends MemoryStore {
  override async objectHistory(objType: ObjType, objName: string, excludeRunId: string, limit: number): Promise<HistoryEntry[]> {
    const issue = this.runs.get(excludeRunId)?.issueId;
    return (await super.objectHistory(objType, objName, excludeRunId, 1000)).filter((e) => e.issueId !== issue).slice(0, limit);
  }
}
class AliasedRuns extends MemoryStore {
  override async getRun(id: string): Promise<Run | null> {
    return this.runs.get(id) ?? null;
  }
}
class LatestByInsertion extends MemoryStore {
  override async latestRunForIssue(issueId: string): Promise<Run | null> {
    const last = [...this.runs.values()].filter((r) => r.issueId === issueId).at(-1);
    return last ? structuredClone(last) : null;
  }
}
class OverwrittenDecisions extends MemoryStore {
  override async appendDecision(d: Decision): Promise<void> {
    this.decisions.set(d.id, structuredClone(d));
  }
}
class DecisionsByInsertion extends MemoryStore {
  override async listDecisions(runId: string): Promise<Decision[]> {
    return [...this.decisions.values()].filter((d) => d.runId === runId).map((d) => structuredClone(d));
  }
}
class RecordJobNotKept extends MemoryStore {
  // a claim that forgets the job id: every delivery of a record job looks new (ruling F23)
  override async claimRecordJob(id: string): Promise<boolean> {
    return this.runs.has(id);
  }
}
class SettingsWithoutDefault extends MemoryStore {
  override async getSettings(projectId: string): Promise<Settings> {
    return this.settings.get(projectId) ?? { projectId, independentApproval: false, allowDemoRuns: true, confluenceSpaceId: null };
  }
}
class DemoRunsOffByDefault extends MemoryStore {
  override async getSettings(projectId: string): Promise<Settings> {
    return this.settings.get(projectId) ?? { projectId, independentApproval: true, allowDemoRuns: false, confluenceSpaceId: null };
  }
}
class SettingsRowOverwritten extends MemoryStore {
  // the lost update of the Task 13 minor (ruling P24): a toggle writes the whole row, the other toggle back to its default
  override async updateSettings(projectId: string, patch: SettingsPatch): Promise<void> {
    this.settings.set(projectId, { projectId, independentApproval: true, allowDemoRuns: true, confluenceSpaceId: null, ...patch });
  }
}
class HeaderOnRead extends MemoryStore {
  // getRun hands out the header (final fix wave, I2): a large header could block a start again
  override async getRun(id: string): Promise<Run | null> {
    const run = this.runs.get(id);
    return run ? (JSON.parse(JSON.stringify(run)) as Run) : null;
  }
}
class ObjectsTotalLost extends MemoryStore {
  // finishRun forgets the engine's object count (final fix wave, M16)
  override async finishRun(id: string, patch: FinishPatch): Promise<boolean> {
    return super.finishRun(id, { ...patch, objectsTotal: null });
  }
}
class SelfApprovalLost extends MemoryStore {
  // the history drops a decision's self-approval flag (final fix wave, M3)
  override async objectHistory(objType: ObjType, objName: string, excludeRunId: string, limit: number): Promise<HistoryEntry[]> {
    return (await super.objectHistory(objType, objName, excludeRunId, limit)).map((e) => ({ ...e, selfApproval: false }));
  }
}

// plan 3, Task 4 (ruling P3-7): the record page ids of an issue's runs
class PageIdsOfEveryIssue extends MemoryStore {
  // the issue is not compared: every run's page is listed
  override async recordPageIds(_issueId: string, limit: number): Promise<string[]> {
    const ids = [...this.runs.values()].map((r) => r.recordPageId ?? "").filter((id) => id !== "");
    return [...new Set(ids)].slice(0, Math.max(0, limit));
  }
}
class PageIdsOldestFirst extends MemoryStore {
  override async recordPageIds(issueId: string, limit: number): Promise<string[]> {
    return (await super.recordPageIds(issueId, 1000)).reverse().slice(0, Math.max(0, limit));
  }
}
class PageIdsWithBlank extends MemoryStore {
  // "" is kept as an id
  override async recordPageIds(issueId: string, limit: number): Promise<string[]> {
    const ids = [...this.runs.values()].filter((r) => r.issueId === issueId && r.recordPageId !== null)
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0)).map((r) => r.recordPageId as string);
    return [...new Set(ids)].slice(0, Math.max(0, limit));
  }
}
const PAGE_IDS = "the record page ids of an issue's runs, newest run first, each once, to the limit (plan 3, Task 4, ruling P3-7)";

// plan 3, Task 5: the previous done run, and the two new fields
const PREVIOUS = "previous done run skips failed and later runs";
const startOrder = (a: Run, b: Run): number => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
class PreviousOfAnyStatus extends MemoryStore {
  // a failed run counts as a previous run
  override async previousDoneRun(issueId: string, beforeRunId: string): Promise<Run | null> {
    const before = this.runs.get(beforeRunId);
    if (!before) return null;
    const found = [...this.runs.values()].filter((r) => r.issueId === issueId && startOrder(r, before) < 0).sort(startOrder).at(-1);
    return found ? { ...structuredClone(found), auditHeader: null } : null;
  }
}
class PreviousIsLatestDone extends MemoryStore {
  // the latest done run of the issue, a later one included
  override async previousDoneRun(issueId: string, beforeRunId: string): Promise<Run | null> {
    const found = [...this.runs.values()].filter((r) => r.issueId === issueId && r.status === "done" && r.id !== beforeRunId).sort(startOrder).at(-1);
    return found ? { ...structuredClone(found), auditHeader: null } : null;
  }
}
class PreviousByTimeOnly extends MemoryStore {
  // `started_at < ?` alone: a run of the same start time and a smaller id is missed
  override async previousDoneRun(issueId: string, beforeRunId: string): Promise<Run | null> {
    const before = this.runs.get(beforeRunId);
    if (!before) return null;
    const found = [...this.runs.values()].filter((r) => r.issueId === issueId && r.status === "done" && r.startedAt < before.startedAt).sort(startOrder).at(-1);
    return found ? { ...structuredClone(found), auditHeader: null } : null;
  }
}
class PreviousWithHeader extends MemoryStore {
  override async previousDoneRun(issueId: string, beforeRunId: string): Promise<Run | null> {
    const found = await super.previousDoneRun(issueId, beforeRunId);
    return found ? structuredClone(this.runs.get(found.id)!) : null;
  }
}
class CarriedFromLost extends MemoryStore {
  // the column carried_from not written
  override async appendDecision(d: Decision): Promise<void> {
    return super.appendDecision({ ...d, carriedFrom: null });
  }
}
class FindingsHashLost extends MemoryStore {
  // the column findings_hash not written (its default '')
  override async replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void> {
    return super.replaceObjectResults(runId, results.map((r) => ({ ...r, findingsHash: "" })));
  }
}

class VersionOverwritten extends MemoryStore {
  // an upsert instead of an INSERT: a second version of a number replaces the first
  override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
    let versions = this.recordVersions.get(v.runId);
    if (!versions) this.recordVersions.set(v.runId, (versions = new Map()));
    versions.set(v.version, structuredClone(v));
    return true;
  }
}
class VersionsAsText extends MemoryStore {
  // the list ordered by the version as text (a VARCHAR column): 10 before 2
  override async listRecordVersions(runId: string): Promise<RecordVersion[]> {
    return (await super.listRecordVersions(runId)).sort((a, b) => (String(a.version) < String(b.version) ? -1 : 1));
  }
}
class VersionsNotKept extends MemoryStore {
  // an append that answers true and stores nothing
  override async appendRecordVersion(): Promise<boolean> {
    return true;
  }
}
const VERSIONS = "record versions: one per version number of a run, listed by number (plan 3, Task 7)";
const VERSION_JOB = "a record job appends one version per export, chained, and the record shows it (plan 3, Task 7)";

const MUTANTS: [defect: string, make: () => MemoryStore, failing: string][] = [
  ["a second active run per issue", () => new SecondActiveRun(), "of two simultaneous creates for one issue exactly one succeeds"],
  ["a stale running run taken over by a claim", () => new StaleTakeover(), "claim succeeds only for a queued run"],
  ["the age by the claim alone", () => new AgeByClaimOnly(), "a run's age is its claim, else its start, and a stale queued run is failed too"],
  ["an unguarded finish", () => new UnguardedFinish(), "finish changes only a running run, and only once"],
  ["rows that carry the audit", () => new RowsWithAudit(), "object rows come back in seq order and without the audit"],
  ["names compared without case and trailing blanks", () => new FoldedNames(), "object names that differ only in case or a trailing blank are different objects"],
  ["a history that keeps the excluded run", () => new HistoryKeepsExcluded(), "history excludes the given run and unfinished runs"],
  ["a history of other issues only", () => new HistoryOtherIssuesOnly(), "history lists done runs of other runs, any issue, newest first, with the latest decision"],
  ["runs handed out by reference", () => new AliasedRuns(), "create and get round-trip a run"],
  ["the latest run by insertion", () => new LatestByInsertion(), "latest run is the one started last"],
  ["decisions overwritten by id", () => new OverwrittenDecisions(), "decisions are append-only and ordered"],
  ["decisions in insertion order", () => new DecisionsByInsertion(), "decisions are append-only and ordered"],
  ["independent approval off by default", () => new SettingsWithoutDefault(), "settings default to independent approval and demo runs on"],
  ["demo runs off by default", () => new DemoRunsOffByDefault(), "settings default to independent approval and demo runs on"],
  ["a settings write that overwrites the other toggle", () => new SettingsRowOverwritten(), "settings round-trip, each toggle on its own (ruling P24)"],
  ["a run read with its header", () => new HeaderOnRead(), "getRun and latestRunForIssue never carry the header; getRunHeader reads it"],
  ["a finish that loses the object count", () => new ObjectsTotalLost(), "getRun and latestRunForIssue never carry the header; getRunHeader reads it"],
  ["a history without the self-approval flag", () => new SelfApprovalLost(), "history lists done runs of other runs, any issue, newest first, with the latest decision"],
  ["a record job claim that forgets the job id", () => new RecordJobNotKept(), "a record job is claimed once per job id (ruling F23)"],
  ["a record job claim that forgets the job id, through the record job", () => new RecordJobNotKept(), "a redelivered record job attaches once (ruling F23)"],
  ["record page ids of every issue", () => new PageIdsOfEveryIssue(), PAGE_IDS],
  ["record page ids oldest first", () => new PageIdsOldestFirst(), PAGE_IDS],
  ["a blank record page id listed", () => new PageIdsWithBlank(), PAGE_IDS],
  ["a previous run of any status", () => new PreviousOfAnyStatus(), PREVIOUS],
  ["the latest done run as the previous one", () => new PreviousIsLatestDone(), PREVIOUS],
  ["a previous run by start time alone", () => new PreviousByTimeOnly(), PREVIOUS],
  ["a previous run read with its header", () => new PreviousWithHeader(), PREVIOUS],
  ["a decision's origin lost", () => new CarriedFromLost(), "decisions are append-only and ordered"],
  ["an object's findings hash lost", () => new FindingsHashLost(), "replaceObjectResults twice leaves one set"],
  ["a record version overwritten by number", () => new VersionOverwritten(), VERSIONS],
  ["record versions ordered as text", () => new VersionsAsText(), VERSIONS],
  ["record versions not kept", () => new VersionsNotKept(), VERSIONS],
  ["record versions not kept, through the record job", () => new VersionsNotKept(), VERSION_JOB],
];

test.each(MUTANTS)("the contract catches %s", async (_defect, make, failing) => {
  const results = await runStoreContract(async () => make(), "m-");
  expect(results.map((r) => r.name)).toContain(failing);
  expect(results.find((r) => r.name === failing)).toMatchObject({ ok: false });
});

/** Records every key the contract writes by, and every object name it stores. */
class KeyWatch extends MemoryStore {
  readonly keys: string[] = [];
  readonly names: string[] = [];
  override async createRun(run: Run): Promise<CreateRunResult> {
    this.keys.push(run.id, run.issueId, run.projectId);
    return super.createRun(run);
  }
  override async replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void> {
    this.keys.push(runId, ...results.map((r) => r.runId));
    this.names.push(...results.map((r) => r.objName), ...results.map((r) => r.audit.obj_name));
    return super.replaceObjectResults(runId, results);
  }
  override async appendDecision(d: Decision): Promise<void> {
    this.keys.push(d.id, d.runId);
    this.names.push(d.objName);
    return super.appendDecision(d);
  }
  override async updateSettings(projectId: string, patch: SettingsPatch): Promise<void> {
    this.keys.push(projectId);
    return super.updateSettings(projectId, patch);
  }
  override async claimRecordJob(id: string, jobId: string): Promise<boolean> {
    this.keys.push(id, jobId);
    return super.claimRecordJob(id, jobId);
  }
}

test("every key the contract writes by starts with the prefix and fits the schema's 32 characters", async () => {
  const stores: KeyWatch[] = [];
  const results = await runStoreContract(async () => {
    const s = new KeyWatch();
    stores.push(s);
    return s;
  }, "contract-");
  expect(results.filter((r) => !r.ok)).toEqual([]);
  const keys = stores.flatMap((s) => s.keys);
  expect(keys.length).toBeGreaterThan(100);
  expect(keys.filter((k) => !k.startsWith("contract-") || k.length > 32)).toEqual([]);
  // plan 2, Task 8: the contract runs on the dev site's real store, so no name it stores may be a real
  // object's; the one exception is the wave-level acknowledgement's empty name (a decision, no object)
  const names = stores.flatMap((s) => s.names);
  expect(names.length).toBeGreaterThan(30);
  expect(names.filter((n) => n !== "" && !n.startsWith("contract-"))).toEqual([]);
  expect(names.filter((n) => n === "").length).toBe(1);
});

test("two contract runs on one store do not collide", async () => {
  const shared = new MemoryStore();
  const first = await runStoreContract(async () => shared, "contract-");
  const second = await runStoreContract(async () => shared, "contract-");
  expect([...first, ...second].filter((r) => !r.ok)).toEqual([]);
});

describe("fakes", () => {
  const gate: GateState = { status: "blocked", reason: "reviews_open", runId: "r1", waveVerdict: "review", fails: 0, rejected: 0, openReviews: 2 };

  test("makeDeps wires a memory store, the bundled demo and fakes that record what happened", async () => {
    const deps = makeDeps();
    expect(deps.store).toBeInstanceOf(MemoryStore);
    expect([deps.demo.old.length, deps.demo.new.length, deps.demo.fixed.length].every((n) => n > 0)).toBe(true);
    const a = deps.ids.next();
    const b = deps.ids.next();
    expect([a, b]).toEqual([`${"0".repeat(31)}1`, `${"0".repeat(31)}2`]);
    expect(deps.clock.now()).toBe("2026-12-01T10:00:00.000Z");
    deps.clock.advance(16 * 60 * 1000);
    expect(deps.clock.now()).toBe("2026-12-01T10:16:00.000Z");
    await deps.queue.enqueueRun("r1");
    await deps.queue.enqueueRecord("r1", "de", "job-1", "10000");
    expect(deps.queue.runs).toEqual(["r1"]);
    expect(deps.queue.records).toEqual([{ runId: "r1", lang: "de", jobId: "job-1", projectId: "10000" }]);
    await deps.jira.mirrorGate("10001", gate, { isDemo: true, identicalInputs: false });
    expect(deps.jira.mirrored).toEqual([{ issueId: "10001", gate, marks: { isDemo: true, identicalInputs: false } }]);
  });

  test("makeDeps takes any part from the caller", () => {
    const store = new MemoryStore();
    const clock = fixedClock("2027-01-01T00:00:00.000Z");
    const deps = makeDeps({ store, clock, queue: fakeQueue(), ids: counterIds() });
    expect(deps.store).toBe(store);
    expect(deps.clock.now()).toBe("2027-01-01T00:00:00.000Z");
  });

  test("fakeJira lists, downloads and attaches, and an attachment without bytes cannot be read", async () => {
    const atts = [{ id: "1", filename: "old.zip", size: 3, created: "2026-12-01T09:00:00.000Z" }];
    const jira = fakeJira(atts, { "1": new Uint8Array([1, 2, 3]) });
    expect(await jira.listAttachments("10001")).toEqual(atts);
    expect(await jira.downloadAttachment("1")).toEqual(new Uint8Array([1, 2, 3]));
    await expect(jira.downloadAttachment("2")).rejects.toThrow("cannot be read");
    await expect(jira.downloadAttachment("toString")).rejects.toThrow("cannot be read");
    const id = await jira.attachText("10001", "record.md", "# Record");
    expect(jira.attached).toEqual([{ issueId: "10001", filename: "record.md", text: "# Record", id }]);
  });

  test("fixedClock refuses a time that does not parse", () => {
    expect(() => fixedClock("soon")).toThrow("not a time");
  });
});
