import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { JOB_QUEUE } from "../../src/app/adapters/jobQueue";
import { MIGRATION_QUEUE } from "../../src/app/forge/migrations";
import * as index from "../../src/index";

const manifest = () => parse(readFileSync("manifest.yml", "utf8"));
const ALLOWED_SCOPES = ["read:jira-work", "write:jira-work"];

test("runtime and identity", () => {
  const m = manifest();
  expect(m.app.runtime.name).toBe("nodejs24.x");
  expect(String(m.app.id)).toMatch(/^ari:cloud:ecosystem::app\/[0-9a-f-]{36}$/);
});

test("the app stays eligible for Runs on Atlassian", () => {
  const m = manifest();
  expect(m.remotes).toBeUndefined();
  expect(m.providers).toBeUndefined();
  expect(m.permissions.external).toBeUndefined();
  const scopes: string[] = Array.isArray(m.permissions.scopes) ? m.permissions.scopes : Object.keys(m.permissions.scopes);
  for (const s of scopes) expect(ALLOWED_SCOPES, s).toContain(s);
});

test("keys respect Forge's limits", () => {
  const m = manifest();
  for (const f of m.modules.function ?? []) expect(f.key.length, f.key).toBeLessThanOrEqual(23);
  for (const r of m.resources ?? []) expect(r.key.length, r.key).toBeLessThanOrEqual(23);
});

test("every translation key exists in both languages", () => {
  const en = JSON.parse(readFileSync("locales/en-US.json", "utf8"));
  const de = JSON.parse(readFileSync("locales/de-DE.json", "utf8"));
  expect(Object.keys(de).sort()).toEqual(Object.keys(en).sort());
  for (const k of Object.keys(en)) expect(String(de[k]).trim(), k).not.toBe("");
});

test("the workflow validator is a function-type module whose handler is exported", () => {
  const m = manifest();
  const validators = m.modules["jira:workflowValidator"];
  expect(validators).toHaveLength(1);
  const v = validators[0];
  expect(v.key).toBe("drift-gate-validator");
  expect(v.name).toBe("Drift Gate: acceptance cleared");
  expect(v.projectTypes).toEqual(["company-managed", "team-managed"]);
  expect(v.expression).toBeUndefined();
  const fn = m.modules.function.find((f: { key: string }) => f.key === v.function);
  expect(fn?.handler).toBe("index.validate");
  // plan 2, Task 9 adds write:jira-work (the mirror and the record's upload); the plan's scopes are exactly these two
  expect(m.permissions.scopes).toEqual(["read:jira-work", "write:jira-work"]);
});

test("the validator's description is a translation key with a text in both languages (plan 2, Task 11)", () => {
  const v = manifest().modules["jira:workflowValidator"][0];
  expect(v.description).toEqual({ i18n: "validator.description" });
  const en = JSON.parse(readFileSync("locales/en-US.json", "utf8"));
  const de = JSON.parse(readFileSync("locales/de-DE.json", "utf8"));
  expect(en["validator.description"]).toBe("Blocks the transition until the Drift Gate acceptance verdict allows it.");
  expect(String(de["validator.description"]).trim()).not.toBe("");
});

type Fn = { key: string; handler: string; timeoutSeconds?: number; runtime?: { memoryMB?: number } };

/** Every module that names `fnKey` as its function (the panel and the validator by `function` or `resolver.function`). */
function referencesTo(m: { modules: Record<string, unknown[]> }, fnKey: string): string[] {
  const refs: string[] = [];
  for (const [type, list] of Object.entries(m.modules)) {
    if (type === "function") continue;
    for (const mod of list as { key: string; function?: string; resolver?: { function?: string } }[]) {
      if (mod.function === fnKey || mod.resolver?.function === fnKey) refs.push(`${type}:${mod.key}`);
    }
  }
  return refs;
}

test("Forge SQL: one sql module, key main, engine mysql", () => {
  expect(manifest().modules.sql).toEqual([{ key: "main", engine: "mysql" }]);
});

test("the audit consumer: queue drift-gate-jobs, function run-consumer with 900 s and 1,024 MB, used by nothing else", () => {
  const m = manifest();
  const consumer = m.modules.consumer.find((c: { queue: string }) => c.queue === JOB_QUEUE);
  expect(consumer).toMatchObject({ queue: "drift-gate-jobs", function: "run-consumer" });
  const fn = m.modules.function.find((f: Fn) => f.key === "run-consumer");
  expect(fn).toEqual({ key: "run-consumer", handler: "index.runJob", timeoutSeconds: 900, runtime: { memoryMB: 1024 } });
  // the 900 s apply only to a function that only consumers or scheduled triggers use
  expect(referencesTo(m, "run-consumer")).toEqual([`consumer:${consumer.key}`]);
});

test("the migrations: an install and upgrade trigger and an hourly scheduled trigger enqueue, a 900 s consumer runs them", () => {
  const m = manifest();
  const consumer = m.modules.consumer.find((c: { queue: string }) => c.queue === MIGRATION_QUEUE);
  expect(consumer).toMatchObject({ key: "schema-migration-consumer", queue: "schema-migration-queue", function: "migrate-run" });
  expect(m.modules.trigger).toEqual([
    { key: "app-installed-trigger", function: "migrate-enqueue", events: ["avi:forge:installed:app", "avi:forge:upgraded:app"] },
  ]);
  expect(m.modules.scheduledTrigger).toEqual([{ key: "migration-retry", function: "migrate-enqueue", interval: "hour" }]);
  const fns: Fn[] = m.modules.function;
  expect(fns.find((f) => f.key === "migrate-run")).toEqual({ key: "migrate-run", handler: "index.runMigration", timeoutSeconds: 900 });
  expect(fns.find((f) => f.key === "migrate-enqueue")).toEqual({ key: "migrate-enqueue", handler: "index.enqueueMigration" });
  expect(referencesTo(m, "migrate-run")).toEqual(["consumer:schema-migration-consumer"]);
});

test("every function's handler is exported by src/index.ts", () => {
  const exported = index as Record<string, unknown>;
  for (const f of manifest().modules.function as Fn[]) {
    const [file, name] = f.handler.split(".");
    expect(file, f.key).toBe("index");
    expect(typeof exported[name!], f.handler).toBe("function");
  }
});
