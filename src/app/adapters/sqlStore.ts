// The Store on Forge SQL (plan 2, Task 8). Forge SQL has no transactions, so every write is one
// statement: a guarded UPDATE whose affected-row count is the answer, an INSERT, or an upsert. The
// schema is src/app/forge/migrations.ts. The behaviour is pinned by the store contract
// (src/app/testing/storeContract.ts), which the dev-only `diag` resolver runs against this class on
// the site; the unit tests (test/app/sqlStore.test.ts) cover only what a fake SQL client can show:
// the statements, the parameters, the row mapping and the error mapping.
//
// Rules of this adapter:
// - Objects are keyed by `obj_key`, the SHA-256 of objectKey(objType, objName), and object names are
//   never compared in SQL: a case-insensitive or PAD SPACE collation would merge two objects, and a
//   file path can exceed any index length.
// - One active run per issue: `active_issue_id` is the issue id while a run is queued or running and
//   NULL otherwise; its unique key turns a second active run into a duplicate-key error, which
//   createRun answers as the typed refusal. finishRun and failStaleRun, the only statements that end
//   an active run, set it to NULL.
// - TiDB may answer a statement that raced another one with a write conflict (error 9007) or a
//   deadlock or lock timeout. Such a statement changed nothing, so it is run again a few times; a
//   guarded statement re-evaluates its guard then. When the conflict persists, the methods with a
//   typed answer give the answer that changes nothing (createRun refuses, the guarded updates answer
//   false); the others throw.
// - The upserts bind every value once and repeat it with VALUES(col): a statement is limited to
//   1 MiB, and an audit takes up to 900,000 bytes of the request (domain/storageFit.ts).
// - A request can be lost in transport ("TypeError: fetch failed"): on the site the first statement
//   after an engine call of about four minutes failed so (ruling P17, plan 2, Task 8), and the next one
//   worked. Such a statement may or may not have been applied, so it is sent once more only where that
//   is safe: a read, an upsert, the COALESCE update of the record ids; finishRun and failStaleRun only
//   with a check that reads the run back when the second attempt changes nothing, so that their own
//   first attempt is not taken for an end by someone else. claimRun, createRun and appendDecision are
//   never sent twice: their error is passed on.
// - A run is read without its header (final fix wave, I2): getRun, latestRunForIssue and (plan 3,
//   Task 5) previousDoneRun select every column but `audit_header`, so that one large header can never block a start, a decision, the
//   validator or a worker; getRunHeader is the one read of it, for the readers that show it.
import { createHash } from "node:crypto";
import { sql, type UpdateQueryResponse } from "@forge/sql";
import type { ObjectAudit, ObjectChange, ObjectVerdict, ObjType } from "../../engine";
import { objectKey } from "../domain/gate";
import type { AuditHeader, Decision, DecisionKind, ObjectResult, ObjectRow, RecordPageNotice, RecordVersion, Run, RunStatus, Settings, SettingsPatch } from "../domain/types";
import type { CreateRunResult, FailPatch, FinishPatch, HistoryEntry, RecordPatch, Store } from "../ports";
import { applyMigrationsOnce } from "../forge/migrations";

/** A value bound to a `?` (Forge SQL sends the parameters as JSON). */
export type SqlValue = string | number | null;

/** What the store needs of Forge SQL: one statement with positional parameters. */
export interface SqlExecutor {
  /** The rows of a SELECT. */
  select<T>(statement: string, params: readonly SqlValue[]): Promise<T[]>;
  /** The affected-row count of an INSERT, UPDATE or DELETE. */
  update(statement: string, params: readonly SqlValue[]): Promise<number>;
}

/** Forge SQL itself (`@forge/sql`, prepare / bindParams / execute). */
export const forgeSql: SqlExecutor = {
  async select<T>(statement: string, params: readonly SqlValue[]): Promise<T[]> {
    const result = await sql.prepare<T>(statement).bindParams(...params).execute();
    return result.rows as T[];
  },
  async update(statement: string, params: readonly SqlValue[]): Promise<number> {
    const result = await sql.prepare<UpdateQueryResponse>(statement).bindParams(...params).execute();
    return result.rows.affectedRows;
  },
};

// ---- errors --------------------------------------------------------------------------------------

/** What a Forge SQL error says about the database error behind it: its number, its code and its texts. */
export interface SqlErrorInfo { errno: number | null; code: string | null; text: string }

const record = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : null);

/**
 * Reads a thrown error of `@forge/sql`. The API answers `{code, message, debug: {code, errno,
 * sqlMessage, sqlState}}` (storage-reference/sql-handling-errors); the package's ForgeSQLAPIError
 * moves every field but code, message and suggestion into `context`, so `debug` is looked for there
 * and on the error itself. The number is also read from the text, for a message that carries it only
 * there.
 */
