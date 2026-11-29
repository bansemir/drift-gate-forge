// DB drift detectors: DR-DB-001 (ORDER BY) and DR-DB-002 (WHERE conjunct)
// (app/engines/detectors/db_rules.py, spec 5d).
//
// Both rules default to FAIL and both fire on the statements a HANA/cloud remediation rewrites
// most often, so every decision here is biased towards *not* failing - a gate that fails correct
// code gets switched off. The reference's module docstring is the authority; in short:
// - One FAIL gate, `mayFail`: `failCapable` (MATCHED container plus an EXACT/UNIQUE pair, spec 3c)
//   *and* an equal `dbKey` on both sides. The second half is redundant against today's aligner and
//   kept so that a future aligner change cannot turn a SELECT whose FROM table changed into a
//   cross-table false FAIL.
// - Both rules require Open SQL on both sides (`dbKey(...) !== null`): `DELETE lt WHERE a = 1 AND
//   b = 2.` losing a condition is an internal-table operation and yields no finding at all. The
//   aligner pairs it positionally as UNIQUE; this gate, not the alignment, keeps it silent.
// - ORDER BY is matched as a bigram, never as two token memberships (`... GROUP BY order.`).
// - DR-DB-001 compensation is object-wide: a `SORT` of the read target anywhere on the new side of
//   the object, or a target declared SORTED (INFO) or HASHED (no finding) directly or through
//   exactly one `TYPES` alias hop. Known Phase-1 limitation, deliberate: a target that is a method
//   parameter is declared in a signature, not in a `DATA` statement, and still FAILs.
// - DR-DB-002 FAILs only on a pure removal in the narrow conjunct form. A non-empty `added` set, a
//   top-level OR on either side, a removed conjunct carrying a parenthesis, a changed client clause,
//   and a conjunct that reappears in the statement's own `JOIN ... ON` or in a filtering statement
//   of the object, all cap the finding at REVIEW.
// - Only the FAIL branch asserts the widening (`db002Base`); every other branch opens with the
//   neutral `db002Neutral` sentence, which states the delta and claims nothing about its effect.
// - No normalized identifier reaches the detail text (the normalizer folds an identifier named `lt`
//   onto `<`); concrete names travel in the evidence, quoted from `Statement.raw`.
// Phase 1 only: DR-DB-003 and DR-DB-004 are absent, as in the reference.
//
// DR-DB-005 (catalog 2026-11-29.1) covers what the two pair rules cannot see. Both skip a statement
// that has no counterpart, and the aligner pairs a database statement only on an equal `dbKey`
// (kind, table set, result target). `detectUnpaired` looks at every old database statement the
// aligner left single-sided, within its group (same kind, same table set): silent when an unpaired
// new statement of the group has the same top-level conjuncts and no ORDER BY was lost (its twin);
// REVIEW with the delta when the group only offers a statement that reads differently, also when a
// top-level OR makes the two clauses incomparable; REVIEW on a statement that kept every condition
// when a further free statement of the group is weaker than it; REVIEW when the
// group offers nothing, with a sentence when the identical text still exists in the new export.
// Never FAIL and never INFO. Forms `dbKey` cannot tell from internal-table operations are left out
// (`sureDbKey`), and so are dynamic and native SQL. Its cost is bounded: an object with more than
// `UNPAIRED_LIMIT` unpaired database statements on one side gets one finding that says so, and
// below the limit every reusable result is computed once (`Losses`).
//
// Python semantics kept on purpose:
// - `sorted(set(a) - set(b))` drops duplicates and sorts by code point (`sortedStr`);
// - the frozensets of tokens are only tested with `<=` (every element of the left one in the right
//   one); `frozenset(conjunct.split())` splits with `pySplit`;
// - `db_key(old) == db_key(new)` and `_client_clauses(old) != _client_clauses(new)` compare tuples
//   and frozensets by content;
// - `stmt is rewritten` is identity: the aligner hands out the very `Statement` objects the
//   container holds, and so does `alignObject`;
// - `target in stmt.tokens` and `stmt.tokens[1] in aliases` compare strings by value;
// - lookup tables are Sets, so a token such as `constructor` cannot hit a prototype key.

import { newEvidence, newFinding, type Finding } from "../../models/audit";
import type { FindingSeverity, MatchConfidence } from "../../models/enums";
import type { Container, Statement } from "../../models/lexcore";
import { hasBigram } from "../../lang/lexer";
import { conjuncts, dbKey, sureDbKey } from "../../lang/whereClause";
import { RULES_BY_ID } from "../../rules/catalogs";
import { pySplit, sortedStr } from "../../util/pycompat";
import {
  failCapable,
  type AlignedContainer,
  type AlignedObject,
  type StatementPair,
  type WaveContext,
} from "../align";
import { movedContains } from "../movedIndex";
import { register } from "./registry";

// --- Wave-3 finding factory (copied locally per stream, as in the reference) --------

interface MkOptions {
  sev?: FindingSeverity | null;
  conf?: MatchConfidence | null;
  detail_en?: string;
  detail_de?: string;
  old_ex?: string;
  new_ex?: string;
  file?: string;
  line?: number;
  tags?: readonly string[];
}

/** `_mk(rule_id, obj, *, ...)`: a finding with the rule's catalog texts and metadata. */
function mk(ruleId: string, _obj: AlignedObject, opts: MkOptions = {}): Finding {
  const r = RULES_BY_ID.get(ruleId);
  if (r === undefined) {
    // Python: RULES_BY_ID[rule_id] raises KeyError - a programming error, not an input error.
    throw new Error(`RULES_BY_ID: unknown rule id ${JSON.stringify(ruleId)}`);
  }
  const line = opts.line ?? 0;
  return newFinding({
    rule_id: ruleId,
    // `sev or r.default_severity`: every severity is a non-empty string, so `||` is Python's `or`.
    severity: opts.sev || r.default_severity,
    title_en: r.title_en,
    title_de: r.title_de,
    detail_en: opts.detail_en ?? "",
    detail_de: opts.detail_de ?? "",
    match_confidence: opts.conf ?? null,
    derived_rule: r.derived,
    anchors: [...r.anchor_refs],
    tags: [...(opts.tags ?? [])],
    evidence: newEvidence({
      old_excerpt: opts.old_ex ?? "",
      new_excerpt: opts.new_ex ?? "",
      file: opts.file ?? "",
      line_start: line,
      line_end: line,
    }),
  });
}

// --- shared gate and helpers --------------------------------------------------------

