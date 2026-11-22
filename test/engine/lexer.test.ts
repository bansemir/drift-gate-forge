import { describe, expect, test } from "vitest";
import { findBlocks, hasBigram, lex } from "../../src/engine/lang/lexer";
import { normalizeTokens } from "../../src/engine/lang/normalizer";
import type { Statement } from "../../src/engine/models/lexcore";
import { replay } from "./helpers/golden";

describe("normalize_tokens", () => replay("normalize_tokens", normalizeTokens));
describe("lex", () => replay("lex", lex));
describe("find_blocks", () => replay("find_blocks", findBlocks));
describe("has_bigram", () => replay("has_bigram", hasBigram));

test("a period inside a literal does not end the statement", () => {
  const st = lex("WRITE 'a.b'.\nWRITE 'c'.\n");
  expect(st).toHaveLength(2);
  expect(st[0]!.line_start).toBe(1);
  expect(st[1]!.line_start).toBe(2);
});

// Hazard inputs the corpus does not cover, where JavaScript's regular expressions and case
// mapping differ from Python's. Every expected value below was printed by the reference
// interpreter (CPython 3.12.13) running app/lang/lexer.py on the same source.
const ch = String.fromCodePoint;
const summary = (st: Statement[]) => st.map((s) => [s.raw, s.line_start, s.line_end, s.opaque]);

test("ENDEXEC after a letter that Python's IGNORECASE adds to [A-Za-z] does not close EXEC SQL", () => {
  for (const cp of [0x130, 0x131, 0x17f, 0x212a, 0x4b]) {
    const src = `EXEC SQL.\n  x = 1\n${ch(cp)}ENDEXEC.\nWRITE 'a'.\n`;
    expect(summary(lex(src)), cp.toString(16)).toEqual([
      [`EXEC SQL.\n  x = 1\n${ch(cp)}ENDEXEC.\nWRITE 'a'.`, 1, 4, true],
    ]);
  }
  expect(summary(lex("EXEC SQL.\n  x = 1\n\xe4ENDEXEC.\nWRITE 'a'.\n"))).toEqual([
    ["EXEC SQL.\n  x = 1\n\xe4ENDEXEC.", 1, 3, true],
    ["WRITE 'a'.", 4, 4, false],
  ]);
});

test("the space between ENDEXEC and its period is Python's \\s", () => {
  for (const sep of ["\x85", "\x1c", " " + ch(0x3000) + " "]) {
    expect(summary(lex(`EXEC SQL.\nENDEXEC${sep}.\nWRITE 'a'.\n`)), JSON.stringify(sep)).toEqual([
      [`EXEC SQL.\nENDEXEC${sep}.`, 1, 2, true],
      ["WRITE 'a'.", 3, 3, false],
    ]);
  }
  for (const sep of [ch(0xfeff), ch(0x200b)]) {
    expect(summary(lex(`EXEC SQL.\nENDEXEC${sep}.\nWRITE 'a'.\n`)), JSON.stringify(sep)).toEqual([
      [`EXEC SQL.\nENDEXEC${sep}.\nWRITE 'a'.`, 1, 3, true],
    ]);
  }
});

test("a #EC pseudo comment is read with Python's \\s and \\S", () => {
  const cases: [string, string[]][] = [
    ["#EC" + ch(0xfeff) + "CI_X", []],
    ["#EC CI_X\x85Y", ["CI_X"]],
    ["#EC\x1cci_x", ["CI_X"]],
    ["#EC" + ch(0x3000) + "ci_y" + ch(0xfeff) + "z", ["CI_Y" + ch(0xfeff) + "Z"]],
    ["#EC CI_\xdf", ["CI_SS"]],
  ];
  for (const [body, pseudo] of cases) {
    const st = lex(`WRITE a. "${body}\n`);
    expect(st, JSON.stringify(body)).toHaveLength(1);
    expect(st[0]!.raw).toBe(`WRITE a. "${body}`);
    expect(st[0]!.comments).toEqual([body]);
    expect(st[0]!.pseudo_comments, JSON.stringify(body)).toEqual(pseudo);
  }
});

