import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";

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
