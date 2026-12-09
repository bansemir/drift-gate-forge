// What a fake SQL client can show about the Forge SQL store (plan 2, Task 8): the statements, their
// parameters, the row mapping and the error mapping. The store's behaviour is the store contract's,
// which runs against the real Forge SQL on the site (`diag({check: "storeContract"})`); no fake here
// emulates SQL, so none of these tests stands in for the contract.
import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  deleteByPrefix, duplicateKey, isMissingColumn, isMissingTable, isTransientConflict, isTransportFailure, objKey, PREVIOUS_DONE_RUN_SQL, READY_PROBE, SqlStore, sqlErrorInfo,
  startsWithPattern, type SqlExecutor, type SqlValue,
} from "../../src/app/adapters/sqlStore";
import { makeDeps } from "../../src/app/testing/fakes";
import { executeRun } from "../../src/app/usecases/executeRun";
import { MIGRATIONS } from "../../src/app/forge/migrations";
import type { Decision, ObjectResult, Run } from "../../src/app/domain/types";
import { defaultWaveConfig } from "../../src/engine";

interface Call { kind: "select" | "update"; statement: string; params: SqlValue[] }
type Answer = unknown[] | number | Error;

/** A SQL client that records every statement and answers from `script` (first matching entry, used once unless `keep`). */
class FakeSql implements SqlExecutor {
  readonly calls: Call[] = [];
  private readonly script: { match: RegExp; answer: Answer; keep?: boolean }[] = [];
  on(match: RegExp, answer: Answer, keep = false): this {
    this.script.push({ match, answer, keep });
    return this;
  }
  private answer(statement: string): Answer | undefined {
    const i = this.script.findIndex((s) => s.match.test(statement));
    if (i < 0) return undefined;
    const entry = this.script[i]!;
    if (!entry.keep) this.script.splice(i, 1);
    return entry.answer;
  }
  async select<T>(statement: string, params: readonly SqlValue[]): Promise<T[]> {
    this.calls.push({ kind: "select", statement, params: [...params] });
    const a = this.answer(statement);
    if (a instanceof Error) throw a;
    return (Array.isArray(a) ? a : []) as T[];
  }
  async update(statement: string, params: readonly SqlValue[]): Promise<number> {
    this.calls.push({ kind: "update", statement, params: [...params] });
    const a = this.answer(statement);
    if (a instanceof Error) throw a;
    return typeof a === "number" ? a : 1;
  }
}

/** An error shaped as @forge/sql's ForgeSQLAPIError: the API body's `debug` lands in `context`. */
function sqlError(errno: number, code: string, sqlMessage: string): Error {
  return Object.assign(new Error("Failed to execute query"), { code: "SQL_EXECUTION_ERROR", context: { debug: { code, errno, sqlMessage, sqlState: "23000" } } });
}
const dupActive = () => sqlError(1062, "ER_DUP_ENTRY", "Duplicate entry '10001' for key 'runs.uq_runs_active'");
const dupPrimary = () => sqlError(1062, "ER_DUP_ENTRY", "Duplicate entry 'r1' for key 'runs.PRIMARY'");
const conflict = () => sqlError(9007, "ER_UNKNOWN", "Write conflict, txnStartTS=1, conflictStartTS=2, conflictCommitTS=3 [try again later]");
const missing = () => sqlError(1146, "ER_NO_SUCH_TABLE", "Table 'forge_db.settings' doesn't exist");
const missingColumn = () => sqlError(1054, "ER_BAD_FIELD_ERROR", "Unknown column 'record_job_id' in 'field list'");

const noPause = async () => {};
const store = (sql: FakeSql, migrate: () => Promise<unknown> = async () => []) => new SqlStore({ sql, migrate, pause: noPause, log: () => {} });
/** What the runtime's fetch throws when the connection is gone (seen on the site after a long engine call). */
const fetchFailed = () => new TypeError("fetch failed");

function run(over: Partial<Run> = {}): Run {
  return {
    id: "r1", issueId: "10001", issueKey: "SAP-1", projectId: "10000", status: "queued", isDemo: false, demoStep: null,
    startedBy: "acct-a", startedAt: "2026-12-01T10:00:00.000Z", claimedAt: null, finishedAt: null, config: defaultWaveConfig(),
    oldAttachmentId: "1", newAttachmentId: "2", oldName: "old.zip", newName: "new.zip", sha256Old: "", sha256New: "", identicalInputs: false,
    catalogVersion: "c", engineVersion: "e", waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "",
    recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "", ...over,
  };
}

const placeholders = (statement: string): number => (statement.match(/\?/g) ?? []).length;

describe("the record page ids of an issue's runs (plan 3, Task 4, ruling P3-7)", () => {
  test("one select by the issue, newest run first, the limit inlined; rows without a page are left out and an id comes once", async () => {
    const sql = new FakeSql().on(/^SELECT record_page_id FROM runs/, [
      { record_page_id: "4456450" }, { record_page_id: null }, { record_page_id: "" }, { record_page_id: "65538" }, { record_page_id: "4456450" },
    ]);
    expect(await store(sql).recordPageIds("10001", 50)).toEqual(["4456450", "65538"]);
    expect(sql.calls).toEqual([{
      kind: "select",
      statement: "SELECT record_page_id FROM runs WHERE issue_id = ? AND record_page_id IS NOT NULL AND record_page_id <> '' ORDER BY started_at DESC, run_id DESC LIMIT 50",
      params: ["10001"],
    }]);
  });

  test("a limit below 1 or not a number asks nothing; a fraction is cut", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    expect(await s.recordPageIds("10001", 0)).toEqual([]);
    expect(await s.recordPageIds("10001", -3)).toEqual([]);
    expect(await s.recordPageIds("10001", Number.NaN)).toEqual([]);
    expect(sql.calls).toEqual([]);
    await s.recordPageIds("10001", 2.9);
    expect(sql.calls[0]!.statement).toMatch(/ LIMIT 2$/);
  });
});