test("tokens, pragma ids and pseudo-comment ids are upper-cased as CPython 3.12 does", () => {
  const g = ch(0x264); // no uppercase in Unicode 15.0; U+A7CB from Unicode 16.0 on
  const a = lex(`DATA ${g} TYPE i ##${g}. "#EC ${g}\n`);
  expect(a.map((s) => [s.tokens, s.pragmas, s.pseudo_comments])).toEqual([
    [["DATA", g, "TYPE", "I"], [g], [g]],
  ]);
  const b = lex(`DATA ${g}\xdf TYPE i ##stra\xdfe[x].\n`);
  expect(b.map((s) => [s.tokens, s.pragmas])).toEqual([[["DATA", g + "SS", "TYPE", "I"], ["STRASSE"]]]);
  expect(normalizeTokens(["@" + g, "\xdf", `'${g}'`, "lt", "@@", ","])).toEqual([g, "SS", `'${g}'`, "<"]);
});

// Spread-into-call regressions (final review of the branch). A spread into a call passes one
// argument per element, and V8 throws `RangeError: Maximum call stack size exceeded` above roughly
// 120,000 arguments; the lexer had three such sites. Each test puts 200,000 elements at one of them.
// Expected values: what the reference (app/lang/lexer.py) prints for the same shape at n = 3 and
// n = 1,000, with the relation to n written out (tools/differential/fixwave/spread_ref.py <n> <dir>
// prints them); the full 200,000-element results were compared once with the reference's in scratch.
describe("200,000 elements at a former spread site of the lexer", () => {
  const N = 200_000;
  const ids = ["A", "B", "C"];
  const pragmas = (n: number) => Array.from({ length: n }, (_, i) => `##${ids[i % 3]}`);
  const tail = {
    raw: "DATA: b.",
    tokens: ["DATA", "B"],
    normalized: "DATA B",
    keyword: "DATA",
    chain_head: "DATA",
    comments: [],
    opaque: false,
  };

  test("pragmas of an empty chain element (chain orphan pragmas)", () => {
    const st = lex("DATA: " + pragmas(N).map((p) => p + " ").join("") + ", b.\n");
    expect(st).toEqual([{ ...tail, line_start: 1, line_end: 1, pragmas: ids, pseudo_comments: [] }]);
  }, 30_000);

  test("pragmas of a chain element", () => {
    const st = lex("DATA: a " + pragmas(N).map((p) => p + " ").join("") + ", b.\n");
    expect(st).toHaveLength(2);
    expect(st[0]!.raw).toBe("DATA: a " + pragmas(N).join(" ")); // length 7 + 4n
    expect(st[0]!.raw).toHaveLength(7 + 4 * N);
    const { raw: _raw, ...first } = st[0]!;
    void _raw;
    expect(first).toEqual({
      tokens: ["DATA", "A"],
      normalized: "DATA A",
      keyword: "DATA",
      line_start: 1,
      line_end: 1,
      pragmas: ids,
      pseudo_comments: [],
      chain_head: "DATA",
      comments: [],
      opaque: false,
    });
    expect(st[1]).toEqual({ ...tail, line_start: 1, line_end: 1, pragmas: ids, pseudo_comments: [] });
  }, 30_000);

  test('"#EC pseudo comments of a chain element, one per line', () => {
    const lines = Array.from({ length: N }, (_, i) => `"#EC ${ids[i % 3]}`);
    const st = lex("DATA: a\n" + lines.map((l) => l + "\n").join("") + "  , b.\n");
    expect(st).toHaveLength(2);
    expect(st[0]!.raw).toBe("DATA: a\n" + lines.join("\n")); // length 7 + 7n
    expect(st[0]!.comments).toHaveLength(N);
    expect(st[0]!.comments.slice(0, 4)).toEqual(["#EC A", "#EC B", "#EC C", "#EC A"]);
    expect(st[0]!.comments[N - 1]).toBe(`#EC ${ids[(N - 1) % 3]}`);
    const { raw: _raw, comments: _comments, ...first } = st[0]!;
    void _raw;
    void _comments;
    expect(first).toEqual({
      tokens: ["DATA", "A"],
      normalized: "DATA A",
      keyword: "DATA",
      line_start: 1,
      line_end: N + 2,
      pragmas: [],
      pseudo_comments: ids,
      chain_head: "DATA",
      opaque: false,
    });
    expect(st[1]).toEqual({ ...tail, line_start: N + 2, line_end: N + 2, pragmas: [], pseudo_comments: ids });
  }, 30_000);
});

