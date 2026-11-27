// The read-back probe of the final fix wave (phase A; src/app/forge/readProbe.ts) and the VARCHAR(255)
// probe (diag.ts varcharProbe) without Forge: their pure parts (classes, plan, search, request sizes)
// and both probes against a fake SQL client that holds the probe rows and refuses an answer whose JSON,
// escaped as a chosen server would escape it, exceeds 4 MiB.
import { describe, expect, test } from "vitest";
import { GET_RUN_HEADER_SQL, LIST_OBJECT_ROWS_SQL, type SqlExecutor, type SqlValue } from "../../src/app/adapters/sqlStore";
import { runDiag, VARCHAR_CASES, varcharProbe } from "../../src/app/forge/diag";
import {
  DEADLINE_MS, MAX_BYTES, NAME_CHARS, nextUnits, PROBE_CLASSES, PROBE_DELETE_ROWS, PROBE_DELETE_RUN, PROBE_ROWS_SIZE, PROBE_RUN_APPEND,
  PROBE_RUN_INSERT, PROBE_RUN_SIZE, probeRowParams, probeRowsInsert, probeScale, READ_PROBE_PLAN, READ_PROBE_PREFIX, readProbe,
  REQUEST_LIMIT_BYTES, RESOLUTION_BYTES, RESPONSE_LIMIT_BYTES, statementRequestBytes, STEP_BYTES, type ProbeEnv, type ProbeResult,
} from "../../src/app/forge/readProbe";
import { makeDeps } from "../../src/app/testing/fakes";

const encoder = new TextEncoder();
const utf8 = (s: string): number => encoder.encode(s).length;

/** How the fake server writes its answer: as JSON.stringify does, or also with `<`, `>`, `&` and every character outside ASCII as `\uXXXX`. */
type Escaping = "none" | "htmlAscii";
const hex4 = (n: number): string => `\\u${n.toString(16).padStart(4, "0")}`;
function escaped(json: string, how: Escaping): string {
  if (how === "none") return json;
  let out = "";
  for (let i = 0; i < json.length; i += 1) {
    const c = json.charCodeAt(i);
    out += c === 0x3c || c === 0x3e || c === 0x26 || c > 0x7f ? hex4(c) : json[i];
  }
  return out;
}

interface FakeRow { seq: number; obj_key: string; obj_name: string; file_hash_old: string; file_hash_new: string }

/**
 * A fake Forge SQL that understands exactly the probes' statements. A SELECT whose answer is larger
 * than the limit throws as Forge SQL would; `writeLimit` makes a write that would store more bytes
 * than that throw (TiDB's entry size limit).
 */
class FakeSql implements SqlExecutor {
  runs = new Map<string, { audit_header: string; old_name: string }>();
  rows = new Map<string, FakeRow[]>();
  statements: string[] = [];
  answers: number[] = [];
  constructor(private readonly escaping: Escaping, private readonly opts: { writeLimit?: number; varcharChars?: number; sqlMode?: string } = {}) {}

  private answer<T>(rows: T[]): T[] {
    const bytes = utf8(escaped(JSON.stringify({ rows }), this.escaping));
    this.answers.push(bytes);
    if (bytes > RESPONSE_LIMIT_BYTES) throw Object.assign(new Error("Response size exceeds the limit"), { code: "RESPONSE_TOO_LARGE" });
    return rows;
  }

