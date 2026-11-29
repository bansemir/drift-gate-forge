// WHERE-clause decomposition and DB-statement matching keys (app/lang/where_clause.py, spec 5a/5b).
//
// `conjuncts` yields the top-level AND conjuncts of a WHERE clause plus a `has_or` flag; DR-DB-002
// only ever reasons about the narrow conjunct form, so an OR at paren depth 0 marks the clause as
// too complex to judge.
//
// `dbKey` yields the (kind, tables, target) triple that pairs a DB statement across the old and
// the new source even when the statement was rewritten into strict-mode syntax. The table
// extraction deliberately stops at the next clause keyword and skips join syntax: a naive
// "everything after FROM" would drag the whole tail of the statement into the key and break every
// DB match.
//
// The DML keywords are shared between Open SQL and internal-table operations, so a keyword alone
// proves nothing: `MODIFY SCREEN.`, `DELETE ADJACENT DUPLICATES FROM lt.` and
// `INSERT ls INTO TABLE lt.` are not database statements at all. `dbKey` therefore tests the
// syntactic form of the statement and returns `null` whenever the form is not recognisably Open
// SQL. `null` is the safe direction: it degrades the statement to a positional/unmatched pair,
// which can produce at most REVIEW, never FAIL.
//
// Offline limitation (no system connectivity, hence no DDIC): a genuine database table and an
// internal table cannot be told apart by name. `MODIFY lt_data FROM ls.` has the same shape as
// `MODIFY dbtab FROM ls.` and is keyed as a DB statement. The reference accepts this residue as
// irreducible; it is harmless for the Phase-1 FAIL rules (DR-DB-001 is SELECT-only, DR-DB-002 needs
// a WHERE clause) and is kept as it is. Detectors must carry their own evidence and never treat a
// `dbKey` hit as proof that the table exists in the database.

import type { Statement } from "../models/lexcore";
import { hasBigram, INTO_TARGET_NOISE } from "./lexer";

const DB_KINDS: ReadonlySet<string> = new Set(["SELECT", "UPDATE", "DELETE", "INSERT", "MODIFY", "OPEN"]);

/** Tokens that follow a DML keyword in a statement that is NOT Open SQL. */
const NON_TABLE_HEADS: ReadonlySet<string> = new Set([
  "SCREEN", "LINE", "TABLE", "ADJACENT", "DUPLICATES", "SET", "FROM", "INTO",
  "REPORT", "DATASET", "TEXTPOOL", "CURSOR", "PARAMETER", "DYNPRO",
]);

/** Clause keywords that end the WHERE condition. */
const WHERE_STOP: ReadonlySet<string> = new Set(["ORDER", "GROUP", "INTO", "UP", "%_HINTS"]);

/** Clause keywords that end the FROM table list. */
const FROM_STOP: ReadonlySet<string> = new Set([
  "INTO", "WHERE", "UP", "ORDER", "GROUP", "HAVING", "FOR",
  "APPENDING", "CLIENT", "%_HINTS",
]);

const JOIN_NOISE: ReadonlySet<string> = new Set(["INNER", "LEFT", "RIGHT", "OUTER", "CROSS"]);
const INTO_NOISE: ReadonlySet<string> = INTO_TARGET_NOISE; // shared with lexer.findBlocks
const INLINE_DECL: ReadonlySet<string> = new Set(["DATA", "FINAL"]);
const PARENS: ReadonlySet<string> = new Set(["(", ")"]);

