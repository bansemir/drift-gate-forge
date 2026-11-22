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
}, 30_000);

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
}, 30_000);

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
}, 30_000);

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
}, 30_000);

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

// --- run-based case mapping and stripping (final fix wave of the branch) --------------------------
// The functions used to build their result one code point at a time (one string node per code point:
// pyUpper of 20,000,000 characters took 2.4 s and 730 MB). The private functions below are the
// implementations before that change, kept verbatim as the reference for a property test: the new
// pyUpper, pyLower and pyStrip(s, chars) must give the same string on every input. The two pin sets
// also hold the Unicode 18.0 code points pinned later (plan 2, Task 0), so that both sides pin the same.
const UNICODE_18_UPPER = [0x0277, 0x027c, 0xab4b, 0xab4c, 0x1df41, 0x1df49, 0x1df4b, 0x1df4e, 0x1df52, 0x1df69,
  0x1df6b, 0x1df6d, 0x1df6f, 0x1df73, 0x1df75, 0x1df77, 0x1df79, 0x1df7b, 0x1df7d, 0x1df7f, 0x1df95];
const UNICODE_18_LOWER = [0xa7dd, 0xa7e2, 0xab6c, 0xab6d, 0x1df40, 0x1df48, 0x1df4a, 0x1df4d, 0x1df51, 0x1df68,
  0x1df6a, 0x1df6c, 0x1df6e, 0x1df72, 0x1df74, 0x1df76, 0x1df78, 0x1df7a, 0x1df7c, 0x1df7e];
const OLD_PY_UPPER_UNCHANGED: ReadonlySet<number> = (() => {
  const cps = [0x019b, 0x0264, 0x1c8a, 0xa7cd, 0xa7cf, 0xa7d3, 0xa7d5, 0xa7db];
  for (let c = 0x10d70; c <= 0x10d85; c++) cps.push(c);
  for (let c = 0x16ebb; c <= 0x16ed3; c++) cps.push(c);
  return new Set([...cps, ...UNICODE_18_UPPER]);
})();

function oldPyUpper(s: string): string {
  let out = "";
  for (const ch of s) out += OLD_PY_UPPER_UNCHANGED.has(ch.codePointAt(0)!) ? ch : ch.toUpperCase();
  return out;
}

const OLD_PY_LOWER_UNCHANGED: ReadonlySet<number> = (() => {
  const cps = [0x1c89, 0xa7cb, 0xa7cc, 0xa7ce, 0xa7d2, 0xa7d4, 0xa7da, 0xa7dc];
  for (let c = 0x10d50; c <= 0x10d65; c++) cps.push(c);
  for (let c = 0x16ea0; c <= 0x16eb8; c++) cps.push(c);
  return new Set([...cps, ...UNICODE_18_LOWER]);
})();

