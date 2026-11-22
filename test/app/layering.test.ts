import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { expect, test } from "vitest";
import { listFiles } from "../helpers/files";

// The layering rule of plan 2 (Global Constraints) as amended by ruling F16: nothing under src/app
// imports Forge except src/app/adapters and src/app/forge, and nothing else imports those two.

const APP = join("src", "app");
const ENGINE = resolve("src", "engine");
const ADAPTERS = resolve(APP, "adapters");
const FORGE = resolve(APP, "forge");

const sources = (skip: readonly string[]): string[] =>
  listFiles(APP, skip).filter((p) => p.endsWith(".ts") || p.endsWith(".tsx"));

/** Every module specifier of a source: `import ... from`, `export ... from`, a bare `import "x"`, `import("x")`, `require("x")`. */
function specifiers(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*\(?\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/g)) {
    out.push((m[1] ?? m[2] ?? m[3])!);
  }
  return out;
}

const inside = (target: string, dir: string): boolean => target === dir || target.startsWith(dir + sep);

test("the specifier scan sees every form of import", () => {
  const src = [
    'import Resolver from "@forge/resolver";',
    "import type { A } from '@forge/api';",
    "import {\n  b,\n} from \"@forge/sql\";",
    'export { c } from "@forge/events";',
    'import "@forge/react";',
    'const d = await import("@forge/bridge");',
    'const e = require( "@forge/kvs" );',
  ].join("\n");
  expect(specifiers(src)).toEqual(["@forge/resolver", "@forge/api", "@forge/sql", "@forge/events", "@forge/react", "@forge/bridge", "@forge/kvs"]);
});

test("nothing under src/app outside adapters/ and forge/ imports Forge, adapters/ or forge/", () => {
  const files = sources([join(APP, "adapters"), join(APP, "forge")]);
  // the walk is not vacuous: it reaches the domain (and the later use cases and fakes when they exist)
  expect(files).toContain(join(APP, "domain", "gate.ts"));
  expect(files.some((f) => inside(resolve(f), ADAPTERS) || inside(resolve(f), FORGE))).toBe(false);
  const offenders: string[] = [];
  for (const f of files) {
    for (const spec of specifiers(readFileSync(f, "utf8"))) {
      if (/^@forge(\/|$)/.test(spec)) offenders.push(`${f}: ${spec}`);
      if (spec.startsWith(".")) {
        const target = resolve(dirname(f), spec);
        if (inside(target, ADAPTERS) || inside(target, FORGE)) offenders.push(`${f}: ${spec}`);
        // a relative import stays inside src/app or reaches the engine; anything else (src/index.ts,
        // src/frontend) would pull Forge in through the back door
        if (!inside(target, resolve(APP)) && !inside(target, ENGINE)) offenders.push(`${f}: ${spec}`);
      }
    }
  }
  expect(offenders).toEqual([]);
});

test("src/app imports the engine only through its index (README: the public surface)", () => {
  const offenders: string[] = [];
  for (const f of sources([])) {
    for (const spec of specifiers(readFileSync(f, "utf8"))) {
      if (!spec.startsWith(".")) continue;
      const target = resolve(dirname(f), spec);
      if (inside(target, ENGINE) && target !== ENGINE && relative(ENGINE, target) !== "index") offenders.push(`${f}: ${spec}`);
    }
  }
  expect(offenders).toEqual([]);
});