/** Top-level AND conjuncts of the statement's WHERE clause, plus a top-level-OR flag. */
export function conjuncts(stmt: Statement): [string[], boolean] {
  const tokens = stmt.tokens;
  if (stmt.opaque || !tokens.includes("WHERE")) {
    return [[], false];
  }
  const start = tokens.indexOf("WHERE") + 1;
  let end = start;
  while (end < tokens.length && !WHERE_STOP.has(tokens[end]!)) {
    end += 1;
  }

  let depth = 0;
  let hasOr = false;
  // `BETWEEN lv1 AND lv2` is ONE relational expression: its AND joins the bounds and is not a
  // conjunction. Splitting on it would report "2 conditions" where one range changed. Exactly one
  // AND binds to each BETWEEN, so a pending flag suffices.
  let betweenOpen = false;
  const groups: string[][] = [[]];
  for (const token of tokens.slice(start, end)) {
    if (token === "(") {
      depth += 1;
    } else if (token === ")") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0) {
      if (token === "BETWEEN") {
        betweenOpen = true;
      } else if (token === "AND") {
        if (betweenOpen) {
          betweenOpen = false; // this AND belongs to the BETWEEN
        } else {
          groups.push([]);
          continue;
        }
      } else if (token === "OR") {
        hasOr = true;
      }
    }
    groups[groups.length - 1]!.push(token); // groups is never empty
  }
  return [groups.filter((group) => group.length > 0).map((group) => group.join(" ")), hasOr];
}

/** (kind, FROM tables, INTO target) of an Open-SQL statement, or null if it is not one. */
export function dbKey(stmt: Statement): [string, Set<string>, string] | null {
  const tokens = stmt.tokens;
  if (stmt.opaque || tokens.length === 0 || !DB_KINDS.has(tokens[0]!)) {
    return null;
  }
  const kind = tokens[0]!;
  const tables = openSqlTables(kind, tokens);
  if (tables === null) {
    return null;
  }
  return [kind, new Set(tables), target(tokens)];
}

/**
 * `sure_db_key`: `dbKey`, but null for the forms whose head may just as well be an internal table.
 *
 * `dbKey` keys `MODIFY name FROM wa`, `DELETE name FROM x` and `INSERT LINES OF itab FROM n ...`
 * (the header's "Offline limitation"). For the pair rules that is harmless: they need a WHERE
 * clause or an ORDER BY. A rule that reports a statement merely for being gone or for existing
 * (DR-DB-005, DR-OBJ-002) would call the commonest modernisation of legacy code - `LOOP ... MODIFY
 * itab FROM wa` replaced by a field symbol - a removed database statement. Those forms are left
 * out here. The price: a single-row `MODIFY dbtab FROM wa` or `DELETE dbtab FROM wa` is not covered.
 */
export function sureDbKey(stmt: Statement): [string, Set<string>, string] | null {
  const key = dbKey(stmt);
  if (key === null) {
    return null;
  }
  const kind = key[0];
  const tokens = stmt.tokens;
  if (kind === "MODIFY" && !hasBigram(tokens, "FROM", "TABLE")) {
    return null;
  }
  if (kind === "DELETE" && tokens[1] !== "FROM" && !hasBigram(tokens, "FROM", "TABLE")) {
    return null;
  }
  if (kind === "INSERT" && tokens[1] === "LINES") {
    return null;
  }
  return key; // SELECT, UPDATE, OPEN CURSOR are Open SQL only
}

function isTableName(token: string): boolean {
  return (
    !FROM_STOP.has(token) &&
    !PARENS.has(token) &&
    token !== "TABLE" &&
    !(token.startsWith("'") || token.startsWith("`") || token.startsWith("|"))
  );
}

/** A token that can name a database table in a DML statement's head position. */
function isDbTableName(token: string): boolean {
  return isTableName(token) && !NON_TABLE_HEADS.has(token);
}

/**
 * Tables of an Open-SQL statement, or null when the statement is not Open SQL.
 *
 * Each DML keyword is matched against the shapes that are genuinely database statements;
 * everything else (internal-table operations, `MODIFY SCREEN`, `OPEN DATASET`, ...) degrades to
 * null rather than keying on an ABAP keyword.
 */