// The chain element's `"".join(raw_parts).strip().rstrip(",").strip()` (final review of the branch):
// the port's /,+$/ retried from every comma of a run that is not at the end of the text, so
// `DATA: x(` + 160,000 commas + `).` took 38 s (the reference: 66 ms). Expected values printed by the
// reference (tools/differential/fixwave/commas_ref.py [n ...]); for the long shape the reference gives
// one statement whatever n is, raw = the source (length n + 10), tokens DATA X ( ), and the
// 200,000-comma statement was compared with the reference's in full once in scratch.
describe("trailing commas of a chain element", () => {
  test("a run of commas that does not end the element is linear", () => {
    const N = 200_000;
    const src = "DATA: x(" + ",".repeat(N) + ").";
    const t0 = performance.now();
    const st = lex(src);
    const ms = performance.now() - t0;
    expect(st.map((s) => [s.raw === src, s.raw.length, s.tokens, s.normalized, s.chain_head, s.line_start, s.line_end])).toEqual([
      [true, N + 10, ["DATA", "X", "(", ")"], "DATA X ( )", "DATA", 1, 1],
    ]);
    expect(ms).toBeLessThan(2000);
  }, 30_000);

  test("raw and tokens of elements with trailing commas, as the reference prints them", () => {
    const cases: [string, [string, string[], number, number][]][] = [
      ["DATA: a, b.", [["DATA: a", ["DATA", "A"], 1, 1], ["DATA: b.", ["DATA", "B"], 1, 1]]],
      ["DATA: f( 1,,,", [["DATA: f( 1", ["DATA", "F", "(", "1"], 1, 1]]],
      ["DATA: g( 1, 2 ,, ,", [["DATA: g( 1, 2 ,,", ["DATA", "G", "(", "1", "2"], 1, 1]]],
      ["DATA: h(,,x,,\n", [["DATA: h(,,x", ["DATA", "H", "(", "X"], 1, 1]]],
      ["DATA: k , , l.", [["DATA: k", ["DATA", "K"], 1, 1], ["DATA: l.", ["DATA", "L"], 1, 1]]],
      ["DATA:\n  m ,\n  n.", [["DATA: m", ["DATA", "M"], 1, 2], ["DATA: n.", ["DATA", "N"], 3, 3]]],
    ];
    for (const [src, want] of cases) {
      expect(lex(src).map((s) => [s.raw, s.tokens, s.line_start, s.line_end]), JSON.stringify(src)).toEqual(want);
    }
  });
});

// The scanner walks a line by UTF-16 offset and reads one code point at a time (final fix wave of the
// branch; before, it split every line with Array.from and rebuilt each remainder with join). One line
// of n times `EXEC SQL. ENDEXEC. ` re-entered the scanner n times with the rest of the line: 16,000
// pairs took 36 s (the reference 0.27 s). The reference gives n opaque statements of one shape for it
// (tools/differential/fixwave/execline_ref.py n ...).
test("one line of 20,000 EXEC SQL blocks lexes in linear time", () => {
  const N = 20_000;
  const t0 = performance.now();
  const st = lex("EXEC SQL. ENDEXEC. ".repeat(N));
  const ms = performance.now() - t0;
  expect(st).toHaveLength(N);
  const shapes = new Set(
    st.map((s) => JSON.stringify([s.raw, s.tokens, s.line_start, s.line_end, s.pragmas, s.pseudo_comments, s.comments, s.opaque])),
  );
  expect([...shapes]).toEqual([JSON.stringify(["EXEC SQL. ENDEXEC.", ["EXEC", "SQL", "..."], 1, 1, [], [], [], true])]);
  expect(ms).toBeLessThan(2000);
}, 30_000);

