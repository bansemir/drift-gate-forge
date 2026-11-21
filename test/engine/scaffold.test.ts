import { readdirSync, readFileSync, statSync } from "node:fs";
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