export function sqlErrorInfo(err: unknown): SqlErrorInfo {
  const e = record(err);
  const debug = record(e?.debug) ?? record(record(e?.context)?.debug);
  const texts = [e?.message, debug?.sqlMessage, debug?.message, err instanceof Error ? err.message : null]
    .filter((t): t is string => typeof t === "string" && t !== "");
  const text = [...new Set(texts)].join(" | ");
  const raw = debug?.errno;
  let errno: number | null = (typeof raw === "number" || typeof raw === "string") && Number.isInteger(Number(raw)) && raw !== "" ? Number(raw) : null;
  if (errno === null) {
    const m = /\b(1054|1062|1146|1205|1213|8002|8022|8028|9007)\b/.exec(text);
    if (m) errno = Number(m[1]);
  }
  const code = typeof debug?.code === "string" ? debug.code : null;
  return { errno, code, text };
}

/** A duplicate key (MySQL 1062); `key` names the index, when the text names one. */
export function duplicateKey(err: unknown): { key: string | null } | null {
  const info = sqlErrorInfo(err);
  if (info.errno !== 1062 && info.code !== "ER_DUP_ENTRY" && !/duplicate entry/i.test(info.text)) return null;
  const m = /for key '([^']+)'/i.exec(info.text);
  return { key: m ? m[1]!.split(".").at(-1)! : null };
}

/** A statement that lost a race and changed nothing: a TiDB write conflict (9007, 8002, 8022, 8028), a deadlock (1213) or a lock wait timeout (1205). */
export function isTransientConflict(err: unknown): boolean {
  const info = sqlErrorInfo(err);
  if (info.errno !== null && [9007, 8002, 8022, 8028, 1213, 1205].includes(info.errno)) return true;
  return /write conflict|deadlock|lock wait timeout|try again later/i.test(info.text);
}

/** A table that does not exist (MySQL 1146): the schema is not there yet. */
export function isMissingTable(err: unknown): boolean {
  const info = sqlErrorInfo(err);
  return info.errno === 1146 || info.code === "ER_NO_SUCH_TABLE" || /table .* doesn't exist/i.test(info.text);
}

/** A column that does not exist (MySQL 1054): a later migration that adds it is not applied yet. */
export function isMissingColumn(err: unknown): boolean {
  const info = sqlErrorInfo(err);
  return info.errno === 1054 || info.code === "ER_BAD_FIELD_ERROR" || /unknown column/i.test(info.text);
}

const TRANSPORT_CODES = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNREFUSED", "UND_ERR_SOCKET", "UND_ERR_CLOSED"]);

/**
 * A request lost in transport: the runtime's fetch failed ("TypeError: fetch failed", with or without
 * a socket error as its cause) before an answer came. The statement may or may not have been applied.
 */
export function isTransportFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "TypeError" && /fetch failed/i.test(err.message)) return true;
  const code = (record((err as { cause?: unknown }).cause)?.code);
  return typeof code === "string" && TRANSPORT_CODES.has(code);
}

/** The answer a method gives when its statement keeps losing races. */
class ConflictPersisted extends Error {
  constructor(readonly last: unknown) {
    super("Forge SQL: the statement kept conflicting with concurrent writes");
    this.name = "ConflictPersisted";
  }
}

// ---- rows ----------------------------------------------------------------------------------------

interface RunRow {
  run_id: string; issue_id: string; issue_key: string; project_id: string; status: string; is_demo: number | string;
  demo_step: number | string | null; started_by: string; started_at: string; claimed_at: string | null; finished_at: string | null;
  config: string; old_attachment_id: string | null; new_attachment_id: string | null; old_name: string; new_name: string;
  sha256_old: string; sha256_new: string; identical_inputs: number | string; catalog_version: string; engine_version: string;
  wave_verdict: string | null; objects_total: number | string | null; error_code: string | null; error_en: string; error_de: string;
  record_attachment_id: string | null; record_page_id: string | null;
  /** Since plan 3, Task 3's migrations; a row read before them carries neither (undefined, mapped as null and ""). */
  record_page_url?: string | null; record_notice?: string | null;
  /** Since the fix round of 2026-12 (migration v016); NULL for a run stored before it (and for a row read before it: undefined, mapped as null). */
  reader_warnings?: number | string | null;
}
interface ObjectRowRow {
  run_id: string; seq: number | string; obj_type: string; obj_name: string; change_kind: string; verdict: string;
  fails: number | string; reviews: number | string; infos: number | string; not_audited: number | string;
  file_hash_old: string; file_hash_new: string;
  /** Since plan 3, Task 5's migration v014 (the column's default '' for a row written before it); a row read before it carries none (undefined, mapped as ""). */
  findings_hash?: string | null;
}
interface ObjectResultRow extends ObjectRowRow { truncated: number | string; audit: string }
interface DecisionRow {
  decision_id: string; run_id: string; obj_type: string; obj_name: string; decision: string; account_id: string;
  decided_at: string; comment: string; self_approval: number | string;
  /** Since plan 3, Task 5's migration v013; NULL for a decision made in its own run (undefined before the migration, mapped as null). */
  carried_from?: string | null;
}
interface HistoryRow {
  run_id: string; issue_id: string; issue_key: string; finished_at: string | null; is_demo: number | string;
  demo_step: number | string | null; verdict: string;
}
interface RecordVersionRow { run_id: string; version: number | string; digest: string; prev_digest: string; created_at: string }
interface SettingsRow { project_id: string; independent_approval: number | string; allow_demo_runs: number | string; confluence_space_id: string | null }

