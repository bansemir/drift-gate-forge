// ABAP statement lexer and block-span finder (app/lang/lexer.py, spec 5c).
//
// A character state machine that turns an ABAP source into `Statement` objects:
// - statements are terminated by `.` in code context only; periods inside character literals
//   (`'...'`), string literals (`` `...` ``), string templates (`|...|`) and inside
//   `EXEC SQL ... ENDEXEC` blocks never split a statement;
// - colon chains (`DATA: a, b.`) are expanded into one `Statement` per element, with the head
//   tokens re-prepended and the union of the chain's pragmas on every element;
// - pragmas (`##ID`) are lifted out of the token stream, `"` comments are stripped and their
//   `#EC` pseudo-comment IDs attached to the statement they annotate; for a chain, to every
//   expanded element, because SLIN scopes both pragmas and pseudo comments to the whole chain
//   statement (scoping them to one element would let a mere reordering of chain elements look
//   like an added suppression to DR-SUP-001);
// - `EXEC SQL ... ENDEXEC` collapses into a single `opaque: true` statement so that no rule ever
//   reasons about native SQL.
//
// Deliberate ABAP-faithful decisions of the reference, kept:
// - a full-line comment is an `*` in column 1; an indented `*` is code (`SELECT * ...`);
// - literals are force-closed at end of line, because ABAP literals cannot span lines; an
//   unterminated literal therefore cannot swallow the rest of the file. The one exception is a
//   string template, which may continue on the next line while an embedded expression `{ ... }`
//   is open; the literal text of a template is still closed at the end of the line. Inside an
//   open expression a period followed by a blank or by the end of the line cannot occur in valid
//   ABAP: it is a resync point that force-closes the template and ends the statement, so a `{`
//   that is never closed cannot swallow more than the rest of its statement. A `*` in column 1 is
//   a comment line there too.
//
// Python semantics kept on purpose: lines are split on "\n" only (U+2028 and a lone "\r" are
// whitespace, not line breaks); a line is scanned by code point; "whitespace" is str.isspace();
// case folding is str.upper() (pyUpper); the two regular expressions use CPython's `\s`
// (PY_SPACE_CLASS) and, under IGNORECASE, CPython's `[A-Za-z]`, which also holds U+0130, U+0131,
// U+017F and U+212A.

import type { BlockSpan, Statement } from "../models/lexcore";
import { isPySpace, PY_SPACE_CLASS, pyRstrip, pyStrip, pyUpper } from "../util/pycompat";
import { normalizeTokens } from "./normalizer";

// --- scanner states ---------------------------------------------------------------
const CODE = "CODE";
const SQUOTE = "SQUOTE";
const BTICK = "BTICK";
const TMPL = "TMPL";

const TEXT = "T"; // inside the literal text of a string template
const EXPR = "E"; // inside an embedded expression `{ ... }` of a string template

const LITERAL_OPENERS: ReadonlyMap<string, string> = new Map([
  ["'", SQUOTE],
  ["`", BTICK],
  ["|", TMPL],
]);
const LITERAL_CLOSERS: ReadonlyMap<string, string> = new Map([
  [SQUOTE, "'"],
  [BTICK, "`"],
]);

// Anchored on purpose (Python's re.match): only a comment that *begins* with `#EC` is a SLIN
// pseudo comment. An unanchored search would turn prose such as `" we removed the #EC CI_SUBRC
// marker` into a suppression, which DR-SUP-001 reports at severity FAIL.
// Python: re.compile(r"#EC\s+(\S+)").match(body)
const PSEUDO_RE = new RegExp(`^#EC[${PY_SPACE_CLASS}]+([^${PY_SPACE_CLASS}]+)`);
// Python: re.compile(r"(?<![A-Za-z0-9_])ENDEXEC\s*\.", re.IGNORECASE).search(seg)
const ENDEXEC_RE = new RegExp(
  `(?<![A-Za-z0-9_\\u0130\\u0131\\u017f\\u212a])ENDEXEC[${PY_SPACE_CLASS}]*\\.`,
  "i",
);

const OPAQUE_TOKENS = ["EXEC", "SQL", "..."] as const;
const OPAQUE_NORMALIZED = OPAQUE_TOKENS.join(" ");

/**
 * Filler between `INTO`/`APPENDING` and the actual target of an Open-SQL read. Shared with
 * `where_clause`, so that "does this read into a table?" is answered identically by
 * `findBlocks` and by `db_key`.
 */
