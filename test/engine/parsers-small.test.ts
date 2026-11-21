import { describe, expect, test } from "vitest";
import { classifyFilename, unescapeName } from "../../src/engine/parsers/filenameLogic";
import { parseFugrFunctions } from "../../src/engine/parsers/fugrXml";
import { replay } from "./helpers/golden";

describe("unescape_name", () => replay("unescape_name", unescapeName));
describe("classify_filename", () => replay("classify_filename", classifyFilename));
describe("parse_fugr_functions", () => replay("parse_fugr_functions", parseFugrFunctions));

// Python-only behaviour the recorded calls do not contain: _SCREEN_RE's \d (Unicode 15.0 digits
// only), its "$" before a final newline and its IGNORECASE "s" (U+017F); str.lower()'s final sigma
// and U+0130; code points newer than Unicode 15.0; prototype-key names. Expected values printed by
// the reference interpreter (classify_filename / unescape_name, CPython 3.12.13).
const CLASSIFY: [string, [string, string, string]][] = [
  ["zrep.prog.\u{17f}creen_0100.abap", ["PROG", "ZREP", "screen"]],
  ["zrep.prog.SCREEN_0100.abap", ["PROG", "ZREP", "screen"]],
  ["zrep.prog.screen_\u{661}\u{968}.abap", ["PROG", "ZREP", "screen"]],
  ["zrep.prog.screen_\u{10d40}.abap", ["PROG", "ZREP", "other"]],
  ["zrep.prog.screen_\u{1d7ce}.abap", ["PROG", "ZREP", "screen"]],
  ["zrep.prog.screen_1\n.abap", ["PROG", "ZREP", "screen"]],
  ["zrep.prog.screen_1\r.abap", ["PROG", "ZREP", "other"]],
  ["zrep.prog.screen_.abap", ["PROG", "ZREP", "other"]],
  ["zrep.prog.screen_1\n\n.abap", ["PROG", "ZREP", "other"]],
  ["zgrp\u{3a3}.fugr.lzgrp\u{3a3}.abap", ["FUGR", "ZGRP\u{3a3}", "include_abap"]],
  ["zgrp\u{3a3}.fugr.lzgrp\u{3a3}top.abap", ["FUGR", "ZGRP\u{3a3}", "fm_abap"]],
  ["\u{3a3}.fugr.l\u{3a3}x.abap", ["FUGR", "\u{3a3}", "include_abap"]],
  ["zx.prog.\u{130}18n.de.po", ["PROG", "ZX", "other"]],
  ["zx.prog.i18n.de.ABAP", ["PROG", "ZX", "i18n"]],
  ["zx.clas.TESTCLASSES.abap", ["CLAS", "ZX", "testclasses"]],
  ["zx.prog.x.\u{130}.abap", ["PROG", "ZX", "other"]],
  ["zx.unknown.abap", ["UNKNOWN", "ZX", "main_abap"]],
  ["zx.Clas.abap", ["CLAS", "ZX", "main_abap"]],
  ["zx.clas.constructor.abap", ["CLAS", "ZX", "other"]],
  ["zx.clas.__proto__.abap", ["CLAS", "ZX", "other"]],
  ["zx.__proto__.xml", ["UNKNOWN", "ZX", "metadata_xml"]],
  ["zx.constructor.json", ["UNKNOWN", "ZX", "metadata_aff_json"]],
  ["zx.toString.abap", ["UNKNOWN", "ZX", "main_abap"]],
  ["zx.\u{fb02}.abap", ["UNKNOWN", "ZX", "main_abap"]],
  ["zgrp.fugr.saplzgrp.abap", ["FUGR", "ZGRP", "include_abap"]],
  ["zgrp.fugr.SAPLZGRP.xml", ["FUGR", "ZGRP", "include_xml"]],
  ["zgrp.fugr.xml", ["FUGR", "ZGRP", "metadata_xml"]],
  ["zgrp.fugr.z_fm.ABAP", ["FUGR", "ZGRP", "fm_abap"]],
  ["\u{10d50}.fugr.l\u{10d50}.abap", ["FUGR", "\u{10d50}", "include_abap"]],
  ["\u{10d50}.fugr.l\u{10d70}.abap", ["FUGR", "\u{10d50}", "fm_abap"]],
  ["\u{130}.fugr.li\u{307}x.abap", ["FUGR", "\u{130}", "include_abap"]],
  ["a.b.c.d.e", ["UNKNOWN", "A", "other"]],
  ["noext", ["UNKNOWN", "NOEXT", "other"]],
  ["", ["UNKNOWN", "", "other"]],
  [".", ["UNKNOWN", "", "other"]],
  ["..", ["UNKNOWN", "", "other"]],
  [".clas.abap", ["CLAS", "", "main_abap"]],
];
const UNESCAPE: [string, string][] = [
  ["(ns)cl_x", "/NS/CL_X"],
  ["(ns)", "/NS/"],
  ["()cl_x", "()CL_X"],
  ["((ns))x", "/(NS/)X"],
  ["(a\nb)c", "/A\nB/C"],
  ["x(ns)y", "X(NS)Y"],
  ["#ns#cl_x", "/NS/CL_X"],
  ["%23ns%23cl_x", "#NS#CL_X"],
  ["%2523", "%23"],
  ["a%3db%3Dc", "A=B=C"],
  ["%e4%c3", "%E4%C3"],
  ["%2e%2E%3c%3e%3f%25%23", "..<>?%#"],
  ["%4", "%4"],
  ["%%41", "%%41"],
  ["%41", "%41"],
  ["stra\u{df}e", "STRASSE"],
  ["\u{fb01}x", "FIX"],
  ["(n s)a#b", "/N S/A/B"],
  ["\u{10d70}x", "\u{10d70}X"],
  ["a\u{3c2}", "A\u{3a3}"],
  ["(\u{1f600})x", "/\u{1f600}/X"],
];

test("classify_filename keeps CPython's regex and case semantics", () => {
  for (const [fname, expected] of CLASSIFY) {
    expect(classifyFilename(fname), JSON.stringify(fname)).toEqual(expected);
  }
});

test("unescape_name keeps re.match, re.sub and str.upper semantics", () => {
  for (const [name, expected] of UNESCAPE) {
    expect(unescapeName(name), JSON.stringify(name)).toBe(expected);
  }
});