/** The columns a run is read with: every column of a Run but `audit_header` (getRunHeader reads it). */
const RUN_READ_COLUMNS = [
  "run_id", "issue_id", "issue_key", "project_id", "status", "is_demo", "demo_step", "started_by", "started_at", "claimed_at",
  "finished_at", "config", "old_attachment_id", "new_attachment_id", "old_name", "new_name", "sha256_old", "sha256_new",
  "identical_inputs", "catalog_version", "engine_version", "wave_verdict", "objects_total", "error_code", "error_en", "error_de",
  "record_attachment_id", "record_page_id", "record_page_url", "record_notice", "reader_warnings",
] as const;
/** The columns createRun writes: those read, and the header. */
const RUN_COLUMNS = [...RUN_READ_COLUMNS, "audit_header"] as const;
const RUN_SELECT = `SELECT ${RUN_READ_COLUMNS.join(", ")} FROM runs`;
const ROW_COLUMNS = "run_id, seq, obj_type, obj_name, change_kind, verdict, fails, reviews, infos, not_audited, file_hash_old, file_hash_new, findings_hash";
/** getRun's statement, without the header. */
export const GET_RUN_SQL = `${RUN_SELECT} WHERE run_id = ?`;
/** getRunHeader's statement (exported for the read-back probe, diag readProbe, which reads the header with exactly it). */
export const GET_RUN_HEADER_SQL = "SELECT audit_header FROM runs WHERE run_id = ?";
/** listObjectRows' statement (exported for the read-back probe, as GET_RUN_SQL). */
export const LIST_OBJECT_ROWS_SQL = `SELECT ${ROW_COLUMNS} FROM object_results WHERE run_id = ? ORDER BY seq, obj_key`;
const DECISION_COLUMNS = "decision_id, run_id, obj_type, obj_name, decision, account_id, decided_at, comment, self_approval, carried_from";
/** previousDoneRun's statement (plan 3, Task 5): the issue's latest done run started before the given run, in latestRunForIssue's order. */
export const PREVIOUS_DONE_RUN_SQL =
  `SELECT ${RUN_READ_COLUMNS.map((c) => `r.${c}`).join(", ")} FROM runs r JOIN runs b ON b.run_id = ? AND b.issue_id = r.issue_id ` +
  "WHERE r.issue_id = ? AND r.status = 'done' AND (r.started_at < b.started_at OR (r.started_at = b.started_at AND r.run_id < b.run_id)) " +
  "ORDER BY r.started_at DESC, r.run_id DESC LIMIT 1";

/** ready()'s probe: the column of the last migration (migrations.ts v016_runs_reader_warnings). */
export const READY_PROBE = "SELECT reader_warnings FROM runs LIMIT 1";

const flag = (v: number | string): boolean => Number(v) !== 0;
/** A project without saved settings: both toggles on, no Confluence space. */
const DEFAULT_SETTINGS: Settings = { projectId: "", independentApproval: true, allowDemoRuns: true, confluenceSpaceId: null };
/** The settings page's toggles and their columns (updateSettings writes only the patched ones). */
const SETTINGS_TOGGLES = [["independentApproval", "independent_approval"], ["allowDemoRuns", "allow_demo_runs"]] as const satisfies readonly (readonly [keyof SettingsPatch, string])[];
/** The record fields of a run and their columns, in the order setRunRecord binds them (plan 3, Task 3 adds the page's link and the notice). */
const RECORD_FIELDS = [
  ["recordAttachmentId", "record_attachment_id"], ["recordPageId", "record_page_id"], ["recordPageUrl", "record_page_url"], ["recordNotice", "record_notice"],
] as const satisfies readonly (readonly [keyof RecordPatch, string])[];
const bit = (b: boolean): number => (b ? 1 : 0);
const int = (v: number | string): number => Number(v);
const isActive = (status: RunStatus): boolean => status === "queued" || status === "running";

function demoStepOf(v: number | string | null): Run["demoStep"] {
  if (v === null) return null;
  const n = Number(v);
  return n === 1 ? 1 : n === 2 ? 2 : null;
}