/** True when both sets hold the same elements (Python's `==` on two sets). */
function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** `a <= b` on two sets: every element of `a` is in `b`. */
function isSubset(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** `db_key(old) == db_key(new)`: two `None`s are equal; tuples compare element by element. */
function sameDbKey(a: ReturnType<typeof dbKey>, b: ReturnType<typeof dbKey>): boolean {
  if (a === null || b === null) return a === b;
  return a[0] === b[0] && sameSet(a[1], b[1]) && a[2] === b[2];
}

/**
 * The single FAIL gate of this module - see the header.
 *
 * Every FAIL in both detectors passes through here and nowhere else; a pair this rejects is still
 * reported, but capped at REVIEW.
 */
function mayFail(container: AlignedContainer, pair: StatementPair, old: Statement, neu: Statement): boolean {
  return failCapable(container, pair) && sameDbKey(dbKey(old), dbKey(neu));
}

/** Statements of the container's new side - empty for a REMOVED container. */
function newStatements(container: AlignedContainer): readonly Statement[] {
  return container.new !== null ? container.new.statements : [];
}

/**
 * Every statement on the new side of the object, in container order.
 *
 * `split_containers` partitions a file, so no statement appears twice.
 */
function objectNewStatements(obj: AlignedObject): Statement[] {
  const out: Statement[] = [];
  for (const container of obj.containers) {
    for (const stmt of newStatements(container)) out.push(stmt);
  }
  return out;
}

/**
 * True when the new side sorts the read target explicitly, anywhere in the object.
 *
 * Deliberately object-wide rather than container-scoped: a wave routinely sorts in the caller
 * instead of in the reading method. The cost is that an unrelated `SORT` of the same table silences
 * a genuine finding - the correct direction of error for a FAIL rule.
 */
function hasCompensatingSort(statements: readonly Statement[], target: string): boolean {
  if (target === "") {
    return false; // `if not target`
  }
  return statements.some((stmt) => stmt.keyword === "SORT" && stmt.tokens.length > 1 && stmt.tokens[1] === target);
}

/** Declaration keywords whose second token names the declared data object. */
const DECL_KEYWORDS: ReadonlySet<string> = new Set(["DATA", "CLASS-DATA", "STATICS", "TYPES", "CONSTANTS"]);

/** `"SORTED"` / `"HASHED"` / `""` from the declaration's own table-type clause. */
function tableKind(stmt: Statement): string {
  if (hasBigram(stmt.tokens, "SORTED", "TABLE")) {
    return "SORTED";
  }
  if (hasBigram(stmt.tokens, "HASHED", "TABLE")) {
    return "HASHED";
  }
  return "";
}

/**
 * Keywords that may follow `TYPE` in a declaration but never name a user type. Without this,
 * `TYPE SORTED TABLE OF ...` would offer "SORTED" as an alias to resolve.
 */
const NOT_A_TYPE_NAME: ReadonlySet<string> = new Set([
  "SORTED", "HASHED", "STANDARD", "INDEX", "ANY", "TABLE", "REF", "RANGE", "LINE",
]);

/**
 * The user-type name directly after the declaration's `TYPE`, or `""`.
 *
 * `LIKE` is deliberately not followed: it names a *data object*, not a type.
 */
function declaredTypeName(stmt: Statement): string {
  const tokens = stmt.tokens;
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index] === "TYPE" && index + 1 < tokens.length) {
      const name = tokens[index + 1]!;
      return NOT_A_TYPE_NAME.has(name) ? "" : name;
    }
  }
  return "";
}

/**
 * `"SORTED"` / `"HASHED"` / `""` - how the target is declared in this object.
 *
 * A lexical, object-scoped scan of the declarations; never real type resolution (offline, no DDIC).
 * Exactly **one** hop of alias resolution is performed (`TYPES ty_t TYPE SORTED TABLE OF ...` +
 * `DATA lt TYPE ty_t.`); chained aliases, cross-object types and DDIC table types yield `""`, i.e.
 * the rule behaves as if the target were a standard table. Known Phase-1 limitation, deliberate: a
 * target that is a method parameter is not seen here (signature parsing is DR-SIG-002, Phase 2).
 */
function declaredTableKind(statements: readonly Statement[], target: string): string {
  if (target === "") {
    return ""; // `if not target`
  }
  const declarations = statements.filter((stmt) => DECL_KEYWORDS.has(stmt.keyword) && stmt.tokens.length >= 2);
  // A list in the reference, used only for `in` below: a Set gives the same answers.
  const aliases = new Set<string>();
  for (const stmt of declarations) {
    if (stmt.tokens[1] !== target) {
      continue;
    }
    const kind = tableKind(stmt);
    if (kind !== "") {
      return kind;
    }
    const alias = declaredTypeName(stmt);
    if (alias !== "") {
      aliases.add(alias);
    }
  }
  for (const stmt of declarations) {
    // the single hop - never resolved further
    if (stmt.keyword === "TYPES" && aliases.has(stmt.tokens[1]!)) {
      const kind = tableKind(stmt);
      if (kind !== "") {
        return kind;
      }
    }
  }
  return "";
}

/** Clause keywords that end a `JOIN ... ON` condition. */
const ON_STOP: ReadonlySet<string> = new Set([
  "INTO", "WHERE", "UP", "ORDER", "GROUP", "HAVING", "FOR", "APPENDING", "CLIENT",
  "%_HINTS", "JOIN", "INNER", "LEFT", "RIGHT", "OUTER", "CROSS",
]);

/** Tokens of every `JOIN ... ON` condition of the statement, WHERE clause excluded. */
function onClauseTokens(stmt: Statement): Set<string> {
  // `if "WHERE" in tokens: tokens = tokens[:tokens.index("WHERE")]` - the slice ends at the first
  // WHERE, and the `in` test is what makes `index` safe; here a bound instead of a copy.
  const where = stmt.tokens.indexOf("WHERE");
  const end = where >= 0 ? where : stmt.tokens.length;
  const tokens = stmt.tokens;
  const out = new Set<string>();
  let index = 0;
  while (index < end) {
    if (tokens[index] !== "ON") {
      index += 1;
      continue;
    }
    index += 1;
    while (index < end && !ON_STOP.has(tokens[index]!)) {
      out.add(tokens[index]!);
      index += 1;
    }
  }
  return out;
}

/**
 * Statement shapes that can filter an already-read result set (spec 5d). `LOOP` and `DELETE` name
 * the internal table themselves, while `CHECK`/`IF`/`ELSEIF` filter rows *inside* a loop over it
 * and name the row work area, never the table.
 */
const TABLE_FILTER_KEYWORDS: ReadonlySet<string> = new Set(["LOOP", "DELETE"]);
const ROW_FILTER_KEYWORDS: ReadonlySet<string> = new Set(["CHECK", "IF", "ELSEIF"]);

/**
 * Tokens of a filtering statement, plus the component name of each structured field.
 *
 * A row filter names the work area (`CHECK ls-vkorg = lv.`) where the WHERE clause named the column
 * (`vkorg = lv`), so the component suffix must be matchable.
 */
function filterTokens(stmt: Statement): Set<string> {
  const out = new Set(stmt.tokens);
  // `->` is a single separator, not a `-` inside a name: splitting `ls_ref->vkorg` on the last `-`
  // would yield ">VKORG". `token.replace("->", "-").rsplit("-", 1)[1]`: the text after the last
  // `-`, which the replaced token still holds.
  for (const token of stmt.tokens) {
    if (token.includes("-")) {
      const flat = token.replaceAll("->", "-");
      out.add(flat.slice(flat.lastIndexOf("-") + 1));
    }
  }
  return out;
}