describe("statements", () => {
  test("every statement binds one value per placeholder, is one statement and never compares an object name", async () => {
    const sql = new FakeSql().on(/^SELECT r\.run_id/, [{ run_id: "r0", issue_id: "1", issue_key: "K-1", finished_at: "t", is_demo: 0, demo_step: null, verdict: "pass", obj_type: "CLAS", obj_name: "ZCL_A" }]);
    const s = store(sql);
    const result: ObjectResult = {
      runId: "r1", seq: 0, objType: "CLAS", objName: "ZCL_A", change: "changed", verdict: "review", fails: 0, reviews: 1, infos: 0,
      notAudited: false, fileHashOld: "a", fileHashNew: "b", findingsHash: "f", truncated: false,
      audit: { obj_type: "CLAS", obj_name: "ZCL_A", change: "changed", verdict: "review", findings: [], format_drift: [], containers: [], files_old: [], files_new: [], not_audited_reason_en: "", not_audited_reason_de: "" },
    };
    const d: Decision = { id: "d1", runId: "r1", objType: "CLAS", objName: "ZCL_A", decision: "approved", accountId: "acct-b", decidedAt: "t", comment: "", selfApproval: false, carriedFrom: null };
    await s.ready();
    await s.createRun(run());
    await s.getRun("r1");
    await s.latestRunForIssue("10001");
    await s.getRunHeader("r1");
    await s.claimRun("r1", "t");
    await s.finishRun("r1", { status: "done", finishedAt: "t", sha256Old: "a", sha256New: "b", identicalInputs: false, waveVerdict: "pass", auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "" });
    await s.failStaleRun("r1", "t", { finishedAt: "t", errorCode: "run_interrupted", errorEn: "e", errorDe: "d" });
    await s.setRunRecord("r1", { recordAttachmentId: "9" });
    await s.setRunRecord("r1", { recordPageId: "65538", recordPageUrl: "https://x.atlassian.net/wiki/spaces/QA/pages/65538/T", recordNotice: "" });
    await s.claimRecordJob("r1", "j1");
    await s.replaceObjectResults("r1", [result]);
    await s.listObjectRows("r1");
    await s.getObjectResult("r1", "CLAS", "ZCL_A");
    await s.appendDecision(d);
    await s.listDecisions("r1");
    await s.objectHistory("CLAS", "ZCL_A", "r1", 5);
    await s.previousDoneRun("10001", "r1");
    await s.recordPageIds("10001", 50);
    await s.getSettings("p");
    await s.updateSettings("p", { independentApproval: true });
    await s.updateSettings("p", { allowDemoRuns: false, independentApproval: false });
    await s.updateSettings("p", { confluenceSpaceId: "4259844" });
    expect(sql.calls.length).toBeGreaterThanOrEqual(20);
    for (const c of sql.calls) {
      expect(placeholders(c.statement), c.statement).toBe(c.params.length);
      expect(c.statement, c.statement).not.toContain(";");
      // no condition (WHERE, ON) compares obj_name: a folding collation would merge two objects
      const conditions = c.statement.split(/\b(?:WHERE|ON(?! DUPLICATE))\b/).slice(1).join(" ");
      expect(conditions, c.statement).not.toMatch(/obj_name/);
    }
  });

  test("a run created queued or running holds its issue in active_issue_id; a run created done or failed does not", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    for (const status of ["queued", "running", "done", "failed"] as const) await s.createRun(run({ id: status, status }));
    expect(sql.calls.map((c) => c.params.at(-1))).toEqual(["10001", "10001", null, null]);
    expect(sql.calls[0]!.statement).toMatch(/active_issue_id\) VALUES/);
  });

  test("the guarded updates: a claim takes only a queued run, finish only a running run, and both ends free the issue", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    await s.claimRun("r1", "t");
    await s.finishRun("r1", { status: "failed", finishedAt: "t", sha256Old: "", sha256New: "", identicalInputs: false, waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: "x", errorEn: "", errorDe: "" });
    await s.failStaleRun("r1", "limit", { finishedAt: "t", errorCode: "run_not_started", errorEn: "e", errorDe: "d" });
    const [claim, finish, fail] = sql.calls.map((c) => c.statement);
    expect(claim).toMatch(/WHERE run_id = \? AND status = 'queued'$/);
    expect(finish).toMatch(/active_issue_id = NULL WHERE run_id = \? AND status = 'running'$/);
    expect(fail).toMatch(/active_issue_id = NULL WHERE run_id = \? AND status IN \('queued', 'running'\) AND COALESCE\(claimed_at, started_at\) < \?$/);
    expect(sql.calls[2]!.params.slice(-2)).toEqual(["r1", "limit"]);
  });

  test("the record job's claim is guarded by the job id: one changed row is the claim, none a redelivery (ruling F23)", async () => {
    const sql = new FakeSql().on(/^UPDATE runs SET record_job_id/, 1).on(/^UPDATE runs SET record_job_id/, 0);
    const s = store(sql);
    expect(await s.claimRecordJob("r1", "j1")).toBe(true);
    expect(await s.claimRecordJob("r1", "j1")).toBe(false);
    expect(sql.calls[0]).toEqual({
      kind: "update", statement: "UPDATE runs SET record_job_id = ? WHERE run_id = ? AND (record_job_id IS NULL OR record_job_id <> ?)", params: ["j1", "r1", "j1"],
    });
    // sent again after a lost request: the run holding this job id means the first request was applied
    const applied = new FakeSql().on(/^UPDATE runs SET record_job_id/, fetchFailed()).on(/^UPDATE runs SET record_job_id/, 0)
      .on(/^SELECT record_job_id FROM runs WHERE run_id/, [{ record_job_id: "j1" }]);
    expect(await store(applied).claimRecordJob("r1", "j1")).toBe(true);
    expect(applied.calls.map((c) => c.params)).toEqual([["j1", "r1", "j1"], ["j1", "r1", "j1"], ["r1"]]);
    const other = new FakeSql().on(/^UPDATE runs SET record_job_id/, fetchFailed()).on(/^UPDATE runs SET record_job_id/, 0)
      .on(/^SELECT record_job_id FROM runs WHERE run_id/, [{ record_job_id: "j2" }]);
    expect(await store(other).claimRecordJob("r1", "j1")).toBe(false);
    const lost = new FakeSql().on(/^UPDATE runs SET record_job_id/, fetchFailed(), true);
    await expect(store(lost).claimRecordJob("r1", "j1")).rejects.toThrow(/fetch failed/);
  });

  test("an upsert binds the audit once and repeats it with VALUES(), keyed by the SHA-256 of the object key", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    const audit = { marker: "x".repeat(1000) };
    const name = "ZCL_A ";
    await s.replaceObjectResults("r1", [
      { runId: "r1", seq: 3, objType: "CLAS", objName: name, change: "new", verdict: "pass", fails: 0, reviews: 0, infos: 0, notAudited: true, fileHashOld: "", fileHashNew: "h", findingsHash: "", truncated: true, audit: audit as never },
      { runId: "r1", seq: 4, objType: "CLAS", objName: "zcl_a", change: "new", verdict: "pass", fails: 0, reviews: 0, infos: 0, notAudited: false, fileHashOld: "", fileHashNew: "h", findingsHash: "g", truncated: false, audit: audit as never },
    ]);
    expect(sql.calls).toHaveLength(2);
    const [first] = sql.calls;
    expect(first!.params.filter((p) => typeof p === "string" && p.includes("xxxx"))).toHaveLength(1);
    expect(first!.statement).toMatch(/ON DUPLICATE KEY UPDATE .*audit = VALUES\(audit\)$/);
    expect(first!.params[1]).toBe(createHash("sha256").update("CLAS:ZCL_A ").digest("hex"));
    expect(first!.params[1]).toBe(objKey("CLAS", name));
    expect(sql.calls[1]!.params[1]).not.toBe(first!.params[1]);
    expect(first!.params.slice(10, 15)).toEqual([1, "", "h", "", 1]);
    expect(sql.calls[1]!.params.slice(10, 15)).toEqual([0, "", "h", "g", 0]);
    expect(first!.statement).toMatch(/file_hash_new, findings_hash, truncated, audit\) VALUES/);
    expect(first!.statement).toMatch(/findings_hash = VALUES\(findings_hash\)/);
  });

  test("history with a limit of 0 sends nothing; LIMIT is written as an integer", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    expect(await s.objectHistory("CLAS", "Z", "r", 0)).toEqual([]);
    expect(await s.objectHistory("CLAS", "Z", "r", -3)).toEqual([]);
    expect(sql.calls).toEqual([]);
    await s.objectHistory("CLAS", "Z", "r", 2.9);
    expect(sql.calls[0]!.statement).toMatch(/LIMIT 2$/);
  });

  test("record versions (plan 3, Task 7): one INSERT, a duplicate key answers false, another error is passed on; the list is ordered by version", async () => {
    const v = { runId: "r1", version: 2, digest: "d".repeat(64), prevDigest: "p".repeat(64), createdAt: "2026-12-01T10:00:00.000Z" };
    const sql = new FakeSql();
    expect(await store(sql).appendRecordVersion(v)).toBe(true);
    expect(sql.calls[0]).toEqual({
      kind: "update", statement: "INSERT INTO record_versions (run_id, version, digest, prev_digest, created_at) VALUES (?, ?, ?, ?, ?)",
      params: ["r1", 2, "d".repeat(64), "p".repeat(64), "2026-12-01T10:00:00.000Z"],
    });
    const dup = sqlError(1062, "ER_DUP_ENTRY", "Duplicate entry 'r1-2' for key 'record_versions.PRIMARY'");
    expect(await store(new FakeSql().on(/^INSERT INTO record_versions/, dup)).appendRecordVersion(v)).toBe(false);
    // never sent twice: a request lost in transport is passed on (the record job reads the versions back)
    const lost = new FakeSql().on(/^INSERT INTO record_versions/, new TypeError("fetch failed"));
    await expect(store(lost).appendRecordVersion(v)).rejects.toThrow(/fetch failed/);
    expect(lost.calls).toHaveLength(1);
    const rows = new FakeSql().on(/FROM record_versions WHERE run_id/, [
      { run_id: "r1", version: "1", digest: "a", prev_digest: "", created_at: "t1" }, { run_id: "r1", version: 2, digest: "b", prev_digest: "a", created_at: "t2" },
    ]);
    expect(await store(rows).listRecordVersions("r1")).toEqual([
      { runId: "r1", version: 1, digest: "a", prevDigest: "", createdAt: "t1" }, { runId: "r1", version: 2, digest: "b", prevDigest: "a", createdAt: "t2" },
    ]);
    expect(rows.calls[0]).toEqual({ kind: "select", statement: "SELECT run_id, version, digest, prev_digest, created_at FROM record_versions WHERE run_id = ? ORDER BY version", params: ["r1"] });
  });

  test("the clean-up by prefix escapes LIKE's wildcards and refuses an empty prefix", async () => {
    expect(startsWithPattern("contract-")).toBe("contract-%");
    expect(startsWithPattern("a_b%c\\")).toBe("a\\_b\\%c\\\\%");
    const sql = new FakeSql();
    expect(await deleteByPrefix("cost-", sql)).toEqual({ decisions: 1, object_results: 1, record_versions: 1, runs: 1, settings: 1 });
    expect(sql.calls.every((c) => c.params[0] === "cost-%")).toBe(true);
    await expect(deleteByPrefix("", sql)).rejects.toThrow(/empty prefix/);
  });
});