function runOf(r: RunRow): Run {
  return {
    id: r.run_id, issueId: r.issue_id, issueKey: r.issue_key, projectId: r.project_id, status: r.status as RunStatus,
    isDemo: flag(r.is_demo), demoStep: demoStepOf(r.demo_step),
    startedBy: r.started_by, startedAt: r.started_at, claimedAt: r.claimed_at, finishedAt: r.finished_at,
    config: JSON.parse(r.config) as Run["config"],
    oldAttachmentId: r.old_attachment_id, newAttachmentId: r.new_attachment_id, oldName: r.old_name, newName: r.new_name,
    sha256Old: r.sha256_old, sha256New: r.sha256_new, identicalInputs: flag(r.identical_inputs),
    catalogVersion: r.catalog_version, engineVersion: r.engine_version,
    waveVerdict: r.wave_verdict as ObjectVerdict | null, auditHeader: null,
    objectsTotal: r.objects_total === null || r.objects_total === undefined ? null : Number(r.objects_total),
    readerWarnings: r.reader_warnings === null || r.reader_warnings === undefined ? null : Number(r.reader_warnings),
    errorCode: r.error_code, errorEn: r.error_en, errorDe: r.error_de,
    recordAttachmentId: r.record_attachment_id, recordPageId: r.record_page_id, recordPageUrl: r.record_page_url ?? null,
    recordNotice: (r.record_notice ?? "") as RecordPageNotice,
  };
}

function rowOf(r: ObjectRowRow): ObjectRow {
  return {
    runId: r.run_id, seq: int(r.seq), objType: r.obj_type as ObjType, objName: r.obj_name, change: r.change_kind as ObjectChange,
    verdict: r.verdict as ObjectVerdict, fails: int(r.fails), reviews: int(r.reviews), infos: int(r.infos), notAudited: flag(r.not_audited),
    fileHashOld: r.file_hash_old, fileHashNew: r.file_hash_new, findingsHash: r.findings_hash ?? "",
  };
}

function decisionOf(r: DecisionRow): Decision {
  return {
    id: r.decision_id, runId: r.run_id, objType: r.obj_type as ObjType, objName: r.obj_name, decision: r.decision as DecisionKind,
    accountId: r.account_id, decidedAt: r.decided_at, comment: r.comment, selfApproval: flag(r.self_approval),
    carriedFrom: r.carried_from ?? null,
  };
}