/**
 * Statement index -> `open_index` of its **innermost** enclosing `LOOP` block.
 *
 * `CHECK` and a bare `IF` skip to the next pass of the innermost loop only, so a row filter is
 * linked to that loop and to no other. Blocks are visited in ascending `open_index` (a stable sort,
 * as `sorted(..., key=lambda b: b.open_index)`), so for properly nested spans the last write for an
 * index is the innermost one. Only real `LOOP` spans count.
 */
function innermostLoops(container: Container): Map<number, number> {
  const out = new Map<number, number>();
  const blocks = [...container.blocks].sort((a, b) => a.open_index - b.open_index);
  for (const block of blocks) {
    if (block.kind !== "LOOP") {
      continue;
    }
    for (let position = block.open_index + 1; position < block.close_index; position++) {
      out.set(position, block.open_index);
    }
  }
  return out;
}

/**
 * New-side statements that could actually filter the read target (spec 5d shapes).
 *
 * Candidacy is a *shape* test, mirroring how DR-DB-001 requires `keyword === "SORT"`. An empty
 * `target` yields no candidates at all: a direct `UPDATE`/`DELETE`/`MODIFY`/`INSERT` has no
 * in-memory result set for a later statement to filter.
 */
function filterCandidates(obj: AlignedObject, target: string): Statement[] {
  if (target === "") {
    return []; // `if not target`
  }
  const out: Statement[] = [];
  for (const container of obj.containers) {
    if (container.new === null) {
      continue;
    }
    const statements = container.new.statements;
    const innermostLoop = innermostLoops(container.new);
    for (let index = 0; index < statements.length; index++) {
      const stmt = statements[index]!;
      if (stmt.opaque) {
        continue;
      }
      const filtersTable = TABLE_FILTER_KEYWORDS.has(stmt.keyword) && stmt.tokens.includes(target);
      const head = innermostLoop.get(index);
      const filtersRow =
        ROW_FILTER_KEYWORDS.has(stmt.keyword) && head !== undefined && statements[head]!.tokens.includes(target);
      if (filtersTable || filtersRow) {
        out.push(stmt);
      }
    }
  }
  return out;
}

/**
 * `"join"` / `"statement"` / `""` - where a removed condition is re-applied, if at all.
 *
 * First the rewritten statement's own `JOIN ... ON` clause (the rest of the statement is *not*
 * consulted - otherwise a removed `posnr = lv` would be "compensated" by the `posnr` in its own
 * field list). Then `candidates`, object-wide, with `rewritten` excluded by identity (`stmt is
 * rewritten`: the aligner hands out the very `Statement` objects the container holds, and a
 * statement must never compensate for the conjunct it just lost).
 */
function compensationKind(candidates: readonly Statement[], rewritten: Statement, removed: readonly string[]): string {
  const wanted = removed.map((conjunct) => new Set(pySplit(conjunct)));
  const onTokens = onClauseTokens(rewritten);
  if (wanted.some((want) => isSubset(want, onTokens))) {
    // REVIEW, never INFO - and this must not be "improved" into one. For an INNER JOIN the move is
    // semantics-preserving, but for a LEFT/RIGHT OUTER JOIN it is NOT: a condition in the ON clause
    // keeps unmatched outer rows that the same condition in the WHERE clause would have filtered out.
    return "join";
  }
  for (const stmt of candidates) {
    if (stmt === rewritten) {
      continue;
    }
    // `any(want <= _filter_tokens(stmt) for want in wanted)` builds the token set again for every
    // `want`; it is a pure function of `stmt`, so it is built once here (`wanted` is never empty).
    const tokens = filterTokens(stmt);
    if (wanted.some((want) => isSubset(want, tokens))) {
      return "statement";
    }
  }
  return "";
}

const NOT_FAIL_CAPABLE_EN =
  " The statement match is not exact/unique, or the container was " +
  "paired by similarity only, so this is reported for review " +
  "instead of as a failure.";
const NOT_FAIL_CAPABLE_DE =
  " Die Anweisungszuordnung ist nicht exakt/eindeutig, oder der " +
  "Container wurde nur \u00fcber \u00c4hnlichkeit gepaart, daher wird dies " +
  "zur Pr\u00fcfung statt als Fehlschlag gemeldet.";

// --- DR-DB-001 ----------------------------------------------------------------------

const DB001_FAIL_EN =
  "ORDER BY was removed from this SELECT, nowhere in the object sorts the " +
  "read target, and the target is not declared as a sorted or hashed table " +
  "\u2014 the result order is no longer guaranteed.";
const DB001_FAIL_DE =
  "ORDER BY wurde aus diesem SELECT entfernt, nirgends im Objekt wird das " +
  "Leseziel sortiert, und das Ziel ist nicht als sortierte oder gehashte " +
  "Tabelle deklariert \u2014 die Ergebnisreihenfolge ist nicht mehr garantiert.";
const DB001_INFO_EN =
  "ORDER BY was removed from this SELECT, but the object sorts the read " +
  "target explicitly elsewhere \u2014 the order is restored.";
const DB001_INFO_DE =
  "ORDER BY wurde aus diesem SELECT entfernt, aber das Objekt sortiert das " +
  "Leseziel an anderer Stelle explizit \u2014 die Reihenfolge wird " +
  "wiederhergestellt.";
const DB001_SORTED_EN =
  "ORDER BY was removed from this SELECT, but the read target is declared " +
  "as a SORTED table in this object \u2014 the table type guarantees the " +
  "order, so nothing was lost.";
const DB001_SORTED_DE =
  "ORDER BY wurde aus diesem SELECT entfernt, aber das Leseziel ist in " +
  "diesem Objekt als SORTED TABLE deklariert \u2014 der Tabellentyp " +
  "garantiert die Reihenfolge, es ging nichts verloren.";

/** DR-DB-001 - an `ORDER BY` disappeared from a SELECT with no compensating `SORT`. */
export function detectOrderBy(obj: AlignedObject, ctx: WaveContext): Finding[] {
  void ctx; // part of the detector signature; this rule does not consult the wave context
  const findings: Finding[] = [];
  const newSide = objectNewStatements(obj);
  for (const container of obj.containers) {
    for (const pair of container.pairs) {
      const old = pair.old;
      const neu = pair.new;
      if (old === null || neu === null) {
        continue;
      }
      const keyOld = dbKey(old);
      const keyNew = dbKey(neu);
      if (keyOld === null || keyNew === null || keyOld[0] !== "SELECT") {
        continue;
      }
      // Deliberate FAIL-narrowing: ORDER BY is a *bigram*, never two independent token
      // memberships - `... GROUP BY order.` carries both tokens without ever having had an ORDER BY
      // clause. Do not "simplify" this into `includes`.
      if (!hasBigram(old.tokens, "ORDER", "BY")) {
        continue;
      }
      if (hasBigram(neu.tokens, "ORDER", "BY")) {
        continue;
      }
      const declared = declaredTableKind(newSide, keyNew[2]);
      if (declared === "HASHED") {
        continue; // a hashed target never had an order to lose
      }
      let sev: FindingSeverity;
      let detailEn: string;
      let detailDe: string;
      if (declared === "SORTED") {
        sev = "info";
        detailEn = DB001_SORTED_EN;
        detailDe = DB001_SORTED_DE;
      } else if (hasCompensatingSort(newSide, keyNew[2])) {
        sev = "info";
        detailEn = DB001_INFO_EN;
        detailDe = DB001_INFO_DE;
      } else if (mayFail(container, pair, old, neu)) {
        sev = "fail";
        detailEn = DB001_FAIL_EN;
        detailDe = DB001_FAIL_DE;
      } else {
        sev = "review";
        detailEn = DB001_FAIL_EN + NOT_FAIL_CAPABLE_EN;
        detailDe = DB001_FAIL_DE + NOT_FAIL_CAPABLE_DE;
      }
      findings.push(mk("DR-DB-001", obj, {
        sev,
        conf: pair.confidence,
        detail_en: detailEn,
        detail_de: detailDe,
        old_ex: old.raw,
        new_ex: neu.raw,
        file: container.file,
        line: neu.line_start,
      }));
    }
  }
  return findings;
}
register("db_order_by", detectOrderBy);