export const INTO_TARGET_NOISE: ReadonlySet<string> = new Set(["TABLE", "CORRESPONDING", "FIELDS", "OF"]);

/** True when `first` is directly followed by `second` anywhere in `tokens`. */
export function hasBigram(tokens: readonly string[], first: string, second: string): boolean {
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === first && tokens[i + 1] === second) return true;
  }
  return false;
}

// --- block spans ------------------------------------------------------------------
const BLOCK_OPENERS: ReadonlySet<string> = new Set(["IF", "LOOP", "WHILE", "DO", "CASE"]);
const BLOCK_CLOSERS: ReadonlyMap<string, string> = new Map([
  ["ENDIF", "IF"],
  ["ENDLOOP", "LOOP"],
  ["ENDWHILE", "WHILE"],
  ["ENDDO", "DO"],
  ["ENDCASE", "CASE"],
]);
const AGGREGATES: ReadonlySet<string> = new Set(["COUNT", "MIN", "MAX", "SUM", "AVG"]);

/** Order-preserving de-duplication. */
function dedup(items: Iterable<string>): string[] {
  const seen: string[] = [];
  for (const item of items) if (!seen.includes(item)) seen.push(item);
  return seen;
}

/** One expanded element of a colon chain, held until the chain terminates. */
interface Element {
  raw: string;
  tokens: string[];
  pragmas: string[];
  comments: string[];
  pseudo: string[];
  lineStart: number;
  lineEnd: number;
}

/** The scanner state (the reference's `_Lexer` dataclass). */
interface Lexer {
  out: Statement[];
  state: string;
  // Open string templates, innermost last: "T" = literal text, "E" = embedded expression `{ ... }`.
  // Only "E" on top lets a template continue on the next line.
  tmplStack: string[];
  // True right after a line break inside an embedded expression: the indentation of the continuation
  // line is not part of the template token.
  tmplCont: boolean;
  parenDepth: number;
  curToken: string[];
  tokens: string[];
  rawParts: string[];
  pragmas: string[];
  comments: string[];
  pseudo: string[];
  lineStart: number | null;
  // colon-chain state
  chainActive: boolean;
  chainHeadTokens: string[];
  chainHeadRaw: string;
  chainHeadLine: number | null;
  chainElements: Element[];
  chainOrphanPragmas: string[];
  chainOrphanPseudo: string[];
  // EXEC SQL state
  opaque: boolean;
  opaqueRaw: string[];
  opaqueLineStart: number;
  // a `"` comment may still attach to the statement(s) finalized earlier on this line
  lateOk: boolean;
  lastGroup: number[];
  // last physical line that carried any content; a trailing newline must not inflate the
  // `line_end` of a statement emitted at EOF
  lastContentLine: number;
}

function newLexer(): Lexer {
  return {
    out: [],
    state: CODE,
    tmplStack: [],
    tmplCont: false,
    parenDepth: 0,
    curToken: [],
    tokens: [],
    rawParts: [],
    pragmas: [],
    comments: [],
    pseudo: [],
    lineStart: null,
    chainActive: false,
    chainHeadTokens: [],
    chainHeadRaw: "",
    chainHeadLine: null,
    chainElements: [],
    chainOrphanPragmas: [],
    chainOrphanPseudo: [],
    opaque: false,
    opaqueRaw: [],
    opaqueLineStart: 1,
    lateOk: false,
    lastGroup: [],
    lastContentLine: 1,
  };
}

// -- driver -------------------------------------------------------------------------
function run(lx: Lexer, source: string): Statement[] {
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    lx.lateOk = false;
    let rest: string | null = lines[i]!;
    let atLineStart = true;
    while (rest !== null) {
      rest = segment(lx, rest, lineNo, atLineStart);
      atLineStart = false;
    }
    endOfLine(lx);
  }
  finish(lx, lx.lastContentLine);
  return lx.out;
}

