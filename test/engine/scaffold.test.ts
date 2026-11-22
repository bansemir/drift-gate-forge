import { readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ENGINE_VERSION } from "../../src/engine/index";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

test("engine exposes its version", () => {
  expect(ENGINE_VERSION).toBe("0.1.0");
});

test("nothing under src/engine imports Forge or touches the network or the file system", () => {
  for (const f of files("src/engine").filter((p) => p.endsWith(".ts"))) {
    const src = readFileSync(f, "utf8");
    expect(src, f).not.toMatch(/from\s+["']@forge\//);
    expect(src, f).not.toMatch(/from\s+["']node:(fs|http|https|net|child_process)["']/);
    expect(src, f).not.toMatch(/\bfetch\s*\(/);
  }
});

test("the one Node built-in under src/engine is node:crypto in util/sha256.ts, and nothing uses Buffer", () => {
  // Ruling R29: SHA-256 comes from node:crypto, in this one file; every other engine file is plain
  // TypeScript over Uint8Array.
  const builtins = new Set(builtinModules);
  const found: string[] = [];
  for (const f of files("src/engine").filter((p) => p.endsWith(".ts"))) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g)) {
      const spec = m[1]!;
      if (spec.startsWith("node:") || builtins.has(spec)) found.push(`${f} ${spec}`);
    }
    expect(src, f).not.toMatch(/\bBuffer\b/);
  }
  expect(found).toStrictEqual([`${join("src/engine", "util", "sha256.ts")} node:crypto`]);
});