function openSqlTables(kind: string, tokens: readonly string[]): Set<string> | null {
  if (kind === "SELECT") {
    // always Open SQL
    if (!tokens.includes("FROM")) {
      return new Set();
    }
    return tablesAfterFrom(tokens, tokens.indexOf("FROM") + 1);
  }

  if (kind === "OPEN") {
    // OPEN CURSOR, not OPEN DATASET
    if (tokens.length < 2 || tokens[1] !== "CURSOR" || !tokens.includes("FROM")) {
      return null;
    }
    return tablesAfterFrom(tokens, tokens.indexOf("FROM") + 1);
  }

  if (tokens.length < 2) {
    return null;
  }
  const head = tokens[1]!; // length >= 2: Python's tokens[1] cannot raise here

  if (kind === "DELETE") {
    // `DELETE FROM <tab> ...` or `DELETE <tab> FROM ...` with any continuation, so that the
    // single-row form `DELETE dbtab FROM @wa.` keys as DB alongside `DELETE dbtab FROM TABLE @lt.`.
    // Excluded: `DELETE ADJACENT DUPLICATES FROM <itab> ...` (head token), and
    // `DELETE <itab> WHERE ...`, which has no FROM at all. This does admit the internal-table
    // index form `DELETE itab FROM n1 TO n2.`, which is harmless: it carries no WHERE, so
    // `conjuncts` is empty and DR-DB-002 cannot fire on it.
    if (head === "FROM") {
      return tablesAfterFrom(tokens, 2);
    }
    if (isDbTableName(head) && tokens.includes("FROM")) {
      return new Set([head]);
    }
    return null;
  }

  if (kind === "INSERT") {
    // `INSERT INTO <tab> ...` or `INSERT <tab> FROM ...`; not `INSERT <wa> INTO TABLE <itab>`.
    if (head === "INTO" && tokens.length > 2 && isDbTableName(tokens[2]!)) {
      return new Set([tokens[2]!]);
    }
    if (isDbTableName(head) && tokens.includes("FROM")) {
      return new Set([head]);
    }
    return null;
  }

  if (kind === "MODIFY") {
    // Only with a FROM clause - this rules out `MODIFY SCREEN.` and `MODIFY LINE ...`, and
    // `MODIFY TABLE <itab> ...` is excluded by the head-token test.
    if (isDbTableName(head) && tokens.includes("FROM")) {
      return new Set([head]);
    }
    return null;
  }

  // UPDATE: internal tables have no UPDATE, so `UPDATE <tab> ...` is always Open SQL.
  if (head === "FROM") {
    return tablesAfterFrom(tokens, 2);
  }
  return isDbTableName(head) ? new Set([head]) : null;
}

function tablesAfterFrom(tokens: readonly string[], start: number): Set<string> {
  let index = start;
  const tables = new Set<string>();
  let expectTable = true;
  while (index < tokens.length) {
    const token = tokens[index]!; // index < tokens.length
    if (FROM_STOP.has(token)) {
      break;
    }
    if (PARENS.has(token) || JOIN_NOISE.has(token)) {
      index += 1;
      continue;
    }
    if (token === "JOIN") {
      expectTable = true;
      index += 1;
      continue;
    }
    if (token === "ON") {
      expectTable = false; // skip the join condition until the next JOIN
      index += 1;
      continue;
    }
    if (token === "AS") {
      index += 2; // skip the alias
      continue;
    }
    if (expectTable) {
      if (isTableName(token)) {
        tables.add(token);
      }
      expectTable = false; // a bare alias may follow the table name
    }
    index += 1;
  }
  return tables;
}

function target(tokens: readonly string[]): string {
  let index = -1;
  for (let position = 0; position < tokens.length; position++) {
    const token = tokens[position]!;
    if (token === "INTO" || token === "APPENDING") {
      index = position + 1;
      break;
    }
  }
  if (index < 0) {
    return "";
  }
  while (index < tokens.length && INTO_NOISE.has(tokens[index]!)) {
    index += 1;
  }
  if (index >= tokens.length) {
    return "";
  }
  const token = tokens[index]!; // index < tokens.length
  if (INLINE_DECL.has(token) && index + 1 < tokens.length && tokens[index + 1] === "(") {
    // inline declaration `@DATA(lt)` - the `@` is already stripped by the normalizer
    return index + 2 < tokens.length ? tokens[index + 2]! : "";
  }
  if (PARENS.has(token)) {
    // `INTO (lv1, lv2)` - a target list. Only the first name is used as the key. Deliberate in the
    // reference: it is deterministic and symmetric across old and new, and the remaining names add
    // nothing that distinguishes two reads of the same table.
    index += 1;
    return index < tokens.length ? tokens[index]! : "";
  }
  return token;
}
