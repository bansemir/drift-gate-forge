// Authorization and lock removal detectors: DR-AUTH-001 and DR-LCK-001
// (app/engines/detectors/auth_lock_rules.py).
//
// Both rules are **object-wide count comparisons**, not statement-pair rules: they collect the
// normalized statements matching a keyword criterion across *every* container of the object, old
// side against new side. An AUTHORITY-CHECK moved from one method to another inside the same object
// leaves the object-wide count unchanged and produces no finding for the move itself. The
// reference's module docstring is the authority; in short:
// - Two quantities, two severities. The FAIL criterion is only "the object-wide total decreased"
//   (`count_decreased`: `total_new < total_old`), reported at the rule's default severity. A text
//   that vanished while the total did not fall means the check was *modified* (REVIEW, with words
//   that claim no removal).
// - Statements of the class test include ("testclasses" files) are not production code: they count
//   in neither the old nor the new total, and they are no place a statement "moved" to
//   (`movedContainsProduction`). For the old side the file of a container is `old_file || file`
//   (a method may move from the production file into the test include and is paired by rename).
//   A copy of the vanished statement in the new side's test include is named in the removal text.
// - Before a removal is reported at the default severity, the wave-wide `ctx.moved_index` (every
//   normalized NEW-side production statement of the whole wave, test includes left out) is
//   consulted: if the vanished text is found there, the finding is downgraded to REVIEW. The index is consulted only for a decreased count,
//   never on the modified branch, and never the old-side index.
// - Both rules need both families (`family_old`/`family_new`); a one-sided object yields nothing.
//
// Python semantics kept on purpose:
// - `Counter` is a `Map` keyed by the normalized text, iterated in first-insertion order; a missing
//   key reads as 0 (`new_counts.get(n, 0)`); `sorted(old_counts)` sorts the keys by code point;
// - `first.setdefault(n, (stmt, file))` keeps the first (statement, file) seen per text, in
//   container-list order, and does not overwrite;
// - `_quoted` counts code points: the length limit, the slice and `rfind` work on code points
//   (iterated by code point), whitespace runs collapse with Python's whitespace set (`pySplit`);
// - `literal[1:].upper().startswith(("ENQUEUE_", "DEQUEUE_"))` is `pyUpper` on the literal without
//   its first character and a tuple of prefixes;
// - `len(literal) < 2` is the same test in code points and in UTF-16 units here: the literal is
//   known to start with `'` (checked after), so only a literal of exactly one `'` is shorter;
// - `range(deficit)` yields one entry per vanished occurrence, as in the reference.

import { newEvidence, newFinding, type Finding } from "../../models/audit";
import type { FindingSeverity, MatchConfidence } from "../../models/enums";
import type { Statement } from "../../models/lexcore";
import type { ObjectFamily } from "../../models/parsed";
import { RULES_BY_ID } from "../../rules/catalogs";
import { pySplit, pyStrip, pyUpper, sortedStr } from "../../util/pycompat";
import type { AlignedObject, WaveContext } from "../align";
import { movedContainsProduction } from "../movedIndex";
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

// --- statement quotation --------------------------------------------------------------

/** Longest single-line statement quotation embedded in a detail sentence. */
const QUOTE_LIMIT = 120;

/** Quotation marks per language: English U+201C/U+201D, German U+201E/U+201C. */
const QUOTES_EN: readonly [string, string] = ["\u201c", "\u201d"];
const QUOTES_DE: readonly [string, string] = ["\u201e", "\u201c"];

/**
 * `_quoted(raw, quotes, limit)`: a (possibly multi-line) ABAP statement as a one-line quotation.
 *
 * Whitespace runs collapse to single spaces (`" ".join(raw.split())`), an over-long statement is
 * cut at a word boundary with an ellipsis, the result is wrapped in the language's quotation marks.
 * Every length and index here counts code points, as in Python: the cut may not split a surrogate
 * pair, and a character outside the Basic Multilingual Plane counts once.
 */