describe("rows", () => {
  const row = {
    run_id: "r1", issue_id: "10001", issue_key: "SAP-1", project_id: "10000", status: "done", is_demo: "1", demo_step: 2, started_by: "a",
    started_at: "t0", claimed_at: "t1", finished_at: "t2", config: JSON.stringify(defaultWaveConfig()), old_attachment_id: null,
    new_attachment_id: null, old_name: "o", new_name: "n", sha256_old: "a", sha256_new: "a", identical_inputs: 1, catalog_version: "c",
    engine_version: "e", wave_verdict: "review", objects_total: "11", error_code: null, error_en: "", error_de: "",
    record_attachment_id: "7", record_page_id: "65538", record_page_url: "https://x.atlassian.net/wiki/spaces/QA/pages/65538/T", record_notice: "link_failed",
  };

  test("a run row maps to the Run: flags from TINYINT (number or string), the demo step, the object count, JSON columns parsed, no header", async () => {
    const sql = new FakeSql().on(/FROM runs WHERE run_id/, [row]);
    const s = store(sql);
    expect(await s.getRun("r1")).toEqual({
      id: "r1", issueId: "10001", issueKey: "SAP-1", projectId: "10000", status: "done", isDemo: true, demoStep: 2, startedBy: "a",
      startedAt: "t0", claimedAt: "t1", finishedAt: "t2", config: defaultWaveConfig(), oldAttachmentId: null, newAttachmentId: null,
      oldName: "o", newName: "n", sha256Old: "a", sha256New: "a", identicalInputs: true, catalogVersion: "c", engineVersion: "e",
      waveVerdict: "review", auditHeader: null, objectsTotal: 11, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: "7", recordPageId: "65538",
      recordPageUrl: "https://x.atlassian.net/wiki/spaces/QA/pages/65538/T", recordNotice: "link_failed",
    });
    // a run stored before plan 3, Task 3's migrations reads with no page link and no notice
    expect(await store(new FakeSql().on(/FROM runs WHERE run_id/, [{ ...row, record_page_url: null, record_notice: null }])).getRun("r1"))
      .toMatchObject({ recordPageUrl: null, recordNotice: "" });
    expect(await store(new FakeSql()).getRun("r1")).toBeNull();
    expect(await store(new FakeSql().on(/FROM runs WHERE run_id/, [{ ...row, objects_total: null }])).getRun("r1")).toMatchObject({ objectsTotal: null });
    // the archive reader's warning count (fix round of 2026-12, migration v016): a number as the driver gives it (a string too), NULL or no column at all (a run stored before) reads as null
    expect(await store(new FakeSql().on(/FROM runs WHERE run_id/, [{ ...row, reader_warnings: 4 }])).getRun("r1")).toMatchObject({ readerWarnings: 4 });
    expect(await store(new FakeSql().on(/FROM runs WHERE run_id/, [{ ...row, reader_warnings: "2" }])).getRun("r1")).toMatchObject({ readerWarnings: 2 });
    expect(await store(new FakeSql().on(/FROM runs WHERE run_id/, [{ ...row, reader_warnings: null }])).getRun("r1")).toMatchObject({ readerWarnings: null });
    expect(await store(new FakeSql().on(/FROM runs WHERE run_id/, [row])).getRun("r1")).toMatchObject({ readerWarnings: null });
    // the header is never read with a run (final fix wave, I2): neither getRun nor latestRunForIssue names the column
    await s.latestRunForIssue("10001");
    expect(sql.calls.map((c) => c.statement).filter((t) => t.includes("audit_header"))).toEqual([]);
  });

  test("previousDoneRun: one statement over the issue's done runs before the given one, the newest first, without the header (plan 3, Task 5)", async () => {
    const sql = new FakeSql().on(/JOIN runs b ON b\.run_id = \?/, [row]);
    expect(await store(sql).previousDoneRun("10001", "r9")).toMatchObject({ id: "r1", issueId: "10001", status: "done", auditHeader: null, demoStep: 2 });
    expect(sql.calls).toEqual([{ kind: "select", statement: PREVIOUS_DONE_RUN_SQL, params: ["r9", "10001"] }]);
    expect(PREVIOUS_DONE_RUN_SQL).toBe(
      "SELECT r.run_id, r.issue_id, r.issue_key, r.project_id, r.status, r.is_demo, r.demo_step, r.started_by, r.started_at, r.claimed_at, " +
        "r.finished_at, r.config, r.old_attachment_id, r.new_attachment_id, r.old_name, r.new_name, r.sha256_old, r.sha256_new, " +
        "r.identical_inputs, r.catalog_version, r.engine_version, r.wave_verdict, r.objects_total, r.error_code, r.error_en, r.error_de, " +
        "r.record_attachment_id, r.record_page_id, r.record_page_url, r.record_notice, r.reader_warnings FROM runs r JOIN runs b ON b.run_id = ? AND b.issue_id = r.issue_id " +
        "WHERE r.issue_id = ? AND r.status = 'done' AND (r.started_at < b.started_at OR (r.started_at = b.started_at AND r.run_id < b.run_id)) " +
        "ORDER BY r.started_at DESC, r.run_id DESC LIMIT 1",
    );
    expect(PREVIOUS_DONE_RUN_SQL).not.toContain("audit_header");
    expect(await store(new FakeSql()).previousDoneRun("10001", "r9")).toBeNull();
  });

  test("a decision's origin and an object's findings hash map from their columns; rows from before the migrations read as made here and without a hash (plan 3, Task 5)", async () => {
    const dec = { decision_id: "d1", run_id: "r2", obj_type: "CLAS", obj_name: "Z", decision: "approved", account_id: "a", decided_at: "t", comment: "", self_approval: 0 };
    const decisions = new FakeSql().on(/FROM decisions WHERE run_id/, [{ ...dec, carried_from: "r1" }, { ...dec, decision_id: "d2", carried_from: null }, { ...dec, decision_id: "d3" }]);
    expect((await store(decisions).listDecisions("r2")).map((d) => d.carriedFrom)).toEqual(["r1", null, null]);
    expect(decisions.calls[0]!.statement).toMatch(/^SELECT decision_id, .*self_approval, carried_from FROM decisions WHERE run_id = \?/);
    const obj = { run_id: "r1", seq: 0, obj_type: "CLAS", obj_name: "Z", change_kind: "changed", verdict: "review", fails: 0, reviews: 1, infos: 0, not_audited: 0, file_hash_old: "a", file_hash_new: "b" };
    const rows = new FakeSql().on(/FROM object_results WHERE run_id/, [{ ...obj, findings_hash: "f".repeat(64) }, { ...obj, obj_name: "Y", findings_hash: "" }, { ...obj, obj_name: "X" }]);
    expect((await store(rows).listObjectRows("r1")).map((r) => r.findingsHash)).toEqual(["f".repeat(64), "", ""]);
    expect(rows.calls[0]!.statement).toMatch(/file_hash_old, file_hash_new, findings_hash FROM object_results/);
    // appendDecision binds the origin, null for a decision made in its own run
    const appended = new FakeSql();
    const d: Decision = { id: "d", runId: "r2", objType: "CLAS", objName: "Z", decision: "approved", accountId: "a", decidedAt: "t", comment: "", selfApproval: true, carriedFrom: "r1" };
    await store(appended).appendDecision(d);
    await store(appended).appendDecision({ ...d, id: "e", carriedFrom: null });
    expect(appended.calls[0]!.statement).toBe(
      "INSERT INTO decisions (decision_id, run_id, obj_type, obj_name, decision, account_id, decided_at, comment, self_approval, carried_from, obj_key) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    expect(appended.calls.map((c) => c.params.slice(8, 10))).toEqual([[1, "r1"], [1, null]]);
  });

  test("getRunHeader reads the header column alone and parses it", async () => {
    const sql = new FakeSql().on(/^SELECT audit_header FROM runs WHERE run_id = \?$/, [{ audit_header: JSON.stringify({ wave_name: "w" }) }]);
    expect(await store(sql).getRunHeader("r1")).toEqual({ wave_name: "w" });
    expect(sql.calls).toEqual([{ kind: "select", statement: "SELECT audit_header FROM runs WHERE run_id = ?", params: ["r1"] }]);
    expect(await store(new FakeSql().on(/audit_header/, [{ audit_header: null }])).getRunHeader("r1")).toBeNull();
    expect(await store(new FakeSql()).getRunHeader("r1")).toBeNull();
  });

  test("getObjectResult compares the type and the name exactly in code, so a folding collation cannot hand out another object", async () => {
    const stored = { run_id: "r1", seq: 0, obj_type: "CLAS", obj_name: "zcl_a", change_kind: "new", verdict: "pass", fails: 0, reviews: 0, infos: 0, not_audited: 0, file_hash_old: "", file_hash_new: "", truncated: 0, audit: "{}" };
    expect(await store(new FakeSql().on(/FROM object_results/, [stored])).getObjectResult("r1", "CLAS", "ZCL_A")).toBeNull();
    expect(await store(new FakeSql().on(/FROM object_results/, [stored])).getObjectResult("r1", "CLAS", "zcl_a")).toMatchObject({ objName: "zcl_a", audit: {}, truncated: false });
  });

  test("history keeps each run's latest decision on the object (by time, then id) and the run's demo step", async () => {
    const hist = [
      { run_id: "r2", issue_id: "2", issue_key: "K-2", finished_at: "t2", is_demo: 1, demo_step: 1, verdict: "review", obj_type: "CLAS", obj_name: "Z" },
      { run_id: "r1", issue_id: "1", issue_key: "K-1", finished_at: "t1", is_demo: 0, demo_step: null, verdict: "fail", obj_type: "CLAS", obj_name: "Z" },
    ];
    const dec = (id: string, runId: string, at: string, decision: string, name = "Z", self = 0) =>
      ({ decision_id: id, run_id: runId, obj_type: "CLAS", obj_name: name, decision, account_id: `by-${id}`, decided_at: at, comment: "", self_approval: self });
    const sql = new FakeSql().on(/FROM object_results o JOIN runs r/, hist).on(/FROM decisions WHERE obj_key/, [
      // the latest (t5, then the greater id d3) is neither the first nor the last row; d9 names another object
      dec("d9", "r2", "t9", "approved", "z"), dec("d2", "r2", "t4", "approved"), dec("d3", "r2", "t5", "rejected", "Z", 1), dec("d1", "r2", "t5", "approved"),
    ]);
    const h = await store(sql).objectHistory("CLAS", "Z", "r0", 5);
    expect(h).toEqual([
      { runId: "r2", issueId: "2", issueKey: "K-2", finishedAt: "t2", isDemo: true, demoStep: 1, verdict: "review", decision: "rejected", decidedBy: "by-d3", decidedAt: "t5", selfApproval: true },
      { runId: "r1", issueId: "1", issueKey: "K-1", finishedAt: "t1", isDemo: false, demoStep: null, verdict: "fail", decision: null, decidedBy: null, decidedAt: null, selfApproval: false },
    ]);
    expect(sql.calls[1]!.params).toEqual([objKey("CLAS", "Z"), "r2", "r1"]);
  });

  test("settings default to both toggles on and map their TINYINT", async () => {
    expect(await store(new FakeSql()).getSettings("p")).toEqual({ projectId: "p", independentApproval: true, allowDemoRuns: true, confluenceSpaceId: null });
    const sql = new FakeSql().on(/FROM settings/, [{ project_id: "p", independent_approval: "0", allow_demo_runs: 1, confluence_space_id: "S" }]);
    expect(await store(sql).getSettings("p")).toEqual({ projectId: "p", independentApproval: false, allowDemoRuns: true, confluenceSpaceId: "S" });
  });

  test("setRunRecord is one COALESCE update of the fields the patch names; the notice \"\" is written, an empty patch writes nothing (plan 3, Task 3)", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    await s.setRunRecord("r1", { recordAttachmentId: "9", recordNotice: "page_pending" });
    await s.setRunRecord("r1", { recordPageId: "65538", recordPageUrl: "https://x/wiki/p", recordNotice: "" });
    await s.setRunRecord("r1", {});
    const statement =
      "UPDATE runs SET record_attachment_id = COALESCE(?, record_attachment_id), record_page_id = COALESCE(?, record_page_id), " +
      "record_page_url = COALESCE(?, record_page_url), record_notice = COALESCE(?, record_notice) WHERE run_id = ?";
    expect(sql.calls).toEqual([
      { kind: "update", statement, params: ["9", null, null, "page_pending", "r1"] },
      { kind: "update", statement, params: [null, "65538", "https://x/wiki/p", "", "r1"] },
    ]);
  });

  test("updateSettings writes the Confluence space alone: a new row with both toggles on, an existing row keeps them; null clears it (ruling F6)", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    await s.updateSettings("p", { confluenceSpaceId: "4259844" });
    await s.updateSettings("p", { confluenceSpaceId: null });
    await s.updateSettings("q", { independentApproval: false, confluenceSpaceId: "7" });
    const into = "INSERT INTO settings (project_id, independent_approval, allow_demo_runs, confluence_space_id) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE ";
    expect(sql.calls).toEqual([
      { kind: "update", params: ["p", 1, 1, "4259844"], statement: `${into}confluence_space_id = VALUES(confluence_space_id)` },
      { kind: "update", params: ["p", 1, 1, null], statement: `${into}confluence_space_id = VALUES(confluence_space_id)` },
      { kind: "update", params: ["q", 0, 1, "7"], statement: `${into}independent_approval = VALUES(independent_approval), confluence_space_id = VALUES(confluence_space_id)` },
    ]);
  });

  test("updateSettings is one upsert that updates only the patched toggles (ruling P24); an empty patch writes nothing", async () => {
    const sql = new FakeSql();
    const s = store(sql);
    await s.updateSettings("p", { allowDemoRuns: false });
    await s.updateSettings("q", { independentApproval: false });
    await s.updateSettings("r", {});
    expect(sql.calls).toEqual([
      {
        kind: "update", params: ["p", 1, 0, null],
        statement: "INSERT INTO settings (project_id, independent_approval, allow_demo_runs, confluence_space_id) VALUES (?, ?, ?, ?) " +
          "ON DUPLICATE KEY UPDATE allow_demo_runs = VALUES(allow_demo_runs)",
      },
      {
        kind: "update", params: ["q", 0, 1, null],
        statement: "INSERT INTO settings (project_id, independent_approval, allow_demo_runs, confluence_space_id) VALUES (?, ?, ?, ?) " +
          "ON DUPLICATE KEY UPDATE independent_approval = VALUES(independent_approval)",
      },
    ]);
  });
});

