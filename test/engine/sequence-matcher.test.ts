import { describe, expect, test } from "vitest";
import { SequenceMatcher, type Opcode } from "../../src/engine/util/sequenceMatcher";
import { replay } from "./helpers/golden";

// The reference calls difflib.SequenceMatcher(None, a, b, autojunk=False) with two lists of
// strings or two strings, and reads ratio(), quick_ratio(), real_quick_ratio() and get_opcodes().

describe("sequence_matcher", () =>
  replay("sequence_matcher", (a: string[] | string, b: string[] | string) => {
    const m = new SequenceMatcher(a, b);
    return { ratio: m.ratio(), quick_ratio: m.quickRatio(), real_quick_ratio: m.realQuickRatio(), opcodes: m.getOpcodes() };
  }));

test("documented examples from the Python standard library", () => {
  expect(new SequenceMatcher("abcd", "bcde").ratio()).toBe(0.75);
  expect(new SequenceMatcher("qabxcd", "abycdf").getOpcodes()).toEqual([
    ["delete", 0, 1, 0, 0], ["equal", 1, 3, 0, 2], ["replace", 3, 4, 2, 3],
    ["equal", 4, 6, 3, 5], ["insert", 6, 6, 5, 6],
  ]);
  expect(new SequenceMatcher([], []).ratio()).toBe(1);
});

// Hand-written pairs chosen for the places where CPython breaks ties. Every expected value was
// printed by the reference interpreter:
//   /Library/Vibes/toolkit/abap-drift-auditor/.venv/bin/python -I -B -c '
//   from difflib import SequenceMatcher
//   m = SequenceMatcher(None, a, b, autojunk=False)
//   print(m.ratio(), m.quick_ratio(), m.real_quick_ratio(), m.get_opcodes())'
// Strings are JSON-escaped, so a character outside the Basic Multilingual Plane appears as a
// surrogate pair; the matcher must still treat it as one element.
interface Case {
  name: string;
  a: string | string[];
  b: string | string[];
  ratio: number;
  quick: number;
  real: number;
  ops: Opcode[];
}