// --- DR-DB-002 ----------------------------------------------------------------------

const DB002_FORM_EN =
  " The clause is not in the narrow conjunct form this rule adjudicates " +
  "(top-level OR, or a parenthesised group), so the delta cannot be judged " +
  "automatically \u2014 compare both statements manually.";
const DB002_FORM_DE =
  " Die Klausel liegt nicht in der engen Konjunktform vor, die diese Regel " +
  "beurteilt (Top-Level-OR oder eine geklammerte Gruppe), daher l\u00e4sst sich " +
  "das Delta nicht automatisch bewerten \u2014 beide Anweisungen manuell " +
  "vergleichen.";
const DB002_CLIENT_EN =
  " The client clause changed between the two statements (e.g. CLIENT " +
  "SPECIFIED was removed), so an explicit client condition may simply " +
  "have become implicit \u2014 compare both statements manually.";
const DB002_CLIENT_DE =
  " Die Mandantenklausel hat sich zwischen den beiden Anweisungen " +
  "ge\u00e4ndert (z. B. CLIENT SPECIFIED entfernt), eine explizite " +
  "Mandantenbedingung kann dadurch implizit geworden sein \u2014 beide " +
  "Anweisungen manuell vergleichen.";
const DB002_COMP_EN =
  " Another statement in this object filters on a removed condition \u2014 " +
  "verify that the compensation is equivalent.";
const DB002_COMP_DE =
  " Eine andere Anweisung in diesem Objekt filtert auf eine entfernte " +
  "Bedingung \u2014 pr\u00fcfen, ob die Kompensation gleichwertig ist.";
const DB002_JOIN_EN =
  " The condition reappears in this statement's own JOIN \u2026 ON clause, so it " +
  "was moved rather than dropped. Equivalent for an inner join; for a " +
  "LEFT/RIGHT OUTER JOIN it is not \u2014 an ON condition keeps unmatched outer " +
  "rows that the WHERE clause would have filtered out. Check the join type.";
const DB002_JOIN_DE =
  " Die Bedingung taucht in der JOIN-\u2026-ON-Klausel derselben Anweisung wieder " +
  "auf, wurde also verschoben statt entfernt. Bei einem Inner Join " +
  "gleichwertig; bei einem LEFT/RIGHT OUTER JOIN nicht \u2014 eine ON-Bedingung " +
  "beh\u00e4lt unverkn\u00fcpfte \u00e4u\u00dfere Zeilen, die die WHERE-Klausel herausgefiltert " +
  "h\u00e4tte. Join-Typ pr\u00fcfen.";
const DB002_FAIL_EN =
  " No compensating filter was found anywhere in this object. Derived rule: " +
  "consequence-based, no direct SAP note.";
const DB002_FAIL_DE =
  " Nirgends in diesem Objekt wurde ein kompensierender Filter gefunden. " +
  "Abgeleitete Regel: konsequenzbasiert, ohne direkten SAP-Hinweis.";
// Substitution, not removal. This message deliberately makes NO widening claim: the consequence
// argument that licenses DR-DB-002 as a FAIL holds only for a pure removal, and for `>=` -> `>` or
// a `BETWEEN` fold it is not merely unproven but false.
const DB002_SUBST_EN =
  "The WHERE clause was rewritten (top-level AND conjuncts removed: " +
  "{removed}, added: {added}). Conditions were changed, not simply " +
  "dropped, and the conjunct set alone cannot tell a substitution \u2014 a " +
  "renamed variable, a literal replaced by a constant, a tightened " +
  "operator, two range bounds folded into BETWEEN \u2014 from a genuine " +
  "widening, so no widening is claimed here. Compare both statements.";
const DB002_SUBST_DE =
  "Die WHERE-Klausel wurde umgeschrieben (entfernte Top-Level-AND-" +
  "Konjunkte: {removed}, hinzugekommene: {added}). Bedingungen wurden " +
  "ge\u00e4ndert und nicht einfach entfernt; allein aus der Konjunktmenge l\u00e4sst " +
  "sich eine Ersetzung \u2014 umbenannte Variable, Literal durch Konstante " +
  "ersetzt, versch\u00e4rfter Operator, zu BETWEEN zusammengefasste " +
  "Bereichsgrenzen \u2014 nicht von einer echten Ausweitung unterscheiden. " +
  "Daher wird hier keine Ausweitung behauptet. Beide Anweisungen " +
  "vergleichen.";

/**
 * Clause bigrams that decide how a read is restricted to clients. Any difference between the two
 * sides makes an explicit client conjunct incomparable across them.
 */
const CLIENT_CLAUSES: readonly (readonly [string, string])[] = [
  ["CLIENT", "SPECIFIED"], ["USING", "CLIENT"], ["USING", "ALL"],
];

/**
 * Which client clauses the statement carries - see `CLIENT_CLAUSES`; each pair as its two tokens
 * joined by a space (the frozenset of tuples compares by content, and so do these keys).
 *
 * Deliberate FAIL-narrowing: dropping `CLIENT SPECIFIED` together with its explicit `mandt`
 * condition is a *mandatory* ABAP-Cloud remediation that reselects exactly the same rows, so a
 * changed client clause caps DR-DB-002 at REVIEW. Do not remove this test.
 */
function clientClauses(stmt: Statement): Set<string> {
  const out = new Set<string>();
  for (const [first, second] of CLIENT_CLAUSES) {
    if (hasBigram(stmt.tokens, first, second)) out.add(`${first} ${second}`);
  }
  return out;
}

/**
 * True when the conjunct delta is the plain AND-list shape DR-DB-002 may FAIL on.
 *
 * Deliberate FAIL-narrowing on both counts: a top-level `OR`, and a *parenthesised* removed
 * conjunct (keyed on the removed conjunct rather than on the clause, so a genuine loss next to a
 * `matnr IN ( 'A', 'B' )` value list still FAILs). Do not simplify either term away.
 */
function isNarrowForm(oldOr: boolean, newOr: boolean, removed: readonly string[]): boolean {
  return !(oldOr || newOr || removed.some((conjunct) => conjunct.includes("(") || conjunct.includes(")")));
}

/**
 * Identifier-free opening sentence for a *pure removal* that reaches FAIL.
 *
 * It asserts the widening consequence - the whole licence for DR-DB-002 to be a FAIL at all - so
 * it is used on the FAIL branch and nowhere else; every other branch gets `db002Neutral`.
 */
