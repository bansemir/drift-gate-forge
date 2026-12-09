// E4 of the reference round of 2026-12-09 (tests/test_auth_lock_rules.py, "the test include is not production
// code" and its review round 1): statements of the class test include count in neither the old nor the new
// object-wide total of DR-AUTH-001 / DR-LCK-001, are no place a statement "moved" to, and a copy of the vanished
// statement in the new test include is named in the removal text. Same inputs and expected values.
import { describe, expect, test } from "vitest";
import { alignObject, type AlignedObject, type WaveContext } from "../../src/engine/engines/align";
import { detectAuthCount, detectLockCount } from "../../src/engine/engines/detectors/authLockRules";
import { buildMovedIndex } from "../../src/engine/engines/movedIndex";
import { familyKey } from "../../src/engine/models/parsed";
import { parseZip } from "../../src/engine/parsers/zipReader";
import { buildZip, clasFiles } from "./helpers/fixtureBuilder";

const BODY = (a: string, b: string): string =>
  `CLASS zcl_t IMPLEMENTATION.\n  METHOD run.\n${a}\n  ENDMETHOD.\n  METHOD other.\n${b}\n  ENDMETHOD.\nENDCLASS.`;

const AUTH_STMT = "    AUTHORITY-CHECK OBJECT 'Z_AUTH' ID 'ACTVT' FIELD '03'.";
const LOCK_STMT = "    CALL FUNCTION 'ENQUEUE_EZLOCK'\n      EXPORTING keyfield = 'X'.";

const emptyCtx = (): WaveContext => ({
  moved_index: { _hashes: new Set(), _production_hashes: new Set() },
  moved_index_old: { _hashes: new Set(), _production_hashes: new Set() },
});

function ctxOf(newZip: Uint8Array): WaveContext {
  return { ...emptyCtx(), moved_index: buildMovedIndex(parseZip(newZip)) };
}

function aligned(oldFiles: Record<string, Uint8Array>, newFiles: Record<string, Uint8Array>, name = "zcl_t"): { obj: AlignedObject; newZip: Uint8Array } {
  const oldZip = buildZip(oldFiles);
  const newZip = buildZip(newFiles);
  const key = familyKey("CLAS", name.toUpperCase());
  const obj = alignObject("CLAS", name.toUpperCase(), "changed", parseZip(oldZip).families.get(key)!, parseZip(newZip).families.get(key)!);
  return { obj, newZip };
}

const plain = (oldSrc: string, newSrc: string) => aligned(clasFiles("zcl_t", oldSrc), clasFiles("zcl_t", newSrc));

const TEST_INCLUDE = (stmt: string): string =>
  `CLASS ltcl_t DEFINITION FOR TESTING.\n  PUBLIC SECTION.\n    METHODS t1 FOR TESTING.\nENDCLASS.\nCLASS ltcl_t IMPLEMENTATION.\n  METHOD t1.\n${stmt}\n  ENDMETHOD.\nENDCLASS.`;

function withTests(oldMain: string, oldTests: string | undefined, newMain: string, newTests: string | undefined, name = "zcl_t") {
  return aligned(
    clasFiles(name, oldMain, oldTests === undefined ? {} : { testclasses: oldTests }),
    clasFiles(name, newMain, newTests === undefined ? {} : { testclasses: newTests }),
    name,
  );
}