const TABLE: Case[] = [
  {
    name: "equal-length competing matches: ab vs ba",
    a: "ab",
    b: "ba",
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["delete", 1, 2, 2, 2]],
  },
  {
    name: "competing matches, earliest in a wins: abab vs baba",
    a: "abab",
    b: "baba",
    ratio: 0.75, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 3, 1, 4], ["delete", 3, 4, 4, 4]],
  },
  {
    name: "competing matches in lists: x y vs y x",
    a: ["x", "y"],
    b: ["y", "x"],
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["delete", 1, 2, 2, 2]],
  },
  {
    name: "tie between two blocks of 2: abXcd vs cdYab",
    a: "abXcd",
    b: "cdYab",
    ratio: 0.4, quick: 0.8, real: 1.0,
    ops: [["insert", 0, 0, 0, 3], ["equal", 0, 2, 3, 5], ["delete", 2, 5, 5, 5]],
  },
  {
    name: "tie, a block twice in b: ab vs abab",
    a: "ab",
    b: "abab",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["equal", 0, 2, 0, 2], ["insert", 2, 2, 2, 4]],
  },
  {
    name: "tie, a block twice in a: abab vs ab",
    a: "abab",
    b: "ab",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["equal", 0, 2, 0, 2], ["delete", 2, 4, 2, 2]],
  },
  {
    name: "prefix/suffix must not be stripped: ab vs acab",
    a: "ab",
    b: "acab",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["insert", 0, 0, 0, 2], ["equal", 0, 2, 2, 4]],
  },
  {
    name: "leading blank: ' abcd' vs 'abcd abcd'",
    a: " abcd",
    b: "abcd abcd",
    ratio: 0.7142857142857143, quick: 0.7142857142857143, real: 0.7142857142857143,
    ops: [["insert", 0, 0, 0, 4], ["equal", 0, 5, 4, 9]],
  },
  {
    name: "abc vs abcabc",
    a: "abc",
    b: "abcabc",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["equal", 0, 3, 0, 3], ["insert", 3, 3, 3, 6]],
  },
  {
    name: "abcabc vs abc",
    a: "abcabc",
    b: "abc",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["equal", 0, 3, 0, 3], ["delete", 3, 6, 3, 3]],
  },
  {
    name: "repeated element: aaaa vs aa",
    a: "aaaa",
    b: "aa",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["equal", 0, 2, 0, 2], ["delete", 2, 4, 2, 2]],
  },
  {
    name: "repeated element: aa vs aaaa",
    a: "aa",
    b: "aaaa",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["equal", 0, 2, 0, 2], ["insert", 2, 2, 2, 4]],
  },
  {
    name: "repeated element: aabaa vs aaa",
    a: "aabaa",
    b: "aaa",
    ratio: 0.75, quick: 0.75, real: 0.75,
    ops: [["equal", 0, 2, 0, 2], ["delete", 2, 3, 2, 2], ["equal", 3, 4, 2, 3], ["delete", 4, 5, 3, 3]],
  },
  {
    name: "repeated element, one symbol each: a vs aaa",
    a: "a",
    b: "aaa",
    ratio: 0.5, quick: 0.5, real: 0.5,
    ops: [["equal", 0, 1, 0, 1], ["insert", 1, 1, 1, 3]],
  },
  {
    name: "repeated element: abab vs ab",
    a: "abab",
    b: "ab",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 0.6666666666666666,
    ops: [["equal", 0, 2, 0, 2], ["delete", 2, 4, 2, 2]],
  },
  {
    name: "repeated element: abcabcabc vs cabcab",
    a: "abcabcabc",
    b: "cabcab",
    ratio: 0.8, quick: 0.8, real: 0.8,
    ops: [["delete", 0, 2, 0, 0], ["equal", 2, 8, 0, 6], ["delete", 8, 9, 6, 6]],
  },
  {
    name: "longest run is not first: aabbbaa vs bbbaabb",
    a: "aabbbaa",
    b: "bbbaabb",
    ratio: 0.7142857142857143, quick: 0.7142857142857143, real: 1.0,
    ops: [["delete", 0, 2, 0, 0], ["equal", 2, 7, 0, 5], ["insert", 7, 7, 5, 7]],
  },
  {
    name: "same block three times: lists",
    a: ["s", "t", "s", "t", "s", "t"],
    b: ["s", "t"],
    ratio: 0.5, quick: 0.5, real: 0.5,
    ops: [["equal", 0, 2, 0, 2], ["delete", 2, 6, 2, 2]],
  },
  {
    name: "reverse: abcde vs edcba",
    a: "abcde",
    b: "edcba",
    ratio: 0.2, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 4], ["equal", 0, 1, 4, 5], ["delete", 1, 5, 5, 5]],
  },
  {
    name: "reverse in lists",
    a: ["p", "q", "r", "s"],
    b: ["s", "r", "q", "p"],
    ratio: 0.25, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 3], ["equal", 0, 1, 3, 4], ["delete", 1, 4, 4, 4]],
  },
  {
    name: "identical",
    a: "abcdef",
    b: "abcdef",
    ratio: 1.0, quick: 1.0, real: 1.0,
    ops: [["equal", 0, 6, 0, 6]],
  },
  {
    name: "one element changed",
    a: "abcdef",
    b: "abcxef",
    ratio: 0.8333333333333334, quick: 0.8333333333333334, real: 1.0,
    ops: [["equal", 0, 3, 0, 3], ["replace", 3, 4, 3, 4], ["equal", 4, 6, 4, 6]],
  },
  {
    name: "one element changed in a list",
    a: ["a", "b", "c", "d"],
    b: ["a", "b", "z", "d"],
    ratio: 0.75, quick: 0.75, real: 1.0,
    ops: [["equal", 0, 2, 0, 2], ["replace", 2, 3, 2, 3], ["equal", 3, 4, 3, 4]],
  },
  {
    name: "element named constructor",
    a: ["constructor", "x"],
    b: ["x", "constructor"],
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["delete", 1, 2, 2, 2]],
  },
  {
    name: "element named constructor, repeated",
    a: ["constructor", "constructor", "a"],
    b: ["constructor", "a", "constructor"],
    ratio: 0.6666666666666666, quick: 1.0, real: 1.0,
    ops: [["delete", 0, 1, 0, 0], ["equal", 1, 3, 0, 2], ["insert", 3, 3, 2, 3]],
  },
  {
    name: "element named __proto__",
    a: ["__proto__", "a"],
    b: ["a", "__proto__"],
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["delete", 1, 2, 2, 2]],
  },
  {
    name: "elements constructor and __proto__ together",
    a: ["constructor", "__proto__", "constructor", "k"],
    b: ["__proto__", "constructor", "k", "__proto__"],
    ratio: 0.75, quick: 0.75, real: 1.0,
    ops: [["delete", 0, 1, 0, 0], ["equal", 1, 4, 0, 3], ["insert", 4, 4, 3, 4]],
  },
  {
    name: "elements named like Object.prototype members",
    a: ["toString", "hasOwnProperty", "valueOf", "a"],
    b: ["a", "valueOf", "toString", "hasOwnProperty"],
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 2], ["equal", 0, 2, 2, 4], ["delete", 2, 4, 4, 4]],
  },
  {
    name: "element __proto__ only in a",
    a: ["__proto__", "__proto__"],
    b: ["a", "b"],
    ratio: 0.0, quick: 0.0, real: 1.0,
    ops: [["replace", 0, 2, 0, 2]],
  },
  {
    name: "element constructor only in b",
    a: ["a"],
    b: ["constructor", "a", "constructor"],
    ratio: 0.5, quick: 0.5, real: 0.5,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["insert", 1, 1, 2, 3]],
  },
  {
    name: "character outside the BMP: one emoji changed",
    a: "a\ud83d\ude00b",
    b: "a\ud83d\ude01b",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 1.0,
    ops: [["equal", 0, 1, 0, 1], ["replace", 1, 2, 1, 2], ["equal", 2, 3, 2, 3]],
  },
  {
    name: "characters outside the BMP: emoji runs",
    a: "\ud83d\ude00\ud83d\ude00\ud83d\ude01",
    b: "\ud83d\ude01\ud83d\ude00",
    ratio: 0.4, quick: 0.8, real: 0.8,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["delete", 1, 3, 2, 2]],
  },
  {
    name: "outside the BMP vs its surrogate halves",
    a: "\ud83d\ude00",
    b: "\ud83d",
    ratio: 0.0, quick: 0.0, real: 1.0,
    ops: [["replace", 0, 1, 0, 1]],
  },
  {
    name: "outside the BMP, list elements",
    a: ["\ud83d\ude00", "\ud83d\ude01"],
    b: ["\ud83d\ude01", "\ud83d\ude00"],
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["delete", 1, 2, 2, 2]],
  },
  {
    name: "outside the BMP inside longer text",
    a: "x\ud83d\ude00y\ud83d\ude00z",
    b: "\ud83d\ude00y\ud83d\ude00",
    ratio: 0.75, quick: 0.75, real: 0.75,
    ops: [["delete", 0, 1, 0, 0], ["equal", 1, 4, 0, 3], ["delete", 4, 5, 3, 3]],
  },
  {
    name: "empty vs non-empty string",
    a: "",
    b: "abc",
    ratio: 0.0, quick: 0.0, real: 0.0,
    ops: [["insert", 0, 0, 0, 3]],
  },
  {
    name: "non-empty vs empty string",
    a: "abc",
    b: "",
    ratio: 0.0, quick: 0.0, real: 0.0,
    ops: [["delete", 0, 3, 0, 0]],
  },
  {
    name: "empty vs non-empty list",
    a: [],
    b: ["a"],
    ratio: 0.0, quick: 0.0, real: 0.0,
    ops: [["insert", 0, 0, 0, 1]],
  },
  {
    name: "non-empty vs empty list",
    a: ["a", "b"],
    b: [],
    ratio: 0.0, quick: 0.0, real: 0.0,
    ops: [["delete", 0, 2, 0, 0]],
  },
  {
    name: "both empty strings",
    a: "",
    b: "",
    ratio: 1.0, quick: 1.0, real: 1.0,
    ops: [],
  },
  {
    name: "both empty lists",
    a: [],
    b: [],
    ratio: 1.0, quick: 1.0, real: 1.0,
    ops: [],
  },
  {
    name: "no common element",
    a: "abc",
    b: "xyz",
    ratio: 0.0, quick: 0.0, real: 1.0,
    ops: [["replace", 0, 3, 0, 3]],
  },
  {
    name: "blocks past index 9, order of blocks by number",
    a: ["a", "b", "Q", "c", "d", "e", "f", "g", "h", "i", "X", "Y", "Z"],
    b: ["u", "v", "Q", "w", "x", "y", "z", "k", "l", "m", "X", "Y", "Z"],
    ratio: 0.3076923076923077, quick: 0.3076923076923077, real: 1.0,
    ops: [["replace", 0, 2, 0, 2], ["equal", 2, 3, 2, 3], ["replace", 3, 10, 3, 10], ["equal", 10, 13, 10, 13]],
  },
  {
    name: "blocks at i=2 and i=10",
    a: [".", ".", "Q", ".", ".", ".", ".", ".", ".", ".", "X", "Y", "Z"],
    b: ["+", "+", "Q", "+", "+", "+", "+", "+", "+", "+", "X", "Y", "Z"],
    ratio: 0.3076923076923077, quick: 0.3076923076923077, real: 1.0,
    ops: [["replace", 0, 2, 0, 2], ["equal", 2, 3, 2, 3], ["replace", 3, 10, 3, 10], ["equal", 10, 13, 10, 13]],
  },
  {
    name: "three blocks, i=1, 2-digit and 3-digit",
    a: ["a", "P", "x", "x", "x", "x", "x", "x", "x", "x", "Q", "Q", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "y", "R", "R", "R"],
    b: ["c", "P", "z", "z", "z", "z", "z", "z", "z", "z", "Q", "Q", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "w", "R", "R", "R"],
    ratio: 0.05714285714285714, quick: 0.05714285714285714, real: 1.0,
    ops: [["replace", 0, 1, 0, 1], ["equal", 1, 2, 1, 2], ["replace", 2, 10, 2, 10], ["equal", 10, 12, 10, 12], ["replace", 12, 102, 12, 102], ["equal", 102, 105, 102, 105]],
  },
  {
    name: "recursion on both sides of the longest block",
    a: ["1", "2", "a", "b", "3", "4", "C", "D", "E", "F", "5", "6", "g", "h", "7", "8"],
    b: ["1", "2", "g", "h", "3", "4", "C", "D", "E", "F", "5", "6", "a", "b", "7", "8"],
    ratio: 0.75, quick: 1.0, real: 1.0,
    ops: [["equal", 0, 2, 0, 2], ["replace", 2, 4, 2, 4], ["equal", 4, 12, 4, 12], ["replace", 12, 14, 12, 14], ["equal", 14, 16, 14, 16]],
  },
  {
    name: "equal blocks that are adjacent merge into one",
    a: ["a", "b", "c", "d", "e", "f", "g", "h"],
    b: ["a", "b", "c", "d", "e", "f", "g", "h"],
    ratio: 1.0, quick: 1.0, real: 1.0,
    ops: [["equal", 0, 8, 0, 8]],
  },
  {
    name: "adjacent blocks created by recursion",
    a: "abXabYab",
    b: "abYabXab",
    ratio: 0.625, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 3], ["equal", 0, 5, 3, 8], ["delete", 5, 8, 8, 8]],
  },
  {
    name: "lists of whole lines",
    a: ["METHOD A", "x = 1", "y = 2", "ENDMETHOD"],
    b: ["METHOD B", "x = 1", "y = 3", "ENDMETHOD"],
    ratio: 0.5, quick: 0.5, real: 1.0,
    ops: [["replace", 0, 1, 0, 1], ["equal", 1, 2, 1, 2], ["replace", 2, 3, 2, 3], ["equal", 3, 4, 3, 4]],
  },
  {
    name: "lists of lines, repeated line",
    a: ["a", "b", "a", "b", "a"],
    b: ["b", "a", "b"],
    ratio: 0.75, quick: 0.75, real: 0.75,
    ops: [["delete", 0, 1, 0, 0], ["equal", 1, 4, 0, 3], ["delete", 4, 5, 3, 3]],
  },
  {
    name: "rename-sized strings, ratio near 0.6",
    a: "abcdefghij",
    b: "abcdefxyzw",
    ratio: 0.6, quick: 0.6, real: 1.0,
    ops: [["equal", 0, 6, 0, 6], ["replace", 6, 10, 6, 10]],
  },
  {
    name: "ratio with an odd total: 7 of 12 matched",
    a: "abcdefg",
    b: "xbcdefgyz",
    ratio: 0.75, quick: 0.75, real: 0.875,
    ops: [["replace", 0, 1, 0, 1], ["equal", 1, 7, 1, 7], ["insert", 7, 7, 7, 9]],
  },
  {
    name: "a prefix of b: ab vs abc",
    a: "ab",
    b: "abc",
    ratio: 0.8, quick: 0.8, real: 0.8,
    ops: [["equal", 0, 2, 0, 2], ["insert", 2, 2, 2, 3]],
  },
  {
    name: "one-symbol alphabet, unequal lengths",
    a: "aaaaaaa",
    b: "aaa",
    ratio: 0.6, quick: 0.6, real: 0.6,
    ops: [["equal", 0, 3, 0, 3], ["delete", 3, 7, 3, 3]],
  },
  {
    name: "two-symbol alphabet",
    a: "abbababbab",
    b: "babaabbbab",
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 1, 1, 2], ["insert", 1, 1, 2, 6], ["equal", 1, 5, 6, 10], ["delete", 5, 10, 10, 10]],
  },
  {
    name: "quick ratio above ratio: same multiset, different order",
    a: "abcabc",
    b: "cbacba",
    ratio: 0.5, quick: 1.0, real: 1.0,
    ops: [["insert", 0, 0, 0, 2], ["equal", 0, 1, 2, 3], ["insert", 1, 1, 3, 4], ["equal", 1, 2, 4, 5], ["delete", 2, 3, 5, 5], ["equal", 3, 4, 5, 6], ["delete", 4, 6, 6, 6]],
  },
  {
    name: "quick ratio counts each b element once",
    a: "aaab",
    b: "abbb",
    ratio: 0.5, quick: 0.5, real: 1.0,
    ops: [["delete", 0, 2, 0, 0], ["equal", 2, 4, 0, 2], ["insert", 4, 4, 2, 4]],
  },
  {
    name: "a[i] equals b[bhi] of a sub-range: aab vs bab",
    a: "aab",
    b: "bab",
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 1.0,
    ops: [["replace", 0, 1, 0, 1], ["equal", 1, 3, 1, 3]],
  },
  {
    name: "a[i] equals b[bhi] of a sub-range, lists",
    a: ["c", "c", "d"],
    b: ["e", "c", "d"],
    ratio: 0.6666666666666666, quick: 0.6666666666666666, real: 1.0,
    ops: [["replace", 0, 1, 0, 1], ["equal", 1, 3, 1, 3]],
  },
  {
    name: "whitespace and punctuation elements",
    a: "a b  c",
    b: " a b c ",
    ratio: 0.7692307692307693, quick: 0.9230769230769231, real: 0.9230769230769231,
    ops: [["insert", 0, 0, 0, 1], ["equal", 0, 4, 1, 5], ["insert", 4, 4, 5, 6], ["equal", 4, 5, 6, 7], ["delete", 5, 6, 7, 7]],
  },
  {
    name: "upper and lower case are different",
    a: "AbC",
    b: "aBc",
    ratio: 0.0, quick: 0.0, real: 1.0,
    ops: [["replace", 0, 3, 0, 3]],
  },
];