function db002Base(count: number): [string, string] {
  if (count === 1) {
    return [
      "One top-level AND conjunct was removed from the WHERE clause; the " +
        "statement now selects a wider data set.",
      "Ein Top-Level-AND-Konjunkt wurde aus der WHERE-Klausel entfernt; die " +
        "Anweisung selektiert nun eine breitere Datenmenge.",
    ];
  }
  return [
    `${count} top-level AND conjuncts were removed from the WHERE clause; the ` +
      `statement now selects a wider data set.`,
    `${count} Top-Level-AND-Konjunkte wurden aus der WHERE-Klausel entfernt; die ` +
      `Anweisung selektiert nun eine breitere Datenmenge.`,
  ];
}

/**
 * Identifier-free opening sentence that states the delta and claims nothing about it.
 *
 * Deliberately says "conjuncts of the old clause are no longer present" rather than "were removed":
 * on a top-level-OR rewrite there is no top-level AND conjunct to remove, on a parenthesised-group
 * change the depth-0 split cannot be trusted, and on a substitution the conjunct was replaced.
 */
function db002Neutral(removed: number, added: number): [string, string] {
  const goneEn =
    removed === 1
      ? "one conjunct of the old top-level clause is no longer present"
      : `${removed} conjuncts of the old top-level clause are no longer present`;
  const goneDe =
    removed === 1
      ? "ein Konjunkt der alten Top-Level-Klausel ist nicht mehr vorhanden"
      : `${removed} Konjunkte der alten Top-Level-Klausel sind nicht mehr ` + `vorhanden`;
  let newEn: string;
  let newDe: string;
  if (added === 0) {
    newEn = "none are new";
    newDe = "keines ist neu";
  } else if (added === 1) {
    newEn = "one is new";
    newDe = "eines ist neu";
  } else {
    newEn = `${added} are new`;
    newDe = `${added} sind neu`;
  }
  return [
    `The WHERE clause changed: ${goneEn}, ${newEn}.`,
    `Die WHERE-Klausel wurde ge\u00e4ndert: ${goneDe}, ${newDe}.`,
  ];
}

/** `template.format(removed=..., added=...)` for the two SUBST templates (each name occurs once). */
function formatCounts(template: string, counts: { removed: number; added: number }): string {
  return template.replace("{removed}", String(counts.removed)).replace("{added}", String(counts.added));
}

/** `sorted(set(a) - set(b))`: duplicates dropped, order lost, then code-point order. */
function sortedDifference(a: readonly string[], b: readonly string[]): string[] {
  const exclude = new Set(b);
  const out = new Set<string>();
  for (const x of a) if (!exclude.has(x)) out.add(x);
  return sortedStr(out);
}

/** DR-DB-002 - a top-level AND conjunct disappeared with no compensating filter. */
export function detectWhereConjunct(obj: AlignedObject, ctx: WaveContext): Finding[] {
  void ctx; // part of the detector signature; this rule does not consult the wave context
  const findings: Finding[] = [];
  for (const container of obj.containers) {
    for (const pair of container.pairs) {
      const old = pair.old;
      const neu = pair.new;
      if (old === null || neu === null) {
        continue;
      }
      const keyOld = dbKey(old);
      const keyNew = dbKey(neu);
      if (keyOld === null || keyNew === null) {
        continue; // not a database statement on both sides
      }
      const [oldConjuncts, oldOr] = conjuncts(old);
      const [newConjuncts, newOr] = conjuncts(neu);
      const removed = sortedDifference(oldConjuncts, newConjuncts);
      const added = sortedDifference(newConjuncts, oldConjuncts);
      if (removed.length === 0) {
        continue; // `if not removed`
      }
      const [neutralEn, neutralDe] = db002Neutral(removed.length, added.length);
      const compensation = compensationKind(filterCandidates(obj, keyNew[2]), neu, removed);
      let sev: FindingSeverity;
      let detailEn: string;
      let detailDe: string;
      if (!isNarrowForm(oldOr, newOr, removed)) {
        sev = "review";
        detailEn = neutralEn + DB002_FORM_EN;
        detailDe = neutralDe + DB002_FORM_DE;
      } else if (added.length > 0) {
        // `elif added:` - a conjunct took the removed one's place, so this is a substitution and
        // the widening consequence that licenses this rule as a FAIL does not follow. The whole
        // base sentence is dropped here - it asserts a widening.
        sev = "review";
        const counts = { removed: removed.length, added: added.length };
        detailEn = formatCounts(DB002_SUBST_EN, counts);
        detailDe = formatCounts(DB002_SUBST_DE, counts);
      } else if (!sameSet(clientClauses(old), clientClauses(neu))) {
        sev = "review";
        detailEn = neutralEn + DB002_CLIENT_EN;
        detailDe = neutralDe + DB002_CLIENT_DE;
      } else if (compensation === "join") {
        sev = "review";
        detailEn = neutralEn + DB002_JOIN_EN;
        detailDe = neutralDe + DB002_JOIN_DE;
      } else if (compensation === "statement") {
        sev = "review";
        detailEn = neutralEn + DB002_COMP_EN;
        detailDe = neutralDe + DB002_COMP_DE;
      } else if (mayFail(container, pair, old, neu)) {
        // The one branch on which the widening consequence IS established.
        const [baseEn, baseDe] = db002Base(removed.length);
        sev = "fail";
        detailEn = baseEn + DB002_FAIL_EN;
        detailDe = baseDe + DB002_FAIL_DE;
      } else {
        sev = "review";
        detailEn = neutralEn + DB002_FAIL_EN + NOT_FAIL_CAPABLE_EN;
        detailDe = neutralDe + DB002_FAIL_DE + NOT_FAIL_CAPABLE_DE;
      }
      findings.push(mk("DR-DB-002", obj, {
        sev,
        conf: pair.confidence,
        detail_en: detailEn,
        detail_de: detailDe,
        old_ex: old.raw,
        new_ex: neu.raw,
        file: container.file,
        line: neu.line_start,
      }));
    }
  }
  return findings;
}
register("db_where_conjunct", detectWhereConjunct);

// --- DR-DB-005 ----------------------------------------------------------------------

type DbKey = [string, Set<string>, string];

/**
 * `UNPAIRED_LIMIT`: above this many unpaired database statements on one side of an object, the
 * statements are not paired with each other; one finding says so. Pairing is quadratic in their
 * number, and the worst shape (nothing matches, every ORDER BY lost) was cubic before this bound.
 */
export const UNPAIRED_LIMIT = 100;

const DB005_REWRITTEN_EN =
  "The aligner found no counterpart for this database statement (it pairs one by method, table set and result target), so DR-DB-001 and DR-DB-002 did not compare it. Compared here with the unpaired new statement on the same table set: ";
const DB005_REWRITTEN_DE =
  "Der Abgleich fand f\u00fcr diese Datenbankanweisung kein Gegenst\u00fcck (er paart \u00fcber Methode, Tabellenmenge und Ergebnisziel), daher haben DR-DB-001 und DR-DB-002 sie nicht verglichen. Hier verglichen mit der ungepaarten neuen Anweisung auf derselben Tabellenmenge: ";