// The two tables of the old final-sigma rule, copied from the implementation before the change.
const oldIsCaseIgnorable = codePointSet(
  "27,2e,3a,5e,60,a8,ad,af,b4,b7-b8,2b0-36f,374-375,37a,384-385,387,483-489,559,55f,591-5bd," +
  "5bf,5c1-5c2,5c4-5c5,5c7,5f4,600-605,610-61a,61c,640,64b-65f,670,6d6-6dd,6df-6e8,6ea-6ed," +
  "70f,711,730-74a,7a6-7b0,7eb-7f5,7fa,7fd,816-82d,859-85b,888,890-891,898-89f,8c9-902,93a," +
  "93c,941-948,94d,951-957,962-963,971,981,9bc,9c1-9c4,9cd,9e2-9e3,9fe,a01-a02,a3c,a41-a42," +
  "a47-a48,a4b-a4d,a51,a70-a71,a75,a81-a82,abc,ac1-ac5,ac7-ac8,acd,ae2-ae3,afa-aff,b01,b3c," +
  "b3f,b41-b44,b4d,b55-b56,b62-b63,b82,bc0,bcd,c00,c04,c3c,c3e-c40,c46-c48,c4a-c4d,c55-c56," +
  "c62-c63,c81,cbc,cbf,cc6,ccc-ccd,ce2-ce3,d00-d01,d3b-d3c,d41-d44,d4d,d62-d63,d81,dca," +
  "dd2-dd4,dd6,e31,e34-e3a,e46-e4e,eb1,eb4-ebc,ec6,ec8-ece,f18-f19,f35,f37,f39,f71-f7e," +
  "f80-f84,f86-f87,f8d-f97,f99-fbc,fc6,102d-1030,1032-1037,1039-103a,103d-103e,1058-1059," +
  "105e-1060,1071-1074,1082,1085-1086,108d,109d,10fc,135d-135f,1712-1714,1732-1733,1752-1753," +
  "1772-1773,17b4-17b5,17b7-17bd,17c6,17c9-17d3,17d7,17dd,180b-180f,1843,1885-1886,18a9," +
  "1920-1922,1927-1928,1932,1939-193b,1a17-1a18,1a1b,1a56,1a58-1a5e,1a60,1a62,1a65-1a6c," +
  "1a73-1a7c,1a7f,1aa7,1ab0-1ace,1b00-1b03,1b34,1b36-1b3a,1b3c,1b42,1b6b-1b73,1b80-1b81," +
  "1ba2-1ba5,1ba8-1ba9,1bab-1bad,1be6,1be8-1be9,1bed,1bef-1bf1,1c2c-1c33,1c36-1c37,1c78-1c7d," +
  "1cd0-1cd2,1cd4-1ce0,1ce2-1ce8,1ced,1cf4,1cf8-1cf9,1d2c-1d6a,1d78,1d9b-1dff,1fbd,1fbf-1fc1," +
  "1fcd-1fcf,1fdd-1fdf,1fed-1fef,1ffd-1ffe,200b-200f,2018-2019,2024,2027,202a-202e,2060-2064," +
  "2066-206f,2071,207f,2090-209c,20d0-20f0,2c7c-2c7d,2cef-2cf1,2d6f,2d7f,2de0-2dff,2e2f,3005," +
  "302a-302d,3031-3035,303b,3099-309e,30fc-30fe,a015,a4f8-a4fd,a60c,a66f-a672,a674-a67d,a67f," +
  "a69c-a69f,a6f0-a6f1,a700-a721,a770,a788-a78a,a7f2-a7f4,a7f8-a7f9,a802,a806,a80b,a825-a826," +
  "a82c,a8c4-a8c5,a8e0-a8f1,a8ff,a926-a92d,a947-a951,a980-a982,a9b3,a9b6-a9b9,a9bc-a9bd,a9cf," +
  "a9e5-a9e6,aa29-aa2e,aa31-aa32,aa35-aa36,aa43,aa4c,aa70,aa7c,aab0,aab2-aab4,aab7-aab8," +
  "aabe-aabf,aac1,aadd,aaec-aaed,aaf3-aaf4,aaf6,ab5b-ab5f,ab69-ab6b,abe5,abe8,abed,fb1e," +
  "fbb2-fbc2,fe00-fe0f,fe13,fe20-fe2f,fe52,fe55,feff,ff07,ff0e,ff1a,ff3e,ff40,ff70,ff9e-ff9f," +
  "ffe3,fff9-fffb,101fd,102e0,10376-1037a,10780-10785,10787-107b0,107b2-107ba,10a01-10a03," +
  "10a05-10a06,10a0c-10a0f,10a38-10a3a,10a3f,10ae5-10ae6,10d24-10d27,10eab-10eac,10efd-10eff," +
  "10f46-10f50,10f82-10f85,11001,11038-11046,11070,11073-11074,1107f-11081,110b3-110b6," +
  "110b9-110ba,110bd,110c2,110cd,11100-11102,11127-1112b,1112d-11134,11173,11180-11181," +
  "111b6-111be,111c9-111cc,111cf,1122f-11231,11234,11236-11237,1123e,11241,112df,112e3-112ea," +
  "11300-11301,1133b-1133c,11340,11366-1136c,11370-11374,11438-1143f,11442-11444,11446,1145e," +
  "114b3-114b8,114ba,114bf-114c0,114c2-114c3,115b2-115b5,115bc-115bd,115bf-115c0,115dc-115dd," +
  "11633-1163a,1163d,1163f-11640,116ab,116ad,116b0-116b5,116b7,1171d-1171f,11722-11725," +
  "11727-1172b,1182f-11837,11839-1183a,1193b-1193c,1193e,11943,119d4-119d7,119da-119db,119e0," +
  "11a01-11a0a,11a33-11a38,11a3b-11a3e,11a47,11a51-11a56,11a59-11a5b,11a8a-11a96,11a98-11a99," +
  "11c30-11c36,11c38-11c3d,11c3f,11c92-11ca7,11caa-11cb0,11cb2-11cb3,11cb5-11cb6,11d31-11d36," +
  "11d3a,11d3c-11d3d,11d3f-11d45,11d47,11d90-11d91,11d95,11d97,11ef3-11ef4,11f00-11f01," +
  "11f36-11f3a,11f40,11f42,13430-13440,13447-13455,16af0-16af4,16b30-16b36,16b40-16b43,16f4f," +
  "16f8f-16f9f,16fe0-16fe1,16fe3-16fe4,1aff0-1aff3,1aff5-1affb,1affd-1affe,1bc9d-1bc9e," +
  "1bca0-1bca3,1cf00-1cf2d,1cf30-1cf46,1d167-1d169,1d173-1d182,1d185-1d18b,1d1aa-1d1ad," +
  "1d242-1d244,1da00-1da36,1da3b-1da6c,1da75,1da84,1da9b-1da9f,1daa1-1daaf,1e000-1e006," +
  "1e008-1e018,1e01b-1e021,1e023-1e024,1e026-1e02a,1e030-1e06d,1e08f,1e130-1e13d,1e2ae," +
  "1e2ec-1e2ef,1e4eb-1e4ef,1e8d0-1e8d6,1e944-1e94b,1f3fb-1f3ff,e0001,e0020-e007f,e0100-e01ef",
);