describe("E4: the test include (.clas.testclasses.abap) is not production code", () => {
  test("auth removed from production and added to the test class is FAIL", () => {
    const old = BODY(AUTH_STMT, "    lv = 1.");
    const neu = BODY("    lv = 0.", "    lv = 1.");
    const { obj, newZip } = withTests(old, undefined, neu, TEST_INCLUDE(AUTH_STMT));
    const findings = detectAuthCount(obj, ctxOf(newZip));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe("fail");
    expect(findings[0]!.detail_en).toContain("fell from 1 to 0");
    expect(findings[0]!.detail_en).not.toContain("elsewhere in the new wave");
  });

  test("auth removed only from the test include gives no finding", () => {
    const main = BODY("    lv = 0.", "    lv = 1.");
    const { obj, newZip } = withTests(main, TEST_INCLUDE(AUTH_STMT), main, TEST_INCLUDE("    lv = 2."));
    expect(detectAuthCount(obj, ctxOf(newZip))).toEqual([]);
  });

  test("auth in the test include does not count towards the object-wide total", () => {
    // production check rewritten while the test include gains a second one: the production
    // count is 1 -> 1 ("unchanged"), not 1 -> 2 ("has not decreased").
    const old = BODY("    AUTHORITY-CHECK OBJECT 'Z_AUTH' ID 'ACTVT' FIELD '02'.", "    lv = 1.");
    const neu = BODY("    AUTHORITY-CHECK OBJECT 'Z_AUTH' ID 'ACTVT' FIELD lc_actvt.", "    lv = 1.");
    const { obj, newZip } = withTests(old, undefined, neu, TEST_INCLUDE(AUTH_STMT));
    const findings = detectAuthCount(obj, ctxOf(newZip));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe("review");
    expect(findings[0]!.detail_en).toContain("is unchanged (1 before, 1 after)");
  });

  test("an auth check added to the test include only gives no finding", () => {
    const main = BODY(AUTH_STMT, "    lv = 1.");
    const { obj, newZip } = withTests(main, undefined, main, TEST_INCLUDE(AUTH_STMT));
    expect(detectAuthCount(obj, ctxOf(newZip))).toEqual([]);
  });

  test("auth removed and present in another object's test include is still FAIL", () => {
    const old = BODY(AUTH_STMT, "    lv = 1.");
    const neu = BODY("    lv = 0.", "    lv = 1.");
    const { obj } = plain(old, neu);
    const other = clasFiles("zcl_other", "CLASS zcl_other IMPLEMENTATION.\nENDCLASS.", { testclasses: TEST_INCLUDE(AUTH_STMT) });
    const newWave = buildZip({ ...clasFiles("zcl_t", neu), ...other });
    const findings = detectAuthCount(obj, ctxOf(newWave));
    expect(findings.map((f) => f.severity)).toEqual(["fail"]);
  });

  test("auth removed and present in another object's production code is REVIEW (moved)", () => {
    const old = BODY(AUTH_STMT, "    lv = 1.");
    const neu = BODY("    lv = 0.", "    lv = 1.");
    const { obj } = plain(old, neu);
    const other = clasFiles("zcl_other", BODY(AUTH_STMT, "    lv = 1."));
    const findings = detectAuthCount(obj, ctxOf(buildZip({ ...clasFiles("zcl_t", neu), ...other })));
    expect(findings.map((f) => f.severity)).toEqual(["review"]);
    expect(findings[0]!.detail_en).toContain("elsewhere in the new wave");
  });

  test("a lock call removed from production and added to the test class is a removal", () => {
    const old = BODY(LOCK_STMT, "    lv = 1.");
    const neu = BODY("    lv = 0.", "    lv = 1.");
    const { obj, newZip } = withTests(old, undefined, neu, TEST_INCLUDE(LOCK_STMT));
    const findings = detectLockCount(obj, ctxOf(newZip));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.detail_en).toContain("fell from 1 to 0");
    expect(findings[0]!.detail_en).not.toContain("elsewhere in the new wave");
  });

  test("a lock call removed only from the test include gives no finding", () => {
    const main = BODY("    lv = 0.", "    lv = 1.");
    const { obj, newZip } = withTests(main, TEST_INCLUDE(LOCK_STMT), main, TEST_INCLUDE("    lv = 2."));
    expect(detectLockCount(obj, ctxOf(newZip))).toEqual([]);
  });
});

