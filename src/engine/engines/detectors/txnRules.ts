// Transaction-control detector: DR-TXN-001A, COMMIT WORK newly inside a SELECT loop
// (app/engines/detectors/txn_rules.py).
//
// `COMMIT WORK` closes every open database cursor; issued while a `SELECT...ENDSELECT` loop still
// iterates it raises a non-handleable exception, which is why this rule may FAIL on lexical
// evidence alone (spec 3c, statement-in-block membership backed by a keyword-documentation anchor).
// The reference's module docstring is the authority; in short:
// - A **multiset difference over containers**, not a statement-pair rule. For one container,
//   `commitsInSelect(side)` collects every `COMMIT` statement whose index falls inside any
//   `BlockSpan` of kind `SELECT_LOOP` of that side; per normalized text the findings are the
//   `new_count - old_count` newest occurrences when that is positive. A `COMMIT WORK` copied into a
//   second loop is therefore drift even when the same text already sat in another loop before.
// - Severity follows the container only (`failCapable` gates pairs and this rule pairs nothing):
//   MATCHED gives FAIL, RENAMED and ADDED give REVIEW with a note saying why; REMOVED containers are
//   skipped, the new state has nothing to warn about. An ADDED container has no old side, so every
//   new-side occurrence counts.
// - `BlockSpan` indices are container-relative; each side is read against its own statements.
// - Needs both families (`family_old`/`family_new`); the wave context is not consulted.
//
// Python semantics kept on purpose:
// - `Counter` is a `Map` keyed by the normalized text, a missing key reads as 0;
// - `sorted(by_normalized)` sorts the keys by code point (`sortedStr`), `sorted(loop_indices)` sorts
//   integers numerically;
// - `occurrences[-deficit:]` is `slice(-deficit)`; `deficit` is positive and at most the length;
// - `_quoted` counts code points (see the same helper in authLockRules.ts);
// - `container.match is ContainerMatchKind.REMOVED` compares the enum's string value.

import { newEvidence, newFinding, type Finding } from "../../models/audit";
import type { ContainerMatchKind, FindingSeverity, MatchConfidence } from "../../models/enums";
import type { Container, Statement } from "../../models/lexcore";
import { RULES_BY_ID } from "../../rules/catalogs";
import { pySplit, pyStrip, sortedStr } from "../../util/pycompat";
import type { AlignedContainer, AlignedObject, WaveContext } from "../align";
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

// --- detection ----------------------------------------------------------------------

/** `COMMIT WORK` / `COMMIT WORK AND WAIT` - never an `opaque` (native SQL) block. */
function isCommitWork(stmt: Statement): boolean {
  return !stmt.opaque && stmt.keyword === "COMMIT";
}

/**
 * Every COMMIT WORK statement inside a SELECT_LOOP span, in source-index order.
 *
 * Duplicates are kept: this feeds a multiset diff, so two identical `COMMIT WORK` statements in two
 * different loops of one side must both count. Nested or overlapping spans do not count a statement
 * twice (`loop_indices` is a set).
 */
function commitsInSelect(container: Container | null): Statement[] {
  if (container === null) {
    return [];
  }
  const loopIndices = new Set<number>();
  for (const span of container.blocks) {
    if (span.kind === "SELECT_LOOP") {
      for (let i = span.open_index; i < span.close_index + 1; i++) {
        loopIndices.add(i);
      }
    }
  }
  const out: Statement[] = [];
  for (const i of [...loopIndices].sort((a, b) => a - b)) {
    const stmt = container.statements[i]!;
    if (isCommitWork(stmt)) {
      out.push(stmt);
    }
  }
  return out;
}

/**
 * New-side COMMIT-in-loop occurrences whose count exceeds the old side's, per text.
 *
 * For a normalized text with `deficit = new_count - old_count > 0` the `deficit` newest (highest
 * source index) occurrences are reported, each citing its own raw text and line.
 */