const oldIsCasedNotIgnorable = codePointSet(
  "41-5a,61-7a,aa,b5,ba,c0-d6,d8-f6,f8-1ba,1bc-1bf,1c4-293,295-2af,370-373,376-377,37b-37d," +
  "37f,386,388-38a,38c,38e-3a1,3a3-3f5,3f7-481,48a-52f,531-556,560-588,10a0-10c5,10c7,10cd," +
  "10d0-10fa,10fd-10ff,13a0-13f5,13f8-13fd,1c80-1c88,1c90-1cba,1cbd-1cbf,1d00-1d2b,1d6b-1d77," +
  "1d79-1d9a,1e00-1f15,1f18-1f1d,1f20-1f45,1f48-1f4d,1f50-1f57,1f59,1f5b,1f5d,1f5f-1f7d," +
  "1f80-1fb4,1fb6-1fbc,1fbe,1fc2-1fc4,1fc6-1fcc,1fd0-1fd3,1fd6-1fdb,1fe0-1fec,1ff2-1ff4," +
  "1ff6-1ffc,2102,2107,210a-2113,2115,2119-211d,2124,2126,2128,212a-212d,212f-2134,2139," +
  "213c-213f,2145-2149,214e,2160-217f,2183-2184,24b6-24e9,2c00-2c7b,2c7e-2ce4,2ceb-2cee," +
  "2cf2-2cf3,2d00-2d25,2d27,2d2d,a640-a66d,a680-a69b,a722-a76f,a771-a787,a78b-a78e,a790-a7ca," +
  "a7d0-a7d1,a7d3,a7d5-a7d9,a7f5-a7f6,a7fa,ab30-ab5a,ab60-ab68,ab70-abbf,fb00-fb06,fb13-fb17," +
  "ff21-ff3a,ff41-ff5a,10400-1044f,104b0-104d3,104d8-104fb,10570-1057a,1057c-1058a," +
  "1058c-10592,10594-10595,10597-105a1,105a3-105b1,105b3-105b9,105bb-105bc,10c80-10cb2," +
  "10cc0-10cf2,118a0-118df,16e40-16e7f,1d400-1d454,1d456-1d49c,1d49e-1d49f,1d4a2,1d4a5-1d4a6," +
  "1d4a9-1d4ac,1d4ae-1d4b9,1d4bb,1d4bd-1d4c3,1d4c5-1d505,1d507-1d50a,1d50d-1d514,1d516-1d51c," +
  "1d51e-1d539,1d53b-1d53e,1d540-1d544,1d546,1d54a-1d550,1d552-1d6a5,1d6a8-1d6c0,1d6c2-1d6da," +
  "1d6dc-1d6fa,1d6fc-1d714,1d716-1d734,1d736-1d74e,1d750-1d76e,1d770-1d788,1d78a-1d7a8," +
  "1d7aa-1d7c2,1d7c4-1d7cb,1df00-1df09,1df0b-1df1e,1df25-1df2a,1e900-1e943,1f130-1f149," +
  "1f150-1f169,1f170-1f189",
);

