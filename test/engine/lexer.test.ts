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
