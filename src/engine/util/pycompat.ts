// Python text semantics the reference relies on (str.isspace / split / splitlines / strip / upper,
// re's \s and code-point string order). The tables were checked against CPython 3.12 over all
// code points.

function isSpaceCode(c: number): boolean {
  return (
    (c >= 0x09 && c <= 0x0d) ||
    (c >= 0x1c && c <= 0x20) ||
    c === 0x85 ||
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000
  );
}

/** str.isspace(): false for "" and true only if every character is whitespace. */
export function isPySpace(ch: string): boolean {
  if (ch.length === 0) return false;
  for (let i = 0; i < ch.length; i++) if (!isSpaceCode(ch.charCodeAt(i))) return false;
  return true;
}

/**
 * The members of CPython's re `\s` on a str pattern (exactly str.isspace(), also under IGNORECASE),
 * as the body of a RegExp character class: `[${PY_SPACE_CLASS}]` for `\s`, `[^${PY_SPACE_CLASS}]`
 * for `\S`. JavaScript's own `\s` differs: it has U+FEFF and lacks U+001C-U+001F and U+0085.
 */
export const PY_SPACE_CLASS =
  "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

/** str.split() without arguments: split on runs of whitespace, no empty strings. */
export function pySplit(s: string): string[] {
  const out: string[] = [];
  let start = -1;
  for (let i = 0; i < s.length; i++) {
    if (isSpaceCode(s.charCodeAt(i))) {
      if (start >= 0) {
        out.push(s.slice(start, i));
        start = -1;
      }
    } else if (start < 0) {
      start = i;
    }
  }
  if (start >= 0) out.push(s.slice(start));
  return out;
}

function isLineBreakCode(c: number): boolean {
  return (
    c === 0x0a || c === 0x0b || c === 0x0c || c === 0x0d ||
    c === 0x1c || c === 0x1d || c === 0x1e ||
    c === 0x85 || c === 0x2028 || c === 0x2029
  );
}

/** str.splitlines() without keepends: CR LF is one break; no empty element after a final break. */
export function pySplitLines(s: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (isLineBreakCode(c)) {
      out.push(s.slice(start, i));
      if (c === 0x0d && s.charCodeAt(i + 1) === 0x0a) i++;
      i++;
      start = i;
    } else {
      i++;
    }
  }
  if (start < s.length) out.push(s.slice(start));
  return out;
}

/**
 * str.strip([chars]): without `chars` strips whitespace (str.isspace); with `chars` (even "")
 * strips exactly the code points it contains.
 */
export function pyStrip(s: string, chars?: string): string {
  if (chars === undefined) {
    let lo = 0;
    let hi = s.length;
    while (lo < hi && isSpaceCode(s.charCodeAt(lo))) lo++;
    while (hi > lo && isSpaceCode(s.charCodeAt(hi - 1))) hi--;
    return s.slice(lo, hi);
  }
  // By code point (a surrogate pair is one, any other UTF-16 unit one, as Array.from splits), scanning
  // offsets from both ends and slicing once; the string is never turned into an array.
  const set = new Set(Array.from(chars));
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const width = s.codePointAt(lo)! > 0xffff ? 2 : 1;
    if (!set.has(s.slice(lo, lo + width))) break;
    lo += width;
  }
  while (hi > lo) {
    // the code point that ends at `hi`: a pair when a low surrogate follows a high one (a high
    // surrogate is never the second half of a pair, so this is the forward split read backwards)
    const pair = hi - 2 >= lo && isLowSurrogate(s.charCodeAt(hi - 1)) && isHighSurrogate(s.charCodeAt(hi - 2));
    const width = pair ? 2 : 1;
    if (!set.has(s.slice(hi - width, hi))) break;
    hi -= width;
  }
  return lo === 0 && hi === s.length ? s : s.slice(lo, hi);
}

function isHighSurrogate(u: number): boolean {
  return u >= 0xd800 && u <= 0xdbff;
}

function isLowSurrogate(u: number): boolean {
  return u >= 0xdc00 && u <= 0xdfff;
}