function quoted(raw: string, quotes: readonly [string, string] = QUOTES_EN, limit: number = QUOTE_LIMIT): string {
  let collapsed = pySplit(raw).join(" ");
  // `len(collapsed) > limit`, then `collapsed[:limit]`: the first `limit` code points are read, and a
  // `limit + 1`-th one means "over the limit" - no array of every code point of a long statement.
  const head: string[] = [];
  let over = false;
  for (const ch of collapsed) {
    if (head.length === limit) {
      over = true;
      break;
    }
    head.push(ch);
  }
  if (over) {
    const cut = head.lastIndexOf(" "); // `head.rfind(" ")`, -1 when there is no space
    // `(head[:cut] if cut > limit // 2 else head).rstrip() + "..."`. `collapsed` neither starts nor
    // ends with whitespace and holds no whitespace but single spaces, so `pyStrip` (both ends) is
    // `rstrip` here.
    const kept = cut > Math.floor(limit / 2) ? head.slice(0, cut) : head;
    collapsed = pyStrip(kept.join("")) + "\u2026";
  }
  return `${quotes[0]}${collapsed}${quotes[1]}`;
}

// --- matching -----------------------------------------------------------------------

const LOCK_PREFIXES: readonly string[] = ["ENQUEUE_", "DEQUEUE_"];

type Match = (stmt: Statement) => boolean;

function isAuthorityCheck(stmt: Statement): boolean {
  return stmt.keyword === "AUTHORITY-CHECK";
}

/**
 * `CALL FUNCTION 'ENQUEUE_...'` / `'DEQUEUE_...'` - token-based, opaque-safe: a literal token
 * starting with `'ENQUEUE_` or `'DEQUEUE_`, never a raw-substring search of the whole statement.
 */
function isLockCall(stmt: Statement): boolean {
  const tokens = stmt.tokens;
  if (tokens.length < 3 || tokens[0] !== "CALL" || tokens[1] !== "FUNCTION") {
    return false;
  }
  const literal = tokens[2]!;
  if (literal.length < 2 || !literal.startsWith("'")) {
    return false;
  }
  const rest = pyUpper(literal.slice(1));
  return LOCK_PREFIXES.some((prefix) => rest.startsWith(prefix));
}

interface Collected {
  counts: Map<string, number>;
  first: Map<string, readonly [Statement, string]>;
}

/** `{blob.name for blob in family.files.values() if blob.role is FileRole.TESTCLASSES}`. */
function testFilesOf(family: ObjectFamily | null): Set<string> {
  const names = new Set<string>();
  if (family === null) {
    return names;
  }
  for (const blob of family.files.values()) {
    if (blob.role === "testclasses") {
      names.add(blob.name);
    }
  }
  return names;
}

/**
 * Multiset of normalized statements matching `match` across every container of the object on one
 * side - object-wide, not statement-pair - plus the first (statement, file) seen per text.
 * `opaque` statements are skipped. Statements of the class test include are not production code
 * and are left out: they count in neither the old nor the new total.
 */
function collect(obj: AlignedObject, side: "old" | "new", match: Match): Collected {
  const counts = new Map<string, number>();
  const first = new Map<string, readonly [Statement, string]>();
  const testFiles = testFilesOf(side === "old" ? obj.family_old : obj.family_new);
  for (const container of obj.containers) {
    const c = container[side];
    if (c === null) {
      continue;
    }
    // `container.old_file or container.file` for the old side (`or`: an empty string falls through)
    const sideFile = side === "old" ? container.old_file || container.file : container.file;
    if (testFiles.has(sideFile)) {
      continue;
    }
    for (const stmt of c.statements) {
      if (stmt.opaque || !match(stmt)) {
        continue;
      }
      counts.set(stmt.normalized, (counts.get(stmt.normalized) ?? 0) + 1);
      if (!first.has(stmt.normalized)) {
        first.set(stmt.normalized, [stmt, sideFile]);
      }
    }
  }
  return { counts, first };
}

/** `_test_include_copies`: normalized matching statements of the NEW side's test include (not production code). */
function testIncludeCopies(obj: AlignedObject, match: Match): Set<string> {
  const copies = new Set<string>();
  const family = obj.family_new;
  if (family === null) {
    return copies;
  }
  const testFiles = testFilesOf(family);
  for (const container of obj.containers) {
    if (container.new === null || !testFiles.has(container.file)) {
      continue;
    }
    for (const s of container.new.statements) {
      if (!s.opaque && match(s)) {
        copies.add(s.normalized);
      }
    }
  }
  return copies;
}

