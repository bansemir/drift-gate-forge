import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { alignObject, type AlignedContainer, type AlignedObject, type WaveContext } from "../../src/engine/engines/align";
import { detectAuthCount, detectLockCount } from "../../src/engine/engines/detectors/authLockRules";
import { DETECTOR_REGISTRY, type Detector } from "../../src/engine/engines/detectors/registry";
import { detectNewSuppression } from "../../src/engine/engines/detectors/suppressionRules";
import { detectCommitInSelect } from "../../src/engine/engines/detectors/txnRules";
import { buildMovedIndex } from "../../src/engine/engines/movedIndex";
import { matchObjects } from "../../src/engine/engines/objectMatcher";
import { findBlocks, lex } from "../../src/engine/lang/lexer";
import { parseZip } from "../../src/engine/parsers/zipReader";
import type { ObjectFamily } from "../../src/engine/models/parsed";
import { RULES_BY_ID } from "../../src/engine/rules/catalogs";
import { buildZip, progFiles } from "./helpers/fixtureBuilder";
import { expectSame, loadCalls, replay } from "./helpers/golden";

describe("detector auth_count", () => replay("detector__auth_count", detectAuthCount));
describe("detector lock_count", () => replay("detector__lock_count", detectLockCount));
describe("detector txn_commit_in_select", () => replay("detector__txn_commit_in_select", detectCommitInSelect));
describe("detector sup_new", () => replay("detector__sup_new", detectNewSuppression));

const DETECTORS: readonly (readonly [string, string, Detector])[] = [
  ["auth_count", "detector__auth_count", detectAuthCount],
  ["lock_count", "detector__lock_count", detectLockCount],
  ["txn_commit_in_select", "detector__txn_commit_in_select", detectCommitInSelect],
  ["sup_new", "detector__sup_new", detectNewSuppression],
];

describe("detector registry", () => {
  test.each(DETECTORS)("the module registers %s under its catalog key", (key, _record, fn) => {
    expect(DETECTOR_REGISTRY.get(key)).toBe(fn);
  });
});

/** Freezes a revived argument all the way down; a Set or Map refuses to change as well. */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || ArrayBuffer.isView(value)) return value; // a byte array cannot be frozen
  const refuse = (): never => {
    throw new TypeError("argument mutated");
  };
  if (value instanceof Set) {
    for (const v of value) deepFreeze(v);
    Object.assign(value, { add: refuse, delete: refuse, clear: refuse });
  } else if (value instanceof Map) {
    for (const [k, v] of value) {
      deepFreeze(k);
      deepFreeze(v);
    }
    Object.assign(value, { set: refuse, delete: refuse, clear: refuse });
  } else {
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return Object.freeze(value);
}

describe("detectors leave their arguments alone and return their own arrays", () => {
  test.each(DETECTORS)("%s on every recorded call", (_key, record, fn) => {
    const catalogAnchors = new Map([...RULES_BY_ID].map(([id, rule]) => [id, [...rule.anchor_refs]]));
    for (const call of loadCalls(record)) {
      const args = deepFreeze(call.args) as [AlignedObject, WaveContext];
      const result = fn(...args);
      expectSame(result, call.result);
      for (const finding of result) {
        // a fresh array per finding: pushing must neither throw nor reach the catalog
        finding.anchors.push("changed");
        finding.tags.push("changed");
      }
      expect(fn(...args)).not.toBe(result);
    }
    for (const [id, rule] of RULES_BY_ID) expect([...rule.anchor_refs]).toEqual(catalogAnchors.get(id));
  });
});

// A REMOVED container is skipped by `detect_commit_in_select`. The aligner gives a REMOVED container
// no new side, so the skip is never the only thing that keeps it silent in a live run; this container
// is forged to hold a COMMIT WORK inside a SELECT loop on its new side (the reference prints `[]`
// for it, and one finding at FAIL for the same container as MATCHED).
describe("txn_commit_in_select skips a REMOVED container itself", () => {
  const statements = lex("SELECT * FROM vbak INTO ls.\n  COMMIT WORK.\nENDSELECT.");
  const container = { kind: "METHOD", name: "READ", statements, blocks: findBlocks(statements) };
  const forged = (match: AlignedContainer["match"]): AlignedObject => ({
    obj_type: "CLAS",
    obj_name: "ZCL_FORGED",
    change: "changed",
    family_old: {} as ObjectFamily,
    family_new: {} as ObjectFamily,
    containers: [{ name: "READ", kind: "METHOD", match, old: null, new: container, file: "zcl_forged.clas.abap", old_file: "", pairs: [] }],
  });
  const ctx: WaveContext = { moved_index: { _hashes: new Set(), _production_hashes: new Set() }, moved_index_old: { _hashes: new Set(), _production_hashes: new Set() } };

  test("REMOVED gives nothing", () => {
    expect(detectCommitInSelect(forged("removed"), ctx)).toEqual([]);
  });

  test("the same container as MATCHED gives one FAIL", () => {
    expect(detectCommitInSelect(forged("matched"), ctx).map((f) => f.severity)).toEqual(["fail"]);
  });
});

