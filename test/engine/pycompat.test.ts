import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import {
  cmpStr,
  isPySpace,
  PY_SPACE_CLASS,
  pySplit,
  pySplitLines,
  pyStrip,
  pyUpper,
  sortedStr,
} from "../../src/engine/util/pycompat";

test("pySplitLines follows str.splitlines", () => {
  expect(pySplitLines("a\r\nb\rc\x0bd\x0ce\u2028f")).toEqual(["a", "b", "c", "d", "e", "f"]);
  expect(pySplitLines("a\n")).toEqual(["a"]);
  expect(pySplitLines("a\n\n")).toEqual(["a", ""]);
  expect(pySplitLines("")).toEqual([]);
});

test("isPySpace follows str.isspace", () => {
  for (const ch of [" ", "\t", "\n", "\r", "\x0b", "\x0c", "\x1c", "\x1f", "\x85", "\u00a0", "\u2028", "\u3000"]) {
    expect(isPySpace(ch), JSON.stringify(ch)).toBe(true);
  }
  for (const ch of ["\ufeff", "\u200b", "a", ""]) expect(isPySpace(ch), JSON.stringify(ch)).toBe(false);
});

test("pySplit and pyStrip follow str.split() and str.strip()", () => {
  expect(pySplit("  a\u00a0b\t\nc  ")).toEqual(["a", "b", "c"]);
  expect(pySplit("")).toEqual([]);
  expect(pyStrip("\u00a0 x \n")).toBe("x");
  expect(pyStrip("/src/", "/")).toBe("src");
});

test("string order is by code point", () => {
  expect(cmpStr("Z", "a")).toBeLessThan(0);
  expect(cmpStr("z", "\u00e4")).toBeLessThan(0);
  expect(cmpStr("\u{1F600}", "\uffff")).toBeGreaterThan(0);
  expect(sortedStr(["b", "B", "\u00e4", "a"])).toEqual(["B", "a", "b", "\u00e4"]);
});

// The two lists below were printed by the reference interpreter (CPython 3.12.13):
//   [c for c in range(0x110000) if chr(c).isspace()]
//   [c for c in range(0x110000) if not 0xD800 <= c <= 0xDFFF
//    and ("a" + chr(c) + "b").splitlines() != ["a" + chr(c) + "b"]]
const PY_ISSPACE = [
  9, 10, 11, 12, 13, 28, 29, 30, 31, 32, 133, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197,
  8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288,
];
const PY_SPLITLINES_BREAKS = [10, 11, 12, 13, 28, 29, 30, 133, 8232, 8233];

test("isPySpace is true for exactly the code points CPython's str.isspace() accepts", () => {
  const got: number[] = [];
  for (let c = 0; c <= 0x10ffff; c++) if (isPySpace(String.fromCodePoint(c))) got.push(c);
  expect(got).toEqual(PY_ISSPACE);
});

test("pySplitLines breaks at exactly the code points CPython's str.splitlines() breaks at", () => {
  const got: number[] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue; // lone surrogates cannot be passed to the reference
    const s = "a" + String.fromCodePoint(c) + "b";
    const parts = pySplitLines(s);
    if (!(parts.length === 1 && parts[0] === s)) {
      got.push(c);
      expect(parts, String(c)).toEqual(["a", "b"]);
    }
  }
  expect(got).toEqual(PY_SPLITLINES_BREAKS);
});

test("pySplitLines treats CR LF as one break and keeps lone surrogates in the text", () => {
  // Values printed by CPython: "a\r\n" -> ['a'], "\r\n" -> [''], "\n\r" -> ['', ''],
  // "a\r\r\nb" -> ['a', '', 'b']
  expect(pySplitLines("a\r\n")).toEqual(["a"]);
  expect(pySplitLines("\r\n")).toEqual([""]);
  expect(pySplitLines("\n\r")).toEqual(["", ""]);
  expect(pySplitLines("a\r\r\nb")).toEqual(["a", "", "b"]);
  expect(pySplitLines("a\ud800b")).toEqual(["a\ud800b"]);
});

test("pyStrip with a character set strips by code point and an empty set strips nothing", () => {
  expect(pyStrip("xxaxbxx", "x")).toBe("axb");
  expect(pyStrip("\u{1F600}a\u{1F600}", "\u{1F600}")).toBe("a");
  expect(pyStrip("  a  ", "")).toBe("  a  ");
  expect(pyStrip("  ")).toBe("");
});

test("PY_SPACE_CLASS matches exactly the code points of CPython's re \\s, with and without the i flag", () => {
  // CPython's re `\s` on a str pattern is str.isspace(), with or without IGNORECASE (checked by
  // the reference interpreter over all code points); JavaScript's `\s` is a different set.
  for (const flags of ["", "i"]) {
    const re = new RegExp(`^[${PY_SPACE_CLASS}]$`, flags);
    const got: number[] = [];
    for (let c = 0; c <= 0x10ffff; c++) if (re.test(String.fromCodePoint(c))) got.push(c);
    expect(got, `flags "${flags}"`).toEqual(PY_ISSPACE);
  }
});

// Printed by the reference interpreter (CPython 3.12.13, Unicode 15.0.0):
//   rows = [[c, [ord(x) for x in chr(c).upper()]] for c in range(0x110000)
//           if not 0xD800 <= c <= 0xDFFF and chr(c).upper() != chr(c)]
//   len(rows), hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest()
const PY_UPPER_ROWS = 1525;
const PY_UPPER_SHA256 = "fabb45e7512cc6187a5d524e6540af27ab07d85d4ea4a046a9ca92ea13fdd651";

test("pyUpper maps every code point exactly as CPython's str.upper() does", () => {
  const rows: [number, number[]][] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue; // lone surrogates cannot be passed to the reference
    const ch = String.fromCodePoint(c);
    const up = pyUpper(ch);
    if (up !== ch) rows.push([c, Array.from(up, (x) => x.codePointAt(0)!)]);
  }
  expect(rows.length).toBe(PY_UPPER_ROWS);
  expect(createHash("sha256").update(JSON.stringify(rows)).digest("hex")).toBe(PY_UPPER_SHA256);
});

test("pyUpper uses full case mapping and leaves letters newer than Unicode 15.0 unchanged", () => {
  const ch = String.fromCodePoint;
  expect(pyUpper("stra\xdfe")).toBe("STRASSE");
  expect(pyUpper(ch(0x1c5))).toBe(ch(0x1c4));
  expect(pyUpper("a" + ch(0x264) + ch(0x10d70) + "b")).toBe("A" + ch(0x264) + ch(0x10d70) + "B");
  expect(pyUpper("")).toBe("");
});