/** The SHA-256 (hex) of the object's key, exact: the name is not folded or trimmed. */
export function objKey(objType: ObjType, objName: string): string {
  return createHash("sha256").update(objectKey(objType, objName), "utf8").digest("hex");
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A non-negative safe integer from `limit`, written into the statement (a LIMIT that is bound may reach the server as a string). */
function limitOf(limit: number): number {
  const n = Math.trunc(limit);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

// ---- the store -----------------------------------------------------------------------------------

export interface SqlStoreOptions {
  sql?: SqlExecutor;
  /** Applies the migrations; ready() calls it when the schema is missing. */
  migrate?: () => Promise<unknown>;
  /** How long to wait before a conflicting statement is run again (attempt 1, 2, ...), or one lost in transport is sent again (attempt 0). */
  pause?: (attempt: number) => Promise<void>;
  /** How many times a statement is run in all when it keeps conflicting. */
  attempts?: number;
  /** Where a statement sent again after a transport failure is reported (one JSON line by default). */
  log?: (event: string, fields: Record<string, string>) => void;
}

const defaultLog = (event: string, fields: Record<string, string>): void => console.log(JSON.stringify({ event, ...fields }));
const TRANSPORT_PAUSE_MS = 250;

const defaultPause = (attempt: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, attempt === 0 ? TRANSPORT_PAUSE_MS : 20 * 2 ** (attempt - 1) + Math.floor(Math.random() * 20)));

export class SqlStore implements Store {
  private readonly sql: SqlExecutor;
  private readonly migrate: () => Promise<unknown>;
  private readonly pause: (attempt: number) => Promise<void>;
  private readonly attempts: number;
  private readonly log: (event: string, fields: Record<string, string>) => void;

  constructor(options: SqlStoreOptions = {}) {
    this.sql = options.sql ?? forgeSql;
    this.migrate = options.migrate ?? applyMigrationsOnce;
    this.pause = options.pause ?? defaultPause;
    this.attempts = options.attempts ?? 5;
    this.log = options.log ?? defaultLog;
  }

  /**
   * Runs `op`; when its request is lost in transport, waits a moment and runs it once more (a second
   * transport failure is passed on). Only for statements that may be applied twice.
   */
  private async resent<T>(statement: string, op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (err) {
      if (!isTransportFailure(err)) throw err;
      this.log("sql_resent_after_transport_failure", { statement: statement.slice(0, 60), errorMessage: err instanceof Error ? err.message : String(err) });
      await this.pause(0);
      return op();
    }
  }

  private read<T>(statement: string, params: readonly SqlValue[]): Promise<T[]> {
    return this.resent(statement, () => this.sql.select<T>(statement, params));
  }

  /** Runs `op` again while it fails with a transient conflict; throws ConflictPersisted when every attempt conflicted. */
  private async retried<T>(op: () => Promise<T>): Promise<T> {
    let last: unknown = null;
    for (let attempt = 1; attempt <= this.attempts; attempt += 1) {
      try {
        return await op();
      } catch (err) {
        if (!isTransientConflict(err)) throw err;
        last = err;
        if (attempt < this.attempts) await this.pause(attempt);
      }
    }
    throw new ConflictPersisted(last);
  }

  /** A guarded update: true when it changed one row; false when the conflict persisted (nothing changed). */
  private async guardedOnce(statement: string, params: readonly SqlValue[]): Promise<boolean> {
    try {
      return (await this.retried(() => this.sql.update(statement, params))) === 1;
    } catch (err) {
      if (err instanceof ConflictPersisted) return false;
      throw err;
    }
  }

  /**
   * A guarded update that may be sent twice: when its first request is lost in transport it is sent
   * once more, and when that changes nothing, `applied` reads the row back and answers whether the
   * row holds what this statement writes (the first request was applied after all). Without `applied`
   * a transport failure is passed on.
   */
  private async guarded(statement: string, params: readonly SqlValue[], applied?: () => Promise<boolean>): Promise<boolean> {
    try {
      return await this.guardedOnce(statement, params);
    } catch (err) {
      if (!applied || !isTransportFailure(err)) throw err;
      this.log("sql_resent_after_transport_failure", { statement: statement.slice(0, 60), errorMessage: err instanceof Error ? err.message : String(err) });
    }
    await this.pause(0);
    if (await this.guardedOnce(statement, params)) return true;
    return applied();
  }

  /** A write; `idempotent` ones are sent once more after a transport failure. */
  private async write(statement: string, params: readonly SqlValue[], idempotent: boolean): Promise<number> {
    const op = () => this.retried(() => this.sql.update(statement, params));
    try {
      return await (idempotent ? this.resent(statement, op) : op());
    } catch (err) {
      throw err instanceof ConflictPersisted ? err.last : err;
    }
  }

  private async probe(): Promise<boolean> {
    try {
      await this.read(READY_PROBE, []);
      return true;
    } catch (err) {
      if (isMissingTable(err) || isMissingColumn(err)) return false;
      throw err;
    }
  }

  /**
   * True when the schema is there: what the last migration creates (READY_PROBE; the column
   * `runs.reader_warnings` since the fix round of 2026-12) can be read, and the runner applies the migrations in
   * order, so every earlier one is there too. When it cannot ("table doesn't exist", or "unknown
   * column" on an installation whose last migration is not applied yet), the migrations are applied
   * once (idempotent by name, at most one run at a time in this process) and the answer is whether
   * it is there afterwards. A failure of the migration is logged and answers false (the
   * panel says it is setting up).
   */
  async ready(): Promise<boolean> {
    if (await this.probe()) return true;
    try {
      await this.migrate();
    } catch (err) {
      console.error(JSON.stringify({ event: "migration_on_ready_failed", errorMessage: err instanceof Error ? err.message : String(err) }));
      return false;
    }
    return this.probe();
  }

  async createRun(run: Run): Promise<CreateRunResult> {
    const values: SqlValue[] = [
      run.id, run.issueId, run.issueKey, run.projectId, run.status, bit(run.isDemo), run.demoStep, run.startedBy, run.startedAt,
      run.claimedAt, run.finishedAt, JSON.stringify(run.config), run.oldAttachmentId, run.newAttachmentId, run.oldName, run.newName,
      run.sha256Old, run.sha256New, bit(run.identicalInputs), run.catalogVersion, run.engineVersion, run.waveVerdict,
      run.objectsTotal, run.errorCode, run.errorEn, run.errorDe, run.recordAttachmentId, run.recordPageId, run.recordPageUrl, run.recordNotice, run.readerWarnings,
      run.auditHeader === null ? null : JSON.stringify(run.auditHeader), isActive(run.status) ? run.issueId : null,
    ];
    const statement = `INSERT INTO runs (${RUN_COLUMNS.join(", ")}, active_issue_id) VALUES (${values.map(() => "?").join(", ")})`;
    try {
      await this.retried(() => this.sql.update(statement, values));
      return { ok: true };
    } catch (err) {
      // an INSERT that kept conflicting stored nothing: another start is writing the issue's slot
      if (err instanceof ConflictPersisted) return { ok: false, reason: "run_in_progress" };
      const dup = duplicateKey(err);
      if (dup && dup.key === "uq_runs_active") return { ok: false, reason: "run_in_progress" };
      if (dup && dup.key === null && (await this.getRun(run.id)) === null) return { ok: false, reason: "run_in_progress" };
      throw err;
    }
  }

  async getRun(id: string): Promise<Run | null> {
    const rows = await this.read<RunRow>(GET_RUN_SQL, [id]);
    return rows[0] ? runOf(rows[0]) : null;
  }

  async latestRunForIssue(issueId: string): Promise<Run | null> {
    const rows = await this.read<RunRow>(`${RUN_SELECT} WHERE issue_id = ? ORDER BY started_at DESC, run_id DESC LIMIT 1`, [issueId]);
    return rows[0] ? runOf(rows[0]) : null;
  }

  async previousDoneRun(issueId: string, beforeRunId: string): Promise<Run | null> {
    const rows = await this.read<RunRow>(PREVIOUS_DONE_RUN_SQL, [beforeRunId, issueId]);
    return rows[0] ? runOf(rows[0]) : null;
  }

  async getRunHeader(id: string): Promise<AuditHeader | null> {
    const rows = await this.read<{ audit_header: string | null }>(GET_RUN_HEADER_SQL, [id]);
    const text = rows[0]?.audit_header ?? null;
    return text === null ? null : (JSON.parse(text) as AuditHeader);
  }

  async claimRun(id: string, nowIso: string): Promise<boolean> {
    return this.guarded("UPDATE runs SET status = 'running', claimed_at = ? WHERE run_id = ? AND status = 'queued'", [nowIso, id]);
  }

  async finishRun(id: string, patch: FinishPatch): Promise<boolean> {
    return this.guarded(
      "UPDATE runs SET status = ?, finished_at = ?, sha256_old = ?, sha256_new = ?, identical_inputs = ?, wave_verdict = ?, audit_header = ?, " +
        "objects_total = ?, reader_warnings = ?, error_code = ?, error_en = ?, error_de = ?, active_issue_id = NULL WHERE run_id = ? AND status = 'running'",
      [
        patch.status, patch.finishedAt, patch.sha256Old, patch.sha256New, bit(patch.identicalInputs), patch.waveVerdict,
        patch.auditHeader === null ? null : JSON.stringify(patch.auditHeader), patch.objectsTotal, patch.readerWarnings, patch.errorCode, patch.errorEn, patch.errorDe, id,
      ],
      async () => {
        const run = await this.getRun(id);
        return run !== null && run.status === patch.status && run.finishedAt === patch.finishedAt && run.errorCode === patch.errorCode &&
          run.waveVerdict === patch.waveVerdict && run.sha256Old === patch.sha256Old && run.sha256New === patch.sha256New;
      },
    );
  }

  async failStaleRun(id: string, staleBeforeIso: string, patch: FailPatch): Promise<boolean> {
    return this.guarded(
      "UPDATE runs SET status = 'failed', finished_at = ?, error_code = ?, error_en = ?, error_de = ?, active_issue_id = NULL " +
        "WHERE run_id = ? AND status IN ('queued', 'running') AND COALESCE(claimed_at, started_at) < ?",
      [patch.finishedAt, patch.errorCode, patch.errorEn, patch.errorDe, id, staleBeforeIso],
      async () => {
        const run = await this.getRun(id);
        return run !== null && run.status === "failed" && run.finishedAt === patch.finishedAt && run.errorCode === patch.errorCode && run.errorEn === patch.errorEn;
      },
    );
  }

  /**
   * One COALESCE update of every record field: a field the patch does not name is bound as NULL and
   * keeps its value. The notice "" is not NULL, so it is written (it clears an earlier notice). Sent
   * once more after a transport failure (the same values again change nothing more).
   */
  async setRunRecord(id: string, patch: RecordPatch): Promise<void> {
    if (RECORD_FIELDS.every(([key]) => patch[key] === undefined)) return;
    await this.write(
      `UPDATE runs SET ${RECORD_FIELDS.map(([, column]) => `${column} = COALESCE(?, ${column})`).join(", ")} WHERE run_id = ?`,
      [...RECORD_FIELDS.map(([key]) => patch[key] ?? null), id],
      true,
    );
  }

  /**
   * The guarded claim of a record job (ruling F23). Sent once more after a transport failure: a
   * second attempt that changes nothing reads the run back, and the run then holding this job id
   * means the first attempt was applied (a redelivery of the same event comes only after this
   * invocation has ended).
   */
  async claimRecordJob(id: string, jobId: string): Promise<boolean> {
    return this.guarded(
      "UPDATE runs SET record_job_id = ? WHERE run_id = ? AND (record_job_id IS NULL OR record_job_id <> ?)",
      [jobId, id, jobId],
      async () => {
        const rows = await this.read<{ record_job_id: string | null }>("SELECT record_job_id FROM runs WHERE run_id = ?", [id]);
        return rows[0]?.record_job_id === jobId;
      },
    );
  }

  async replaceObjectResults(runId: string, results: ObjectResult[]): Promise<void> {
    // one upsert per object, one after the other (Forge SQL allows 150 DML requests a second)
    for (const r of results) {
      await this.write(
        "INSERT INTO object_results (run_id, obj_key, seq, obj_type, obj_name, change_kind, verdict, fails, reviews, infos, not_audited, " +
          "file_hash_old, file_hash_new, findings_hash, truncated, audit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE " +
          "seq = VALUES(seq), obj_type = VALUES(obj_type), obj_name = VALUES(obj_name), change_kind = VALUES(change_kind), " +
          "verdict = VALUES(verdict), fails = VALUES(fails), reviews = VALUES(reviews), infos = VALUES(infos), " +
          "not_audited = VALUES(not_audited), file_hash_old = VALUES(file_hash_old), file_hash_new = VALUES(file_hash_new), " +
          "findings_hash = VALUES(findings_hash), truncated = VALUES(truncated), audit = VALUES(audit)",
        [
          runId, objKey(r.objType, r.objName), r.seq, r.objType, r.objName, r.change, r.verdict, r.fails, r.reviews, r.infos,
          bit(r.notAudited), r.fileHashOld, r.fileHashNew, r.findingsHash, bit(r.truncated), JSON.stringify(r.audit),
        ],
        true,
      );
    }
  }

  async listObjectRows(runId: string): Promise<ObjectRow[]> {
    const rows = await this.read<ObjectRowRow>(LIST_OBJECT_ROWS_SQL, [runId]);
    return rows.map(rowOf);
  }

  async getObjectResult(runId: string, objType: ObjType, objName: string): Promise<ObjectResult | null> {
    const rows = await this.read<ObjectResultRow>(
      `SELECT ${ROW_COLUMNS}, truncated, audit FROM object_results WHERE run_id = ? AND obj_key = ?`, [runId, objKey(objType, objName)],
    );
    const r = rows[0];
    // the name is compared here, exactly, never in SQL
    if (!r || r.obj_type !== objType || r.obj_name !== objName) return null;
    return { ...rowOf(r), audit: JSON.parse(r.audit) as ObjectAudit, truncated: flag(r.truncated) };
  }

  async appendDecision(d: Decision): Promise<void> {
    await this.write(
      `INSERT INTO decisions (${DECISION_COLUMNS}, obj_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [d.id, d.runId, d.objType, d.objName, d.decision, d.accountId, d.decidedAt, d.comment, bit(d.selfApproval), d.carriedFrom, objKey(d.objType, d.objName)],
      false,
    );
  }

  async listDecisions(runId: string): Promise<Decision[]> {
    const rows = await this.read<DecisionRow>(`SELECT ${DECISION_COLUMNS} FROM decisions WHERE run_id = ? ORDER BY decided_at, decision_id`, [runId]);
    return rows.map(decisionOf);
  }

  async objectHistory(objType: ObjType, objName: string, excludeRunId: string, limit: number): Promise<HistoryEntry[]> {
    const n = limitOf(limit);
    if (n === 0) return [];
    const key = objKey(objType, objName);
    const runs = await this.read<HistoryRow & { obj_name: string; obj_type: string }>(
      "SELECT r.run_id, r.issue_id, r.issue_key, r.finished_at, r.is_demo, r.demo_step, o.verdict, o.obj_type, o.obj_name " +
        "FROM object_results o JOIN runs r ON r.run_id = o.run_id " +
        `WHERE o.obj_key = ? AND r.status = 'done' AND r.run_id <> ? ORDER BY r.finished_at DESC, r.run_id DESC LIMIT ${n}`,
      [key, excludeRunId],
    );
    const found = runs.filter((r) => r.obj_type === objType && r.obj_name === objName);
    if (found.length === 0) return [];
    const decisions = await this.read<DecisionRow>(
      `SELECT ${DECISION_COLUMNS} FROM decisions WHERE obj_key = ? AND run_id IN (${found.map(() => "?").join(", ")})`,
      [key, ...found.map((r) => r.run_id)],
    );
    const latest = new Map<string, Decision>();
    for (const d of decisions.map(decisionOf)) {
      if (d.objType !== objType || d.objName !== objName) continue;
      const prev = latest.get(d.runId);
      if (!prev || (byString(d.decidedAt, prev.decidedAt) || byString(d.id, prev.id)) > 0) latest.set(d.runId, d);
    }
    return found.map((r) => {
      const d = latest.get(r.run_id);
      return {
        runId: r.run_id, issueId: r.issue_id, issueKey: r.issue_key, finishedAt: r.finished_at ?? "", isDemo: flag(r.is_demo),
        demoStep: demoStepOf(r.demo_step), verdict: r.verdict as ObjectVerdict,
        decision: d?.decision ?? null, decidedBy: d?.accountId ?? null, decidedAt: d?.decidedAt ?? null, selfApproval: d?.selfApproval ?? false,
      };
    });
  }

  async recordPageIds(issueId: string, limit: number): Promise<string[]> {
    const n = limitOf(limit);
    if (n === 0) return [];
    const rows = await this.read<{ record_page_id: string | null }>(
      "SELECT record_page_id FROM runs WHERE issue_id = ? AND record_page_id IS NOT NULL AND record_page_id <> '' " +
        `ORDER BY started_at DESC, run_id DESC LIMIT ${n}`,
      [issueId],
    );
    return [...new Set(rows.map((r) => r.record_page_id ?? "").filter((id) => id !== ""))];
  }

  /**
   * One INSERT (plan 3, Task 7); a duplicate key, another version of that number, answers false. Never
   * sent twice, as appendDecision: the record job reads the versions back when an append fails.
   */
  async appendRecordVersion(v: RecordVersion): Promise<boolean> {
    try {
      await this.write(
        "INSERT INTO record_versions (run_id, version, digest, prev_digest, created_at) VALUES (?, ?, ?, ?, ?)",
        [v.runId, v.version, v.digest, v.prevDigest, v.createdAt],
        false,
      );
      return true;
    } catch (err) {
      if (duplicateKey(err)) return false;
      throw err;
    }
  }

  async listRecordVersions(runId: string): Promise<RecordVersion[]> {
    const rows = await this.read<RecordVersionRow>(
      "SELECT run_id, version, digest, prev_digest, created_at FROM record_versions WHERE run_id = ? ORDER BY version", [runId],
    );
    return rows.map((r) => ({ runId: r.run_id, version: int(r.version), digest: r.digest, prevDigest: r.prev_digest, createdAt: r.created_at }));
  }

  async getSettings(projectId: string): Promise<Settings> {
    const rows = await this.read<SettingsRow>(
      "SELECT project_id, independent_approval, allow_demo_runs, confluence_space_id FROM settings WHERE project_id = ?", [projectId],
    );
    const r = rows[0];
    return r
      ? { projectId: r.project_id, independentApproval: flag(r.independent_approval), allowDemoRuns: flag(r.allow_demo_runs), confluenceSpaceId: r.confluence_space_id }
      : { ...DEFAULT_SETTINGS, projectId };
  }

  /**
   * One upsert (ruling P24): a new row takes the patched values and the defaults for the rest; an
   * existing row changes only the patched columns, so that a toggle written at the same time as the
   * other one, or the Confluence space (plan 3, Task 3, ruling F6; null clears it), is never
   * overwritten. A patch without a value writes nothing.
   */
  async updateSettings(projectId: string, patch: SettingsPatch): Promise<void> {
    const set: string[] = SETTINGS_TOGGLES.filter(([key]) => typeof patch[key] === "boolean").map(([, column]) => column);
    const space = typeof patch.confluenceSpaceId === "string" || patch.confluenceSpaceId === null;
    if (space) set.push("confluence_space_id");
    if (set.length === 0) return;
    const values: SqlValue[] = [
      projectId, ...SETTINGS_TOGGLES.map(([key]) => bit(patch[key] ?? DEFAULT_SETTINGS[key])), space ? (patch.confluenceSpaceId ?? null) : null,
    ];
    await this.write(
      `INSERT INTO settings (project_id, ${SETTINGS_TOGGLES.map(([, column]) => column).join(", ")}, confluence_space_id) ` +
        `VALUES (?, ${SETTINGS_TOGGLES.map(() => "?").join(", ")}, ?) ON DUPLICATE KEY UPDATE ` +
        set.map((column) => `${column} = VALUES(${column})`).join(", "),
      values,
      true,
    );
  }
}

/** `prefix` as a LIKE pattern that matches every value starting with it (the wildcards and the escape character escaped). */
export function startsWithPattern(prefix: string): string {
  return `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Deletes the object results and decisions of one run, keeping its run row (the cost job, after its measurement). */
export async function deleteRunResults(runId: string, executor: SqlExecutor = forgeSql): Promise<Record<string, number>> {
  return {
    decisions: await executor.update("DELETE FROM decisions WHERE run_id = ?", [runId]),
    object_results: await executor.update("DELETE FROM object_results WHERE run_id = ?", [runId]),
  };
}

/**
 * Deletes every row of the store whose run id (or, in settings, project id) starts with `prefix`:
 * the clean-up of the store contract and of the cost runs (`diag`). Returns the deleted rows per
 * table. Never called with an empty prefix.
 */
export async function deleteByPrefix(prefix: string, executor: SqlExecutor = forgeSql): Promise<Record<string, number>> {
  if (prefix === "") throw new Error("deleteByPrefix: an empty prefix would delete everything");
  const p = startsWithPattern(prefix);
  return {
    decisions: await executor.update("DELETE FROM decisions WHERE run_id LIKE ?", [p]),
    object_results: await executor.update("DELETE FROM object_results WHERE run_id LIKE ?", [p]),
    record_versions: await executor.update("DELETE FROM record_versions WHERE run_id LIKE ?", [p]),
    runs: await executor.update("DELETE FROM runs WHERE run_id LIKE ?", [p]),
    settings: await executor.update("DELETE FROM settings WHERE project_id LIKE ?", [p]),
  };
}