describe("errors", () => {
  test("the error is read from @forge/sql's shape (context.debug), from debug on the error, or from its text", () => {
    expect(sqlErrorInfo(dupActive())).toMatchObject({ errno: 1062, code: "ER_DUP_ENTRY" });
    expect(sqlErrorInfo({ message: "x", debug: { errno: "1146", code: "ER_NO_SUCH_TABLE" } })).toMatchObject({ errno: 1146 });
    expect(sqlErrorInfo(new Error("Error 9007 (HY000): Write conflict"))).toMatchObject({ errno: 9007, code: null });
    expect(duplicateKey(dupActive())).toEqual({ key: "uq_runs_active" });
    expect(duplicateKey(dupPrimary())).toEqual({ key: "PRIMARY" });
    expect(duplicateKey(conflict())).toBeNull();
    expect(isTransientConflict(conflict())).toBe(true);
    expect(isTransientConflict(new Error("Deadlock found when trying to get lock"))).toBe(true);
    expect(isTransientConflict(dupActive())).toBe(false);
    expect(isMissingTable(missing())).toBe(true);
    expect(isMissingTable(conflict())).toBe(false);
  });

  test("a second active run is the typed refusal, never a database error; a run id that exists is an error", async () => {
    expect(await store(new FakeSql().on(/^INSERT INTO runs/, dupActive())).createRun(run())).toEqual({ ok: false, reason: "run_in_progress" });
    await expect(store(new FakeSql().on(/^INSERT INTO runs/, dupPrimary())).createRun(run())).rejects.toThrow();
    // a duplicate whose key the text does not name: refused when the run id is not stored, an error when it is
    const unnamed = () => sqlError(1062, "ER_DUP_ENTRY", "Duplicate entry");
    expect(await store(new FakeSql().on(/^INSERT INTO runs/, unnamed())).createRun(run())).toEqual({ ok: false, reason: "run_in_progress" });
    const exists = new FakeSql().on(/^INSERT INTO runs/, unnamed()).on(/FROM runs WHERE run_id/, [{ run_id: "r1", config: "{}", audit_header: null }]);
    await expect(store(exists).createRun(run())).rejects.toThrow();
  });

  test("a write conflict is retried: the create then succeeds or meets the duplicate; a conflict that persists refuses", async () => {
    const ok = new FakeSql().on(/^INSERT INTO runs/, conflict()).on(/^INSERT INTO runs/, 1);
    expect(await store(ok).createRun(run())).toEqual({ ok: true });
    expect(ok.calls).toHaveLength(2);
    const dup = new FakeSql().on(/^INSERT INTO runs/, conflict()).on(/^INSERT INTO runs/, dupActive());
    expect(await store(dup).createRun(run())).toEqual({ ok: false, reason: "run_in_progress" });
    const always = new FakeSql().on(/^INSERT INTO runs/, conflict(), true);
    expect(await store(always).createRun(run())).toEqual({ ok: false, reason: "run_in_progress" });
    expect(always.calls).toHaveLength(5);
  });

  test("a guarded update that conflicts is run again, so its guard decides; when the conflict persists it answers false", async () => {
    const lost = new FakeSql().on(/^UPDATE runs SET status = 'running'/, conflict()).on(/^UPDATE runs SET status = 'running'/, 0);
    expect(await store(lost).claimRun("r1", "t")).toBe(false);
    const won = new FakeSql().on(/^UPDATE runs SET status = 'failed'/, conflict()).on(/^UPDATE runs SET status = 'failed'/, 1);
    expect(await store(won).failStaleRun("r1", "t", { finishedAt: "t", errorCode: "x", errorEn: "", errorDe: "" })).toBe(true);
    const always = new FakeSql().on(/^UPDATE runs SET status = \?/, conflict(), true);
    expect(await store(always).finishRun("r1", { status: "done", finishedAt: "t", sha256Old: "", sha256New: "", identicalInputs: false, waveVerdict: "pass", auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "" })).toBe(false);
    // any other error is not a race: it is passed on
    await expect(store(new FakeSql().on(/^UPDATE/, missing())).claimRun("r1", "t")).rejects.toThrow(/Failed to execute/);
  });

  test("an upsert or an insert without a typed answer passes a persisting conflict on as the database's error", async () => {
    const always = new FakeSql().on(/^INSERT INTO settings/, conflict(), true);
    await expect(store(always).updateSettings("p", { independentApproval: true })).rejects.toThrow(/Failed to execute/);
    const once = new FakeSql().on(/^INSERT INTO decisions/, conflict());
    await store(once).appendDecision({ id: "d", runId: "r", objType: "UNKNOWN", objName: "", decision: "approved", accountId: "a", decidedAt: "t", comment: "", selfApproval: false, carriedFrom: null });
    expect(once.calls).toHaveLength(2);
  });
});