/** One occurrence of a normalized statement text that the new side no longer carries. */
interface Vanished {
  normalized: string;
  stmt: Statement;
  file: string;
  total_old: number;
  total_new: number;
}

/** `_Vanished.count_decreased`. */
function countDecreased(entry: Vanished): boolean {
  return entry.total_new < entry.total_old;
}

/**
 * Normalized statements whose old-side count exceeds the new-side count, one entry per vanished
 * occurrence, in sorted-normalized-text order.
 */
function vanishedStatements(obj: AlignedObject, match: Match): Vanished[] {
  const old = collect(obj, "old", match);
  const neu = collect(obj, "new", match);
  let totalOld = 0;
  for (const n of old.counts.values()) totalOld += n;
  let totalNew = 0;
  for (const n of neu.counts.values()) totalNew += n;
  const vanished: Vanished[] = [];
  for (const normalized of sortedStr(old.counts.keys())) {
    const deficit = old.counts.get(normalized)! - (neu.counts.get(normalized) ?? 0);
    if (deficit <= 0) {
      continue;
    }
    const [stmt, file] = old.first.get(normalized)!;
    for (let i = 0; i < deficit; i++) {
      vanished.push({ normalized, stmt, file, total_old: totalOld, total_new: totalNew });
    }
  }
  return vanished;
}

/** The per-rule nouns the three detail sentences are composed from. */
interface Labels {
  singular_en: string;
  singular_de: string;
  plural_en: string;
  plural_de: string;
  confirm_en: string;
  confirm_de: string;
}

const AUTH_LABELS: Labels = {
  singular_en: "AUTHORITY-CHECK",
  singular_de: "AUTHORITY-CHECK",
  plural_en: "AUTHORITY-CHECK statements",
  plural_de: "AUTHORITY-CHECK-Anweisungen",
  confirm_en: "confirm that the modified check does not weaken the authorization",
  confirm_de: "pr\u00fcfen, ob die ge\u00e4nderte Pr\u00fcfung die Berechtigung abschw\u00e4cht",
};
const LOCK_LABELS: Labels = {
  singular_en: "ENQUEUE/DEQUEUE lock call",
  singular_de: "ENQUEUE-/DEQUEUE-Sperraufruf",
  plural_en: "ENQUEUE/DEQUEUE lock calls",
  plural_de: "ENQUEUE-/DEQUEUE-Sperraufrufe",
  confirm_en: "confirm that the modified call still locks the same object",
  confirm_de: "pr\u00fcfen, ob der ge\u00e4nderte Aufruf dasselbe Objekt sperrt",
};

