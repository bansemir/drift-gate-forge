// The Forge SQL schema of the app (plan 2, Task 8) as named migrations, and the two functions that
// apply them: `enqueueMigration` (the install and upgrade trigger and the hourly scheduled trigger)
// pushes one event, and `runMigration` (its 900-second consumer) runs the migration runner, which
// applies each name once per installation, in this order (storage-reference/sql-api-schema). Every
// statement is idempotent, as the documentation demands. The store's ready() probes what the LAST
// migration creates (sqlStore.ts READY_PROBE: since the fix round of 2026-12 the column
// runs.reader_warnings),
// so a new migration must move the probe.
//
// Changes to the plan's schema (build record, plan 2, Task 8): `runs` carries `demo_step` (ruling
// F4b) and `active_issue_id` with its unique key `uq_runs_active` inline (the coordinator's override
// of ruling F13: one active run per issue; a separate CREATE UNIQUE INDEX could be missing while the
// table exists), and `decisions` carries `obj_type` and `obj_name` (ruling F15). Plan 2, Task 13 adds
// `runs.record_job_id` (ruling F23: the job id of the run's last record job, so that a redelivered
// record event attaches nothing) with TiDB's idempotent `ADD COLUMN IF NOT EXISTS`. The final fix wave
// adds `settings.allow_demo_runs` (I1: "Allow demo runs", on by default, so every saved row reads 1)
// and `runs.objects_total` (M16: the engine's object count, which the gate checks the rows against
// without reading the header), in the same form. Plan 3, Task 3 adds `runs.record_notice` (what the last
// record job says about the Confluence page; preflight ruling F7 renamed the plan's v008 to v011) and
// `runs.record_page_url` (the page's link as Confluence wrote it; ruling F9), as two statements, as every
// migration here is one: a TEXT column, as a VARCHAR would cut a long link silently. Plan 3, Task 5
// adds `decisions.carried_from` (the run a carried decision was made in; NULL for a decision made in its
// own run; a run id has at most 32 characters, as `run_id`) and `object_results.findings_hash` (the
// SHA-256 of the object's findings, 64 hex characters, which a VARCHAR(64) holds exactly; '' for a row
// written before it, which never carries a decision; preflight ruling F12). The brief's
// v009_decisions_carried_from was taken, so they are v013 and v014. Plan 3, Task 7 adds the table
// `record_versions` (the digest chain over a run's record versions; domain/recordChain.ts), named v015
// as v010 to v014 were taken: one row per version of a run, its primary key `(run_id, version)`; a
// run id as in the other tables (32 characters), each digest 64 hex characters (TiDB counts a VARCHAR
// in characters and would cut a longer value silently; prev_digest is '' for version 1) and the time
// as the other times (32). The fix round of 2026-12 adds `runs.reader_warnings` (v016: how many of a done
// run's serializer warnings are the archive reader's own, for the gate; NULL for a run stored before it,
// which the gate treats as none), in the form of v010.
import { Queue } from "@forge/events";
import { migrationRunner } from "@forge/sql";

/** The migration queue and its consumer's retry window (the documentation's 60 seconds: DDL is limited to 25 requests a minute). */
export const MIGRATION_QUEUE = "schema-migration-queue";
const RETRY_WINDOW_MS = 60_000;
const RETRY_PAUSE_MS = 2_000;

