import { expect, test, vi } from "vitest";
import { alignObject } from "../../src/engine/engines/align";
import type { Statement } from "../../src/engine/models/lexcore";
import { familyKey } from "../../src/engine/models/parsed";
import { parseZip } from "../../src/engine/parsers/zipReader";
import { buildZip, clasFiles } from "./helpers/fixtureBuilder";

// The reference's test_opaque_never_enters_db_pairing_even_if_db_key_regresses (tests/test_align.py)
// replaces align's db_key with one that keys an opaque statement like the plain SELECT next to it.
// It uses monkeypatch, so the recorder keeps no record of it; this is its hand-written port. The
// invariant it guards belongs to the aligner: stage (b) skips opaque statements itself, whatever
// db_key says. The expected pairs were printed by the reference with the same replacement
// (old line, new line, confidence):
//   TOPLEVEL matched [(1, 1, exact), (10, 8, exact)]
//   METHOD READ matched [(2, 2, exact), (3, 3, exact), (None, 6, unmatched), (6, None, unmatched), (9, 7, exact)]
vi.mock("../../src/engine/lang/whereClause", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/engine/lang/whereClause")>();
  return {
    ...real,
    dbKey: (st: Statement) => (st.opaque ? ["SELECT", new Set(["T1"]), "LV"] : real.dbKey(st)),
  };
});

const BODY = "CLASS zcl_t IMPLEMENTATION.\n  METHOD read.\n{}\n  ENDMETHOD.\nENDCLASS.";
const BLOCK = "    EXEC SQL.\n      SELECT * FROM t1 INTO :lv\n    ENDEXEC.";

test("an opaque statement never enters DB pairing, even if dbKey keys it", () => {
  const family = (src: string) => parseZip(buildZip(clasFiles("zcl_t", src))).families.get(familyKey("CLAS", "ZCL_T"))!;
  const aligned = alignObject(
    "CLAS", "ZCL_T", "changed",
    family(BODY.replace("{}", `${BLOCK}\n${BLOCK}`)),
    family(BODY.replace("{}", `${BLOCK}\n    SELECT f FROM t1 INTO lv.`)),
  );
  const shape = aligned.containers.map((c) => [
    c.kind, c.name, c.match,
    c.pairs.map((p) => [p.old ? p.old.line_start : null, p.new ? p.new.line_start : null, p.confidence]),
  ]);
  expect(shape).toEqual([
    ["TOPLEVEL", "", "matched", [[1, 1, "exact"], [10, 8, "exact"]]],
    ["METHOD", "READ", "matched", [[2, 2, "exact"], [3, 3, "exact"], [null, 6, "unmatched"], [6, null, "unmatched"], [9, 7, "exact"]]],
  ]);
});