// Characters outside the BMP (U+1F600, U+10D70: two UTF-16 units each) and lone surrogates where the
// walk by code point matters: before a doubled quote, after a template backslash, before a `"`
// comment, as the last character of a line, inside an EXEC SQL remainder. Each entry is
// [source, [[raw, tokens, line_start, line_end, pragmas, pseudo_comments, comments, opaque], ...]] as
// the reference printed it: run tools/differential/fixwave/astral_ref.py with the reference's
// interpreter (.venv/bin/python -I -B) and paste its output to re-derive the list.
type Row = [string, string[], number, number, string[], string[], string[], boolean];
const ASTRAL_CASES: [string, Row[]][] = [
  ["WRITE '\ud83d\ude00''x'.", [["WRITE '\ud83d\ude00''x'.", ["WRITE", "'\ud83d\ude00''x'"], 1, 1, [], [], [], false]]],
  ["WRITE `\ud83d\ude00``x`.", [["WRITE `\ud83d\ude00``x`.", ["WRITE", "`\ud83d\ude00``x`"], 1, 1, [], [], [], false]]],
  ["WRITE '\ud83d\ude00'.", [["WRITE '\ud83d\ude00'.", ["WRITE", "'\ud83d\ude00'"], 1, 1, [], [], [], false]]],
  ["WRITE '\ud800''\udc00'.", [["WRITE '\ud800''\udc00'.", ["WRITE", "'\ud800''\udc00'"], 1, 1, [], [], [], false]]],
  ["WRITE |a\\\ud83d\ude00b|.", [["WRITE |a\\\ud83d\ude00b|.", ["WRITE", "|a\\\ud83d\ude00b|"], 1, 1, [], [], [], false]]],
  ["WRITE |\\\ud83d\ude00|.", [["WRITE |\\\ud83d\ude00|.", ["WRITE", "|\\\ud83d\ude00|"], 1, 1, [], [], [], false]]],
  ["WRITE |{ \\\ud83d\ude00 }|.", [["WRITE |{ \\\ud83d\ude00 }|.", ["WRITE", "|{ \\\ud83d\ude00 }|"], 1, 1, [], [], [], false]]],
  ["WRITE |a\\\ud83d\ude00", [["WRITE |a\\\ud83d\ude00", ["WRITE", "|a\\\ud83d\ude00"], 1, 1, [], [], [], false]]],
  ["WRITE |a\\\ud800|.", [["WRITE |a\\\ud800|.", ["WRITE", "|a\\\ud800|"], 1, 1, [], [], [], false]]],
  ["WRITE |a\\", [["WRITE |a\\", ["WRITE", "|a\\"], 1, 1, [], [], [], false]]],
  ["WRITE a\ud83d\ude00\"c", [["WRITE a\ud83d\ude00\"c", ["WRITE", "A\ud83d\ude00"], 1, 1, [], [], ["c"], false]]],
  ["WRITE a. \ud83d\ude00\"#EC CI_X", [["WRITE a.", ["WRITE", "A"], 1, 1, [], [], [], false], ["\ud83d\ude00\"#EC CI_X", ["\ud83d\ude00"], 1, 1, [], ["CI_X"], ["#EC CI_X"], false]]],
  ["WRITE a.\ud83d\ude00\"#EC CI_Y\nWRITE b.", [["WRITE a.", ["WRITE", "A"], 1, 1, [], [], [], false], ["\ud83d\ude00\"#EC CI_Y\nWRITE b.", ["\ud83d\ude00", "WRITE", "B"], 1, 2, [], ["CI_Y"], ["#EC CI_Y"], false]]],
  ["DATA: a\ud83d\ude00, b. \"#EC CI_Z", [["DATA: a\ud83d\ude00", ["DATA", "A\ud83d\ude00"], 1, 1, [], ["CI_Z"], [], false], ["DATA: b. \"#EC CI_Z", ["DATA", "B"], 1, 1, [], ["CI_Z"], ["#EC CI_Z"], false]]],
  ["WRITE \ud83d\ude00\nWRITE b.", [["WRITE \ud83d\ude00\nWRITE b.", ["WRITE", "\ud83d\ude00", "WRITE", "B"], 1, 2, [], [], [], false]]],
  ["WRITE '\ud83d\ude00\nWRITE b.", [["WRITE '\ud83d\ude00\nWRITE b.", ["WRITE", "'\ud83d\ude00", "WRITE", "B"], 1, 2, [], [], [], false]]],
  ["WRITE |\ud83d\ude00\nWRITE b.", [["WRITE |\ud83d\ude00\nWRITE b.", ["WRITE", "|\ud83d\ude00", "WRITE", "B"], 1, 2, [], [], [], false]]],
  ["WRITE a \udc00\nWRITE b.", [["WRITE a \udc00\nWRITE b.", ["WRITE", "A", "\udc00", "WRITE", "B"], 1, 2, [], [], [], false]]],
  ["WRITE \ud803\udd70", [["WRITE \ud803\udd70", ["WRITE", "\ud803\udd70"], 1, 1, [], [], [], false]]],
  ["EXEC SQL. \ud83d\ude00 ENDEXEC. WRITE \ud83d\ude00.", [["EXEC SQL. \ud83d\ude00 ENDEXEC.", ["EXEC", "SQL", "..."], 1, 1, [], [], [], true], ["WRITE \ud83d\ude00.", ["WRITE", "\ud83d\ude00"], 1, 1, [], [], [], false]]],
  ["EXEC SQL.\ud83d\ude00ENDEXEC.\ud83d\ude00.", [["EXEC SQL.\ud83d\ude00ENDEXEC.", ["EXEC", "SQL", "..."], 1, 1, [], [], [], true], ["\ud83d\ude00.", ["\ud83d\ude00"], 1, 1, [], [], [], false]]],
  ["EXEC SQL. x ENDEXEC. \ud83d\ude00EXEC SQL. y ENDEXEC.WRITE '\ud83d\ude00''z'.", [["EXEC SQL. x ENDEXEC.", ["EXEC", "SQL", "..."], 1, 1, [], [], [], true], ["\ud83d\ude00EXEC SQL.", ["\ud83d\ude00EXEC", "SQL"], 1, 1, [], [], [], false], ["y ENDEXEC.", ["Y", "ENDEXEC"], 1, 1, [], [], [], false], ["WRITE '\ud83d\ude00''z'.", ["WRITE", "'\ud83d\ude00''z'"], 1, 1, [], [], [], false]]],
  ["WRITE a. EXEC SQL. \ud83d\ude00\n\ud83d\ude00 ENDEXEC. \ud83d\ude00\"#EC CI_W", [["WRITE a.", ["WRITE", "A"], 1, 1, [], [], [], false], ["EXEC SQL. \ud83d\ude00\n\ud83d\ude00 ENDEXEC.", ["EXEC", "SQL", "..."], 1, 2, [], [], [], true], ["\ud83d\ude00\"#EC CI_W", ["\ud83d\ude00"], 2, 2, [], ["CI_W"], ["#EC CI_W"], false]]],
  ["EXEC SQL. \ud800ENDEXEC. \udc00.", [["EXEC SQL. \ud800ENDEXEC.", ["EXEC", "SQL", "..."], 1, 1, [], [], [], true], ["\udc00.", ["\udc00"], 1, 1, [], [], [], false]]],
  ["\ud83d\ude00\n* c\nWRITE \ud83d\ude00.", [["\ud83d\ude00\n* c\nWRITE \ud83d\ude00.", ["\ud83d\ude00", "WRITE", "\ud83d\ude00"], 1, 3, [], [], ["c"], false]]],
];

