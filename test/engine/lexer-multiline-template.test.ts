// E1 of the reference round of 2026-12-09 (tests/test_lexer_multiline_template.py): a string template may
// continue on the next line, but only inside an embedded expression `{ ... }`. The literal text of a
// template is still closed at the end of the line. Same inputs and expected values as the reference's tests.
import { expect, test } from "vitest";
import { lex } from "../../src/engine/lang/lexer";

const MULTILINE =
  "DATA(lv_text) = |Order for plant { COND string( WHEN iv_plant IS INITIAL\n" +
  "                                                THEN `all`\n" +
  "                                                ELSE iv_plant ) } is posted|.\n" +
  "AUTHORITY-CHECK OBJECT 'C_AFKO_AWK' ID 'WERK' FIELD iv_plant ID 'ACTVT' FIELD '02'.\n";

test("template expression continues on next line", () => {
  const sts = lex(MULTILINE);
  expect(sts).toHaveLength(2);
  expect(sts[1]!.keyword).toBe("AUTHORITY-CHECK");
  expect([sts[0]!.line_start, sts[0]!.line_end]).toEqual([1, 3]);
  expect([sts[1]!.line_start, sts[1]!.line_end]).toEqual([4, 4]);
});

test("a multi-line template is one token, independent of indentation", () => {
  const reindented = MULTILINE.replace("                                                ", "  ");
  const first = lex(MULTILINE)[0]!;
  const second = lex(reindented)[0]!;
  expect(first.normalized).toBe(second.normalized);
  const templateTokens = first.tokens.filter((t) => t.startsWith("|"));
  expect(templateTokens).toHaveLength(1);
  expect(templateTokens[0]!.endsWith("is posted|")).toBe(true);
});

test("a period inside a multi-line expression does not end the statement", () => {
  const sts = lex("lv = |a { lo->get(\n  iv = 'x.y' ).z } b|.\nlv2 = 1.");
  expect(sts).toHaveLength(2);
  expect(sts[1]!.line_start).toBe(3);
});

test("the literal text of a template still closes at the end of the line", () => {
  // unterminated template (no expression open): the next line is code again
  const sts = lex("lv = |abc\nCALL METHOD foo.\nlv2 = 1.");
  expect(sts).toHaveLength(2);
  expect(sts[1]!.keyword).toBe("LV2");
});

test("the literal text of an unterminated nested template resyncs", () => {
  // the inner template's literal text is cut at the line end; everything is code again
  const sts = lex("lv = |a { f( |inner\nlv2 = 1.\nlv3 = 2.");
  expect(sts).toHaveLength(2);
  expect(sts[1]!.keyword).toBe("LV3");
});

test("a nested template with its own multi-line expression", () => {
  const src = "lv = |a { COND string( WHEN x = 1 THEN |in { y\n" + "    } z| ELSE `q` ) } b|.\n" + "lv2 = 1.\n";
  const sts = lex(src);
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(2);
  expect(sts[1]!.keyword).toBe("LV2");
  const templates = sts[0]!.tokens.filter((t) => t.startsWith("|"));
  expect(templates).toHaveLength(1);
  expect(templates[0]!.endsWith("} b|")).toBe(true);
});

test("after a nested template closes, the outer expression is open again and continues", () => {
  const src = "lv = |a { COND string( WHEN x = 1 THEN |in| ELSE\n" + "    `q` ) } b|.\n" + "lv2 = 1.\n";
  const sts = lex(src);
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(2);
});

test("a line-end comment inside a multi-line expression opens and closes nothing", () => {
  const src =
    'lv = |a { COND string( WHEN x = 1 " a pipe | and a brace } and a dot.\n' +
    "    THEN `y` ELSE `z` ) } b|.\n" +
    "lv2 = 1.\n";
  const sts = lex(src);
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(2);
  expect(sts[1]!.keyword).toBe("LV2");
  expect(sts[0]!.normalized).not.toContain("pipe");
});

test("a quoted brace inside a multi-line expression is not a brace", () => {
  const src = "lv = |a { COND string( WHEN x = '}' \n" + "    THEN `{` ELSE `z` ) } b|.\n" + "lv2 = 1.\n";
  const sts = lex(src);
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(2);
});

test("a single-line template is unchanged", () => {
  const sts = lex("lv = |a { conv string( m ) } b\\| c|. lv2 = 1.");
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(1);
});

test("a comment after a closed multi-line template still attaches", () => {
  const sts = lex('lv = |a {\n  x } b|. "#EC CI_SUBRC\nlv2 = 1.\n');
  expect(sts[0]!.pseudo_comments).toEqual(["CI_SUBRC"]);
});

// --- round 1 of the reference's review ------------------------------------------------------------