const DB005_DOUBT_EN =
  "The aligner found no counterpart for this database statement (it pairs one by method, table set and result target). A new statement that keeps every condition of this one exists, but the new statement shown works on the same table set with fewer conditions or without the sort order, and which of the two replaces this statement cannot be decided. Compared with the statement shown: ";
const DB005_DOUBT_DE =
  "Der Abgleich fand f\u00fcr diese Datenbankanweisung kein Gegenst\u00fcck (er paart \u00fcber Methode, Tabellenmenge und Ergebnisziel). Eine neue Anweisung, die jede Bedingung dieser Anweisung beh\u00e4lt, existiert; die gezeigte neue Anweisung arbeitet aber auf derselben Tabellenmenge mit weniger Bedingungen oder ohne die Sortierung, und welche der beiden diese Anweisung ersetzt, l\u00e4sst sich nicht entscheiden. Verglichen mit der gezeigten Anweisung: ";
const DB005_OR_EN =
  "The WHERE clause changed and has a top-level OR on at least one side, so its conditions cannot be compared one by one.";
const DB005_OR_DE =
  "Die WHERE-Klausel wurde ge\u00e4ndert und enth\u00e4lt auf mindestens einer Seite ein Top-Level-OR, daher lassen sich ihre Bedingungen nicht einzeln vergleichen.";
const DB005_ORDER_EN =
  "ORDER BY is no longer present, and nothing in the object sorts the new read target.";
const DB005_ORDER_DE =
  "ORDER BY ist nicht mehr vorhanden, und nichts im Objekt sortiert das neue Leseziel.";
const DB005_REVIEW_EN =
  " This pairing rests on the table set alone, so it is reported for review, never as a failure \u2014 compare both statements.";
const DB005_REVIEW_DE =
  " Diese Paarung st\u00fctzt sich allein auf die Tabellenmenge, daher wird sie zur Pr\u00fcfung gemeldet, nie als Fehlschlag \u2014 beide Anweisungen vergleichen.";
const DB005_GONE_EN =
  "This database statement has no counterpart in the new state of the object: no unpaired new statement of the same kind on the same table set is left for it. It was removed, replaced by a statement on other tables, or moved out of the object, so its conditions could not be compared.";
const DB005_GONE_DE =
  "Diese Datenbankanweisung hat im Neustand des Objekts kein Gegenst\u00fcck: f\u00fcr sie bleibt keine ungepaarte neue Anweisung derselben Art auf derselben Tabellenmenge. Sie wurde entfernt, durch eine Anweisung auf anderen Tabellen ersetzt oder aus dem Objekt verschoben; ihre Bedingungen lie\u00dfen sich daher nicht vergleichen.";
const DB005_NEAREST_EN =
  " The new statement shown is the nearest unpaired candidate in the object, for a manual comparison.";
const DB005_NEAREST_DE =
  " Die gezeigte neue Anweisung ist der n\u00e4chstliegende ungepaarte Kandidat im Objekt, f\u00fcr einen manuellen Vergleich.";
const DB005_PRESENT_EN =
  " The identical statement text is still present in the new export, in this object or in another one; if it moved there, verify the call path.";
const DB005_PRESENT_DE =
  " Der identische Anweisungstext ist im neuen Export weiterhin vorhanden, in diesem oder einem anderen Objekt; falls er dorthin verschoben wurde, den Aufrufpfad pr\u00fcfen.";
const DB005_GONE_REVIEW_EN =
  " Reported for review, never as a failure.";
const DB005_GONE_REVIEW_DE =
  " Zur Pr\u00fcfung gemeldet, nie als Fehlschlag.";

/** `_DB005_LIMIT_EN.format(old=..., new=..., limit=...)` and its German twin: each name occurs once. */
function db005Limit(old: number, neu: number): [string, string] {
  return [
    "This object has " + String(old) + " old and " + String(neu) + " new database statements without a counterpart. Above " + String(UNPAIRED_LIMIT) + " on one side they are not paired with each other, so none of them was compared: review the object's database access as a whole. Reported for review, never as a failure.",
    "Dieses Objekt hat " + String(old) + " alte und " + String(neu) + " neue Datenbankanweisungen ohne Gegenst\u00fcck. \u00dcber " + String(UNPAIRED_LIMIT) + " auf einer Seite werden sie nicht miteinander gepaart, daher wurde keine von ihnen verglichen: den Datenbankzugriff des Objekts insgesamt pr\u00fcfen. Zur Pr\u00fcfung gemeldet, nie als Fehlschlag.",
  ];
}

/** `_DB005_ADDED_EN.format(added=...)` and its German twin. */
function db005Added(added: number): [string, string] {
  return ["No condition of the old WHERE clause is missing; the new statement adds " + String(added) + " condition(s).", "Keine Bedingung der alten WHERE-Klausel fehlt; die neue Anweisung erg\u00e4nzt " + String(added) + " Bedingung(en)."];
}

/** `_Unpaired`: one database statement the aligner left single-sided, and where it sits. */
interface Unpaired {
  readonly stmt: Statement;
  readonly key: DbKey;
  readonly containerIndex: number;
  readonly confidence: MatchConfidence;
}

/**
 * `_unpaired(obj, side)`: single-sided database statements of one side, in container order then
 * pair order. `sureDbKey` is null for native and dynamic SQL, for internal-table statements and for
 * the forms that cannot be told from them.
 */
function unpaired(obj: AlignedObject, side: "old" | "new"): Unpaired[] {
  const out: Unpaired[] = [];
  obj.containers.forEach((container, index) => {
    for (const pair of container.pairs) {
      const mine = side === "old" ? pair.old : pair.new;
      const other = side === "old" ? pair.new : pair.old;
      if (mine === null || other !== null) {
        continue;
      }
      const key = sureDbKey(mine);
      if (key !== null) {
        out.push({ stmt: mine, key, containerIndex: index, confidence: pair.confidence });
      }
    }
  });
  return out;
}

/**
 * `_SCORE_TOKENS`: how many leading tokens of two statements are compared to decide which of
 * several equally eligible statements continues which. A bound, because a statement can be megabytes.
 */
const SCORE_TOKENS = 48;

/** `tuple(a) != tuple(b)` for two conjunct lists: different length or a different element. */
function differs(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return true;
  }
  for (let k = 0; k < a.length; k += 1) {
    if (a[k] !== b[k]) {
      return true;
    }
  }
  return false;
}

/**
 * `_Losses`: what an old unpaired statement lost against a new one, with everything reusable
 * cached. The conjuncts of every statement are computed once, and whether a read target keeps its
 * sort order without ORDER BY once per target: `declaredTableKind` and `hasCompensatingSort` both
 * scan the whole new side of the object.
 */
class Losses {
  private readonly oldLists: (readonly string[])[];
  private readonly newLists: (readonly string[])[];
  private readonly oldSets: ReadonlySet<string>[];
  private readonly newSets: ReadonlySet<string>[];
  private readonly oldOr: boolean[];
  private readonly newOr: boolean[];
  private readonly oldOrder: boolean[];
  private readonly newOrder: boolean[];
  private readonly oldHead: (readonly string[])[];
  private readonly newHead: (readonly string[])[];
  private readonly orderKept = new Map<string, boolean>();

