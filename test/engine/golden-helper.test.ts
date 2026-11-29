import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { EngineInputError, XmlParseError } from "../../src/engine/util/errors";
import { assertReplayable, canon, checkCall, expectSame, loadCalls, manifestCount, replay } from "./helpers/golden";

test("recorded values are revived into engine shapes", () => {
  const call = loadCalls("parse_zip").find((c) => c.raises === null)!;
  expect(call.args[0]).toBeInstanceOf(Uint8Array);
  const side = call.result as { families: unknown; unknown_files: unknown };
  expect(side.families).toBeInstanceOf(Map);
  expect(Array.isArray(side.unknown_files)).toBe(true);
});

test("canon makes map order and set content comparable", () => {
  expectSame(new Map([["a", 1], ["b", 2]]), new Map([["a", 1], ["b", 2]]));
  expect(() => expectSame(new Map([["b", 2], ["a", 1]]), new Map([["a", 1], ["b", 2]]))).toThrow();
  expectSame(new Set(["b", "a"]), new Set(["a", "b"]));
  expect(canon(new Set(["b", "a"]))).toEqual({ $set: ["a", "b"] });
});

test("revived dataclasses are plain objects, tuple keys become family keys", () => {
  const call = loadCalls("parse_zip").find((c) => c.raises === null)!;
  const side = call.result as { families: Map<string, { obj_type: string; files: Map<string, unknown> }> };
  expect(Object.keys(side)).not.toContain("$type");
  const [key, family] = [...side.families.entries()][0]!;
  expect(key).toBe(`${family.obj_type}\u0000${(family as unknown as { obj_name: string }).obj_name}`);
  expect(family.files).toBeInstanceOf(Map);
  const blob = [...family.files.values()][0] as { raw: unknown; $type?: string };
  expect(blob.raw).toBeInstanceOf(Uint8Array);
  expect(blob.$type).toBeUndefined();
});

test("sets are revived as Set and sorted by code point in canon", () => {
  // the first recorded call that returned a key: `db_key` is null for a statement that is not Open SQL
  const call = loadCalls("db_key").find((c) => c.result !== null)!;
  const result = call.result as [string, Set<string>, string];
  expect(result[1]).toBeInstanceOf(Set);
  expect(canon(new Set(["b", "\u00e4", "B"]))).toEqual({ $set: ["B", "b", "\u00e4"] });
  expect(canon(new Set([["b"], ["a"]]))).toEqual({ $set: [["a"], ["b"]] });
});

test("canon hashes bytes and rejects values it cannot compare", () => {
  expect(canon(new Uint8Array([1, 2, 3]))).toEqual({
    $bytes: "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81",
  });
  expect(() => canon(() => 1)).toThrow();
  expect(() => canon(new Date())).toThrow();
});

test("checkCall asserts the mapped error class for a recorded exception", () => {
  const call = loadCalls("parse_zip").find((c) => c.raises === "BadZipFile")!;
  const bad = () => { throw new EngineInputError("invalid_zip", "en", "de"); };
  expect(() => checkCall(call, bad)).not.toThrow();
  expect(() => checkCall(call, () => { throw new Error("other"); })).toThrow();
  expect(() => checkCall(call, () => ({}))).toThrow();
  // the mapping can be overridden, and ParseError maps to XmlParseError by default
  expect(() => checkCall({ ...call, raises: "ParseError" }, () => { throw new XmlParseError("x"); })).not.toThrow();
  expect(() => checkCall(call, () => { throw new RangeError("r"); }, { BadZipFile: RangeError })).not.toThrow();
  expect(() => checkCall({ ...call, raises: "Nope" }, bad)).toThrow(/no error class mapped.*Nope/);
});

test("every corpus file loads and holds as many records as the manifest says", () => {
  const manifest = JSON.parse(readFileSync("golden/MANIFEST.json", "utf8")) as { calls: Record<string, number> };
  const names = readdirSync("golden/calls").map((f) => f.replace(/\.jsonl$/, ""));
  expect(names.length).toBeGreaterThan(30);
  for (const name of names) expect(loadCalls(name).length, name).toBe(manifest.calls[name]);
}, 30_000);

test("assertReplayable fails on zero records, on a count mismatch and on a missing manifest entry", () => {
  const calls = loadCalls("db_key");
  const n = calls.length;
  expect(() => assertReplayable("db_key", calls, n)).not.toThrow();
  expect(() => assertReplayable("db_key", [], 0)).toThrow(/no records/);
  expect(() => assertReplayable("db_key", [], n)).toThrow(/no records/);
  expect(() => assertReplayable("db_key", calls.slice(1), n)).toThrow(/MANIFEST/);
  expect(() => assertReplayable("db_key", calls, n + 1)).toThrow(/MANIFEST/);
  expect(() => assertReplayable("db_key", calls, undefined)).toThrow(/MANIFEST/);
});

test("manifestCount reads the recorded count and is undefined for an unknown name", () => {
  const manifest = JSON.parse(readFileSync("golden/MANIFEST.json", "utf8")) as { calls: Record<string, number> };
  expect(manifestCount("lex")).toBe(manifest.calls["lex"]);
  expect(manifestCount("no_such_function")).toBeUndefined();
});

test("replay throws for a name without a record file", () => {
  expect(() => replay("no_such_function", () => null)).toThrow();
});