  async select<T>(statement: string, params: readonly SqlValue[]): Promise<T[]> {
    this.statements.push(statement);
    const id = String(params[0]);
    if (statement === GET_RUN_HEADER_SQL) {
      const r = this.runs.get(id);
      return this.answer(r ? [{ audit_header: r.audit_header } as T] : []);
    }
    if (statement === LIST_OBJECT_ROWS_SQL) {
      const rows = [...(this.rows.get(id) ?? [])].sort((a, b) => a.seq - b.seq);
      return this.answer(rows.map((r) => ({ run_id: id, ...r, obj_type: "UNKNOWN", change_kind: "changed", verdict: "pass", fails: 0, reviews: 0, infos: 0, not_audited: 0 }) as T));
    }
    if (statement === PROBE_RUN_SIZE) return [{ n: utf8(this.runs.get(id)?.audit_header ?? "") } as T];
    if (statement === PROBE_ROWS_SIZE) {
      const rows = this.rows.get(id) ?? [];
      return [{ c: rows.length, n: rows.reduce((a, r) => a + utf8(r.obj_name), 0) } as T];
    }
    if (statement.startsWith("SELECT CHAR_LENGTH(old_name)")) {
      const name = this.runs.get(id)!.old_name;
      return [{ chars: Array.from(name).length, bytes: utf8(name) } as T];
    }
    if (statement === "SELECT @@SESSION.sql_mode AS m") {
      if (this.opts.sqlMode === undefined) throw new Error("not allowed");
      return [{ m: this.opts.sqlMode } as T];
    }
    throw new Error(`fake: unknown SELECT ${statement.slice(0, 80)}`);
  }

  private checkWrite(bytes: number): void {
    if (this.opts.writeLimit !== undefined && bytes > this.opts.writeLimit) throw Object.assign(new Error("entry too large"), { code: "ENTRY_TOO_LARGE" });
  }

  async update(statement: string, params: readonly SqlValue[]): Promise<number> {
    this.statements.push(statement);
    if (statementRequestBytes(statement, params) > REQUEST_LIMIT_BYTES) throw new Error("fake: request entity too large");
    if (statement.includes(" LIKE ?")) {
      const prefix = String(params[0]).replace(/%$/, "").replace(/\\(.)/g, "$1");
      const table = statement.includes("FROM runs") ? this.runs : statement.includes("FROM object_results") ? this.rows : null;
      if (!table) return 0;
      let n = 0;
      for (const key of [...table.keys()]) if (key.startsWith(prefix)) n += table.delete(key) ? 1 : 0;
      return n;
    }
    const id = String(params[0]);
    if (statement === PROBE_RUN_INSERT) {
      this.runs.set(id, { audit_header: "", old_name: "probe-old.zip" });
      return 1;
    }
    if (statement.startsWith("INSERT INTO runs")) {
      const name = String(params[4]);
      if (this.opts.varcharChars !== undefined && Array.from(name).length > this.opts.varcharChars) throw new Error("Data too long for column 'old_name' at row 1");
      this.runs.set(id, { audit_header: "", old_name: name });
      return 1;
    }
    if (statement === PROBE_RUN_APPEND) {
      const r = this.runs.get(String(params[1]))!;
      this.checkWrite(utf8(r.audit_header) + utf8(String(params[0])));
      r.audit_header += String(params[0]);
      return 1;
    }
    const cut = /^UPDATE runs SET audit_header = LEFT\(audit_header, (\d+)\) WHERE run_id = \?$/.exec(statement);
    if (cut) {
      const r = this.runs.get(id)!;
      r.audit_header = Array.from(r.audit_header).slice(0, Number(cut[1])).join("");
      return 1;
    }
    if (statement.startsWith("INSERT INTO object_results")) {
      const rows = this.rows.get(id) ?? [];
      const stored = rows.reduce((a, r) => a + utf8(r.obj_name), 0);
      let added = 0;
      for (let i = 0; i < params.length; i += 6) {
        const [, obj_key, seq, obj_name, file_hash_old, file_hash_new] = params.slice(i, i + 6);
        rows.push({ seq: Number(seq), obj_key: String(obj_key), obj_name: String(obj_name), file_hash_old: String(file_hash_old), file_hash_new: String(file_hash_new) });
        added += utf8(String(obj_name));
      }
      this.checkWrite(stored + added);
      this.rows.set(id, rows);
      return params.length / 6;
    }
    const rowsCut = /^DELETE FROM object_results WHERE run_id = \? AND seq >= (\d+)$/.exec(statement);
    if (rowsCut) {
      const rows = this.rows.get(id) ?? [];
      const kept = rows.filter((r) => r.seq < Number(rowsCut[1]));
      this.rows.set(id, kept);
      return rows.length - kept.length;
    }
    if (statement === PROBE_DELETE_RUN || statement === "DELETE FROM runs WHERE run_id = ?") return this.runs.delete(id) ? 1 : 0;
    if (statement === PROBE_DELETE_ROWS) {
      const n = this.rows.get(id)?.length ?? 0;
      this.rows.delete(id);
      return n;
    }
    if (statement.startsWith("DELETE FROM decisions") || statement.startsWith("DELETE FROM settings")) return 0;
    throw new Error(`fake: unknown statement ${statement.slice(0, 80)}`);
  }
}