function oldIsFinalSigma(cps: readonly number[], i: number): boolean {
  let j = i - 1;
  let c = 0;
  for (; j >= 0; j--) {
    c = cps[j]!;
    if (!oldIsCaseIgnorable(c)) break;
  }
  let finalSigma = j >= 0 && oldIsCasedNotIgnorable(c);
  if (finalSigma && i + 1 < cps.length) {
    for (j = i + 1; j < cps.length; j++) {
      c = cps[j]!;
      if (!oldIsCaseIgnorable(c)) break;
    }
    finalSigma = j === cps.length || !oldIsCasedNotIgnorable(c);
  }
  return finalSigma;
}

function oldPyLower(s: string): string {
  const cps = Array.from(s, (ch) => ch.codePointAt(0)!);
  let out = "";
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i]!;
    if (c === 0x3a3) {
      out += String.fromCodePoint(oldIsFinalSigma(cps, i) ? 0x3c2 : 0x3c3);
      continue;
    }
    const ch = String.fromCodePoint(c);
    out += OLD_PY_LOWER_UNCHANGED.has(c) ? ch : ch.toLowerCase();
  }
  return out;
}

function oldPyStrip(s: string, chars: string): string {
  const set = new Set(Array.from(chars));
  const cps = Array.from(s);
  let lo = 0;
  let hi = cps.length;
  while (lo < hi && set.has(cps[lo]!)) lo++;
  while (hi > lo && set.has(cps[hi - 1]!)) hi--;
  return cps.slice(lo, hi).join("");
}

/** A seeded generator (mulberry32), so that every run checks the same strings. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One UTF-16 unit for a surrogate code (a lone surrogate), else the code point. */
const unit = (c: number): string => (c >= 0xd800 && c <= 0xdfff ? String.fromCharCode(c) : String.fromCodePoint(c));

// The pool: every pinned code point of both directions, sharp s and other multi-character mappings,
// U+0130 and U+0131, the three sigmas, cased letters (also outside the BMP), case-ignorable ones
// (apostrophe, period, colon, soft hyphen, combining marks, U+2019, U+00B7), uncased ones (blank,
// digit, hyphen, U+3000), characters outside the BMP and lone surrogates.
const CASE_POOL: readonly number[] = [
  ...OLD_PY_UPPER_UNCHANGED, ...OLD_PY_LOWER_UNCHANGED,
  0xdf, 0x130, 0x131, 0x149, 0x1f0, 0x390, 0x1e9e, 0xfb00, 0x1f80, 0x1fb3, 0x345, 0x307, 0x1c5, 0x17f, 0x212a, 0x2126,
  0x3a3, 0x3c2, 0x3c3, 0x391, 0x3b1, 0x41, 0x61, 0x5a, 0x7a, 0x410, 0x430, 0x10400, 0x10428, 0x1e900, 0x1e922,
  0x27, 0x2e, 0x3a, 0xad, 0x301, 0x2019, 0xb7, 0x5e, 0x20, 0x31, 0x2d, 0x3000, 0x1f600, 0x10ffff,
  0xd800, 0xdbff, 0xdc00, 0xdfff,
];

// The same without U+03A3 and the pinned code points of pyLower, so that pyLower's fast path is taken.
const PLAIN_POOL: readonly number[] = CASE_POOL.filter((c) => c !== 0x3a3 && !OLD_PY_LOWER_UNCHANGED.has(c));

function randomCaseString(next: () => number, maxLength: number, pool: readonly number[]): string {
  const length = Math.floor(next() * (maxLength + 1));
  let s = "";
  for (let k = 0; k < length; k++) {
    if (next() < 0.85) s += unit(pool[Math.floor(next() * pool.length)]!);
    else s += unit(Math.floor(next() * 0x110000)); // any code point; a surrogate code as a lone unit
  }
  return s;
}