/** str.rstrip() without arguments: strips whitespace (str.isspace) from the right end only. */
export function pyRstrip(s: string): string {
  let hi = s.length;
  while (hi > 0 && isSpaceCode(s.charCodeAt(hi - 1))) hi--;
  return hi === s.length ? s : s.slice(0, hi);
}

/** Python's string order: by Unicode code point (JavaScript's default compares UTF-16 units). */
export function cmpStr(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const ca = a.codePointAt(i)!;
    const cb = b.codePointAt(j)!;
    if (ca !== cb) return ca < cb ? -1 : 1;
    const w = ca > 0xffff ? 2 : 1;
    i += w;
    j += w;
  }
  if (i < a.length) return 1;
  if (j < b.length) return -1;
  return 0;
}

/** sorted(xs) for strings. */
export function sortedStr(xs: Iterable<string>): string[] {
  return [...xs].sort(cmpStr);
}

// Code points that CPython 3.12 (Unicode 15.0) leaves unchanged under str.upper() but newer Unicode
// data upper-cases. toUpperCase() follows the ICU data of the running Node (Unicode 17.0 under
// Node 26.8; Unicode 18.0 under the Homebrew builds of Node 24.22.3 and 26.13.1, which use ICU 79.1),
// so without this list the result would depend on the runtime.
const PY_UPPER_UNCHANGED_LIST: readonly number[] = (() => {
  const cps = [0x019b, 0x0264, 0x1c8a, 0xa7cd, 0xa7cf, 0xa7d3, 0xa7d5, 0xa7db];
  for (let c = 0x10d70; c <= 0x10d85; c++) cps.push(c);
  for (let c = 0x16ebb; c <= 0x16ed3; c++) cps.push(c);
  // Unicode 18.0
  cps.push(0x0277, 0x027c, 0xab4b, 0xab4c, 0x1df41, 0x1df49, 0x1df4b, 0x1df4e, 0x1df52, 0x1df69, 0x1df6b,
    0x1df6d, 0x1df6f, 0x1df73, 0x1df75, 0x1df77, 0x1df79, 0x1df7b, 0x1df7d, 0x1df7f, 0x1df95);
  return cps;
})();
const PY_UPPER_UNCHANGED: ReadonlySet<number> = new Set(PY_UPPER_UNCHANGED_LIST);
/** The smallest pinned code point: anything below it needs no set lookup. */
const PY_UPPER_UNCHANGED_MIN = PY_UPPER_UNCHANGED_LIST.reduce((a, b) => Math.min(a, b));

/**
 * str.upper(): full case mapping (U+00DF -> "SS") of every code point, as in CPython 3.12.
 * toUpperCase() maps each code point without looking at its neighbours (the only conditional mappings
 * of Unicode's SpecialCasing.txt that are not language-specific are for lower case), so applying it to
 * a whole stretch equals applying it code point by code point. It is applied to the stretches between
 * the pinned code points, which are kept as they are; the string is never split into code points.
 */
export function pyUpper(s: string): string {
  let out = "";
  let from = 0; // start of the stretch not yet written to `out`
  let i = 0;
  while (i < s.length) {
    const c = s.codePointAt(i)!;
    const width = c > 0xffff ? 2 : 1;
    if (c >= PY_UPPER_UNCHANGED_MIN && PY_UPPER_UNCHANGED.has(c)) {
      out += s.slice(from, i).toUpperCase() + s.slice(i, i + width);
      from = i + width;
    }
    i += width;
  }
  return from === 0 ? s.toUpperCase() : out + s.slice(from).toUpperCase();
}

/**
 * A code-point set from a list of hexadecimal code points and ranges ("41-5a,5f,61-7a"), as a
 * predicate. Used for tables that must not follow the Unicode version of the running Node.
 */
export function codePointSet(spec: string): (c: number) => boolean {
  const bounds: number[] = [];
  for (const part of spec.split(",")) {
    const dash = part.indexOf("-");
    const lo = parseInt(dash < 0 ? part : part.slice(0, dash), 16);
    bounds.push(lo, dash < 0 ? lo : parseInt(part.slice(dash + 1), 16));
  }
  return (c: number): boolean => {
    let lo = 0;
    let hi = bounds.length / 2 - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (c < bounds[2 * mid]!) hi = mid - 1;
      else if (c > bounds[2 * mid + 1]!) lo = mid + 1;
      else return true;
    }
    return false;
  };
}