function finding(ruleId: string, obj: AlignedObject, entry: Vanished, moved: boolean, labels: Labels, testCopy: boolean): Finding {
  const stmt = entry.stmt;
  const file = entry.file;
  if (!countDecreased(entry)) {
    // The object still holds at least as many of these statements as before - the check was
    // rewritten, not dropped. The connective follows the actual relation.
    let relationEn: string;
    let relationDe: string;
    if (entry.total_new === entry.total_old) {
      relationEn = `is unchanged (${entry.total_old} before, ${entry.total_new} after)`;
      relationDe = `unver\u00e4ndert (${entry.total_old} vorher, ` + `${entry.total_new} nachher)`;
    } else {
      relationEn = `has not decreased (${entry.total_old} before, ` + `${entry.total_new} after)`;
      relationDe = `nicht gesunken (${entry.total_old} vorher, ` + `${entry.total_new} nachher)`;
    }
    return mk(ruleId, obj, {
      sev: "review",
      detail_en:
        `${labels.singular_en} changed, not removed, in ${obj.obj_name}: ` +
        `${quoted(stmt.raw)} in ${file} no longer occurs in this exact form, ` +
        `but the object-wide count of ${labels.plural_en} ${relationEn}. ` +
        "The heading is this rule's catalog title; this instance is a " +
        `modification \u2014 ${labels.confirm_en}.`,
      detail_de:
        `${labels.singular_de} in ${obj.obj_name} ge\u00e4ndert, nicht entfernt: ` +
        `${quoted(stmt.raw, QUOTES_DE)} in ${file} kommt in genau dieser ` +
        `Form nicht mehr vor, die objektweite Anzahl der ${labels.plural_de} ` +
        `ist jedoch ${relationDe}. Die \u00dcberschrift ist der Katalogtitel ` +
        `dieser Regel; hier liegt eine \u00c4nderung vor \u2014 ${labels.confirm_de}.`,
      old_ex: stmt.raw,
      file,
      line: stmt.line_start,
    });
  }
  if (moved) {
    return mk(ruleId, obj, {
      sev: "review",
      detail_en:
        `${labels.singular_en} removed from ${obj.obj_name} ` +
        `(${quoted(stmt.raw)} in ${file}; object-wide count of ` +
        `${labels.plural_en} fell from ${entry.total_old} to ` +
        `${entry.total_new}) but found verbatim elsewhere in the new wave \u2014 ` +
        "moved elsewhere in the wave; verify the call path.",
      detail_de:
        `${labels.singular_de} aus ${obj.obj_name} entfernt ` +
        `(${quoted(stmt.raw, QUOTES_DE)} in ${file}; objektweite Anzahl der ` +
        `${labels.plural_de} von ${entry.total_old} auf ${entry.total_new} ` +
        "gesunken), aber wortgleich an anderer Stelle der neuen Welle " +
        "gefunden \u2014 an andere Stelle der Welle verschoben; Aufrufpfad " +
        "pr\u00fcfen.",
      old_ex: stmt.raw,
      file,
      line: stmt.line_start,
    });
  }
  // A copy in the test include is not production code and does not count (E4); say so.
  const noteEn = testCopy ? " (a copy in the test include does not count)" : "";
  const noteDe = testCopy ? " (eine Kopie im Test-Include z\u00e4hlt nicht)" : "";
  return mk(ruleId, obj, {
    detail_en:
      `${labels.singular_en} removed from ${obj.obj_name}: the object-wide ` +
      `count of ${labels.plural_en} fell from ${entry.total_old} to ` +
      `${entry.total_new}, and ${quoted(stmt.raw)} in ${file} is no longer ` +
      `present in the production code of the new export${noteEn}.`,
    detail_de:
      `${labels.singular_de} aus ${obj.obj_name} entfernt: die objektweite ` +
      `Anzahl der ${labels.plural_de} ist von ${entry.total_old} auf ` +
      `${entry.total_new} gesunken, und ${quoted(stmt.raw, QUOTES_DE)} in ` +
      `${file} ist im Produktivcode des neuen Exports nicht mehr ` +
      `vorhanden${noteDe}.`,
    old_ex: stmt.raw,
    file,
    line: stmt.line_start,
  });
}

/** Shared body of both detectors - the two rules differ only in id, matcher and nouns. */
function detect(ruleId: string, obj: AlignedObject, ctx: WaveContext, match: Match, labels: Labels): Finding[] {
  if (obj.family_old === null || obj.family_new === null) {
    return [];
  }
  const findings: Finding[] = [];
  const testCopies = testIncludeCopies(obj, match);
  for (const entry of vanishedStatements(obj, match)) {
    // `entry.count_decreased and ctx.moved_index.contains_production(...)`: the index is consulted
    // only for a decreased count, and only the NEW-side one.
    const moved = countDecreased(entry) && movedContainsProduction(ctx.moved_index, entry.normalized);
    findings.push(finding(ruleId, obj, entry, moved, labels, testCopies.has(entry.normalized)));
  }
  return findings;
}

export function detectAuthCount(obj: AlignedObject, ctx: WaveContext): Finding[] {
  return detect("DR-AUTH-001", obj, ctx, isAuthorityCheck, AUTH_LABELS);
}
register("auth_count", detectAuthCount);

export function detectLockCount(obj: AlignedObject, ctx: WaveContext): Finding[] {
  return detect("DR-LCK-001", obj, ctx, isLockCall, LOCK_LABELS);
}
register("lock_count", detectLockCount);