describe("ready and the migrations", () => {
  test("ready: the last migration's table answers; a missing table or column applies the migrations once and asks again", async () => {
    let migrated = 0;
    const migrate = async () => {
      migrated += 1;
    };
    expect(await store(new FakeSql(), migrate).ready()).toBe(true);
    expect(migrated).toBe(0);
    expect(READY_PROBE).toBe("SELECT reader_warnings FROM runs LIMIT 1");
    const sql = new FakeSql().on(/^SELECT reader_warnings FROM runs LIMIT 1$/, missing());
    expect(await store(sql, migrate).ready()).toBe(true);
    expect(migrated).toBe(1);
    expect(sql.calls.map((c) => c.statement)).toEqual([READY_PROBE, READY_PROBE]);
    // plan 2, Task 13: an installation whose schema predates the last migration has the tables but not the column
    const older = new FakeSql().on(/^SELECT reader_warnings FROM runs/, missingColumn());
    expect(await store(older, migrate).ready()).toBe(true);
    expect(migrated).toBe(2);
    const still = new FakeSql().on(/^SELECT reader_warnings FROM runs/, missingColumn(), true);
    expect(await store(still, migrate).ready()).toBe(false);
  });

  test("ready: a failing migration answers false (setting up); another error of the probe is passed on", async () => {
    const failing = async () => {
      throw new Error("DDL limit");
    };
    expect(await store(new FakeSql().on(/^SELECT reader_warnings FROM runs/, missing(), true), failing).ready()).toBe(false);
    await expect(store(new FakeSql().on(/^SELECT reader_warnings FROM runs/, conflict())).ready()).rejects.toThrow();
  });

  test("a missing column is read from its number, its code or its text", () => {
    expect(isMissingColumn(missingColumn())).toBe(true);
    expect(isMissingColumn(new Error("Unknown column 'record_job_id' in 'field list'"))).toBe(true);
    expect(sqlErrorInfo(new Error("ER 1054 happened")).errno).toBe(1054);
    expect(isMissingColumn(missing())).toBe(false);
    expect(isMissingColumn(conflict())).toBe(false);
  });

  test("the migrations: the plan's names in order, each statement idempotent and single, reader_warnings last (ready() probes it)", () => {
    expect(MIGRATIONS.map(([n]) => n)).toEqual([
      "v001_runs", "v002_runs_issue_idx", "v003_object_results", "v004_object_results_key_idx", "v005_decisions", "v006_decisions_run_idx", "v007_settings",
      "v008_runs_record_job", "v009_settings_allow_demo", "v010_runs_objects_total", "v011_runs_record_notice", "v012_runs_record_page_url",
      "v013_decisions_carried_from", "v014_object_results_findings_hash", "v015_record_versions", "v016_runs_reader_warnings",
    ]);
    for (const [name, statement] of MIGRATIONS) {
      expect(statement, name).toMatch(/^(CREATE (TABLE|INDEX) IF NOT EXISTS |ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS )/);
      expect(statement, name).not.toContain(";");
    }
    expect(MIGRATIONS[6]![1]).toMatch(/^CREATE TABLE IF NOT EXISTS settings /);
    // ruling F23
    expect(MIGRATIONS[7]![1]).toBe("ALTER TABLE runs ADD COLUMN IF NOT EXISTS record_job_id VARCHAR(32) NULL");
    // the final fix wave: "Allow demo runs", on for every row (I1), and the engine's object count (M16), which ready() probes
    expect(MIGRATIONS[8]![1]).toBe("ALTER TABLE settings ADD COLUMN IF NOT EXISTS allow_demo_runs TINYINT NOT NULL DEFAULT 1");
    expect(MIGRATIONS[9]![1]).toBe("ALTER TABLE runs ADD COLUMN IF NOT EXISTS objects_total INT NULL");
    // plan 3, Task 3 (rulings F7 and F9): the record notice, then the page's link as Confluence wrote it
    expect(MIGRATIONS[10]![1]).toBe("ALTER TABLE runs ADD COLUMN IF NOT EXISTS record_notice VARCHAR(32) NOT NULL DEFAULT ''");
    expect(MIGRATIONS[11]![1]).toBe("ALTER TABLE runs ADD COLUMN IF NOT EXISTS record_page_url TEXT NULL");
    // plan 3, Task 5 (ruling F12): the run a carried decision was made in (a run id, 32 characters), then the findings
    // hash (64 hex characters; '' for a row written before it, which never carries), which ready() probes
    expect(MIGRATIONS[12]![1]).toBe("ALTER TABLE decisions ADD COLUMN IF NOT EXISTS carried_from VARCHAR(32) NULL");
    expect(MIGRATIONS[13]![1]).toBe("ALTER TABLE object_results ADD COLUMN IF NOT EXISTS findings_hash VARCHAR(64) NOT NULL DEFAULT ''");
    // plan 3, Task 7: the record versions, keyed by run and number; a run id as elsewhere, each digest 64 hex characters (TiDB counts characters and cuts silently)
    expect(MIGRATIONS[14]![1]).toBe(
      "CREATE TABLE IF NOT EXISTS record_versions (\n  run_id VARCHAR(32) NOT NULL, version INT NOT NULL, digest VARCHAR(64) NOT NULL, " +
        "prev_digest VARCHAR(64) NOT NULL, created_at VARCHAR(32) NOT NULL,\n  PRIMARY KEY (run_id, version))",
    );
    expect(MIGRATIONS[15]![1]).toBe("ALTER TABLE runs ADD COLUMN IF NOT EXISTS reader_warnings INT NULL");
    expect(READY_PROBE).toContain("reader_warnings FROM runs");
    const runs = MIGRATIONS[0]![1];
    expect(runs).toMatch(/demo_step TINYINT NULL/);
    expect(runs).toMatch(/active_issue_id VARCHAR\(32\) NULL, UNIQUE KEY uq_runs_active \(active_issue_id\)/);
    expect(MIGRATIONS[4]![1]).toMatch(/obj_type VARCHAR\(8\) NOT NULL, obj_name VARCHAR\(1024\) NOT NULL/);
  });
});