// Code points that CPython 3.12 (Unicode 15.0) leaves unchanged under str.lower() but newer Unicode
// data lower-cases (Unicode 16.0, 17.0 and 18.0 added these capitals). Unicode never re-targets an
// existing case pair, so the same list is right for every Node from Unicode 15.0 to 18.0.
const PY_LOWER_UNCHANGED_LIST: readonly number[] = (() => {
  const cps = [0x1c89, 0xa7cb, 0xa7cc, 0xa7ce, 0xa7d2, 0xa7d4, 0xa7da, 0xa7dc];
  for (let c = 0x10d50; c <= 0x10d65; c++) cps.push(c);
  for (let c = 0x16ea0; c <= 0x16eb8; c++) cps.push(c);
  // Unicode 18.0
  cps.push(0xa7dd, 0xa7e2, 0xab6c, 0xab6d, 0x1df40, 0x1df48, 0x1df4a, 0x1df4d, 0x1df51, 0x1df68, 0x1df6a,
    0x1df6c, 0x1df6e, 0x1df72, 0x1df74, 0x1df76, 0x1df78, 0x1df7a, 0x1df7c, 0x1df7e);
  return cps;
})();
const PY_LOWER_UNCHANGED: ReadonlySet<number> = new Set(PY_LOWER_UNCHANGED_LIST);
/** The smallest code point that pyLower must treat by itself: U+03A3 or a pinned one. */
const PY_LOWER_SPECIAL_MIN = PY_LOWER_UNCHANGED_LIST.reduce((a, b) => Math.min(a, b), 0x3a3);

// CPython 3.12's _PyUnicode_IsCaseIgnorable (Unicode 15.0), printed by the reference interpreter.
// The Final_Sigma rule of str.lower() reads it; JavaScript's \p{Case_Ignorable} follows the
// runtime's Unicode version (89 code points differ under Node 26), so the table is pinned.
const isCaseIgnorable = codePointSet(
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

// CPython 3.12's _PyUnicode_IsCased for the code points that are not case-ignorable: the only ones
// the Final_Sigma rule ever asks about (it skips case-ignorable code points before it tests
// "cased"). Printed by the reference interpreter.
const isCasedNotIgnorable = codePointSet(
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

/**
 * CPython's handle_capital_sigma: U+03A3 at index `i` lower-cases to final sigma U+03C2 when a
 * cased code point precedes it (case-ignorable ones skipped) and no cased code point follows it
 * (case-ignorable ones skipped); otherwise to U+03C3.
 */
function isFinalSigma(cps: readonly number[], i: number): boolean {
  let j = i - 1;
  let c = 0;
  for (; j >= 0; j--) {
    c = cps[j]!;
    if (!isCaseIgnorable(c)) break;
  }
  let finalSigma = j >= 0 && isCasedNotIgnorable(c);
  if (finalSigma && i + 1 < cps.length) {
    for (j = i + 1; j < cps.length; j++) {
      c = cps[j]!;
      if (!isCaseIgnorable(c)) break;
    }
    finalSigma = j === cps.length || !isCasedNotIgnorable(c);
  }
  return finalSigma;
}

/**
 * str.lower() as in CPython 3.12: full case mapping code point by code point (U+0130 -> "i" +
 * U+0307), capital sigma by CPython's Final_Sigma rule on the original string, and the code points
 * newer than Unicode 15.0 left unchanged. Lone surrogates stay as they are.
 */
export function pyLower(s: string): string {
  // Fast path: without U+03A3 and without a pinned code point, the whole string is lower-cased at once.
  // toLowerCase() has exactly one context rule, Final_Sigma (U+03A3); every other code point maps
  // without regard to its neighbours (U+0130 to "i" + U+0307 included), so on such a string the whole
  // equals the code-point-by-code-point result below.
  if (!hasLowerSpecial(s)) return s.toLowerCase();
  const cps = Array.from(s, (ch) => ch.codePointAt(0)!);
  let out = "";
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i]!;
    if (c === 0x3a3) {
      out += isFinalSigma(cps, i) ? "\u{3c2}" : "\u{3c3}";
      continue;
    }
    const ch = String.fromCodePoint(c);
    out += PY_LOWER_UNCHANGED.has(c) ? ch : ch.toLowerCase();
  }
  return out;
}

