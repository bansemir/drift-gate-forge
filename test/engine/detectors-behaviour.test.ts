import { describe, expect, test } from "vitest";
import type { AlignedContainer, AlignedObject, WaveContext } from "../../src/engine/engines/align";
import { detectAuthCount, detectLockCount } from "../../src/engine/engines/detectors/authLockRules";
import { DETECTOR_REGISTRY, type Detector } from "../../src/engine/engines/detectors/registry";
import { detectNewSuppression } from "../../src/engine/engines/detectors/suppressionRules";
import { detectCommitInSelect } from "../../src/engine/engines/detectors/txnRules";
import { findBlocks, lex } from "../../src/engine/lang/lexer";
import type { ObjectFamily } from "../../src/engine/models/parsed";
import { RULES_BY_ID } from "../../src/engine/rules/catalogs";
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
    containers: [{ name: "READ", kind: "METHOD", match, old: null, new: container, file: "zcl_forged.clas.abap", pairs: [] }],
  });
  const ctx: WaveContext = { moved_index: { _hashes: new Set() }, moved_index_old: { _hashes: new Set() } };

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
          pairs: [],
        },
      ],
    };
    expect(after.blocks.map((b) => [b.open_index, b.close_index])).toEqual([[0, 2], [3, 5]]);
    const found = detectCommitInSelect(obj, { moved_index: { _hashes: new Set() }, moved_index_old: { _hashes: new Set() } });
    expect(found.map((f) => [f.severity, f.evidence.line_start, f.evidence.new_excerpt])).toEqual([["fail", 5, "COMMIT WORK."]]);
  });
});