test("characters outside the BMP and lone surrogates beside quotes, escapes, comments, line ends and EXEC SQL", () => {
  expect(ASTRAL_CASES).toHaveLength(25);
  for (const [src, want] of ASTRAL_CASES) {
    const got = lex(src).map((s): Row => [s.raw, s.tokens, s.line_start, s.line_end, s.pragmas, s.pseudo_comments, s.comments, s.opaque]);
    expect(got, JSON.stringify(src)).toEqual(want);
  }
});

// --- One long line of EXEC SQL blocks (ruling R41 of plan 1; fixed in plan 2, Task 0) --------------------
// Inside EXEC SQL, `segment` asked whether the rest of the line held anything but blanks with
// `pyStrip(seg) !== ""`, which rescans the rest of the line, trailing blanks included, once per block
// on it: a 1 MiB line of blocks and blanks took about 40 s (the reference about 7 s). The statements
// expected here are, for one block of each shape, what the reference interpreter prints (app/lang/lexer.py:
// `EXEC SQL.ENDEXEC.` and `EXEC SQL.` + 64 blanks + `ENDEXEC.`, each one opaque statement on line 1; an
// unterminated `EXEC SQL.` followed by blank lines ends on its own line).
describe("a 1 MiB line of EXEC SQL blocks is lexed in linear time", () => {
  const MIB = 1024 * 1024;
  const PAIR = "EXEC SQL.ENDEXEC.";
  const opaque = (raw: string, lineStart: number, lineEnd = lineStart): Statement => ({
    raw, tokens: ["EXEC", "SQL", "..."], normalized: "EXEC SQL ...", keyword: "EXEC", line_start: lineStart,
    line_end: lineEnd, pragmas: [], pseudo_comments: [], chain_head: null, comments: [], opaque: true,
  });
  const expectRepeated = (st: Statement[], n: number, one: Statement): void => {
    expect(st).toHaveLength(n);
    expect(new Set(st.map((s) => JSON.stringify(s))).size).toBe(1);
    expect(st[0]).toEqual(one);
  };

  test("blocks, then blanks to the end of the line", () => {
    const n = Math.floor(MIB / 2 / PAIR.length);
    const src = PAIR.repeat(n) + " ".repeat(MIB - n * PAIR.length) + "\n";
    expect(src.length).toBe(MIB + 1);
    expectRepeated(lex(src), n, opaque(PAIR, 1));
  }, 10_000);

  test("blocks with blanks inside and between them", () => {
    const block = "EXEC SQL." + " ".repeat(64) + "ENDEXEC.";
    const unit = block + " ".repeat(64);
    const n = Math.floor(MIB / unit.length);
    expectRepeated(lex(unit.repeat(n) + "\n"), n, opaque(block, 1));
  }, 10_000);

  test("an unterminated block behind them ends on the last line with content", () => {
    const n = Math.floor(MIB / 2 / PAIR.length);
    const line = PAIR.repeat(n) + "EXEC SQL." + " ".repeat(MIB / 2);
    const blankAfter = lex(line + "\n   \n\n");
    expect(blankAfter).toHaveLength(n + 1);
    expectRepeated(blankAfter.slice(0, n), n, opaque(PAIR, 1));
    expect(blankAfter[n]).toEqual(opaque("EXEC SQL.", 1));
    const contentAfter = lex(line + "\n   \nx\n");
    expect(contentAfter[n]).toEqual(opaque("EXEC SQL." + " ".repeat(MIB / 2) + "\n   \nx", 1, 3));
  }, 10_000);
});