/** True when `s` holds U+03A3 or a code point of PY_LOWER_UNCHANGED. */
function hasLowerSpecial(s: string): boolean {
  let i = 0;
  while (i < s.length) {
    const c = s.codePointAt(i)!;
    if (c >= PY_LOWER_SPECIAL_MIN && (c === 0x3a3 || PY_LOWER_UNCHANGED.has(c))) return true;
    i += c > 0xffff ? 2 : 1;
  }
  return false;
}

/**
 * The members of CPython 3.12's re `\d` on a str pattern (every Unicode 15.0 decimal digit, category
 * Nd), as the body of a RegExp character class for a pattern with the `u` flag. JavaScript's
 * `\p{Nd}` follows the runtime's Unicode version (Node 26 has 90 more digits); JavaScript's own `\d`
 * is ASCII only.
 */
export const PY_DIGIT_CLASS =
  "0-9\\u{660}-\\u{669}\\u{6f0}-\\u{6f9}\\u{7c0}-\\u{7c9}\\u{966}-\\u{96f}\\u{9e6}-\\u{9ef}" +
  "\\u{a66}-\\u{a6f}\\u{ae6}-\\u{aef}\\u{b66}-\\u{b6f}\\u{be6}-\\u{bef}\\u{c66}-\\u{c6f}" +
  "\\u{ce6}-\\u{cef}\\u{d66}-\\u{d6f}\\u{de6}-\\u{def}\\u{e50}-\\u{e59}\\u{ed0}-\\u{ed9}" +
  "\\u{f20}-\\u{f29}\\u{1040}-\\u{1049}\\u{1090}-\\u{1099}\\u{17e0}-\\u{17e9}\\u{1810}-\\u{1819}" +
  "\\u{1946}-\\u{194f}\\u{19d0}-\\u{19d9}\\u{1a80}-\\u{1a89}\\u{1a90}-\\u{1a99}\\u{1b50}-\\u{1b59}" +
  "\\u{1bb0}-\\u{1bb9}\\u{1c40}-\\u{1c49}\\u{1c50}-\\u{1c59}\\u{a620}-\\u{a629}\\u{a8d0}-\\u{a8d9}" +
  "\\u{a900}-\\u{a909}\\u{a9d0}-\\u{a9d9}\\u{a9f0}-\\u{a9f9}\\u{aa50}-\\u{aa59}\\u{abf0}-\\u{abf9}" +
  "\\u{ff10}-\\u{ff19}\\u{104a0}-\\u{104a9}\\u{10d30}-\\u{10d39}\\u{11066}-\\u{1106f}" +
  "\\u{110f0}-\\u{110f9}\\u{11136}-\\u{1113f}\\u{111d0}-\\u{111d9}\\u{112f0}-\\u{112f9}" +
  "\\u{11450}-\\u{11459}\\u{114d0}-\\u{114d9}\\u{11650}-\\u{11659}\\u{116c0}-\\u{116c9}" +
  "\\u{11730}-\\u{11739}\\u{118e0}-\\u{118e9}\\u{11950}-\\u{11959}\\u{11c50}-\\u{11c59}" +
  "\\u{11d50}-\\u{11d59}\\u{11da0}-\\u{11da9}\\u{11f50}-\\u{11f59}\\u{16a60}-\\u{16a69}" +
  "\\u{16ac0}-\\u{16ac9}\\u{16b50}-\\u{16b59}\\u{1d7ce}-\\u{1d7ff}\\u{1e140}-\\u{1e149}" +
  "\\u{1e2f0}-\\u{1e2f9}\\u{1e4f0}-\\u{1e4f9}\\u{1e950}-\\u{1e959}\\u{1fbf0}-\\u{1fbf9}";
