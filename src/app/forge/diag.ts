// The dev-only `diag` resolver (plan 2, Task 8; ruling F28): defined always, it refuses unless the
// invocation's `context.environmentType` is DEVELOPMENT. Its checks, which the temporary controls of
// the issue panel call on the demo site:
// - `storeContract`: the store contract against the Forge SQL store, then the deletion of every row
//   whose id starts with `contract-` (the contract's prefix; its object names carry it too);
// - `queue`: a demo run (step 1, or `step` 2) for the current work item through startDemoRun, which
//   creates it queued, enqueues its job and mirrors the gate (a no-op until Task 9);
// - `run`: the stored run `runId`, read back (status, verdict, times, object counts);
// - `cost`: a cost job of `shape` (ruling F12, costJob.ts);
// - `sizeProbe`: how Forge SQL counts the 1 MiB request limit (the Task 5 review's carry (c));
// - `migrations`: the migrations the runner has applied;
// - `cleanup`: deletes the rows of the contract and of the cost runs.
// The actor of `queue` is the current user with both permissions: a development shortcut until
// Task 9's actorFor reads them; it never exists outside DEVELOPMENT.
import { randomBytes } from "node:crypto";
import { CATALOG_VERSION, defaultWaveConfig, ENGINE_VERSION } from "../../engine";
import { deleteByPrefix, forgeSql, objKey, SqlStore, type SqlExecutor } from "../adapters/sqlStore";
import { ForgeJobQueue } from "../adapters/jobQueue";
import type { Run } from "../domain/types";
import type { Deps, Store } from "../ports";
import { runStoreContract } from "../testing/storeContract";
import { startDemoRun } from "../usecases/startRun";
import { COST_PREFIX, COST_SHAPE_IDS } from "./costShapes";
import { makeForgeDeps } from "./deps";
import { migrations } from "./migrations";

export const CONTRACT_PREFIX = "contract-";
export { COST_PREFIX };

/** What `diag` reads of the resolver context. */
export interface DiagContext {
  environmentType?: unknown;
  accountId?: unknown;
  extension?: { issue?: { id?: unknown; key?: unknown }; project?: { id?: unknown } };
}

export interface DiagEnv {
  deps: () => Deps;
  /** A store for one check of the contract. */
  contractStore: () => Store;
  enqueueCost: (runId: string, shape: string) => Promise<void>;
  deleteByPrefix: (prefix: string) => Promise<Record<string, number>>;
  sql: SqlExecutor;
  listMigrations: () => Promise<unknown>;
}

const forgeDiagEnv = (): DiagEnv => ({
  deps: () => makeForgeDeps(),
  contractStore: () => new SqlStore(),
  enqueueCost: (runId, shape) => new ForgeJobQueue().enqueueCost(runId, shape),
  deleteByPrefix: (prefix) => deleteByPrefix(prefix),
  sql: forgeSql,
  listMigrations: async () => (await migrations.list()).map((m) => ({ name: m.name, migratedAt: m.migratedAt.toISOString() })),
});

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const message = (err: unknown): string => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));
const elapsed = (from: string | null, to: string | null): number | null =>
  from && to && !Number.isNaN(Date.parse(from)) && !Number.isNaN(Date.parse(to)) ? (Date.parse(to) - Date.parse(from)) / 1000 : null;

/** The answer of `diag` to anything but a known check in DEVELOPMENT. */
export type DiagRefusal = { ok: false; error: string };