/** Consume part of a physical line; return the unconsumed remainder or null. */
function segment(lx: Lexer, seg: string, lineNo: number, atLineStart: boolean): string | null {
  if (lx.opaque) {
    // `if seg.strip():` without building the stripped text: isPySpace returns at the first unit that is
    // not whitespace, so a block's segment costs its leading blanks only, never the rest of the line
    // (pyStrip(seg) rescanned the line's trailing blanks once per EXEC SQL block on it).
    if (seg !== "" && !isPySpace(seg)) lx.lastContentLine = lineNo;
    const match = ENDEXEC_RE.exec(seg);
    if (match === null) {
      lx.opaqueRaw.push(seg);
      return null;
    }
    const end = match.index + match[0].length;
    lx.opaqueRaw.push(seg.slice(0, end));
    emitOpaque(lx, lineNo);
    return seg.slice(end);
  }
  if (atLineStart && seg.startsWith("*") && (lx.state === CODE || (lx.state === TMPL && lx.tmplStack[lx.tmplStack.length - 1] === EXPR))) {
    // A full-line comment is part of the source slice of a statement it interrupts.
    // Also inside an embedded expression of a template: it opens and closes nothing and the
    // expression goes on with the next line.
    emitRaw(lx, seg);
    handleComment(lx, seg, false);
    return null;
  }
  return scan(lx, seg, lineNo);
}

function endOfLine(lx: Lexer): void {
  if (lx.opaque) {
    lx.opaqueRaw.push("\n");
    return;
  }
  if (lx.state === TMPL && lx.tmplStack[lx.tmplStack.length - 1] === EXPR) {
    // The one exception: a line break is allowed inside an embedded expression of a string
    // template. The template stays one token, the break becomes a space.
    // Trim only the tail (whole pieces, then the last one): the same string as joining and right-stripping
    // everything, without touching the rest per line (a long open expression costs linear time).
    const pieces = lx.curToken;
    while (pieces.length > 0 && pyRstrip(pieces[pieces.length - 1]!) === "") pieces.pop();
    if (pieces.length > 0) pieces[pieces.length - 1] = pyRstrip(pieces[pieces.length - 1]!);
    pieces.push(" ");
    lx.tmplCont = true;
    emitRaw(lx, "\n");
    return;
  }
  if (lx.state !== CODE) {
    // ABAP literals never span lines: force-close instead of losing sync.
    lx.state = CODE;
    lx.tmplStack = [];
    lx.tmplCont = false;
  }
  flushToken(lx);
  emitRaw(lx, "\n");
}

function finish(lx: Lexer, lineNo: number): void {
  flushToken(lx);
  if (lx.opaque) {
    emitOpaque(lx, lineNo);
    return;
  }
  if (lx.tokens.length > 0 || lx.chainActive) {
    finalizeStatement(lx, lineNo);
    if (lx.opaque) {
      // `EXEC SQL.` without a closing `ENDEXEC.`
      emitOpaque(lx, lineNo);
    }
  }
}

// -- character scanner --------------------------------------------------------------
// Python indexes a str by code point. The scanner walks the line by UTF-16 offset and reads one code
// point at a time: a surrogate pair is one code point of two units, any other unit (a lone surrogate
// included) one code point of one unit, which is how Array.from splits a string. So `char` is the
// reference's `seg[index]`, every decision is taken per code point as there, and the remainder handed
// back is a slice of the line, never a copy rebuilt from an array of characters.

/** Offset of the code point after the one that starts at offset `at` (`at < text.length`). */
function nextOffset(text: string, at: number): number {
  return at + (text.codePointAt(at)! > 0xffff ? 2 : 1);
}

