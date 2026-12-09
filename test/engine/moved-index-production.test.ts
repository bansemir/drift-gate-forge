// E4 of the reference round of 2026-12-09 (tests/test_moved_index.py): the class test include is no place a
// production statement "moved" to. `movedContains` is unchanged; `movedContainsProduction` leaves it out.
import { expect, test } from "vitest";
import { buildMovedIndex, movedContains, movedContainsProduction } from "../../src/engine/engines/movedIndex";
import { parseZip } from "../../src/engine/parsers/zipReader";
import { buildZip, clasFiles } from "./helpers/fixtureBuilder";

const AUTH = "AUTHORITY-CHECK OBJECT 'S_TCODE' ID 'TCD' FIELD lv.";
const AUTH_NORMALIZED = "AUTHORITY-CHECK OBJECT 'S_TCODE' ID 'TCD' FIELD LV";

const OBJ_A = "CLASS zcl_a IMPLEMENTATION.\n  METHOD run.\n    lv = 1.\n  ENDMETHOD.\nENDCLASS.";
const OBJ_B = "CLASS zcl_b IMPLEMENTATION.\n  METHOD run.\n    " + AUTH + "\n  ENDMETHOD.\nENDCLASS.";

const empty = { _hashes: new Set<string>(), _production_hashes: new Set<string>() };

test("a test include counts only for the plain lookup", () => {
  // a statement that exists only in a class's test include is "somewhere in the wave", but it is not
  // production code and must not count as a place something moved to.
  const testsSrc =
    "CLASS ltcl_t DEFINITION FOR TESTING.\nENDCLASS.\nCLASS ltcl_t IMPLEMENTATION.\n  METHOD t1.\n    " + AUTH + "\n  ENDMETHOD.\nENDCLASS.";
  const idx = buildMovedIndex(parseZip(buildZip(clasFiles("zcl_a", OBJ_A, { testclasses: testsSrc }))));
  expect(movedContains(idx, AUTH_NORMALIZED)).toBe(true);
  expect(movedContainsProduction(idx, AUTH_NORMALIZED)).toBe(false);
  expect(movedContainsProduction(idx, "LV = 1")).toBe(true);
});

test("the production lookup sees every object and the locals", () => {
  const files = {
    ...clasFiles("zcl_c", OBJ_A, {
      localsImp: "CLASS lcl_h IMPLEMENTATION.\n  METHOD h.\n    MESSAGE e001(zz).\n  ENDMETHOD.\nENDCLASS.",
    }),
    ...clasFiles("zcl_b", OBJ_B),
  };
  const idx = buildMovedIndex(parseZip(buildZip(files)));
  expect(movedContainsProduction(idx, "MESSAGE E001 ( ZZ )")).toBe(true);
  expect(movedContainsProduction(idx, AUTH_NORMALIZED)).toBe(true);
  expect(movedContainsProduction(empty, AUTH_NORMALIZED)).toBe(false);
});
