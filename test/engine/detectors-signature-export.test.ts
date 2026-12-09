// E2 of the reference round of 2026-12-09 (tests/test_signature_rules.py): a new EXPORTING parameter of a
// function module is REVIEW (a caller never has to receive one), whether it is mandatory or optional; the
// other directions and the removal of an EXPORTING parameter stay FAIL. Same inputs and expected values.
import { describe, expect, test } from "vitest";
import { alignObject, type AlignedObject } from "../../src/engine/engines/align";
import { detectFugrSignatureDrift } from "../../src/engine/engines/detectors/signatureRules";
import { parseZip } from "../../src/engine/parsers/zipReader";
import { familyKey } from "../../src/engine/models/parsed";
import { withBom, buildZip } from "./helpers/fixtureBuilder";

type Row = readonly [name: string, typ: string, optional: boolean, dflt: string];
const ROW_TAG = { IMPORT: "RSIMP", CHANGING: "RSCHA", EXPORT: "RSEXP", TABLES: "RSTBL" } as const;

function row(tag: string, [param, typ, optional, dflt]: Row): string {
  const parts = [`<PARAMETER>${param}</PARAMETER>`];
  if (dflt) parts.push(`<DEFAULT>${dflt}</DEFAULT>`);
  if (optional) parts.push("<OPTIONAL>X</OPTIONAL>");
  if (typ) parts.push(`<TYP>${typ}</TYP>`);
  return `<${tag}>${parts.join("")}</${tag}>`;
}

function block(tag: keyof typeof ROW_TAG, rows: readonly Row[]): string {
  return `<${tag}>${rows.map((r) => row(ROW_TAG[tag], r)).join("")}</${tag}>`;
}

function allDirections(group: string, d: { imp?: Row[]; cha?: Row[]; exp?: Row[]; tbl?: Row[] }): Uint8Array {
  const blocks: string[] = [];
  if (d.imp?.length) blocks.push(block("IMPORT", d.imp));
  if (d.cha?.length) blocks.push(block("CHANGING", d.cha));
  if (d.exp?.length) blocks.push(block("EXPORT", d.exp));
  if (d.tbl?.length) blocks.push(block("TABLES", d.tbl));
  const item = `<item><FUNCNAME>Z_MULTI</FUNCNAME><SHORT_TEXT>demo</SHORT_TEXT>${blocks.join("")}<EXCEPTION></EXCEPTION></item>`;
  const body =
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<abapGit version="v1.0.0" serializer="LCL_OBJECT_FUGR" serializer_version="v1.0.0">\n' +
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n' +
    `  <asx:values>\n   <FUNCTIONS>${item}</FUNCTIONS>\n` +
    "  </asx:values>\n </asx:abap>\n</abapGit>\n";
  return buildZip({ [`${group.toLowerCase()}.fugr.xml`]: withBom(body) });
}

function detect(oldZip: Uint8Array, newZip: Uint8Array, group = "ZGRP") {
  const key = familyKey("FUGR", group);
  const obj: AlignedObject = alignObject("FUGR", group, "changed", parseZip(oldZip).families.get(key)!, parseZip(newZip).families.get(key)!);
  return detectFugrSignatureDrift(obj);
}

describe("DR-SIG-001: new and removed EXPORTING parameters", () => {
  test("a new EXPORTING parameter is REVIEW, not FAIL", () => {
    // A caller never has to receive an EXPORTING parameter: a new one cannot break it.
    const old = allDirections("zgrp", { exp: [["EV_C", "", false, ""]] });
    const neu = allDirections("zgrp", { exp: [["EV_C", "", false, ""], ["EV_NEW", "", false, ""]] });
    const findings = detect(old, neu);
    expect(findings).toHaveLength(1);
    const f = findings[0]!;
    expect(f.severity).toBe("review");
    expect(f.detail_en).toBe("Function module Z_MULTI: new EXPORTING parameter EV_NEW added \u2014 callers do not have to receive it.");
    expect(f.detail_de).toBe(
      "Funktionsbaustein Z_MULTI: neuer EXPORTING-Parameter EV_NEW hinzugef\u00fcgt \u2014 Aufrufer m\u00fcssen ihn nicht entgegennehmen.",
    );
    expect(f.evidence.new_excerpt).toBe("EV_NEW");
    expect(f.detail_en.toLowerCase()).not.toContain("mandatory");
    expect(f.detail_de).not.toContain("Pflicht");
    expect(f.detail_en).not.toContain("breaks");
  });

  test("a new optional EXPORTING parameter is REVIEW too", () => {
    const old = allDirections("zgrp", { exp: [["EV_C", "", false, ""]] });
    const neu = allDirections("zgrp", { exp: [["EV_C", "", false, ""], ["EV_NEW", "", true, ""]] });
    expect(detect(old, neu).map((f) => f.severity)).toEqual(["review"]);
  });

  test("a new mandatory parameter in the other directions stays FAIL", () => {
    const old = allDirections("zgrp", { imp: [["IV_A", "", false, ""]], cha: [["CV_B", "", false, ""]], tbl: [["TT_D", "", false, ""]] });
    const neu = allDirections("zgrp", {
      imp: [["IV_A", "", false, ""], ["IV_NEW", "", false, ""]],
      cha: [["CV_B", "", false, ""], ["CV_NEW", "", false, ""]],
      tbl: [["TT_D", "", false, ""], ["TT_NEW", "", false, ""]],
    });
    const findings = detect(old, neu);
    expect(findings).toHaveLength(3);
    expect(findings.every((f) => f.severity === "fail")).toBe(true);
  });

  test("a removed EXPORTING parameter stays FAIL", () => {
    const old = allDirections("zgrp", { exp: [["EV_C", "", false, ""], ["EV_D", "", false, ""]] });
    const neu = allDirections("zgrp", { exp: [["EV_C", "", false, ""]] });
    const findings = detect(old, neu);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe("fail");
    expect(findings[0]!.detail_en).toContain("EV_D");
  });
});