function probeEnv(sql: SqlExecutor, over: Partial<ProbeEnv> = {}): ProbeEnv {
  let n = 0;
  return { sql, now: () => 0, runId: () => `${READ_PROBE_PREFIX}${String((n += 1)).padStart(8, "0")}`, isoNow: () => "2026-11-23T00:00:00.000Z", ...over };
}

const stepOf = (cls: string, shape: "run" | "rows"): number => READ_PROBE_PLAN.findIndex((p) => p.cls === cls && p.shape === shape);

async function probed(cls: string, shape: "run" | "rows", escaping: Escaping): Promise<{ r: ProbeResult; sql: FakeSql }> {
  const sql = new FakeSql(escaping);
  const r = await readProbe(stepOf(cls, shape), probeEnv(sql));
  if (!r.ok) throw new Error(r.error);
  return { r, sql };
}

describe("the read-back probe's pure parts", () => {
  test("the classes are the brief's, with the UTF-8 sizes it names, and the plan probes each in both shapes once", () => {
    expect(PROBE_CLASSES.map((c) => [c.id, utf8(c.char), Array.from(c.char).length])).toEqual([
      ["letters", 1, 1], ["lt", 1, 1], ["gt", 1, 1], ["amp", 1, 1], ["quote", 1, 1], ["backslash", 1, 1], ["auml", 2, 1], ["euro", 3, 1], ["emoji", 4, 1],
    ]);
    expect(PROBE_CLASSES.map((c) => c.char.codePointAt(0))).toEqual([0x78, 0x3c, 0x3e, 0x26, 0x22, 0x5c, 0xe4, 0x20ac, 0x1f600]);
    expect(READ_PROBE_PLAN).toHaveLength(2 * PROBE_CLASSES.length);
    expect(new Set(READ_PROBE_PLAN.map((p) => `${p.cls}/${p.shape}`)).size).toBe(READ_PROBE_PLAN.length);
  });

  test("the search grows by a step while nothing fails, stops at the end of growth, then halves the interval down to the resolution", () => {
    const scale = { step: 10, max: 35, resolution: 2 };
    expect(nextUnits(0, null, scale)).toBe(10);
    expect(nextUnits(30, null, scale)).toBeNull();
    expect(nextUnits(20, 30, scale)).toBe(25);
    expect(nextUnits(25, 27, scale)).toBeNull();
    // against a boundary at 23 units (23 reads back, 24 does not) it ends with ok 23, fail 24 or 25
    let ok = 0;
    let fail: number | null = null;
    const tried: number[] = [];
    for (let u = nextUnits(ok, fail, scale); u !== null; u = nextUnits(ok, fail, scale)) {
      tried.push(u);
      if (u <= 23) ok = u;
      else fail = u;
    }
    expect(tried).toEqual([10, 20, 30, 25, 22, 23]);
    expect([ok, fail]).toEqual([23, 25]);
  });

  test("the scale is in characters for shape run and in rows of NAME_CHARS characters for shape rows", () => {
    const emoji = PROBE_CLASSES.find((c) => c.id === "emoji")!;
    expect(probeScale(emoji, "run")).toEqual({ step: STEP_BYTES / 4, max: MAX_BYTES / 4, resolution: RESOLUTION_BYTES / 4 });
    expect(probeScale(emoji, "rows")).toEqual({ step: Math.floor(STEP_BYTES / (4 * NAME_CHARS)), max: Math.floor(MAX_BYTES / (4 * NAME_CHARS)), resolution: 1 });
  });

  test("every write a step can send stays within the request limit of 1 MiB, for every class in both shapes", () => {
    for (const cls of PROBE_CLASSES) {
      const run = probeScale(cls, "run");
      expect(statementRequestBytes(PROBE_RUN_APPEND, [cls.char.repeat(run.step), `${READ_PROBE_PREFIX}00000000`])).toBeLessThan(REQUEST_LIMIT_BYTES);
      const rows = probeScale(cls, "rows");
      const params = probeRowParams(`${READ_PROBE_PREFIX}00000000`, cls.char, 1_000_000, 1_000_000 + rows.step);
      expect(statementRequestBytes(probeRowsInsert(rows.step), params)).toBeLessThan(REQUEST_LIMIT_BYTES);
    }
  });

  test("probe rows have names of NAME_CHARS characters and keys and hashes of real length, under the probe's run id", () => {
    const params = probeRowParams("rprobe-1", "<", 5, 7);
    expect(params).toHaveLength(12);
    expect(params[0]).toBe("rprobe-1");
    expect(params[2]).toBe(5);
    expect(params[3]).toBe("<".repeat(NAME_CHARS));
    for (const i of [1, 4, 5, 7, 10, 11]) expect(params[i]).toMatch(/^[0-9a-f]{64}$/);
    expect(params[1]).not.toBe(params[7]);
  });
});

