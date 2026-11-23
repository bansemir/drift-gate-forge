// The read-back probe of the final fix wave (phase A; the final review's I2, step 1): does Forge SQL's
// response limit of 4 MiB count a character as the API escapes it in its JSON answer? A `<` that the
// answer writes as `<` takes six bytes there, so a run header full of them could be stored (the
// request limit counts it once) and never be read back. The probe answers this per character class by
// growing probe rows until the real readers' SELECT fails, then narrowing the boundary:
// - shape `run`: one row of `runs` whose `audit_header` holds the class's character, appended in steps
//   of STEP_BYTES and read with getRunHeader's statement (GET_RUN_HEADER_SQL; up to phase A's 5.13.0,
//   with getRun's, which then still read the header);
// - shape `rows`: rows of `object_results` whose `obj_name` holds NAME_CHARS of the character each,
//   inserted in steps of about STEP_BYTES and read with listObjectRows' statement (LIST_OBJECT_ROWS_SQL).
// Growth stops at the first read that fails (or at MAX_BYTES); then the boundary is halved down to
// RESOLUTION_BYTES. Each step reports the stored size (read back with OCTET_LENGTH), whether the read
// worked, the size of the answer's rows as JSON.stringify writes them (UTF-8), and the error above.
// One invocation probes one class in one shape (READ_PROBE_PLAN[step]), so that it stays within the
// resolver's 25 seconds; the panel's developer button runs the plan step by step. Every row it writes
// has a run id that starts with READ_PROBE_PREFIX (a real run id is 32 hex digits), its run row a
// work item id that is its own run id and the status `failed`, so that no reader of a real work item
// or object history can meet it; the rows are deleted at the end and before the next probe.
import { createHash, randomBytes } from "node:crypto";
import { deleteByPrefix, GET_RUN_HEADER_SQL, LIST_OBJECT_ROWS_SQL, type SqlExecutor, type SqlValue } from "../adapters/sqlStore";

/** The id prefix of every probe row (runs and object_results). */
export const READ_PROBE_PREFIX = "rprobe-";

const KiB = 1024;
const MiB = 1024 * KiB;
/** Forge SQL's documented response limit, which the probe measures against. */
export const RESPONSE_LIMIT_BYTES = 4 * MiB;
/** The request limit of one statement (plan 2, Task 8: it counts the JSON-encoded request in UTF-8). */
export const REQUEST_LIMIT_BYTES = MiB;
/** How much stored text one growth step adds. */
export const STEP_BYTES = 256 * KiB;
/** Where growth stops when no read has failed. */
export const MAX_BYTES = 4 * MiB + 512 * KiB;
/** How close the narrowing brings the largest size that reads back and the smallest that does not. */
export const RESOLUTION_BYTES = 4 * KiB;
/** The characters of one object name in shape `rows` (the schema holds 1,024). */
export const NAME_CHARS = 1_000;
/** When an invocation stops stepping (the resolver has 25 seconds). */
export const DEADLINE_MS = 20_000;

/** A character class: one character, repeated. */
export interface ProbeClass { id: string; label: string; char: string }

/** The classes of the brief (ASCII letters, < > &, quote and backslash, characters of 2, 3 and 4 UTF-8 bytes); written without escapes, so the source stays ASCII. */
export const PROBE_CLASSES: readonly ProbeClass[] = [
  { id: "letters", label: "ASCII letter x", char: "x" },
  { id: "lt", label: "less-than sign", char: "<" },
  { id: "gt", label: "greater-than sign", char: ">" },
  { id: "amp", label: "ampersand", char: "&" },
  { id: "quote", label: "double quote", char: '"' },
  { id: "backslash", label: "backslash", char: "\\" },
  { id: "auml", label: "a-umlaut U+00E4 (2 bytes)", char: String.fromCodePoint(0xe4) },
  { id: "euro", label: "euro sign U+20AC (3 bytes)", char: String.fromCodePoint(0x20ac) },
  { id: "emoji", label: "emoji U+1F600 (4 bytes)", char: String.fromCodePoint(0x1f600) },
];

export type ProbeShape = "run" | "rows";

/** One invocation each: every class in both shapes. */
export const READ_PROBE_PLAN: readonly { cls: string; shape: ProbeShape }[] = PROBE_CLASSES.flatMap((c) => [
  { cls: c.id, shape: "run" as const },
  { cls: c.id, shape: "rows" as const },
]);