function scan(lx: Lexer, line: string, lineNo: number): string | null {
  let index = 0; // offset of the current code point
  const size = line.length;
  while (index < size) {
    const next = nextOffset(line, index); // offset of the following code point
    const char = next === index + 1 ? line[index]! : line.slice(index, next);
    if (!isPySpace(char)) lx.lastContentLine = lineNo;

    const quote = LITERAL_CLOSERS.get(lx.state);
    if (quote !== undefined) {
      if (char === quote) {
        if (next < size && line[next] === quote) {
          consume(lx, line.slice(index, next + 1)); // doubled quote = escape (the quote is one unit)
          index = next + 1;
          continue;
        }
        consume(lx, char);
        lx.state = CODE;
        flushToken(lx);
        index = next;
        continue;
      }
      consume(lx, char);
      index = next;
      continue;
    }

    if (lx.state === TMPL) {
      if (lx.tmplCont) {
        if (isPySpace(char)) {
          emitRaw(lx, char); // indentation of a continuation line
          index = next;
          continue;
        }
        lx.tmplCont = false;
      }
      if (lx.tmplStack[lx.tmplStack.length - 1] === TEXT) {
        if (char === "\\" && next < size) {
          const end = nextOffset(line, next);
          consume(lx, line.slice(index, end)); // \| \{ \} escapes: the backslash and the next code point
          index = end;
          continue;
        }
        if (char === "{") {
          lx.tmplStack.push(EXPR);
        } else if (char === "|") {
          lx.tmplStack.pop();
          consume(lx, char);
          if (lx.tmplStack.length === 0) {
            lx.state = CODE;
            flushToken(lx);
          }
          index = next;
          continue;
        }
        consume(lx, char);
        index = next;
        continue;
      }
      // inside an embedded expression: ABAP code. A `"` comment opens and closes nothing; quoted
      // literals shield `|`, `{` and `}`; `|` opens a nested template.
      if (char === '"') {
        const comment = line.slice(index);
        emitRaw(lx, comment);
        handleComment(lx, comment, true);
        return null;
      }
      if (char === "." && (next >= size || isPySpace(codePointAtOffset(line, next)))) {
        // Resync point: valid ABAP has no such period inside an expression, so the template was
        // never closed. Force-close it and let the CODE branch end the statement here (as an
        // unterminated template is cut at the line end).
        lx.state = CODE;
        lx.tmplStack = [];
        lx.tmplCont = false;
        flushToken(lx);
        continue;
      }
      if (char === "'" || char === "`") {
        const end = quotedEnd(line, index);
        consume(lx, line.slice(index, end));
        index = end;
        continue;
      }
      if (char === "|") {
        lx.tmplStack.push(TEXT);
      } else if (char === "}") {
        lx.tmplStack.pop();
      }
      consume(lx, char);
      index = next;
      continue;
    }

    // --- CODE ---------------------------------------------------------------------
    if (char === '"') {
      flushToken(lx);
      const comment = line.slice(index);
      emitRaw(lx, comment);
      handleComment(lx, comment, true);
      return null;
    }

    const opened = LITERAL_OPENERS.get(char);
    if (opened !== undefined) {
      flushToken(lx);
      markStart(lx, lineNo);
      consume(lx, char);
      lx.state = opened;
      if (lx.state === TMPL) lx.tmplStack = [TEXT];
      index = next;
      continue;
    }

    if (isPySpace(char)) {
      flushToken(lx);
      emitRaw(lx, char);
      index = next;
      continue;
    }

    if (char === "(" || char === ")") {
      flushToken(lx);
      markStart(lx, lineNo);
      emitRaw(lx, char);
      lx.tokens.push(char);
      lx.parenDepth = Math.max(0, lx.parenDepth + (char === "(" ? 1 : -1));
      index = next;
      continue;
    }

    if (char === ",") {
      flushToken(lx);
      markStart(lx, lineNo);
      emitRaw(lx, char);
      if (lx.chainActive && lx.parenDepth === 0) {
        finalizeElement(lx, lineNo);
      } else {
        lx.tokens.push(char);
      }
      index = next;
      continue;
    }

    if (char === ".") {
      flushToken(lx);
      emitRaw(lx, char);
      finalizeStatement(lx, lineNo);
      if (lx.opaque) return line.slice(next);
      index = next;
      continue;
    }

    if (char === ":" && lx.parenDepth === 0 && !lx.chainActive) {
      flushToken(lx);
      markStart(lx, lineNo);
      emitRaw(lx, char);
      startChain(lx);
      index = next;
      continue;
    }

    markStart(lx, lineNo);
    consume(lx, char);
    index = next;
  }
  return null;
}

/** The code point that starts at offset `at` of `text` (`at < text.length`), as a string. */
function codePointAtOffset(text: string, at: number): string {
  return text.slice(at, nextOffset(text, at));
}

/** Offset after the `'...'` / `` `...` `` literal that opens at `start` (the end of `line` if it is open). */
function quotedEnd(line: string, start: number): number {
  const quote = line[start]!;
  let index = start + 1;
  while (index < line.length) {
    if (line[index] === quote) {
      if (index + 1 < line.length && line[index + 1] === quote) {
        index += 2; // doubled quote = escape
        continue;
      }
      return index + 1;
    }
    index += 1;
  }
  return line.length;
}

// -- buffers ------------------------------------------------------------------------
function consume(lx: Lexer, text: string): void {
  lx.curToken.push(text);
  emitRaw(lx, text);
}

function emitRaw(lx: Lexer, text: string): void {
  if (lx.lineStart !== null) lx.rawParts.push(text);
}