  constructor(
    olds: readonly Unpaired[],
    private readonly news: readonly Unpaired[],
    private readonly newSide: readonly Statement[],
  ) {
    const oldWhere = olds.map((u) => conjuncts(u.stmt));
    const newWhere = news.map((u) => conjuncts(u.stmt));
    this.oldLists = oldWhere.map((w) => w[0]);
    this.newLists = newWhere.map((w) => w[0]);
    this.oldSets = this.oldLists.map((c) => new Set(c));
    this.newSets = this.newLists.map((c) => new Set(c));
    this.oldOr = oldWhere.map((w) => w[1]);
    this.newOr = newWhere.map((w) => w[1]);
    // SELECT only, like DR-DB-001: a cursor or a DELETE has no result target whose sort order
    // `keepsOrder` could look up (the reference's ruling C-23 was withdrawn for that reason).
    this.oldOrder = olds.map((u) => u.key[0] === "SELECT" && hasBigram(u.stmt.tokens, "ORDER", "BY"));
    this.newOrder = news.map((u) => hasBigram(u.stmt.tokens, "ORDER", "BY"));
    this.oldHead = olds.map((u) => u.stmt.tokens.slice(0, SCORE_TOKENS));
    this.newHead = news.map((u) => u.stmt.tokens.slice(0, SCORE_TOKENS));
  }

  /** DR-DB-001's own exemptions: a SORTED or HASHED target, or one sorted in the object. */
  private keepsOrder(target: string): boolean {
    let kept = this.orderKept.get(target);
    if (kept === undefined) {
      const declared = declaredTableKind(this.newSide, target);
      kept = declared === "SORTED" || declared === "HASHED" || hasCompensatingSort(this.newSide, target);
      this.orderKept.set(target, kept);
    }
    return kept;
  }

  /**
   * `of(i, j)`: (conjuncts gone, conjuncts new, ORDER BY lost, WHERE not comparable) of old `i`
   * against new `j`. The last flag is DR-DB-002's "not in the narrow conjunct form": with a
   * top-level OR on either side the conjunct set says nothing (`a AND b OR c` and `b OR c AND a`
   * have the same set and different meanings), so the two clauses count as the same only when
   * their conjuncts are the same in the same order, and as not comparable otherwise.
   */
  of(i: number, j: number): [number, number, boolean, boolean] {
    const oldSet = this.oldSets[i]!;
    const newSet = this.newSets[j]!;
    let removed = 0;
    for (const c of oldSet) if (!newSet.has(c)) removed += 1;
    let added = 0;
    for (const c of newSet) if (!oldSet.has(c)) added += 1;
    const orderLost = this.oldOrder[i]! && !this.newOrder[j]! && !this.keepsOrder(this.news[j]!.key[2]);
    const opaque = (this.oldOr[i]! || this.newOr[j]!) && differs(this.oldLists[i]!, this.newLists[j]!);
    return [removed, added, orderLost, opaque];
  }

  /**
   * `gains_order(i, j)`: true when old `i` has no ORDER BY and new `j` delivers a sort order (its
   * own ORDER BY, or a target that keeps one). Such a pair may be twins, but it comes after the
   * pairs whose two statements agree: a new ordered statement is the only twin an old ordered one
   * can have, and an unordered old statement that took it by shared text left the ordered one
   * without a twin, a REVIEW on a pure rename.
   */
  gainsOrder(i: number, j: number): boolean {
    return !this.oldOrder[i]! && (this.newOrder[j]! || this.keepsOrder(this.news[j]!.key[2]));
  }

  /** `shared(i, j)`: how many top-level conditions old `i` and new `j` have in common. */
  shared(i: number, j: number): number {
    const newSet = this.newSets[j]!;
    let count = 0;
    for (const c of this.oldSets[i]!) if (newSet.has(c)) count += 1;
    return count;
  }

  /**
   * `score(i, j)`: how many of their leading tokens old `i` and new `j` share, counted with
   * multiplicity. Never decides whether a statement is reported; only which of several statements
   * with the same standing is taken as its partner, so that the finding names the statement that
   * really changed.
   */
  score(i: number, j: number): number {
    const left = new Map<string, number>();
    for (const token of this.oldHead[i]!) {
      left.set(token, (left.get(token) ?? 0) + 1);
    }
    let shared = 0;
    for (const token of this.newHead[j]!) {
      const count = left.get(token) ?? 0;
      if (count > 0) {
        left.set(token, count - 1);
        shared += 1;
      }
    }
    return shared;
  }
}

/**
 * `_same_group(old, new)`: same statement kind on the same table set (frozenset equality) - the
 * only ground two unpaired statements are ever compared on.
 */
function sameGroup(old: Unpaired, neu: Unpaired): boolean {
  return neu.key[0] === old.key[0] && sameSet(neu.key[1], old.key[1]);
}

/**
 * `_assign(olds, news, losses, skip_old, taken, twins_only)`: one-to-one partners for the old
 * statements not in `skipOld`, among the new ones not in `taken` (which is extended).
 *
 * Every eligible pair of a group is ranked and taken in that order. Twins: pairs that agree on the
 * sort order first (`gainsOrder`), which makes the number of twins the largest possible. Other
 * partners: the more conditions two statements have in common the earlier - a field list written
 * out in place of `*` moves the shared text to the wrong statement, a shared condition does not.
 * Then, for both, the more leading tokens the two share, then pairs in the same container, then
 * source order. Ranking all pairs instead of walking the old statements in object order is what
 * keeps a removed statement in an earlier method from taking the twin of a renamed one further
 * down. The rank is the reference's tuple `(first, -score, other container, i, j)`; no two entries
 * are equal, so the sort has one result.
 */
function assign(
  olds: readonly Unpaired[],
  news: readonly Unpaired[],
  losses: Losses,
  skipOld: ReadonlyMap<number, number>,
  taken: Set<number>,
  twinsOnly: boolean,
): Map<number, number> {
  const ranked: [number, number, number, number, number][] = [];
  olds.forEach((old, i) => {
    if (skipOld.has(i)) {
      return;
    }
    news.forEach((neu, j) => {
      if (taken.has(j) || !sameGroup(old, neu)) {
        return;
      }
      let first: number;
      if (twinsOnly) {
        const [removed, added, orderLost, opaque] = losses.of(i, j);
        if (removed > 0 || added > 0 || orderLost || opaque) {
          return;
        }
        first = losses.gainsOrder(i, j) ? 1 : 0;
      } else {
        first = -losses.shared(i, j);
      }
      ranked.push([first, -losses.score(i, j), neu.containerIndex !== old.containerIndex ? 1 : 0, i, j]);
    });
  });
  ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3] || a[4] - b[4]);
  const assigned = new Map<number, number>();
  for (const [, , , i, j] of ranked) {
    if (!assigned.has(i) && !taken.has(j)) {
      assigned.set(i, j);
      taken.add(j);
    }
  }
  return assigned;
}

/**
 * `_nearest(old, news, taken)`: a new statement worth showing next to an old one that has no
 * partner in its group. Display only; it never decides a severity. `new.key[1] & old.key[1]` is
 * "the two table sets share an element".
 */