const encoder = new TextEncoder();
const utf8 = (s: string): number => encoder.encode(s).length;

/** The size of a stored unit: one character in shape `run`, one row's name in shape `rows`. */
export function unitBytes(cls: ProbeClass, shape: ProbeShape): number {
  return utf8(cls.char) * (shape === "run" ? 1 : NAME_CHARS);
}

/** The search in units: growth step, end of growth and resolution, each at least one unit. */
export interface ProbeScale { step: number; max: number; resolution: number }

export function probeScale(cls: ProbeClass, shape: ProbeShape): ProbeScale {
  const u = unitBytes(cls, shape);
  return { step: Math.max(1, Math.floor(STEP_BYTES / u)), max: Math.max(1, Math.floor(MAX_BYTES / u)), resolution: Math.max(1, Math.floor(RESOLUTION_BYTES / u)) };
}

/**
 * The next number of units to try, or null when the search is over. `ok` is the largest number that
 * read back (0 before any), `fail` the smallest that did not (null before any): grow by `step` up to
 * `max` while nothing failed, then halve the interval until it is no wider than `resolution`.
 */
export function nextUnits(ok: number, fail: number | null, scale: ProbeScale): number | null {
  if (fail === null) return ok + scale.step <= scale.max ? ok + scale.step : null;
  if (fail - ok <= scale.resolution) return null;
  return Math.floor((ok + fail) / 2);
}

/** The bytes of the request that sends `query` with `params` (the Forge SQL client's JSON body, UTF-8). */
export function statementRequestBytes(query: string, params: readonly SqlValue[]): number {
  return utf8(JSON.stringify({ query, params, method: "all" }));
}

// ---- statements ----------------------------------------------------------------------------------

export const PROBE_RUN_INSERT =
  "INSERT INTO runs (run_id, issue_id, issue_key, project_id, status, is_demo, demo_step, started_by, started_at, config, " +
  "old_name, new_name, sha256_old, sha256_new, identical_inputs, catalog_version, engine_version, audit_header, error_en, error_de) " +
  "VALUES (?, ?, 'PROBE-1', ?, 'failed', 1, NULL, 'diag', ?, '{}', 'probe-old.zip', 'probe-new.zip', '', '', 0, 'probe', 'probe', '', '', '')";
export const PROBE_RUN_APPEND = "UPDATE runs SET audit_header = CONCAT(audit_header, ?) WHERE run_id = ?";
export const probeRunCut = (chars: number): string => `UPDATE runs SET audit_header = LEFT(audit_header, ${Math.trunc(chars)}) WHERE run_id = ?`;
export const PROBE_RUN_SIZE = "SELECT OCTET_LENGTH(audit_header) AS n FROM runs WHERE run_id = ?";
const PROBE_ROW_VALUES = "(?, ?, ?, 'UNKNOWN', ?, 'changed', 'pass', 0, 0, 0, 0, ?, ?, 0, '')";
export const probeRowsInsert = (count: number): string =>
  "INSERT INTO object_results (run_id, obj_key, seq, obj_type, obj_name, change_kind, verdict, fails, reviews, infos, not_audited, " +
  `file_hash_old, file_hash_new, truncated, audit) VALUES ${Array.from({ length: count }, () => PROBE_ROW_VALUES).join(", ")}`;
export const probeRowsCut = (count: number): string => `DELETE FROM object_results WHERE run_id = ? AND seq >= ${Math.trunc(count)}`;
export const PROBE_ROWS_SIZE = "SELECT COUNT(*) AS c, COALESCE(SUM(OCTET_LENGTH(obj_name)), 0) AS n FROM object_results WHERE run_id = ?";
export const PROBE_DELETE_RUN = "DELETE FROM runs WHERE run_id = ?";
export const PROBE_DELETE_ROWS = "DELETE FROM object_results WHERE run_id = ?";

const hex64 = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");

/** The parameters of rows `from` to `to - 1` of probe run `runId`: names of NAME_CHARS characters, keys and hashes of real length. */
export function probeRowParams(runId: string, char: string, from: number, to: number): SqlValue[] {
  const name = char.repeat(NAME_CHARS);
  const params: SqlValue[] = [];
  for (let seq = from; seq < to; seq += 1) params.push(runId, hex64(`${runId}/${seq}`), seq, name, hex64(`old/${seq}`), hex64(`new/${seq}`));
  return params;
}