describe("the read-back probe against a fake Forge SQL", () => {
  test("a server that writes JSON as JSON.stringify does: every class reads back up to about 4 MiB of answer (factor about 1)", async () => {
    for (const cls of ["letters", "lt", "quote", "auml", "emoji"]) {
      const { r } = await probed(cls, "run", "none");
      expect(r.complete).toBe(true);
      expect(r.factorVsJson).toBeGreaterThanOrEqual(1);
      expect(r.factorVsJson).toBeLessThanOrEqual(1.01);
      expect(r.smallestFail!.storedBytes - r.largestOk!.storedBytes).toBeLessThanOrEqual(RESOLUTION_BYTES);
      expect(r.smallestFail!.code).toBe("RESPONSE_TOO_LARGE");
    }
    // a quote takes two bytes of JSON for its one stored byte
    expect((await probed("quote", "run", "none")).r.factorVsStored).toBeCloseTo(2, 1);
    expect((await probed("letters", "run", "none")).r.factorVsStored).toBeCloseTo(1, 1);
  }, 60_000);

  test("a server that writes < > & and characters outside ASCII as \\u escapes: the factors 6, 3, 2 and 3 show, letters stay at 1", async () => {
    const factors: Record<string, number | null> = {};
    for (const cls of ["letters", "lt", "gt", "amp", "auml", "euro", "emoji"]) factors[cls] = (await probed(cls, "run", "htmlAscii")).r.factorVsJson;
    // within 1 per cent: the narrowing ends 4 KiB of stored text below the boundary at most
    const near = (f: number | null, want: number) => expect(Math.abs(f! / want - 1)).toBeLessThan(0.01);
    near(factors.letters!, 1);
    for (const cls of ["lt", "gt", "amp"]) near(factors[cls]!, 6);
    near(factors.auml!, 3);
    near(factors.euro!, 2);
    near(factors.emoji!, 3);
  }, 60_000);

  test("shape rows inserts and cuts rows, reads them with listObjectRows' statement, and finds the same factor", async () => {
    const plain = await probed("lt", "rows", "none");
    const html = await probed("lt", "rows", "htmlAscii");
    expect(plain.sql.statements).toContain(LIST_OBJECT_ROWS_SQL);
    expect(plain.sql.statements).not.toContain(GET_RUN_HEADER_SQL);
    expect(plain.r.factorVsJson).toBeLessThanOrEqual(1.01);
    // the rows' other columns are not escaped, so the factor over the whole answer is a little below 6
    expect(html.r.factorVsJson).toBeGreaterThan(4.5);
    expect(html.r.factorVsJson).toBeLessThan(6);
    expect(html.r.smallestFail!.storedBytes - html.r.largestOk!.storedBytes).toBeLessThanOrEqual(RESOLUTION_BYTES);
    expect(html.sql.statements.some((s) => /^DELETE FROM object_results WHERE run_id = \? AND seq >= \d+$/.test(s))).toBe(true);
  }, 60_000);

  test("shape run reads with getRunHeader's statement, and every probe row is gone afterwards", async () => {
    const { r, sql } = await probed("letters", "run", "none");
    expect(sql.statements).toContain(GET_RUN_HEADER_SQL);
    expect(sql.statements.some((s) => s.startsWith("UPDATE runs SET audit_header = LEFT("))).toBe(true);
    expect(r.deleted).toEqual({ runs: 1, object_results: 0 });
    expect(sql.runs.size).toBe(0);
    expect(sql.rows.size).toBe(0);
    expect(r.trace.length).toBeGreaterThan(16);
    expect(r.trace.every((s) => s.storedBytes === s.units)).toBe(true);
  }, 60_000);

  test("rows a cut-off probe left behind are deleted first; real rows are never touched", async () => {
    const sql = new FakeSql("none");
    sql.runs.set(`${READ_PROBE_PREFIX}deadbeef`, { audit_header: "x", old_name: "o" });
    sql.runs.set("0123456789abcdef0123456789abcdef", { audit_header: "real", old_name: "o" });
    sql.rows.set("0123456789abcdef0123456789abcdef", [{ seq: 0, obj_key: "k", obj_name: "ZREAL", file_hash_old: "", file_hash_new: "" }]);
    await readProbe(stepOf("euro", "rows"), probeEnv(sql));
    expect([...sql.runs.keys()]).toEqual(["0123456789abcdef0123456789abcdef"]);
    expect([...sql.rows.keys()]).toEqual(["0123456789abcdef0123456789abcdef"]);
  }, 60_000);

  test("a write the server refuses ends the search as incomplete, with the write's error, and the rows are deleted", async () => {
    const sql = new FakeSql("none", { writeLimit: 3 * 1024 * 1024 });
    const r = (await readProbe(stepOf("letters", "run"), probeEnv(sql))) as ProbeResult;
    expect(r.complete).toBe(false);
    expect(r.trace.at(-1)).toMatchObject({ ok: false, stage: "write", code: "ENTRY_TOO_LARGE" });
    expect(r.smallestFail).toBeNull();
    expect(r.factorVsJson).toBeNull();
    expect(r.largestOk!.storedBytes).toBe(3 * 1024 * 1024);
    expect(sql.runs.size).toBe(0);
  }, 60_000);

  test("the deadline stops the search as incomplete", async () => {
    let t = 0;
    const sql = new FakeSql("none");
    const r = (await readProbe(stepOf("letters", "run"), probeEnv(sql, { now: () => (t += DEADLINE_MS / 5) }))) as ProbeResult;
    expect(r.complete).toBe(false);
    expect(r.trace.length).toBeLessThan(5);
    expect(sql.runs.size).toBe(0);
  });

  test("a read that fails once and works when repeated counts as read back, and says so", async () => {
    const sql = new FakeSql("none");
    const select = sql.select.bind(sql);
    let failed = false;
    sql.select = async <T,>(statement: string, params: readonly SqlValue[]): Promise<T[]> => {
      if (statement === GET_RUN_HEADER_SQL && !failed) {
        failed = true;
        throw new TypeError("fetch failed");
      }
      return select<T>(statement, params);
    };
    const r = (await readProbe(stepOf("letters", "run"), probeEnv(sql))) as ProbeResult;
    expect(r.trace[0]).toMatchObject({ ok: true, retried: true, error: "TypeError: fetch failed" });
  }, 60_000);

  test("a step outside the plan is refused before anything is written", async () => {
    const sql = new FakeSql("none");
    for (const step of [-1, READ_PROBE_PLAN.length, 1.5, "0", undefined]) {
      expect(await readProbe(step, probeEnv(sql))).toEqual({ ok: false, error: `step must be an integer from 0 to ${READ_PROBE_PLAN.length - 1}` });
    }
    expect(sql.statements).toEqual([]);
  });

  test("diag runs the step its payload names, in DEVELOPMENT only", async () => {
    const sql = new FakeSql("none");
    const deps = makeDeps();
    const dev = { environmentType: "DEVELOPMENT", accountId: "a", extension: { issue: { id: "1", key: "CCR-1" }, project: { id: "2" } } };
    const env = {
      deps: () => deps, contractStore: () => deps.store, enqueueCost: async () => undefined, deleteByPrefix: async () => ({}), sql,
      listMigrations: async () => [], actor: async () => ({ accountId: "a", canEdit: true, canTransition: true }),
      gateway: () => { throw new Error("no gateway"); }, projectAdminRead: async () => { throw new Error("no read"); }, projectAdmin: async () => false,
      probe: () => probeEnv(sql), variables: () => ({ DRIFT_GATE_DEV_CHECKS: "on" }),
      confluence: () => { throw new Error("no Confluence"); }, installation: () => undefined, enqueueContextsProbe: async () => undefined,
      enqueueObjectCost: async () => undefined,
    };
    expect(await runDiag({ check: "readProbe", step: stepOf("euro", "run") }, dev, env)).toMatchObject({ ok: true, cls: "euro", shape: "run", complete: true });
    expect(await runDiag({ check: "readProbe", step: 99 }, dev, env)).toMatchObject({ ok: false });
    expect(await runDiag({ check: "varcharProbe" }, dev, env)).toMatchObject({ ok: true, column: "runs.old_name VARCHAR(255)" });
  }, 60_000);
});