function markStart(lx: Lexer, lineNo: number): void {
  if (lx.lineStart === null) lx.lineStart = lineNo;
  lx.lateOk = false;
}

function flushToken(lx: Lexer): void {
  if (lx.curToken.length === 0) return;
  const token = lx.curToken.join("");
  lx.curToken = [];
  if (token.startsWith("##")) {
    const pragmaId = pyUpper(pyStrip(token.slice(2).split("[", 1)[0]!));
    if (pragmaId) lx.pragmas.push(pragmaId);
    return;
  }
  lx.tokens.push(token);
}

/**
 * Strip a comment and attach its `#EC` ID where SLIN would scope it.
 *
 * Exactly two positions yield a suppression, and neither of them attaches forward:
 * (a) a `"` comment met while a statement is still being read: it annotates that in-progress
 *     statement;
 * (b) a `"#EC ...` trailing the terminating `.` (or a chain element's `,`) on the same line: it
 *     attaches backwards, and for a chain to all of its elements.
 *
 * A comment on a line where no statement is in progress annotates nothing: a forward attachment
 * would let a comment merely mentioning `#EC` land on the next statement as a newly added
 * suppression, and DR-SUP-001 reports those at FAIL. The comment text still travels forward onto
 * the next statement; it is purely informational (`Statement.comments`) and reaches no detector.
 */
function handleComment(lx: Lexer, rawText: string, allowPseudo: boolean): void {
  const body = pyStrip(rawText.slice(1)); // rawText starts with the one-unit `"` or `*`
  const match = allowPseudo ? PSEUDO_RE.exec(body) : null;
  const pseudoId = match ? pyUpper(match[1]!) : null;

  if (lx.lineStart === null) {
    // no statement in progress
    if (lx.lateOk && lx.chainActive) {
      // trails a chain element's comma: same SLIN statement as the whole chain
      if (pseudoId) lx.chainOrphanPseudo.push(pseudoId);
    } else if (lx.lateOk && lx.lastGroup.length > 0) {
      attachBackwards(lx, body, rawText, pseudoId);
      return;
    }
    if (body) lx.comments.push(body);
    return;
  }

  if (body) lx.comments.push(body);
  if (pseudoId) lx.pseudo.push(pseudoId);
}

/**
 * Re-attach a trailing comment to the just-finalized statement(s).
 *
 * The pseudo-comment ID goes to every element of the group, because a chain is one SLIN
 * statement; the comment text and the raw source slice stay on the element the comment
 * lexically trails. The statements are replaced by new objects, as `dataclasses.replace` does.
 */
function attachBackwards(lx: Lexer, body: string, rawText: string, pseudoId: string | null): void {
  for (const position of lx.lastGroup) {
    const stmt = lx.out[position]!;
    const isLast = position === lx.lastGroup[lx.lastGroup.length - 1];
    lx.out[position] = {
      ...stmt,
      raw: isLast ? pyStrip(`${stmt.raw} ${pyStrip(rawText)}`) : stmt.raw,
      comments: [...stmt.comments, ...(body && isLast ? [body] : [])],
      pseudo_comments: dedup([...stmt.pseudo_comments, ...(pseudoId ? [pseudoId] : [])]),
    };
  }
}

// -- statement assembly -------------------------------------------------------------
function makeStatement(
  raw: string,
  rawTokens: readonly string[],
  pragmas: readonly string[],
  comments: readonly string[],
  pseudo: readonly string[],
  lineStart: number,
  lineEnd: number,
  chainHead: string | null = null,
): Statement {
  const tokens = normalizeTokens(rawTokens);
  return {
    raw,
    tokens,
    normalized: tokens.join(" "),
    keyword: tokens.length > 0 ? tokens[0]! : "",
    line_start: lineStart,
    line_end: lineEnd,
    pragmas: dedup(pragmas),
    pseudo_comments: dedup(pseudo),
    chain_head: chainHead,
    comments: [...comments],
    opaque: false,
  };
}