export async function runDiag(payload: unknown, context: DiagContext | undefined, env: DiagEnv = forgeDiagEnv()): Promise<unknown> {
  if (context?.environmentType !== "DEVELOPMENT") return { ok: false, error: "diag is available in the development environment only" };
  const p = (payload ?? {}) as Record<string, unknown>;
  try {
    switch (p.check) {
      case "storeContract":
        return await storeContract(env);
      case "queue":
        return await queueCheck(env, context, p.step === 2 ? 2 : 1);
      case "run":
        return await readRun(env, p.runId);
      case "cost":
        return await costCheck(env, context, p.shape);
      case "sizeProbe":
        return await sizeProbe(env.sql);
      case "migrations":
        return { ok: true, applied: await env.listMigrations() };
      case "cleanup":
        return { ok: true, contract: await env.deleteByPrefix(CONTRACT_PREFIX), cost: await env.deleteByPrefix(COST_PREFIX) };
      default:
        return { ok: false, error: `unknown check ${JSON.stringify(p.check ?? null)}` };
    }
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

async function storeContract(env: DiagEnv) {
  const t0 = performance.now();
  const results = await runStoreContract(async () => env.contractStore(), CONTRACT_PREFIX);
  const ms = Math.round(performance.now() - t0);
  let deleted: Record<string, number> | string;
  try {
    deleted = await env.deleteByPrefix(CONTRACT_PREFIX);
  } catch (err) {
    deleted = message(err);
  }
  const failed = results.filter((r) => !r.ok).map((r) => ({ name: r.name, error: r.error ?? "" }));
  return { ok: failed.length === 0, checks: results.length, passed: results.length - failed.length, failed, ms, deleted };
}

async function queueCheck(env: DiagEnv, context: DiagContext, step: 1 | 2) {
  const issue = context.extension?.issue;
  const id = str(issue?.id);
  const key = str(issue?.key);
  const projectId = str(context.extension?.project?.id) ?? "";
  const accountId = str(context.accountId);
  if (!id || !key || !accountId) return { ok: false, error: "the context names no work item or no user" };
  const result = await startDemoRun(env.deps(), { accountId, canEdit: true, canTransition: true }, { id, key, projectId }, step);
  return { ...result, step };
}

async function readRun(env: DiagEnv, runId: unknown) {
  const id = str(runId);
  if (!id || id.length > 64) return { ok: false, error: "runId must be a run id" };
  const { store } = env.deps();
  const run = await store.getRun(id);
  if (!run) return { ok: true, found: false, runId: id };
  const rows = await store.listObjectRows(id);
  const verdicts = { fail: 0, review: 0, pass: 0 };
  for (const r of rows) verdicts[r.verdict] += 1;
  return {
    ok: true, found: true, runId: run.id, issueKey: run.issueKey, status: run.status, isDemo: run.isDemo, demoStep: run.demoStep,
    waveVerdict: run.waveVerdict, startedAt: run.startedAt, claimedAt: run.claimedAt, finishedAt: run.finishedAt,
    queuedSeconds: elapsed(run.startedAt, run.claimedAt), runSeconds: elapsed(run.claimedAt, run.finishedAt),
    errorCode: run.errorCode, errorEn: run.errorEn, stats: run.auditHeader?.stats ?? null, objects: rows.length, verdicts,
  };
}

async function costCheck(env: DiagEnv, context: DiagContext, shape: unknown) {
  const id = str(shape);
  if (!id || !COST_SHAPE_IDS.includes(id)) return { ok: false, error: `shape must be one of ${COST_SHAPE_IDS.join(", ")}` };
  const deps = env.deps();
  const runId = `${COST_PREFIX}${randomBytes(8).toString("hex")}`;
  const now = deps.clock.now();
  const run: Run = {
    id: runId, issueId: runId, issueKey: "COST-1", projectId: `${COST_PREFIX}project`, status: "queued", isDemo: true, demoStep: 1,
    startedBy: str(context.accountId) ?? "diag", startedAt: now, claimedAt: null, finishedAt: null, config: defaultWaveConfig(),
    oldAttachmentId: null, newAttachmentId: null, oldName: `${id}-old.zip`, newName: `${id}-new.zip`, sha256Old: "", sha256New: "",
    identicalInputs: false, catalogVersion: CATALOG_VERSION, engineVersion: ENGINE_VERSION, waveVerdict: null, auditHeader: null,
    errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null,
  };
  const created = await deps.store.createRun(run);
  if (!created.ok) return created;
  await env.enqueueCost(runId, id);
  return { ok: true, runId, shape: id };
}

/**
 * Writes object rows of a probe run whose audit column holds values of chosen sizes, and reports
 * for each whether Forge SQL took it: so that the site shows whether the 1 MiB request limit counts
 * the bound parameters, and in which encoding (Forge SQL sends `{query, params, method}` as JSON, so
 * a `"` in a value takes two bytes of the request and an `a-umlaut` two bytes of UTF-8). The rows
 * are deleted afterwards.
 */
export async function sizeProbe(executor: SqlExecutor) {
  const runId = `${CONTRACT_PREFIX}probe-${randomBytes(4).toString("hex")}`;
  const KiB = 1024;
  const MiB = 1024 * KiB;
  const cases: [label: string, value: () => string][] = [
    ["ascii 960 KiB", () => "x".repeat(MiB - 64 * KiB)],
    ["ascii 1088 KiB", () => "x".repeat(MiB + 64 * KiB)],
    ["quotes 600 KB (1.2 MB as JSON)", () => '"'.repeat(600_000)],
    ["a-umlaut 540,000 (1,080,000 UTF-8 bytes)", () => String.fromCodePoint(0xe4).repeat(540_000)],
    ["ascii 2 MiB", () => "x".repeat(2 * MiB)],
  ];
  const statement =
    "INSERT INTO object_results (run_id, obj_key, seq, obj_type, obj_name, change_kind, verdict, fails, reviews, infos, not_audited, " +
    "file_hash_old, file_hash_new, truncated, audit) VALUES (?, ?, 0, 'UNKNOWN', ?, 'changed', 'pass', 0, 0, 0, 0, '', '', 0, ?)";
  const out: Record<string, unknown>[] = [];
  for (const [n, [label, make]] of cases.entries()) {
    const value = make();
    const name = `${runId}/case-${n}`;
    const params = [runId, objKey("UNKNOWN", name), name, value];
    const requestBytes = new TextEncoder().encode(JSON.stringify({ query: statement, params, method: "all" })).length;
    const valueBytes = new TextEncoder().encode(value).length;
    const t0 = performance.now();
    try {
      await executor.update(statement, params);
      const rows = await executor.select<{ n: number | string }>(
        "SELECT OCTET_LENGTH(audit) AS n FROM object_results WHERE run_id = ? AND obj_key = ?", [runId, objKey("UNKNOWN", name)],
      );
      out.push({ label, chars: value.length, valueBytes, requestBytes, ok: true, storedBytes: Number(rows[0]?.n ?? -1), ms: Math.round(performance.now() - t0) });
    } catch (err) {
      const e = err as { code?: unknown; context?: unknown };
      out.push({
        label, chars: value.length, valueBytes, requestBytes, ok: false, ms: Math.round(performance.now() - t0),
        code: typeof e.code === "string" ? e.code : null, error: message(err).slice(0, 400), context: JSON.stringify(e.context ?? null).slice(0, 400),
      });
    }
  }
  const deleted = await executor.update("DELETE FROM object_results WHERE run_id = ?", [runId]);
  return { ok: true, limitBytes: MiB, cases: out, deleted };
}