test("a star comment line inside a multi-line expression is a comment", () => {
  // `*` in column 1 is a comment line also while an embedded expression is open; the `|{` in it opens
  // nothing and the expression continues on the next line.
  const src =
    "lv = |a { COND string( WHEN iv = 1\n" +
    "* was: |{ iv\n" +
    "      THEN `y` ELSE `z` ) } b|.\n" +
    "lv2 = 1.\n";
  const sts = lex(src);
  expect(sts).toHaveLength(2);
  expect([sts[0]!.line_start, sts[0]!.line_end]).toEqual([1, 3]);
  expect(sts[1]!.keyword).toBe("LV2");
  const templates = sts[0]!.tokens.filter((t) => t.startsWith("|"));
  expect(templates).toHaveLength(1);
  expect(templates[0]!.endsWith("} b|")).toBe(true);
  expect(sts[0]!.normalized).not.toContain("was");
});

test("an indented star inside an expression is not a comment", () => {
  // only column 1 makes a comment (`*` as an operator stays code)
  const sts = lex("lv = |a { 2\n    * 3 } b|.\nlv2 = 1.\n");
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(2);
  expect(sts[0]!.normalized).toContain("* 3");
});

test("a never-closed brace resyncs at a period at the line end", () => {
  const sts = lex("lv = |a { ls-aufnr .\nlv2 = 1.\nlv3 = 2.\n");
  expect(sts.map((s) => s.keyword)).toEqual(["LV", "LV2", "LV3"]);
});

test("a never-closed brace resyncs at a period followed by a blank", () => {
  const sts = lex("lv = |a { ls-aufnr . lv2 = 1.\nlv3 = 2.\n");
  expect(sts.map((s) => s.keyword)).toEqual(["LV", "LV2", "LV3"]);
});

test("the resync period inside a nested expression ends everything", () => {
  const sts = lex("lv = |a { f( |b { x .\nlv2 = 1.\n");
  expect(sts.map((s) => s.keyword)).toEqual(["LV", "LV2"]);
});

test("a period inside a quoted literal or before a name is no resync", () => {
  const src = "lv = |a { COND string( WHEN x = 'a. b' THEN lo->get( )-y ELSE `c. d` ) } b|.\nlv2 = 1.\n";
  let sts = lex(src);
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(1);
  sts = lex("lv = |a { lo->get(\n  iv = 1 ).z } b|.\nlv2 = 1.\n");
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(2);
});

test("a period in the literal text of a template is no resync", () => {
  const sts = lex("lv = |Done. Next { x } step. End|.\nlv2 = 1.\n");
  expect(sts).toHaveLength(2);
  expect(sts[0]!.line_end).toBe(1);
});

// Python's str.isspace() decides the resync period and the dropped indentation: a no-break space,
// U+2028 and U+0085 are blanks there, U+FEFF is not. (Checked against the reference on the cross-engine run.)
test("the blank after the resync period and the indentation of a continuation line follow str.isspace()", () => {
  for (const blank of ["\u00a0", "\u2028", "\u0085", "\u3000"]) {
    const sts = lex(`lv = |a { x .${blank}lv2 = 1.\nlv3 = 2.\n`);
    expect(sts.map((s) => s.keyword), JSON.stringify(blank)).toEqual(["LV", "LV2", "LV3"]);
  }
  const noResync = lex("lv = |a { x .\ufefflv2 = 1 } b|.\nlv3 = 2.\n");
  expect(noResync.map((s) => s.keyword)).toEqual(["LV", "LV3"]);
  const a = lex("lv = |a { f( 1\u00a0\n\u00a0\u00a0\u3000 2 ) } b|.\n");
  const b = lex("lv = |a { f( 1\n 2 ) } b|.\n");
  expect(a[0]!.normalized).toBe(b[0]!.normalized);
});

// --- round 2 of the reference: a long open expression must cost linear time ---------------------------

const openExpression = (lines: number): string => "lv = |a {\n" + "x\n".repeat(lines) + "} b|.";

function bestTime(source: string, runs = 2): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    lex(source);
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

test("a long open expression has an absolute bound (guard against quadratic cost)", () => {
  // The fixed code needs about 0.04 s for 320,000 lines, the quadratic code about 14 s. The bound is wide in both
  // directions, so a loaded machine fails on the assertion and not on the test time limit. No ratio test: at
  // these times a ratio is noise when the whole suite runs in parallel.
  expect(bestTime(openExpression(320_000), 1)).toBeLessThan(3000);
}, 120_000);

test("a long open expression still lexes to one statement", () => {
  const sts = lex(openExpression(1000));
  expect(sts).toHaveLength(1);
  expect(sts[0]!.line_end).toBe(1002);
  const last = sts[0]!.tokens[sts[0]!.tokens.length - 1]!;
  expect(last.startsWith("|a {") && last.endsWith("} b|")).toBe(true);
});