function finalizeStatement(lx: Lexer, lineNo: number): void {
  flushToken(lx);
  if (lx.chainActive) {
    finalizeElement(lx, lineNo);
    emitChain(lx);
    resetStatement(lx);
    lx.lateOk = true;
    return;
  }
  if (lx.tokens.length === 0) {
    // A bare `.`: keep pending pragmas/comments for the next real statement.
    lx.rawParts = [];
    lx.lineStart = null;
    return;
  }
  const raw = pyStrip(lx.rawParts.join(""));
  const start = lx.lineStart !== null ? lx.lineStart : lineNo;
  const head = lx.tokens.slice(0, 2).map((t) => pyUpper(t));
  if (head.length === 2 && head[0] === "EXEC" && head[1] === "SQL") {
    lx.opaque = true;
    lx.opaqueRaw = [raw];
    lx.opaqueLineStart = start;
    resetStatement(lx);
    return;
  }
  lx.out.push(makeStatement(raw, lx.tokens, lx.pragmas, lx.comments, lx.pseudo, start, lineNo));
  lx.lastGroup = [lx.out.length - 1];
  resetStatement(lx);
  lx.lateOk = true;
}

function emitOpaque(lx: Lexer, lineNo: number): void {
  lx.out.push({
    raw: pyStrip(lx.opaqueRaw.join("")),
    tokens: [...OPAQUE_TOKENS],
    normalized: OPAQUE_NORMALIZED,
    keyword: OPAQUE_TOKENS[0],
    line_start: lx.opaqueLineStart,
    line_end: lineNo,
    pragmas: [],
    pseudo_comments: [],
    chain_head: null,
    comments: [],
    opaque: true,
  });
  lx.lastGroup = [lx.out.length - 1];
  lx.opaque = false;
  lx.opaqueRaw = [];
  lx.lateOk = true;
}

// -- colon chains -------------------------------------------------------------------
function startChain(lx: Lexer): void {
  lx.chainActive = true;
  lx.chainHeadTokens = [...lx.tokens];
  lx.chainHeadRaw = pyStrip(lx.rawParts.join(""));
  lx.chainHeadLine = lx.lineStart;
  lx.tokens = [];
  lx.rawParts = [];
  lx.lineStart = null;
}

function finalizeElement(lx: Lexer, lineNo: number): void {
  flushToken(lx);
  if (lx.tokens.length === 0) {
    // Empty element (e.g. a dangling comma): keep its pragmas for the union.
    for (const pragma of lx.pragmas) lx.chainOrphanPragmas.push(pragma); // no spread into a call: one argument per element
    resetElement(lx);
    return;
  }
  let start: number;
  if (lx.chainElements.length === 0) {
    start = lx.chainHeadLine !== null ? lx.chainHeadLine : lineNo;
  } else {
    start = lx.lineStart !== null ? lx.lineStart : lineNo;
  }
  // "".join(raw_parts).strip().rstrip(",").strip()
  const body = pyStrip(rstripCommas(pyStrip(lx.rawParts.join(""))));
  lx.chainElements.push({
    raw: pyStrip(lx.chainHeadRaw + " " + body),
    tokens: [...lx.chainHeadTokens, ...lx.tokens],
    pragmas: [...lx.pragmas],
    comments: [...lx.comments],
    pseudo: [...lx.pseudo],
    lineStart: start,
    lineEnd: lineNo,
  });
  resetElement(lx);
  // a `"#EC ...` trailing this element's comma still belongs to the chain statement
  lx.lateOk = true;
}

/**
 * str.rstrip(","): the text without its trailing commas, by one backward scan and one slice. A comma
 * is one UTF-16 unit and never half of a surrogate pair, so the scan by unit is the scan by code point.
 * (A regular expression such as /,+$/ would retry from every comma of a run that is not at the end:
 * quadratic in the run.)
 */
function rstripCommas(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 0x2c) end--;
  return end === text.length ? text : text.slice(0, end);
}

function emitChain(lx: Lexer): void {
  // A chain is one SLIN statement: its pragmas and pseudo-comment IDs apply to every expanded
  // element, wherever inside the chain they were written.
  const pragmas = [...lx.chainOrphanPragmas];
  const pseudo = [...lx.chainOrphanPseudo];
  for (const element of lx.chainElements) {
    for (const pragma of element.pragmas) pragmas.push(pragma); // loops, not spreads into a call
    for (const id of element.pseudo) pseudo.push(id);
  }
  const sharedPragmas = dedup(pragmas);
  const sharedPseudo = dedup(pseudo);
  const head = normalizeTokens(lx.chainHeadTokens).join(" ");
  const first = lx.out.length;
  for (const element of lx.chainElements) {
    lx.out.push(
      makeStatement(
        element.raw,
        element.tokens,
        sharedPragmas,
        element.comments,
        sharedPseudo,
        element.lineStart,
        element.lineEnd,
        head,
      ),
    );
  }
  lx.lastGroup = [];
  for (let position = first; position < lx.out.length; position++) lx.lastGroup.push(position);
}

