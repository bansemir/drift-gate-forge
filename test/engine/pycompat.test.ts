import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import {
  cmpStr,
  codePointSet,
  isPySpace,
  PY_SPACE_CLASS,
  pySplit,
  pySplitLines,
  PY_DIGIT_CLASS,
  pyLower,
  pyRstrip,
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

// Printed by the reference interpreter (CPython 3.12.13, Unicode 15.0.0), h(xs) being
// hashlib.sha256(json.dumps(xs, separators=(",", ":")).encode()).hexdigest():
//   rows = [[c, [ord(x) for x in chr(c).lower()]] for c in range(0x110000) if chr(c).lower() != chr(c)]
//   after_cased = [c for c in range(0x110000) if ("A" + chr(c) + SIGMA).lower()[-1] == FINAL_SIGMA]
//   after_space = [c for c in range(0x110000) if (" " + chr(c) + SIGMA).lower()[-1] == FINAL_SIGMA]
//   before = [c for c in range(0x110000) if ("A" + SIGMA + chr(c)).lower()[1] != FINAL_SIGMA]
// after_cased is every case-ignorable or cased code point, after_space every cased one that is not
// case-ignorable; `before` holds the same code points as after_space.
const PY_LOWER_ROWS = 1433;
const PY_LOWER_SHA256 = "218f3916d6f932b6baddaaf24f277df9844b879eea9dda1a90e1ba2e615d5b18";
const PY_SIGMA_AFTER_CASED = [6966, "62cb9052a88939479c4846e55aa4ace25464bd689b5b20993497acc79637ffcd"];
const PY_SIGMA_AFTER_SPACE = [4259, "c36992c01adb92e9dc34e4c28eef4653ac9c52f4f7cb8f437dab61df407e34d6"];

const sha256 = (xs: unknown): string => createHash("sha256").update(JSON.stringify(xs)).digest("hex");

test("pyLower maps every code point exactly as CPython's str.lower() does", () => {
  const rows: [number, number[]][] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    const ch = String.fromCodePoint(c); // lone surrogates included, as in the reference's run
    const low = pyLower(ch);
    if (low !== ch) rows.push([c, Array.from(low, (x) => x.codePointAt(0)!)]);
  }
  expect(rows.length).toBe(PY_LOWER_ROWS);
  expect(sha256(rows)).toBe(PY_LOWER_SHA256);
});

test("pyLower applies CPython's final-sigma rule with Unicode 15.0 properties in every context", () => {
  const SIGMA = "\u{3a3}";
  const FINAL = "\u{3c2}";
  const afterCased: number[] = [];
  const afterSpace: number[] = [];
  const before: number[] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    const ch = String.fromCodePoint(c);
    if (pyLower("A" + ch + SIGMA).endsWith(FINAL)) afterCased.push(c);
    if (pyLower(" " + ch + SIGMA).endsWith(FINAL)) afterSpace.push(c);
    if (Array.from(pyLower("A" + SIGMA + ch))[1] !== FINAL) before.push(c);
  }
  expect([afterCased.length, sha256(afterCased)]).toEqual(PY_SIGMA_AFTER_CASED);
  expect([afterSpace.length, sha256(afterSpace)]).toEqual(PY_SIGMA_AFTER_SPACE);
  expect([before.length, sha256(before)]).toEqual(PY_SIGMA_AFTER_SPACE);
});

test("pyLower: final sigma, U+0130 and letters newer than Unicode 15.0", () => {
  const cases: [string, string][] = [
    ["A\u{3a3}", "a\u{3c2}"], ["\u{3a3}", "\u{3c3}"], ["A\u{3a3}B", "a\u{3c3}b"], ["A\u{3a3}.", "a\u{3c2}."],
    ["A.\u{3a3}", "a.\u{3c2}"], ["A\u{3a3}.B", "a\u{3c3}.b"], ["A\u{3a3}\u{301}", "a\u{3c2}\u{301}"],
    ["\u{3a3}\u{3a3}", "\u{3c3}\u{3c2}"], ["\u{130}", "i\u{307}"], ["A\u{d800}\u{3a3}", "a\u{d800}\u{3c3}"],
    ["\u{10d50}\u{3a3}", "\u{10d50}\u{3c3}"], ["Stra\u{df}e", "stra\u{df}e"], ["", ""],
  ];
  for (const [s, low] of cases) expect(pyLower(s), JSON.stringify(s)).toBe(low);
});

// Printed by the reference interpreter: digits = [c for c in range(0x110000) if re.match(r"\d", chr(c))]
const PY_DIGITS = [680, "d6ab06a7c3eb23f3f11b4ca5b0e2ad3c45dcc9ebb6a61fbc3ea8531ddbe4d314"];

test("PY_DIGIT_CLASS matches exactly the code points of CPython's re \\d", () => {
  const re = new RegExp(`^[${PY_DIGIT_CLASS}]$`, "u");
  const got: number[] = [];
  for (let c = 0; c <= 0x10ffff; c++) if (re.test(String.fromCodePoint(c))) got.push(c);
  expect([got.length, sha256(got)]).toEqual(PY_DIGITS);
});

test("pyRstrip follows str.rstrip() over every code point and strips the right end only", () => {
  // The whitespace code points of CPython 3.12 (chr(c).isspace(), printed by the reference interpreter).
  const isSpace = codePointSet("9-d,1c-20,85,a0,1680,2000-200a,2028-2029,202f,205f,3000");
  const wrong: string[] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const ch = String.fromCodePoint(c);
    if (pyRstrip("x" + ch) !== (isSpace(c) ? "x" : "x" + ch)) wrong.push(c.toString(16));
    if (pyRstrip(ch + "x") !== ch + "x") wrong.push(c.toString(16) + " left");
  }
  expect(wrong).toEqual([]);
  expect(pyRstrip(" \t a b \u00a0\n\x1f\x85")).toBe(" \t a b");
  expect(pyRstrip("   ")).toBe("");
  expect(pyRstrip("")).toBe("");
  expect(pyRstrip("a\ufeff")).toBe("a\ufeff");
});
