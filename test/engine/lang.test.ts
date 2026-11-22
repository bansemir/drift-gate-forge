import { describe, expect, test } from "vitest";
import { splitContainers } from "../../src/engine/lang/containers";
import { lex } from "../../src/engine/lang/lexer";
import { conjuncts, dbKey } from "../../src/engine/lang/whereClause";
import type { Statement } from "../../src/engine/models/lexcore";
import { replay } from "./helpers/golden";

describe("split_containers", () => replay("split_containers", splitContainers));
describe("conjuncts", () => replay("conjuncts", conjuncts));
describe("db_key", () => replay("db_key", dbKey));

// Hazard inputs the corpus does not cover (the replay passes with the naive JavaScript versions).
// Every expected value was printed by the reference interpreter (CPython 3.12) running
// app/lang/containers.py and app/lang/where_clause.py on the same statements. To re-derive one, run
// from /Library/Vibes/toolkit/abap-drift-auditor: .venv/bin/python -I -B -c '...' that builds a
// Statement from the token list below and prints split_containers / conjuncts / db_key of it.
const ch = String.fromCodePoint;

function stmt(tokens: string[]): Statement {
  return {
    raw: tokens.join(" "),
    tokens: [...tokens],
    normalized: tokens.join(" "),
    keyword: tokens[0] ?? "",
    line_start: 1,
    line_end: 1,
    pragmas: [],
    pseudo_comments: [],
    chain_head: null,
    comments: [],
    opaque: false,
  };
}

const nameOf = (token: string) => splitContainers([stmt(["METHOD", token])]).map((c) => [c.kind, c.name]);

describe("container names follow str.rsplit / str.strip / str.upper", () => {
  test("only the part after the last tilde is kept, and U+019B stays unchanged under upper()", () => {
    // JavaScript's toUpperCase() maps U+019B on Node 26 (Unicode 17); CPython 3.12 does not.
    expect(nameOf(`if_x~a~${ch(0x19b)}b.`)).toEqual([["METHOD", `${ch(0x19b)}B.`]]);
    expect(nameOf(`\`if~${ch(0x19b)}x\``)).toEqual([["METHOD", `${ch(0x19b)}X`]]);
    expect(nameOf(`${ch(0x10d70)}~${ch(0x10d70)}y`)).toEqual([["METHOD", `${ch(0x10d70)}Y`]]);
  });

  test("a trailing tilde and a name made of quote characters give the empty name", () => {
    expect(nameOf("a~")).toEqual([["METHOD", ""]]);
    expect(nameOf("'`'")).toEqual([["METHOD", ""]]);
  });
});

test("keywords that are JavaScript prototype keys neither open nor close a container", () => {
  const kws = ["CONSTRUCTOR", "__PROTO__", "METHOD", "TOSTRING", "HASOWNPROPERTY", "ENDMETHOD"];
  const parts = splitContainers(kws.map((k) => stmt(k === "METHOD" ? [k, "m"] : [k, "x"])));
  expect(parts.map((c) => [c.kind, c.name, c.statements.length])).toEqual([
    ["TOPLEVEL", "", 2],
    ["METHOD", "M", 4],
  ]);
});

test("conjuncts and db_key accept prototype-key tokens as ordinary tokens", () => {
  const where = ["SELECT", "*", "FROM", "t", "WHERE", "CONSTRUCTOR", "=", "1", "AND", "__PROTO__", "=", "2"];
  expect(conjuncts(stmt(where))).toEqual([["CONSTRUCTOR = 1", "__PROTO__ = 2"], false]);
  const key = (tokens: string[]) => {
    const r = dbKey(stmt(tokens));
    return r === null ? null : [r[0], [...r[1]].sort(), r[2]];
  };
  expect(key(["SELECT", "*", "FROM", "CONSTRUCTOR", "INTO", "TOSTRING"])).toEqual(["SELECT", ["CONSTRUCTOR"], "TOSTRING"]);
  expect(key(["MODIFY", "CONSTRUCTOR", "FROM", "x"])).toEqual(["MODIFY", ["CONSTRUCTOR"], ""]);
  expect(key(["DELETE", "__PROTO__", "FROM", "x"])).toEqual(["DELETE", ["__PROTO__"], ""]);
  expect(key(["INSERT", "INTO", "HASOWNPROPERTY", "x"])).toEqual(["INSERT", ["HASOWNPROPERTY"], "HASOWNPROPERTY"]);
  expect(key(["UPDATE", "TOSTRING", "SET", "a"])).toEqual(["UPDATE", ["TOSTRING"], ""]);
  expect(key(["SELECT", "*", "FROM", "t", "INTO", "CORRESPONDING", "FIELDS", "OF", "CONSTRUCTOR"])).toEqual([
    "SELECT",
    ["t"],
    "CONSTRUCTOR",
  ]);
});

// Spread-into-call regression (final review of the branch): `result.push(...named)` threw
// `RangeError: Maximum call stack size exceeded` above roughly 120,000 containers. The reference
// (app/lang/containers.py) gives n FORM containers named A for n times `FORM a. ENDFORM.`, each with
// its two statements and no blocks, and no TOPLEVEL container (printed for n = 3 and n = 1,000 by
// tools/differential/fixwave/spread_ref.py; the 200,000-container result was compared once in scratch).
test("splitContainers on 200,000 FORMs", () => {
  const N = 200_000;
  const st = lex("FORM a. ENDFORM.\n".repeat(N));
  expect(st).toHaveLength(2 * N);
  const parts = splitContainers(st);
  expect(parts).toHaveLength(N);
  for (let i = 0; i < N; i++) {
    const c = parts[i]!;
    if (c.kind !== "FORM" || c.name !== "A" || c.statements.length !== 2 || c.blocks.length !== 0) {
      throw new Error(`container ${i}: ${c.kind} ${c.name} ${c.statements.length} ${c.blocks.length}`);
    }
    if (c.statements[0] !== st[2 * i] || c.statements[1] !== st[2 * i + 1]) throw new Error(`container ${i}: statements`);
  }
  expect(parts[N - 1]!.statements.map((s) => [s.raw, s.line_start, s.line_end])).toEqual([
    ["FORM a.", N, N],
    ["ENDFORM.", N, N],
  ]);
}, 30_000);
