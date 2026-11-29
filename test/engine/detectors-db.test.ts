import { describe, expect, test } from "vitest";
import { alignObject } from "../../src/engine/engines/align";
import { detectOrderBy, detectUnpaired, detectWhereConjunct } from "../../src/engine/engines/detectors/dbRules";
import { DETECTOR_REGISTRY, register, type Detector } from "../../src/engine/engines/detectors/registry";
import { buildMovedIndex } from "../../src/engine/engines/movedIndex";
import { matchObjects } from "../../src/engine/engines/objectMatcher";
import { parseZip } from "../../src/engine/parsers/zipReader";
import { expectSame, replay } from "./helpers/golden";
import { buildZip, clasFiles, progFiles } from "./helpers/fixtureBuilder";

describe("detector db_order_by", () => replay("detector__db_order_by", detectOrderBy));
describe("detector db_where_conjunct", () => replay("detector__db_where_conjunct", detectWhereConjunct));
// DR-DB-005 (catalog 2026-11-29.1). It compares statements by index, never by identity, so the
// recorded calls replay it completely.
describe("detector db_unpaired", () => replay("detector__db_unpaired", detectUnpaired));

describe("detector registry", () => {
  test("the module registers the three DB detectors under their catalog keys", () => {
    expect(DETECTOR_REGISTRY.get("db_order_by")).toBe(detectOrderBy);
    expect(DETECTOR_REGISTRY.get("db_where_conjunct")).toBe(detectWhereConjunct);
    expect(DETECTOR_REGISTRY.get("db_unpaired")).toBe(detectUnpaired);
  });

  test("registering a key again replaces its detector and keeps its position, as dict assignment does", () => {
    const first: Detector = () => [];
    const second: Detector = () => [];
    try {
      register("test_first", first);
      register("test_second", second);
      register("test_first", second);
      const keys = [...DETECTOR_REGISTRY.keys()];
      expect(keys.slice(-2)).toEqual(["test_first", "test_second"]);
      expect(DETECTOR_REGISTRY.get("test_first")).toBe(second);
    } finally {
      DETECTOR_REGISTRY.delete("test_first");
      DETECTOR_REGISTRY.delete("test_second");
    }
  });
});

// `_compensation_kind` skips the rewritten statement by identity (`stmt is rewritten`). The aligner
// hands out the very statements its containers hold, so identity holds in a live run, but a golden
// record revives every statement as a separate object, so no record can carry these two cases: they
// run the port's own pipeline on the same sources instead. Expected values printed by the reference
// (`DETECTOR_REGISTRY["db_where_conjunct"]` after `parse_zip`, `match_objects` and `align_object`).
// The shape is hostile but lexically valid: a database DELETE with an INTO target names that target
// itself, so it is a filter candidate for its own lost condition.
const OLD_DELETE = "DELETE FROM zorders WHERE vkorg = lv AND vbeln = lv2 INTO lt_o.";
const NEW_DELETE = "DELETE FROM zorders WHERE vbeln = lv2 INTO lt_o vkorg = lv.";

function whereFindings(oldZip: Uint8Array, newZip: Uint8Array): unknown[] {
  const oldSide = parseZip(oldZip);
  const newSide = parseZip(newZip);
  const ctx = { moved_index: buildMovedIndex(newSide), moved_index_old: buildMovedIndex(oldSide) };
  const out: unknown[] = [];
  for (const [objType, objName, change, famOld, famNew] of matchObjects(oldSide, newSide)) {
    if (change === "unchanged") continue;
    out.push(detectWhereConjunct(alignObject(objType, objName, change, famOld, famNew), ctx));
  }
  return out;
}

describe("db_where_conjunct excludes the rewritten statement by identity", () => {
  test("a statement never compensates for the conjunct it lost itself", () => {
    const prog = (stmt: string) => buildZip(progFiles("zdb_self", `REPORT zdb_self.\nFORM a.\n  ${stmt}\nENDFORM.`));
    expectSame(whereFindings(prog(OLD_DELETE), prog(NEW_DELETE)), [
      [
        {
          "rule_id": "DR-DB-002",
          "severity": "fail",
          "title_en": "WHERE conjunct removed without compensating filter",
          "title_de": "WHERE-Konjunkt entfernt ohne kompensierenden Filter",
          "detail_en": "One top-level AND conjunct was removed from the WHERE clause; the statement now selects a wider data set. No compensating filter was found anywhere in this object. Derived rule: consequence-based, no direct SAP note.",
          "detail_de": "Ein Top-Level-AND-Konjunkt wurde aus der WHERE-Klausel entfernt; die Anweisung selektiert nun eine breitere Datenmenge. Nirgends in diesem Objekt wurde ein kompensierender Filter gefunden. Abgeleitete Regel: konsequenzbasiert, ohne direkten SAP-Hinweis.",
          "match_confidence": "unique",
          "derived_rule": true,
          "anchors": [
            "arxiv_2601_15188"
          ],
          "tags": [],
          "evidence": {
            "old_excerpt": "DELETE FROM zorders WHERE vkorg = lv AND vbeln = lv2 INTO lt_o.",
            "new_excerpt": "DELETE FROM zorders WHERE vbeln = lv2 INTO lt_o vkorg = lv.",
            "file": "zdb_self.prog.abap",
            "line_start": 3,
            "line_end": 3
          }
        }
      ]
    ]);
  });

  test("an equal statement in another file is another statement and compensates", () => {
    // locals_imp holds the new DELETE unchanged at the same line, so it equals the rewritten one
    // field by field (Python `==` is True) and is still not it (`is` is False).
    const clas = (stmt: string) => {
      const main = `CLASS zcl_db_id IMPLEMENTATION.\n  METHOD a.\n    ${stmt}\n  ENDMETHOD.\nENDCLASS.`;
      const locals = `CLASS lcl_h IMPLEMENTATION.\n  METHOD a.\n    ${NEW_DELETE}\n  ENDMETHOD.\nENDCLASS.\n`;
      return buildZip({ ...clasFiles("zcl_db_id", main), "zcl_db_id.clas.locals_imp.abap": new TextEncoder().encode(locals) });
    };
    expectSame(whereFindings(clas(OLD_DELETE), clas(NEW_DELETE)), [
      [
        {
          "rule_id": "DR-DB-002",
          "severity": "review",
          "title_en": "WHERE conjunct removed without compensating filter",
          "title_de": "WHERE-Konjunkt entfernt ohne kompensierenden Filter",
          "detail_en": "The WHERE clause changed: one conjunct of the old top-level clause is no longer present, none are new. Another statement in this object filters on a removed condition \u2014 verify that the compensation is equivalent.",
          "detail_de": "Die WHERE-Klausel wurde ge\u00e4ndert: ein Konjunkt der alten Top-Level-Klausel ist nicht mehr vorhanden, keines ist neu. Eine andere Anweisung in diesem Objekt filtert auf eine entfernte Bedingung \u2014 pr\u00fcfen, ob die Kompensation gleichwertig ist.",
          "match_confidence": "unique",
          "derived_rule": true,
          "anchors": [
            "arxiv_2601_15188"
          ],
          "tags": [],
          "evidence": {
            "old_excerpt": "DELETE FROM zorders WHERE vkorg = lv AND vbeln = lv2 INTO lt_o.",
            "new_excerpt": "DELETE FROM zorders WHERE vbeln = lv2 INTO lt_o vkorg = lv.",
            "file": "zcl_db_id.clas.abap",
            "line_start": 3,
            "line_end": 3
          }
        }
      ]
    ]);
  });
});