// -- resets -------------------------------------------------------------------------
function resetElement(lx: Lexer): void {
  lx.tokens = [];
  lx.curToken = [];
  lx.rawParts = [];
  lx.pragmas = [];
  lx.comments = [];
  lx.pseudo = [];
  lx.lineStart = null;
}

function resetStatement(lx: Lexer): void {
  resetElement(lx);
  lx.parenDepth = 0;
  lx.chainActive = false;
  lx.chainHeadTokens = [];
  lx.chainHeadRaw = "";
  lx.chainHeadLine = null;
  lx.chainElements = [];
  lx.chainOrphanPragmas = [];
  lx.chainOrphanPseudo = [];
}

/** Split an ABAP source into normalized statements. */
export function lex(source: string): Statement[] {
  return run(newLexer(), source);
}

/**
 * True when the `INTO`/`APPENDING` clause targets a table, i.e. a set-at-once read.
 *
 * Covers `INTO TABLE`, `APPENDING TABLE` and the `... CORRESPONDING FIELDS OF TABLE` spellings
 * alike, by walking the clause filler instead of testing a single bigram.
 * `INTO CORRESPONDING FIELDS OF ls` (a work area) is correctly NOT a table read.
 */
function readsIntoTable(tokens: readonly string[]): boolean {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token !== "INTO" && token !== "APPENDING") continue;
    let position = index + 1;
    while (position < tokens.length && INTO_TARGET_NOISE.has(tokens[position]!)) {
      if (tokens[position] === "TABLE") return true;
      position += 1;
    }
  }
  return false;
}

/**
 * A `SELECT` that *could* open a `SELECT ... ENDSELECT` loop (spec 5c).
 *
 * `PACKAGE SIZE` overrides every exclusion: a packaged read is a loop even though it carries an
 * `INTO TABLE` clause, and a `COMMIT WORK` inside one is exactly what DR-TXN-001a exists to find.
 * Widening the candidate set is safe: a span is still only recorded when a real `ENDSELECT`
 * closes the candidate.
 */
function isSelectLoopCandidate(stmt: Statement): boolean {
  const tokens = stmt.tokens;
  if (hasBigram(tokens, "PACKAGE", "SIZE")) return true;
  if (tokens.includes("SINGLE")) return false;
  if (readsIntoTable(tokens)) return false;
  // An aggregate-only field list (`SELECT COUNT( * ) ...`) never opens a loop.
  return !(tokens.length >= 3 && AGGREGATES.has(tokens[1]!) && tokens[2] === "(");
}

/** Pop the nearest open block of `kind`, discarding never-closed entries above it. */
function popKind(stack: [string, number][], kind: string): number | null {
  for (let position = stack.length - 1; position >= 0; position--) {
    const [openKind, openIndex] = stack[position]!;
    if (openKind === kind) {
      stack.length = position; // del stack[position:]
      return openIndex;
    }
  }
  return null;
}

/** Confirmed block spans; `SELECT` candidates without an `ENDSELECT` produce none. */
export function findBlocks(statements: readonly Statement[]): BlockSpan[] {
  const stack: [string, number][] = [];
  const spans: BlockSpan[] = [];
  for (let index = 0; index < statements.length; index++) {
    const stmt = statements[index]!;
    if (stmt.opaque) continue;
    const keyword = stmt.keyword;
    const closes = BLOCK_CLOSERS.get(keyword);
    if (BLOCK_OPENERS.has(keyword)) {
      stack.push([keyword, index]);
    } else if (keyword === "SELECT") {
      if (isSelectLoopCandidate(stmt)) stack.push(["SELECT", index]);
    } else if (closes !== undefined) {
      const openIndex = popKind(stack, closes);
      if (openIndex !== null) spans.push({ kind: closes, open_index: openIndex, close_index: index });
    } else if (keyword === "ENDSELECT") {
      const openIndex = popKind(stack, "SELECT");
      if (openIndex !== null) spans.push({ kind: "SELECT_LOOP", open_index: openIndex, close_index: index });
    }
  }
  spans.sort((a, b) => a.open_index - b.open_index || a.close_index - b.close_index);
  return spans;
}