/** The migrations in the order they are applied; a name is a permanent identifier. */
export const MIGRATIONS: readonly (readonly [name: string, statement: string])[] = [
  ["v001_runs", `CREATE TABLE IF NOT EXISTS runs (
  run_id VARCHAR(32) NOT NULL PRIMARY KEY, issue_id VARCHAR(32) NOT NULL, issue_key VARCHAR(64) NOT NULL, project_id VARCHAR(32) NOT NULL,
  status VARCHAR(16) NOT NULL, is_demo TINYINT NOT NULL, demo_step TINYINT NULL, started_by VARCHAR(128) NOT NULL, started_at VARCHAR(32) NOT NULL,
  claimed_at VARCHAR(32) NULL, finished_at VARCHAR(32) NULL, config TEXT NOT NULL,
  old_attachment_id VARCHAR(32) NULL, new_attachment_id VARCHAR(32) NULL, old_name VARCHAR(255) NOT NULL, new_name VARCHAR(255) NOT NULL,
  sha256_old VARCHAR(64) NOT NULL, sha256_new VARCHAR(64) NOT NULL, identical_inputs TINYINT NOT NULL,
  catalog_version VARCHAR(32) NOT NULL, engine_version VARCHAR(32) NOT NULL, wave_verdict VARCHAR(8) NULL, audit_header MEDIUMTEXT NULL,
  error_code VARCHAR(64) NULL, error_en TEXT NOT NULL, error_de TEXT NOT NULL,
  record_attachment_id VARCHAR(32) NULL, record_page_id VARCHAR(32) NULL,
  active_issue_id VARCHAR(32) NULL, UNIQUE KEY uq_runs_active (active_issue_id))`],
  ["v002_runs_issue_idx", "CREATE INDEX IF NOT EXISTS idx_runs_issue ON runs (issue_id, started_at)"],
  ["v003_object_results", `CREATE TABLE IF NOT EXISTS object_results (
  run_id VARCHAR(32) NOT NULL, obj_key VARCHAR(64) NOT NULL, seq INT NOT NULL, obj_type VARCHAR(8) NOT NULL, obj_name VARCHAR(1024) NOT NULL,
  change_kind VARCHAR(16) NOT NULL, verdict VARCHAR(8) NOT NULL, fails INT NOT NULL, reviews INT NOT NULL, infos INT NOT NULL,
  not_audited TINYINT NOT NULL, file_hash_old VARCHAR(64) NOT NULL, file_hash_new VARCHAR(64) NOT NULL, truncated TINYINT NOT NULL,
  audit MEDIUMTEXT NOT NULL, PRIMARY KEY (run_id, obj_key))`],
  ["v004_object_results_key_idx", "CREATE INDEX IF NOT EXISTS idx_obj_key ON object_results (obj_key)"],
  ["v005_decisions", `CREATE TABLE IF NOT EXISTS decisions (
  decision_id VARCHAR(32) NOT NULL PRIMARY KEY, run_id VARCHAR(32) NOT NULL, obj_key VARCHAR(64) NOT NULL,
  obj_type VARCHAR(8) NOT NULL, obj_name VARCHAR(1024) NOT NULL, decision VARCHAR(16) NOT NULL,
  account_id VARCHAR(128) NOT NULL, decided_at VARCHAR(32) NOT NULL, comment TEXT NOT NULL, self_approval TINYINT NOT NULL)`],
  ["v006_decisions_run_idx", "CREATE INDEX IF NOT EXISTS idx_dec_run ON decisions (run_id)"],
  ["v007_settings", `CREATE TABLE IF NOT EXISTS settings (
  project_id VARCHAR(32) NOT NULL PRIMARY KEY, independent_approval TINYINT NOT NULL, confluence_space_id VARCHAR(64) NULL)`],
  ["v008_runs_record_job", "ALTER TABLE runs ADD COLUMN IF NOT EXISTS record_job_id VARCHAR(32) NULL"],
  ["v009_settings_allow_demo", "ALTER TABLE settings ADD COLUMN IF NOT EXISTS allow_demo_runs TINYINT NOT NULL DEFAULT 1"],
  ["v010_runs_objects_total", "ALTER TABLE runs ADD COLUMN IF NOT EXISTS objects_total INT NULL"],
  ["v011_runs_record_notice", "ALTER TABLE runs ADD COLUMN IF NOT EXISTS record_notice VARCHAR(32) NOT NULL DEFAULT ''"],
  ["v012_runs_record_page_url", "ALTER TABLE runs ADD COLUMN IF NOT EXISTS record_page_url TEXT NULL"],
  ["v013_decisions_carried_from", "ALTER TABLE decisions ADD COLUMN IF NOT EXISTS carried_from VARCHAR(32) NULL"],
  ["v014_object_results_findings_hash", "ALTER TABLE object_results ADD COLUMN IF NOT EXISTS findings_hash VARCHAR(64) NOT NULL DEFAULT ''"],
  ["v015_record_versions", `CREATE TABLE IF NOT EXISTS record_versions (
  run_id VARCHAR(32) NOT NULL, version INT NOT NULL, digest VARCHAR(64) NOT NULL, prev_digest VARCHAR(64) NOT NULL, created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (run_id, version))`],
  ["v016_runs_reader_warnings", "ALTER TABLE runs ADD COLUMN IF NOT EXISTS reader_warnings INT NULL"],
];

/** The one migration runner chain of the app (enqueue ignores a name it already holds). */
export const migrations = MIGRATIONS.reduce((runner, [name, statement]) => runner.enqueue(name, statement), migrationRunner);

/** Applies the migrations not yet applied; the names it applied. */
export async function applyMigrations(): Promise<string[]> {
  return migrations.run();
}

let inFlight: Promise<string[]> | null = null;

/**
 * Applies the migrations at most once at a time within this process (the store's ready() calls it
 * when the schema is missing, and several stores may ask at once). A failure is passed on and
 * clears the slot, so that a later call tries again.
 */
export function applyMigrationsOnce(): Promise<string[]> {
  if (!inFlight) {
    inFlight = applyMigrations().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

/**
 * The trigger function (`migrate-enqueue`): one event on the migration queue; its body must be an
 * object. It answers 204, which the scheduled trigger requires (function-reference/scheduled-trigger:
 * any other shape is recorded as an error, 424); the install and upgrade trigger ignores the answer.
 */
export async function enqueueMigration(): Promise<{ statusCode: number }> {
  await new Queue({ key: MIGRATION_QUEUE }).push({ body: { kind: "migrate" } });
  return { statusCode: 204 };
}

/**
 * The consumer function (`migrate-run`, 900 s): the runner, retried for 60 seconds as the
 * documentation recommends, then the last error is thrown, so that the platform redelivers the event.
 */
export async function runMigration(): Promise<void> {
  const deadline = Date.now() + RETRY_WINDOW_MS;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      const applied = await applyMigrations();
      console.log(JSON.stringify({ event: "migrations_applied", applied }));
      return;
    } catch (err) {
      lastError = err;
      console.error(JSON.stringify({ event: "migration_failed", errorMessage: err instanceof Error ? err.message : String(err) }));
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
    }
  }
  throw lastError;
}