describe("the VARCHAR(255) probe", () => {
  test("it writes each case under the probe prefix, reads back characters and bytes, answers a refusal's error, and deletes every row", async () => {
    const sql = new FakeSql("none", { varcharChars: 255, sqlMode: "STRICT_TRANS_TABLES" });
    const r = await varcharProbe(probeEnv(sql));
    expect(r.cases).toEqual([
      { label: "ascii 255 (255 bytes)", chars: 255, bytes: 255, ok: true, storedChars: 255, storedBytes: 255 },
      { label: "ascii 256 (256 bytes)", chars: 256, bytes: 256, ok: false, code: null, error: "Error: Data too long for column 'old_name' at row 1" },
      { label: "a-umlaut 255 (510 bytes)", chars: 255, bytes: 510, ok: true, storedChars: 255, storedBytes: 510 },
      { label: "emoji 255 (1,020 bytes)", chars: 255, bytes: 1020, ok: true, storedChars: 255, storedBytes: 1020 },
      { label: "emoji 256 (1,024 bytes)", chars: 256, bytes: 1024, ok: false, code: null, error: "Error: Data too long for column 'old_name' at row 1" },
    ]);
    expect(r.sqlMode).toBe("STRICT_TRANS_TABLES");
    expect(r.deleted).toBe(3);
    expect(sql.runs.size).toBe(0);
    expect(VARCHAR_CASES.every(([, v]) => [...v].every((c) => c === v[0] || c === v.slice(0, 2)))).toBe(true);
  });

  test("a session variable it may not read is reported, not thrown", async () => {
    const r = await varcharProbe(probeEnv(new FakeSql("none")));
    expect(r.sqlMode).toBe("(not readable: Error: not allowed)");
  });
});
