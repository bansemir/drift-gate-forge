import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { EngineInputError, XmlParseError } from "../../../src/engine/util/errors";
import { cmpStr } from "../../../src/engine/util/pycompat";

// Replay helper for the golden corpus under golden/ (encoding: tools/golden/jsonable.py).

const ROOT = resolve(__dirname, "../../..");
const GOLDEN = join(ROOT, "golden");

export interface GoldenCall {
  id: string;
  tag: string;
  args: unknown[];
  result: unknown;
  raises: string | null;
}

const blobCache = new Map<string, Uint8Array>();

function loadBlob(sha: string): Uint8Array {
  let blob = blobCache.get(sha);
  if (!blob) {
    blob = new Uint8Array(readFileSync(join(GOLDEN, "blobs", `${sha}.bin`)));
    blobCache.set(sha, blob);
  }
  return blob;
}

function reviveKey(key: unknown): unknown {
  // A Python tuple key (the families of a ParsedSide: (obj_type, obj_name)) is an array of
  // strings in the corpus; the engine's family key joins the parts with U+0000.
  if (Array.isArray(key)) {
    if (!key.every((k) => typeof k === "string")) {
      throw new Error(`golden: unsupported tuple key ${JSON.stringify(key)}`);
    }
    return key.join("\u0000");
  }
  return revive(key);
}

/**
 * Turns the recorded JSON into engine shapes: {"$bytes"} -> Uint8Array (blob read from
 * golden/blobs), {"$set"} -> Set, {"$map"} -> Map (insertion order kept, tuple key -> joined
 * string key), dataclass objects -> plain objects without their "$type".
 */
function revive(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(revive);
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length === 1 && keys[0] === "$bytes") return loadBlob(o["$bytes"] as string);
  if (keys.length === 1 && keys[0] === "$set") return new Set((o["$set"] as unknown[]).map(revive));
  if (keys.length === 1 && keys[0] === "$map") {
    return new Map((o["$map"] as [unknown, unknown][]).map(([k, val]) => [reviveKey(k), revive(val)]));
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k !== "$type") out[k] = revive(o[k]);
  return out;
}

/** The records of golden/calls/<name>.jsonl, arguments and results revived. */
export function loadCalls(name: string): GoldenCall[] {
  // The files are ASCII and one record per line: split on "\n" only, like the writer.
  const lines = readFileSync(join(GOLDEN, "calls", `${name}.jsonl`), "utf8").split("\n");
  const out: GoldenCall[] = [];
  for (const line of lines) {
    if (line === "") continue;
    const rec = JSON.parse(line) as GoldenCall;
    out.push({
      id: rec.id,
      tag: rec.tag,
      args: (rec.args as unknown[]).map(revive),
      result: revive(rec.result),
      raises: rec.raises,
    });
  }
  return out;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Comparable form of a value: Map -> {$map: entries in order}, Set -> {$set: elements sorted by
 * the code-point order of their canonical JSON text}, Uint8Array -> {$bytes: sha256}, recursively.
 */
export function canon(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean") return value;
  if (value instanceof Uint8Array) return { $bytes: sha256(value) };
  if (value instanceof Map) {
    return { $map: [...value.entries()].map(([k, v]) => [canon(k), canon(v)]) };
  }
  if (value instanceof Set) {
    const elems = [...value].map((e) => canon(e));
    const keyed = elems.map((e) => ({ e, text: JSON.stringify(e) }));
    keyed.sort((a, b) => cmpStr(a.text, b.text));
    return { $set: keyed.map((k) => k.e) };
  }
  if (Array.isArray(value)) return value.map(canon);
  if (t === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`canon: unsupported object of class ${proto?.constructor?.name ?? "?"}`);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = canon(v);
    return out;
  }
  throw new Error(`canon: unsupported value of type ${t}`);
}

export function expectSame(actual: unknown, expected: unknown): void {
  expect(canon(actual)).toStrictEqual(canon(expected));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ErrorClass = new (...a: any[]) => Error;

const DEFAULT_ERRORS: Record<string, ErrorClass> = {
  BadZipFile: EngineInputError,
  ParseError: XmlParseError,
};

/** Runs one recorded call against `fn` and asserts the recorded outcome. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function checkCall(call: GoldenCall, fn: (...args: any[]) => unknown, errorFor: Record<string, ErrorClass> = {}): void {
  if (call.raises !== null) {
    const cls = { ...DEFAULT_ERRORS, ...errorFor }[call.raises];
    if (!cls) {
      throw new Error(
        `replay: no error class mapped for the recorded exception "${call.raises}" (tag ${call.tag}); pass it in errorFor`,
      );
    }
    expect(() => fn(...call.args)).toThrow(cls);
    return;
  }
  expectSame(fn(...call.args), call.result);
}

/** The record count golden/MANIFEST.json holds for `name`, or undefined when it has no entry. */
export function manifestCount(name: string): number | undefined {
  const manifest = JSON.parse(readFileSync(join(GOLDEN, "MANIFEST.json"), "utf8")) as {
    calls?: Record<string, number>;
  };
  return manifest.calls?.[name];
}

/**
 * Guards against replaying nothing: zero records, or a record count that differs from the
 * manifest (a truncated or regenerated file), is an error rather than a vacuous pass.
 */
export function assertReplayable(name: string, calls: readonly GoldenCall[], expected: number | undefined): void {
  if (calls.length === 0) {
    throw new Error(`replay: golden/calls/${name}.jsonl has no records; nothing would be checked`);
  }
  if (expected !== calls.length) {
    throw new Error(
      `replay: golden/calls/${name}.jsonl has ${calls.length} records but golden/MANIFEST.json says ` +
        `${expected === undefined ? "nothing (no entry)" : expected}`,
    );
  }
}

/** Registers one Vitest test per recorded call of `name`, named "<tag> <id-prefix>". */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function replay(name: string, fn: (...args: any[]) => unknown, errorFor: Record<string, ErrorClass> = {}): void {
  const calls = loadCalls(name);
  assertReplayable(name, calls, manifestCount(name));
  describe(name, () => {
    for (const call of calls) {
      test(`${call.tag} ${call.id.slice(0, 8)}`, () => checkCall(call, fn, errorFor));
    }
  });
}