// `commits_in_select` reads the statements of the loops in index order: `sorted(loop_indices)`. The
// lexer lists the spans in order, so a live run cannot tell; this container lists them the other way
// round. One COMMIT WORK sat in a loop before, two do now: the newest (the second, line 5) is reported
// (the reference prints exactly this one finding).
describe("txn_commit_in_select reads the loops in statement order whatever the order of the spans", () => {
  const source = (text: string) => {
    const statements = lex(text);
    return { statements, blocks: findBlocks(statements) };
  };
  const before = source("SELECT * FROM vbak INTO ls.\n  COMMIT WORK.\nENDSELECT.");
  const after = source(
    "SELECT * FROM vbak INTO ls.\n  COMMIT WORK.\nENDSELECT.\nSELECT * FROM vbap INTO ls.\n  COMMIT WORK.\nENDSELECT.",
  );
  const container = { kind: "METHOD", name: "READ" };

  test("reversed spans", () => {
    const obj: AlignedObject = {
      obj_type: "CLAS",
      obj_name: "ZCL_FORGED",
      change: "changed",
      family_old: {} as ObjectFamily,
      family_new: {} as ObjectFamily,
      containers: [
        {
          name: "READ",
          kind: "METHOD",
          match: "matched",
          old: { ...container, ...before },
          new: { ...container, statements: after.statements, blocks: [...after.blocks].reverse() },
          file: "zcl_forged.clas.abap",
          old_file: "",
          pairs: [],
        },
      ],
    };
    expect(after.blocks.map((b) => [b.open_index, b.close_index])).toEqual([[0, 2], [3, 5]]);
    const found = detectCommitInSelect(obj, { moved_index: { _hashes: new Set(), _production_hashes: new Set() }, moved_index_old: { _hashes: new Set(), _production_hashes: new Set() } });
    expect(found.map((f) => [f.severity, f.evidence.line_start, f.evidence.new_excerpt])).toEqual([["fail", 5, "COMMIT WORK."]]);
  });
});

// One statement with a long literal and thousands of distinct pragmas. The reference keeps its
// (normalized text, id) pairs as tuples whose hash reuses the text's cached hash. A key made of the
// text and the id as one string is a new string per id, and V8 hashes a string of more than 16,383
// units by its length alone, so thousands of such keys collide and every probe compares the whole
// text: 14 s for 4,000 ids on a 27 KB archive. The pairs are two map levels instead.
describe("sup_new on one long statement with many pragmas", () => {
  const statement = (literal: number, pragmas: number): string =>
    `lv = '${"A".repeat(literal)}'${Array.from({ length: pragmas }, (_, i) => ` ##P${String(i).padStart(3, "0")}`).join("")}.`;
  const program = (lines: string[]): Uint8Array =>
    buildZip(progFiles("zsup_big", `REPORT zsup_big.\nFORM a.\n${lines.map((line) => `  ${line}\n`).join("")}ENDFORM.`));
  const pseudo = 'lv_x = 1. "#EC CI_NOORDER';

  /** The three shapes: the statement only on the old side, on both sides, and with one pragma more. */
  const shapes = (literal: number, pragmas: number): Record<string, [string[], string[]]> => {
    const one = statement(literal, pragmas);
    return {
      A: [[one, "lv_x = 1."], [pseudo]],
      B: [[one, "lv_x = 1."], [one, pseudo]],
      C: [[one, "lv_x = 1."], [statement(literal, pragmas + 1), "lv_x = 1."]],
    };
  };

  const detect = (oldLines: string[], newLines: string[]) => {
    const oldSide = parseZip(program(oldLines));
    const newSide = parseZip(program(newLines));
    const ctx = { moved_index: buildMovedIndex(newSide), moved_index_old: buildMovedIndex(oldSide) };
    const [type, name, change, familyOld, familyNew] = matchObjects(oldSide, newSide)[0]!;
    const aligned = alignObject(type, name, change, familyOld, familyNew);
    const started = performance.now();
    const found = detectNewSuppression(aligned, ctx);
    return { found, seconds: (performance.now() - started) / 1000 };
  };

  const expected = JSON.parse(readFileSync(join(__dirname, "data", "sup-pragmas-expected.json"), "utf8")) as Record<string, unknown[]>;

  test.each(["A", "B", "C"])("shape %s with a 200-character literal and 3 pragmas gives what the reference prints", (name) => {
    const [oldLines, newLines] = shapes(200, 3)[name]!;
    expectSame([detect(oldLines, newLines).found], expected[name]);
  });

  test.each([
    ["A", "fail", "sup:CI_NOORDER", 3],
    ["B", "fail", "sup:CI_NOORDER", 4],
    ["C", "review", "sup:P4000", 3],
  ] as const)("shape %s with a 20,000-character literal and 4,000 pragmas: one finding, in well under a second", (name, severity, tag, line) => {
    const [oldLines, newLines] = shapes(20000, 4000)[name]!;
    const { found, seconds } = detect(oldLines, newLines);
    expect(found.map((f) => [f.rule_id, f.severity, f.tags, f.evidence.line_start, f.evidence.file])).toEqual([
      ["DR-SUP-001", severity, [tag], line, "zsup_big.prog.abap"],
    ]);
    expect(found[0]!.evidence.new_excerpt).toBe(name === "C" ? statement(20000, 4001) : pseudo);
    expect(seconds).toBeLessThan(1);
  }, 30_000);
});