// ---- the probe -----------------------------------------------------------------------------------

/** One step: the units present, their stored size, and whether the readers' SELECT read them. */
export interface ProbeStep {
  units: number; storedBytes: number; ok: boolean; ms: number;
  /** Where a failed step failed: the write that brought the rows to `units`, or the read. */
  stage?: "write" | "read";
  /** The answer's rows as JSON.stringify writes them, in UTF-8 bytes (a read that worked). */
  jsonBytes?: number;
  /** A read that failed once and worked when repeated (the first error is in code, error, context). */
  retried?: boolean;
  code?: string | null; error?: string; context?: string;
}

export interface ProbeResult {
  ok: true; step: number; steps: number; cls: string; label: string; shape: ProbeShape; unitBytes: number;
  /** False when the deadline or a failed write stopped the search. */
  complete: boolean;
  largestOk: { storedBytes: number; jsonBytes: number } | null;
  smallestFail: { storedBytes: number; code: string | null; error: string } | null;
  /** RESPONSE_LIMIT_BYTES over the JSON size of the largest answer that worked (about 1 when the limit counts what JSON.stringify writes; null without a failed read). */
  factorVsJson: number | null;
  /** RESPONSE_LIMIT_BYTES over the largest stored size that worked (null without a failed read). */
  factorVsStored: number | null;
  ms: number; deleted: Record<string, number>; trace: ProbeStep[];
}

export type ProbeRefusal = { ok: false; error: string };

export interface ProbeEnv {
  sql: SqlExecutor;
  /** A clock in milliseconds (performance.now on Forge). */
  now: () => number;
  /** The probe run's id (READ_PROBE_PREFIX and random hex on Forge). */
  runId: () => string;
  /** The time written to the probe run's started_at. */
  isoNow: () => string;
}

export const forgeProbeEnv = (sql: SqlExecutor): ProbeEnv => ({
  sql,
  now: () => performance.now(),
  runId: () => `${READ_PROBE_PREFIX}${randomBytes(4).toString("hex")}`,
  isoNow: () => new Date().toISOString(),
});

const message = (err: unknown): string => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));
const round2 = (n: number): number => Math.round(n * 100) / 100;

function failureOf(err: unknown): Pick<ProbeStep, "code" | "error" | "context"> {
  const e = err as { code?: unknown; context?: unknown };
  return { code: typeof e.code === "string" ? e.code : null, error: message(err).slice(0, 300), context: JSON.stringify(e.context ?? null).slice(0, 300) };
}

/** Runs step `step` of READ_PROBE_PLAN (a number from 0); refuses any other value. */
export async function readProbe(step: unknown, env: ProbeEnv): Promise<ProbeResult | ProbeRefusal> {
  if (typeof step !== "number" || !Number.isInteger(step) || step < 0 || step >= READ_PROBE_PLAN.length) {
    return { ok: false, error: `step must be an integer from 0 to ${READ_PROBE_PLAN.length - 1}` };
  }
  const { cls: clsId, shape } = READ_PROBE_PLAN[step]!;
  const cls = PROBE_CLASSES.find((c) => c.id === clsId)!;
  const t0 = env.now();
  const runId = env.runId();
  // rows of an earlier probe that the resolver's time limit cut off
  await deleteByPrefix(READ_PROBE_PREFIX, env.sql);
  const trace: ProbeStep[] = [];
  let complete = false;
  let failure: unknown = null;
  try {
    complete = await search(env, runId, cls, shape, t0, trace);
  } catch (err) {
    failure = err;
  }
  const deleted = { runs: await env.sql.update(PROBE_DELETE_RUN, [runId]), object_results: await env.sql.update(PROBE_DELETE_ROWS, [runId]) };
  if (failure !== null) throw failure;
  return summarize(step, cls, shape, complete, trace, Math.round(env.now() - t0), deleted);
}