test("pyUpper and pyLower equal their per-code-point versions on seeded random strings", () => {
  const next = rng(20261122);
  let sigma = 0; // strings with U+03A3 (the per-code-point path of pyLower)
  let plain = 0; // strings without U+03A3 and without a pinned code point of pyLower (its fast path)
  for (let n = 0; n < 4000; n++) {
    const s = randomCaseString(next, n < 3000 ? 40 : 300, n % 2 === 0 ? CASE_POOL : PLAIN_POOL);
    const cps = Array.from(s, (x) => x.codePointAt(0)!);
    if (cps.includes(0x3a3)) sigma++;
    else if (!cps.some((c) => OLD_PY_LOWER_UNCHANGED.has(c))) plain++;
    expect(pyUpper(s), JSON.stringify(s)).toBe(oldPyUpper(s));
    expect(pyLower(s), JSON.stringify(s)).toBe(oldPyLower(s));
  }
  expect([sigma > 250, plain > 1000]).toEqual([true, true]); // both paths of pyLower are exercised
}, 30_000);

test("pyUpper and pyLower equal their per-code-point versions on long runs around the cut points", () => {
  const ch = String.fromCodePoint;
  const SIGMA = ch(0x3a3);
  const runs = ["a".repeat(5000), "\xdf".repeat(3000), "A".repeat(4000), ch(0x10400).repeat(2000), ".".repeat(1000), ""];
  const cuts = [ch(0x19b), ch(0x264), ch(0x10d70), ch(0x16ebb), ch(0x1c89), ch(0x10d50), ch(0x16ea0), SIGMA, " ", ch(0x130)];
  const next = rng(7);
  for (let n = 0; n < 300; n++) {
    let s = "";
    const parts = 1 + Math.floor(next() * 6);
    for (let k = 0; k < parts; k++) {
      s += runs[Math.floor(next() * runs.length)]! + cuts[Math.floor(next() * cuts.length)]!;
      if (next() < 0.3) s += cuts[Math.floor(next() * cuts.length)]!; // two cut points side by side
    }
    expect(pyUpper(s) === oldPyUpper(s), `upper ${n}`).toBe(true);
    expect(pyLower(s) === oldPyLower(s), `lower ${n}`).toBe(true);
  }
  // a sigma inside long runs, in every neighbourhood the final-sigma rule looks at
  const around: [string, string][] = [["A", ""], ["A", "B"], ["A", "."], [".", "A"], ["", "A"], [" ", " "], ["A" + ch(0x301), "'"]];
  for (const [before, after] of around) {
    const s = before.repeat(3000) + SIGMA + after.repeat(3000);
    expect(pyLower(s) === oldPyLower(s), JSON.stringify([before, after])).toBe(true);
  }
}, 30_000);

test("pyStrip with a character set equals its per-code-point version", () => {
  const next = rng(5150);
  const ch = String.fromCodePoint;
  const pieces = ["/", "'", "`", "a", "b", " ", ch(0x1f600), ch(0x10d70), unit(0xd800), unit(0xdc00), unit(0xdbff), unit(0xdfff)];
  const sets = ["/", "'`", "", "a", ch(0x1f600), unit(0xd800), unit(0xdc00), ch(0x1f600) + "a/", unit(0xd800) + unit(0xdc00) + "/", "ab'`" + ch(0x10d70)];
  for (let n = 0; n < 4000; n++) {
    let s = "";
    const length = Math.floor(next() * 40);
    for (let k = 0; k < length; k++) s += pieces[Math.floor(next() * pieces.length)]!;
    const chars = sets[Math.floor(next() * sets.length)]!;
    expect(pyStrip(s, chars), JSON.stringify([s, chars])).toBe(oldPyStrip(s, chars));
  }
  const long = "/".repeat(100_000) + "x" + ch(0x1f600).repeat(50_000) + "/".repeat(100_000);
  expect(pyStrip(long, "/")).toBe(oldPyStrip(long, "/"));
  expect(pyStrip(long, "/" + ch(0x1f600))).toBe("x");
}, 30_000);

test("pyUpper of 20,000,000 characters takes less than a second", () => {
  const s = "a".repeat(20_000_000);
  const t0 = performance.now();
  const up = pyUpper(s);
  const ms = performance.now() - t0;
  expect(up.length).toBe(20_000_000);
  expect(up === "A".repeat(20_000_000)).toBe(true);
  expect(ms).toBeLessThan(1000);
}, 30_000);