describe("E4, review round 1 of the reference", () => {
  const METHOD_BODY_AUTH =
    "    AUTHORITY-CHECK OBJECT 'Z_AUTH' ID 'ACTVT' FIELD '02'.\n" +
    "    IF sy-subrc <> 0.\n      RETURN.\n    ENDIF.\n" +
    "    lv_a = 1.\n    lv_b = 2.\n    lv_c = 3.\n";
  const METHOD_BODY_LOCK =
    "    CALL FUNCTION 'ENQUEUE_EZLOCK'\n      EXPORTING keyfield = 'X'.\n" +
    "    IF sy-subrc <> 0.\n      RETURN.\n    ENDIF.\n" +
    "    lv_a = 1.\n    lv_b = 2.\n    lv_c = 3.\n";
  const MOVED_OLD_TESTS =
    "CLASS ltcl_t DEFINITION FOR TESTING.\nENDCLASS.\nCLASS ltcl_t IMPLEMENTATION.\n  METHOD t0.\n    lv = 0.\n  ENDMETHOD.\nENDCLASS.\n";

  function methodMovedIntoTestInclude(body: string) {
    const oldMain = "CLASS zcl_e IMPLEMENTATION.\n  METHOD check.\n" + body + "  ENDMETHOD.\nENDCLASS.\n";
    const newMain = "CLASS zcl_e IMPLEMENTATION.\nENDCLASS.\n";
    const newTests =
      "CLASS ltcl_t DEFINITION FOR TESTING.\nENDCLASS.\nCLASS ltcl_t IMPLEMENTATION.\n  METHOD check.\n" + body + "  ENDMETHOD.\nENDCLASS.\n";
    return withTests(oldMain, MOVED_OLD_TESTS, newMain, newTests, "zcl_e");
  }

  test("a production method moved into the test include is a removal for auth", () => {
    // The container is paired across files (a rename): its old side lives in the production
    // file, its new side in the test include. The old side must still count as production.
    const { obj, newZip } = methodMovedIntoTestInclude(METHOD_BODY_AUTH);
    expect(obj.containers.some((c) => c.file.endsWith(".testclasses.abap") && c.old_file.endsWith("zcl_e.clas.abap"))).toBe(true);
    const findings = detectAuthCount(obj, ctxOf(newZip));
    expect(findings.map((f) => f.severity)).toEqual(["fail"]);
    expect(findings[0]!.evidence.file).toBe("zcl_e.clas.abap"); // the OLD file, not the test include
  });

  test("a production method moved into the test include is a removal for lock", () => {
    const { obj, newZip } = methodMovedIntoTestInclude(METHOD_BODY_LOCK);
    const findings = detectLockCount(obj, ctxOf(newZip));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.rule_id).toBe("DR-LCK-001");
    expect(findings[0]!.evidence.file).toBe("zcl_e.clas.abap");
  });

  test("the removal text says production code and names the test copy", () => {
    const old = BODY(AUTH_STMT, "    lv = 1.");
    const neu = BODY("    lv = 0.", "    lv = 1.");
    const { obj, newZip } = withTests(old, undefined, neu, TEST_INCLUDE(AUTH_STMT));
    const f = detectAuthCount(obj, ctxOf(newZip))[0]!;
    expect(f.severity).toBe("fail");
    expect(f.detail_en).not.toContain("anywhere in the new export");
    expect(f.detail_en).toContain("in the production code of the new export");
    expect(f.detail_en).toContain("a copy in the test include does not count");
    expect(f.detail_de).toContain("im Produktivcode des neuen Exports nicht mehr vorhanden");
    expect(f.detail_de).toContain("eine Kopie im Test-Include z\u00e4hlt nicht");
  });

  test("the removal text without a test copy does not mention the test include", () => {
    const old = BODY(AUTH_STMT, "    lv = 1.");
    const neu = BODY("    lv = 0.", "    lv = 1.");
    const f = detectAuthCount(plain(old, neu).obj, emptyCtx())[0]!;
    expect(f.detail_en).toContain("in the production code of the new export");
    expect(f.detail_en).not.toContain("test include");
    expect(f.detail_de).not.toContain("Test-Include");
  });
});