function nearest(old: Unpaired, news: readonly Unpaired[], taken: ReadonlySet<number>): Statement | null {
  const sameKind = news.filter((neu, j) => !taken.has(j) && neu.key[0] === old.key[0]);
  const sharing = sameKind.filter((neu) => {
    for (const table of neu.key[1]) if (old.key[1].has(table)) return true;
    return false;
  });
  const pools = [
    sharing.filter((neu) => neu.containerIndex === old.containerIndex),
    sharing,
    sameKind.filter((neu) => neu.containerIndex === old.containerIndex),
  ];
  for (const pool of pools) {
    if (pool.length > 0) {
      return pool[0]!.stmt;
    }
  }
  return null;
}

/** `_delta(removed, added, order_lost, opaque)`: the sentences that say how the new statement differs. */
function delta(removed: number, added: number, orderLost: boolean, opaque: boolean): [string, string] {
  const partsEn: string[] = [];
  const partsDe: string[] = [];
  if (opaque) {
    partsEn.push(DB005_OR_EN);
    partsDe.push(DB005_OR_DE);
  } else if (removed > 0) {
    const [neutralEn, neutralDe] = db002Neutral(removed, added);
    partsEn.push(neutralEn);
    partsDe.push(neutralDe);
  } else if (added > 0) {
    const [addedEn, addedDe] = db005Added(added);
    partsEn.push(addedEn);
    partsDe.push(addedDe);
  }
  if (orderLost) {
    partsEn.push(DB005_ORDER_EN);
    partsDe.push(DB005_ORDER_DE);
  }
  return [partsEn.join(" "), partsDe.join(" ")];
}

/** DR-DB-005 - an old database statement without a counterpart (see the header). */
export function detectUnpaired(obj: AlignedObject, ctx: WaveContext): Finding[] {
  if (obj.family_old === null || obj.family_new === null) {
    return []; // deleted / new objects: DR-OBJ-001 / DR-OBJ-002
  }
  const olds = unpaired(obj, "old");
  if (olds.length === 0) {
    return [];
  }
  const news = unpaired(obj, "new");
  if (olds.length > UNPAIRED_LIMIT || news.length > UNPAIRED_LIMIT) {
    const first = olds[0]!;
    const [detailEn, detailDe] = db005Limit(olds.length, news.length);
    return [
      mk("DR-DB-005", obj, {
        detail_en: detailEn,
        detail_de: detailDe,
        old_ex: first.stmt.raw,
        new_ex: news.length > 0 ? news[0]!.stmt.raw : "",
        file: obj.containers[first.containerIndex]!.file,
        line: first.stmt.line_start,
      }),
    ];
  }
  const losses = new Losses(olds, news, objectNewStatements(obj));
  const taken = new Set<number>();
  // Pass 1 - twins. An old statement and a new one of its group with the SAME conditions and no
  // ORDER BY lost: a renamed or inline-declared target, a moved statement. The same, not "at
  // least": a new statement with more conditions may be an addition, and taking it as the partner
  // hid the real, weaker rewrite standing next to it.
  const twin = assign(olds, news, losses, new Map<number, number>(), taken, true);
  // Pass 2 - rewritten. Every old statement without a twin takes a statement of its group that is
  // still free.
  const partner = assign(olds, news, losses, twin, taken, false);
  // Pass 3 - doubt. A new statement that is still free and is weaker than an old one of its group
  // (no condition of its own, and a condition or the sort order missing) may be the real rewrite of
  // that old statement, and the statement taken for it - its twin, or a partner that kept every
  // condition and only gained some - an addition. That old statement is reported: the one in the
  // same container first, then the one the free statement shares most with.
  const keptAll = new Set<number>(twin.keys());
  for (const [i, j] of partner) {
    const [removed, , orderLost, opaque] = losses.of(i, j);
    if (removed === 0 && !orderLost && !opaque) {
      keptAll.add(i);
    }
  }
  const doubt = new Map<number, number>();
  news.forEach((neu, j) => {
    if (taken.has(j)) {
      return;
    }
    // The reference's rank tuple `(other container, -score, i)`, smallest first.
    let best: [number, number, number] | null = null;
    for (let i = 0; i < olds.length; i += 1) {
      const old = olds[i]!;
      if (!keptAll.has(i) || doubt.has(i) || !sameGroup(old, neu)) {
        continue;
      }
      const [removed, added, orderLost] = losses.of(i, j);
      if (added > 0 || !(removed > 0 || orderLost)) {
        continue; // a top-level OR is no excuse: `delta` says so
      }
      const rank: [number, number, number] = [neu.containerIndex !== old.containerIndex ? 1 : 0, -losses.score(i, j), i];
      if (best === null || (rank[0] - best[0] || rank[1] - best[1] || rank[2] - best[2]) < 0) {
        best = rank;
      }
    }
    if (best !== null) {
      doubt.set(best[2], j);
      taken.add(j);
    }
  });
  const findings: Finding[] = [];
  olds.forEach((old, i) => {
    if (twin.has(i) && !doubt.has(i)) {
      return;
    }
    const j = doubt.has(i) ? doubt.get(i) : partner.get(i);
    if (j !== undefined) {
      const neu = news[j]!;
      const [deltaEn, deltaDe] = delta(...losses.of(i, j));
      const doubtful = doubt.has(i);
      // Anchored at the new statement (`Evidence.line_start`: "in the NEW file when present"), so
      // that a finding about a statement that moved into a delivered file is not dropped with the
      // removal findings of an undelivered one.
      findings.push(mk("DR-DB-005", obj, {
        conf: old.confidence,
        detail_en: (doubtful ? DB005_DOUBT_EN : DB005_REWRITTEN_EN) + deltaEn + DB005_REVIEW_EN,
        detail_de: (doubtful ? DB005_DOUBT_DE : DB005_REWRITTEN_DE) + deltaDe + DB005_REVIEW_DE,
        old_ex: old.stmt.raw,
        new_ex: neu.stmt.raw,
        file: obj.containers[neu.containerIndex]!.file,
        line: neu.stmt.line_start,
      }));
      return;
    }
    const candidate = nearest(old, news, taken);
    // The wave-wide index is a flat set of statement texts: it can say that the text still exists
    // somewhere, never that it moved there. It adds a sentence and never lowers the finding.
    const present = movedContains(ctx.moved_index, old.stmt.normalized);
    findings.push(mk("DR-DB-005", obj, {
      conf: old.confidence,
      detail_en: DB005_GONE_EN + (candidate !== null ? DB005_NEAREST_EN : "") + (present ? DB005_PRESENT_EN : "") + DB005_GONE_REVIEW_EN,
      detail_de: DB005_GONE_DE + (candidate !== null ? DB005_NEAREST_DE : "") + (present ? DB005_PRESENT_DE : "") + DB005_GONE_REVIEW_DE,
      old_ex: old.stmt.raw,
      new_ex: candidate !== null ? candidate.raw : "",
      file: obj.containers[old.containerIndex]!.file,
      line: old.stmt.line_start,
    }));
  });
  return findings;
}
register("db_unpaired", detectUnpaired);