/** The growth and the narrowing; true when they ran to the end, false when the deadline or a failed write stopped them. */
async function search(env: ProbeEnv, runId: string, cls: ProbeClass, shape: ProbeShape, t0: number, trace: ProbeStep[]): Promise<boolean> {
  const scale = probeScale(cls, shape);
  if (shape === "run") await env.sql.update(PROBE_RUN_INSERT, [runId, runId, `${READ_PROBE_PREFIX}project`, env.isoNow()]);
  let current = 0;
  let ok = 0;
  let fail: number | null = null;
  for (let target = nextUnits(ok, fail, scale); target !== null; target = nextUnits(ok, fail, scale)) {
    if (env.now() - t0 > DEADLINE_MS) return false;
    const s0 = env.now();
    try {
      await resize(env.sql, runId, cls.char, shape, current, target);
    } catch (err) {
      trace.push({ units: target, storedBytes: -1, ok: false, ms: Math.round(env.now() - s0), stage: "write", ...failureOf(err) });
      return false;
    }
    current = target;
    const storedBytes = await storedSize(env.sql, runId, shape);
    const read = await readBack(env.sql, runId, shape);
    trace.push({ units: target, storedBytes, ok: read.ok, ms: Math.round(env.now() - s0), ...(read.ok ? {} : { stage: "read" as const }), ...read.out });
    if (read.ok) ok = target;
    else fail = target;
  }
  return true;
}

/** Brings the probe rows from `current` to `target` units: append or cut the header, insert or delete rows. */
async function resize(sql: SqlExecutor, runId: string, char: string, shape: ProbeShape, current: number, target: number): Promise<void> {
  if (shape === "run") {
    if (target > current) await sql.update(PROBE_RUN_APPEND, [char.repeat(target - current), runId]);
    else if (target < current) await sql.update(probeRunCut(target), [runId]);
    return;
  }
  if (target > current) await sql.update(probeRowsInsert(target - current), probeRowParams(runId, char, current, target));
  else if (target < current) await sql.update(probeRowsCut(target), [runId]);
}

async function storedSize(sql: SqlExecutor, runId: string, shape: ProbeShape): Promise<number> {
  const rows = await sql.select<{ n: number | string | null }>(shape === "run" ? PROBE_RUN_SIZE : PROBE_ROWS_SIZE, [runId]);
  return Number(rows[0]?.n ?? -1);
}

/** The real readers' SELECT; a failure is tried once more, so that a lost request is not taken for the limit. */
async function readBack(sql: SqlExecutor, runId: string, shape: ProbeShape): Promise<{ ok: boolean; out: Partial<ProbeStep> }> {
  const statement = shape === "run" ? GET_RUN_HEADER_SQL : LIST_OBJECT_ROWS_SQL;
  let first: unknown;
  try {
    return { ok: true, out: { jsonBytes: utf8(JSON.stringify(await sql.select<unknown>(statement, [runId]))) } };
  } catch (err) {
    first = err;
  }
  try {
    return { ok: true, out: { jsonBytes: utf8(JSON.stringify(await sql.select<unknown>(statement, [runId]))), retried: true, ...failureOf(first) } };
  } catch (err) {
    return { ok: false, out: failureOf(err) };
  }
}

/** The figures of one invocation from its steps. */
export function summarize(
  step: number, cls: ProbeClass, shape: ProbeShape, complete: boolean, trace: ProbeStep[], ms: number, deleted: Record<string, number>,
): ProbeResult {
  const oks = trace.filter((s) => s.ok);
  const fails = trace.filter((s) => s.stage === "read");
  const best = oks.reduce<ProbeStep | null>((a, s) => (a === null || s.units > a.units ? s : a), null);
  const worst = fails.reduce<ProbeStep | null>((a, s) => (a === null || s.units < a.units ? s : a), null);
  const largestOk = best ? { storedBytes: best.storedBytes, jsonBytes: best.jsonBytes ?? -1 } : null;
  const smallestFail = worst ? { storedBytes: worst.storedBytes, code: worst.code ?? null, error: worst.error ?? "" } : null;
  const bounded = largestOk !== null && smallestFail !== null;
  return {
    ok: true, step, steps: READ_PROBE_PLAN.length, cls: cls.id, label: cls.label, shape, unitBytes: unitBytes(cls, shape), complete,
    largestOk, smallestFail,
    factorVsJson: bounded && largestOk.jsonBytes > 0 ? round2(RESPONSE_LIMIT_BYTES / largestOk.jsonBytes) : null,
    factorVsStored: bounded && largestOk.storedBytes > 0 ? round2(RESPONSE_LIMIT_BYTES / largestOk.storedBytes) : null,
    ms, deleted, trace,
  };
}