function drifted(container: AlignedContainer): Statement[] {
  const newStmts = commitsInSelect(container.new);
  if (newStmts.length === 0) {
    return [];
  }
  const oldCounts = new Map<string, number>();
  for (const s of commitsInSelect(container.old)) {
    oldCounts.set(s.normalized, (oldCounts.get(s.normalized) ?? 0) + 1);
  }
  const byNormalized = new Map<string, Statement[]>();
  for (const stmt of newStmts) {
    const list = byNormalized.get(stmt.normalized);
    if (list === undefined) {
      byNormalized.set(stmt.normalized, [stmt]);
    } else {
      list.push(stmt);
    }
  }
  const out: Statement[] = [];
  for (const normalized of sortedStr(byNormalized.keys())) {
    const occurrences = byNormalized.get(normalized)!; // already in source-index order
    const deficit = occurrences.length - (oldCounts.get(normalized) ?? 0);
    if (deficit > 0) {
      for (const s of occurrences.slice(-deficit)) out.push(s);
    }
  }
  return out;
}

/**
 * Severity plus a (possibly empty) bilingual note explaining a REVIEW cap, per `AlignedContainer.match`.
 * MATCHED needs no caveat; REMOVED never reaches `finding` (skipped in the detector, and a lookup
 * miss would be the reference's KeyError).
 */
const SEVERITY_AND_NOTE: ReadonlyMap<ContainerMatchKind, readonly [FindingSeverity, string, string]> = new Map<
  ContainerMatchKind,
  readonly [FindingSeverity, string, string]
>([
  ["matched", ["fail", "", ""]],
  [
    "renamed",
    [
      "review",
      " \u2014 this container was paired with its old counterpart by content similarity " +
        "only (renamed), so the finding is capped at REVIEW.",
      " \u2014 dieser Container wurde nur \u00fcber Inhalts\u00e4hnlichkeit mit seinem Altstand-" +
        "Gegenst\u00fcck gepaart (umbenannt), daher auf REVIEW begrenzt.",
    ],
  ],
  [
    "added",
    [
      "review",
      " \u2014 this container is new in this wave with no old counterpart to compare " +
        "against, so this is an inventory of new code rather than a drift measurement, " +
        "capped at REVIEW.",
      " \u2014 dieser Container ist neu in dieser Welle ohne Altstand-Gegenst\u00fcck zum " +
        "Vergleich, daher ein Inventar von neuem Code statt einer Drift-Messung, auf " +
        "REVIEW begrenzt.",
    ],
  ],
]);

function finding(obj: AlignedObject, container: AlignedContainer, stmt: Statement): Finding {
  const entry = SEVERITY_AND_NOTE.get(container.match);
  if (entry === undefined) {
    // Python: _SEVERITY_AND_NOTE[container.match] raises KeyError (REMOVED is skipped by the caller).
    throw new Error(`_SEVERITY_AND_NOTE: no entry for ${JSON.stringify(container.match)}`);
  }
  const [sev, noteEn, noteDe] = entry;
  const detailEn =
    "COMMIT WORK is newly inside a SELECT...ENDSELECT loop in " +
    `${container.kind} ${container.name} of ${obj.obj_name} ` +
    `(${quoted(stmt.raw)} in ${container.file}) \u2014 COMMIT WORK closes every ` +
    "open database cursor and raises a non-handleable exception inside an " +
    `active SELECT loop (guaranteed runtime abort).${noteEn}`;
  const detailDe =
    "COMMIT WORK befindet sich neu innerhalb einer SELECT...ENDSELECT-" +
    `Schleife in ${container.kind} ${container.name} von ${obj.obj_name} ` +
    `(${quoted(stmt.raw, QUOTES_DE)} in ${container.file}) \u2014 COMMIT WORK ` +
    "schlie\u00dft jeden offenen Datenbank-Cursor und l\u00f6st innerhalb einer " +
    "aktiven SELECT-Schleife eine nicht behandelbare Ausnahme aus " +
    "(garantierter " +
    `Laufzeitabbruch).${noteDe}`;
  return mk("DR-TXN-001A", obj, {
    sev,
    detail_en: detailEn,
    detail_de: detailDe,
    new_ex: stmt.raw,
    file: container.file,
    line: stmt.line_start,
  });
}

export function detectCommitInSelect(obj: AlignedObject, ctx: WaveContext): Finding[] {
  void ctx; // part of the detector signature; this rule does not consult the wave context
  if (obj.family_old === null || obj.family_new === null) {
    return [];
  }
  const findings: Finding[] = [];
  for (const container of obj.containers) {
    if (container.match === "removed") {
      continue; // nothing in the new state to warn about
    }
    for (const stmt of drifted(container)) {
      findings.push(finding(obj, container, stmt));
    }
  }
  return findings;
}
register("txn_commit_in_select", detectCommitInSelect);