/** The row of `run` as Forge SQL answers it (TINYINT as numbers, JSON columns as text). */
function rowOfRun(r: Run): Record<string, unknown> {
  return {
    run_id: r.id, issue_id: r.issueId, issue_key: r.issueKey, project_id: r.projectId, status: r.status, is_demo: r.isDemo ? 1 : 0,
    demo_step: r.demoStep, started_by: r.startedBy, started_at: r.startedAt, claimed_at: r.claimedAt, finished_at: r.finishedAt,
    config: JSON.stringify(r.config), old_attachment_id: r.oldAttachmentId, new_attachment_id: r.newAttachmentId, old_name: r.oldName,
    new_name: r.newName, sha256_old: r.sha256Old, sha256_new: r.sha256New, identical_inputs: r.identicalInputs ? 1 : 0,
    catalog_version: r.catalogVersion, engine_version: r.engineVersion, wave_verdict: r.waveVerdict, objects_total: r.objectsTotal,
    error_code: r.errorCode, error_en: r.errorEn,
    error_de: r.errorDe, record_attachment_id: r.recordAttachmentId, record_page_id: r.recordPageId, record_page_url: r.recordPageUrl,
    record_notice: r.recordNotice,
  };
}

describe("a request lost in transport (ruling P17)", () => {
  const done = { status: "done" as const, finishedAt: "t9", sha256Old: "a", sha256New: "b", identicalInputs: false, waveVerdict: "fail" as const, auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "" };

  test("only the runtime's lost requests count: fetch failed, or a socket error as the cause", () => {
    expect(isTransportFailure(fetchFailed())).toBe(true);
    expect(isTransportFailure(Object.assign(new Error("other"), { cause: { code: "ECONNRESET" } }))).toBe(true);
    expect(isTransportFailure(new Error("fetch failed"))).toBe(false);
    expect(isTransportFailure(conflict())).toBe(false);
    expect(isTransportFailure("fetch failed")).toBe(false);
  });

  test("a read and an upsert are sent once more; a second loss is passed on", async () => {
    const reads = new FakeSql().on(/FROM runs WHERE run_id/, fetchFailed()).on(/FROM runs WHERE run_id/, [rowOfRun(run({ status: "done" }))]);
    expect(await store(reads).getRun("r1")).toMatchObject({ id: "r1", status: "done" });
    expect(reads.calls).toHaveLength(2);
    const upserts = new FakeSql().on(/^INSERT INTO object_results/, fetchFailed());
    const r = { runId: "r1", seq: 0, objType: "CLAS" as const, objName: "Z", change: "new" as const, verdict: "pass" as const, fails: 0, reviews: 0, infos: 0, notAudited: false, fileHashOld: "", fileHashNew: "h", findingsHash: "", truncated: false, audit: {} as never };
    await store(upserts).replaceObjectResults("r1", [r, { ...r, objName: "Y" }]);
    expect(upserts.calls).toHaveLength(3);
    expect(upserts.calls[1]!.params).toEqual(upserts.calls[0]!.params);
    const twice = new FakeSql().on(/^INSERT INTO settings/, fetchFailed()).on(/^INSERT INTO settings/, fetchFailed());
    await expect(store(twice).updateSettings("p", { allowDemoRuns: true })).rejects.toThrow(/fetch failed/);
  });

  test("finish sent again: applied by the lost request is true (not 'ended meanwhile'), ended by a stale fail is false", async () => {
    const second = new FakeSql().on(/^UPDATE runs SET status = \?/, fetchFailed()).on(/^UPDATE runs SET status = \?/, 1);
    expect(await store(second).finishRun("r1", done)).toBe(true);
    const lostButApplied = new FakeSql().on(/^UPDATE runs SET status = \?/, fetchFailed()).on(/^UPDATE runs SET status = \?/, 0)
      .on(/FROM runs WHERE run_id/, [rowOfRun(run({ status: "done", finishedAt: "t9", sha256Old: "a", sha256New: "b", waveVerdict: "fail" }))]);
    expect(await store(lostButApplied).finishRun("r1", done)).toBe(true);
    const staleFailed = new FakeSql().on(/^UPDATE runs SET status = \?/, fetchFailed()).on(/^UPDATE runs SET status = \?/, 0)
      .on(/FROM runs WHERE run_id/, [rowOfRun(run({ status: "failed", finishedAt: "t5", errorCode: "run_interrupted" }))]);
    expect(await store(staleFailed).finishRun("r1", done)).toBe(false);
    const lost = new FakeSql().on(/^UPDATE runs SET status = \?/, fetchFailed(), true);
    await expect(store(lost).finishRun("r1", done)).rejects.toThrow(/fetch failed/);
  });

  test("a stale fail sent again reads its own write back; a claim, a create and a decision are never sent twice", async () => {
    const patch = { finishedAt: "t9", errorCode: "run_not_started", errorEn: "e", errorDe: "d" };
    const applied = new FakeSql().on(/^UPDATE runs SET status = 'failed'/, fetchFailed()).on(/^UPDATE runs SET status = 'failed'/, 0)
      .on(/FROM runs WHERE run_id/, [rowOfRun(run({ status: "failed", finishedAt: "t9", errorCode: "run_not_started", errorEn: "e" }))]);
    expect(await store(applied).failStaleRun("r1", "limit", patch)).toBe(true);
    for (const [match, call] of [
      [/^UPDATE runs SET status = 'running'/, (s: SqlStore) => s.claimRun("r1", "t")],
      [/^INSERT INTO runs/, (s: SqlStore) => s.createRun(run())],
      [/^INSERT INTO decisions/, (s: SqlStore) => s.appendDecision({ id: "d", runId: "r1", objType: "CLAS", objName: "Z", decision: "approved", accountId: "a", decidedAt: "t", comment: "", selfApproval: false, carriedFrom: null })],
    ] as const) {
      const sql = new FakeSql().on(match, fetchFailed());
      await expect(call(store(sql))).rejects.toThrow(/fetch failed/);
      expect(sql.calls).toHaveLength(1);
    }
  });

  test("executeRun: the first statement after the engine call is lost, the upsert is sent again and the run ends done", async () => {
    const deps = makeDeps();
    const queued = run({ id: "r1", isDemo: true, demoStep: 1, oldAttachmentId: null, newAttachmentId: null, startedAt: deps.clock.now() });
    const sql = new FakeSql()
      .on(/FROM runs WHERE run_id/, [rowOfRun(queued)])
      .on(/^UPDATE runs SET status = 'running'/, 1)
      .on(/^INSERT INTO object_results/, fetchFailed());
    const logged: string[] = [];
    const s = new SqlStore({ sql, migrate: async () => [], pause: noPause, log: (event) => void logged.push(event) });
    expect(await executeRun({ ...deps, store: s }, "r1")).toBe("done");
    const upserts = sql.calls.filter((c) => /^INSERT INTO object_results/.test(c.statement));
    expect(upserts).toHaveLength(12); // the demo's 11 objects, the first sent twice
    expect(upserts[1]!.params).toEqual(upserts[0]!.params);
    expect(sql.calls.find((c) => /^UPDATE runs SET status = \?/.test(c.statement))!.params[0]).toBe("done");
    expect(logged).toEqual(["sql_resent_after_transport_failure"]);
    expect(deps.log.entries).toEqual([]);
  });
});