describe("tie-break table (expected values from CPython 3.12)", () => {
  for (const c of TABLE) {
    test(c.name, () => {
      const m = new SequenceMatcher(c.a, c.b);
      expect(m.getOpcodes()).toEqual(c.ops);
      expect(m.ratio()).toBe(c.ratio);
      expect(m.quickRatio()).toBe(c.quick);
      expect(m.realQuickRatio()).toBe(c.real);
    });
  }
});

test("repeated calls give the same answer and leave the arguments alone", () => {
  const a = ["x", "y", "x"];
  const b = ["y", "x"];
  const m = new SequenceMatcher(a, b);
  const first = m.getOpcodes();
  expect(m.getOpcodes()).toEqual(first);
  expect(m.ratio()).toBe(m.ratio());
  expect(a).toEqual(["x", "y", "x"]);
  expect(b).toEqual(["y", "x"]);
});

test("a sequence of 200 or more elements runs no popularity heuristic (autojunk is off)", () => {
  // The reference passes autojunk=False. With the heuristic on, "a" (more than 1 percent of 252
  // elements) would be dropped from the index and CPython would give ratio 0.0 and one replace
  // here; with it off, as in the reference, the 250 a's pair up.
  const m = new SequenceMatcher("a".repeat(250), "x" + "a".repeat(250) + "y");
  expect(m.getOpcodes()).toEqual([["insert", 0, 0, 0, 1], ["equal", 0, 250, 1, 251], ["insert", 250, 250, 251, 252]]);
  expect(m.ratio()).toBe(0.9960159362549801);
});
