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
  const set = new Set(Array.from(chars));
  const cps = Array.from(s);
  let lo = 0;
  let hi = cps.length;
  while (lo < hi && set.has(cps[lo]!)) lo++;
  while (hi > lo && set.has(cps[hi - 1]!)) hi--;
  return cps.slice(lo, hi).join("");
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
// Node 26), so without this list the result would depend on the runtime.
const PY_UPPER_UNCHANGED: ReadonlySet<number> = (() => {
  const cps = [0x019b, 0x0264, 0x1c8a, 0xa7cd, 0xa7cf, 0xa7d3, 0xa7d5, 0xa7db];
  for (let c = 0x10d70; c <= 0x10d85; c++) cps.push(c);
  for (let c = 0x16ebb; c <= 0x16ed3; c++) cps.push(c);
  return new Set(cps);
})();

/** str.upper(): full case mapping (U+00DF -> "SS"), code point by code point, as in CPython 3.12. */
export function pyUpper(s: string): string {
  let out = "";
  for (const ch of s) out += PY_UPPER_UNCHANGED.has(ch.codePointAt(0)!) ? ch : ch.toUpperCase();
  return out;
}
