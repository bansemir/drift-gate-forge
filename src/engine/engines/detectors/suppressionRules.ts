// New-suppression detector: DR-SUP-001 (app/engines/detectors/suppression_rules.py).
//
// The question is "was this suppression authored in this wave?", and only statement identity can
// answer it, not text identity: the counterpart is the one `alignObject` computed
// (`AlignedContainer.pairs`). Per new-side statement carrying an id, in container/pair order, and per
// id in code-point order (the reference's module docstring is the authority; the numbers are its):
// 1. the same (normalized, id) pair exists anywhere in the old object: nothing;
// 2. the aligned old counterpart already carried this id: nothing;
// 3. the statement's text is absent from this object's old side and `ctx.moved_index_old` has it:
//    REVIEW (the code came from another object of the wave). Checked before the counterpart cases,
//    and the "absent from this object's old side" guard is load-bearing: without it the statement's
//    own old-side occurrence would satisfy the old-wave index;
// 4. no old counterpart at all: a cataloged id gives FAIL, an uncataloged one REVIEW (`failCapable`
//    is deliberately not consulted);
// 5. the counterpart exists and reads the same: cataloged FAIL through `failCapable`, else REVIEW;
// 6. the counterpart exists and reads differently: REVIEW, never FAIL.
// Every finding carries `tags = ["sup:<ident>"]`. When one (normalized, id) pair occurs on several
// new-side statements, one finding is emitted and the least severe outcome wins (silence beats
// REVIEW beats FAIL). Needs both families.
//
// "Cataloged" means `SUPPRESSING_IDS`, which the reference defines in app/rules/suppression_ids.py as
// `frozenset(e.ident for e in SUPPRESSION_CATALOG if e.suppressing and not e.review_only)`; the
// port's catalog wrapper does not export it, so it is derived here the same way. Since catalog
// 2026-11-29.1 a third class exists beside "cataloged" and "unknown": `REVIEW_ONLY_IDS`, known ids
// that are explained with their catalog note and reported for review, never as a failure. It is
// tested before the other two. The entry's `kind` (pragma, pseudo, both) is not
// consulted by the reference at all: an id counts as cataloged whichever way it was written.
//
// Python semantics kept on purpose:
// - a tuple key (normalized, id) is two map levels, the text first and its ids below it, never one
//   key made of both (see `suppressionPairs`); `sorted(best)` is the texts in code-point order and,
//   inside each, the ids in code-point order, which is the order of the tuples;
// - `frozenset((*pragmas, *pseudo_comments))` drops duplicates; `sorted` of it is `sortedStr`;
// - `ident in _idents(old_stmt)` is a membership test, `old_stmt` may be absent (empty set);
// - `previous is None or outcome[0] < previous[0]` keeps the first occurrence unless a strictly
//   lower rank comes later (rank 0 = silent, 1 = REVIEW, 2 = FAIL);
// - `_quoted` counts code points (see the same helper in authLockRules.ts).

import { newEvidence, newFinding, type Finding } from "../../models/audit";
import type { FindingSeverity, MatchConfidence } from "../../models/enums";
import type { Statement } from "../../models/lexcore";
import { RULES_BY_ID, SUPPRESSION_CATALOG, type SuppressionEntry } from "../../rules/catalogs";
import { pySplit, pyStrip, sortedStr } from "../../util/pycompat";
import {
  failCapable,
  type AlignedContainer,
  type AlignedObject,
  type StatementPair,
  type WaveContext,
} from "../align";
import { movedContains } from "../movedIndex";
import { register } from "./registry";

/** `ENTRIES_BY_ID = {e.ident: e for e in SUPPRESSION_CATALOG}`: a later entry of an id wins. */
const ENTRIES_BY_ID: ReadonlyMap<string, SuppressionEntry> = new Map(
  SUPPRESSION_CATALOG.map((entry) => [entry.ident, entry]),
);

/** `SUPPRESSING_IDS`: ids whose new appearance can FAIL (subject to the policy's allow-list). */
const SUPPRESSING_IDS: ReadonlySet<string> = new Set(
  SUPPRESSION_CATALOG.filter((entry) => entry.suppressing && !entry.review_only).map((entry) => entry.ident),
);

/** `REVIEW_ONLY_IDS`: known ids that are reported for review with their catalog note, never as a failure. */
const REVIEW_ONLY_IDS: ReadonlySet<string> = new Set(
  SUPPRESSION_CATALOG.filter((entry) => entry.review_only).map((entry) => entry.ident),
);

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

/**
 * The (normalized statement text, suppression id) pairs across every container of one side, as the
 * ids of each text: the reference's `set[tuple[str, str]]`. The ids are the union of a statement's
 * pragmas and pseudo comments; `opaque` statements are skipped (a trailing `"#EC` after `ENDEXEC.`
 * does attach to one, so this skip is load-bearing). The text is one key and the ids are the keys
 * below it, never one key made of both: a statement with thousands of ids would otherwise put its
 * long text into thousands of keys, which V8 hashes by length alone from 16,384 units on, so the
 * keys collide and every probe compares the whole text.
 */
function suppressionPairs(containers: readonly AlignedContainer[], side: "old" | "new"): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const container of containers) {
    const c = container[side];
    if (c === null) {
      continue;
    }
    for (const stmt of c.statements) {
      if (stmt.opaque) {
        continue;
      }
      for (const ident of [...stmt.pragmas, ...stmt.pseudo_comments]) {
        let idents = out.get(stmt.normalized);
        if (idents === undefined) {
          idents = new Set<string>();
          out.set(stmt.normalized, idents);
        }
        idents.add(ident);
      }
    }
  }
  return out;
}

/** Normalized text of every non-opaque statement of one side, ids ignored. */
function normalizedTexts(containers: readonly AlignedContainer[], side: "old" | "new"): Set<string> {
  const out = new Set<string>();
  for (const container of containers) {
    const c = container[side];
    if (c === null) {
      continue;
    }
    for (const stmt of c.statements) {
      if (!stmt.opaque) {
        out.add(stmt.normalized);
      }
    }
  }
  return out;
}

/** `ident in _idents(stmt)`: the union of pragmas and pseudo comments, empty for no statement. */
function hasIdent(stmt: Statement | null, ident: string): boolean {
  if (stmt === null) {
    return false;
  }
  return stmt.pragmas.includes(ident) || stmt.pseudo_comments.includes(ident);
}

/** `sorted(_idents(stmt))`: the distinct ids of a statement in code-point order. */
function sortedIdents(stmt: Statement): string[] {
  return sortedStr(new Set([...stmt.pragmas, ...stmt.pseudo_comments]));
}

/**
 * Outcome ranks. Lower wins when the same (normalized, id) pair occurs several times - silence
 * beats REVIEW beats FAIL.
 */
const SILENT = 0;
const RANK_REVIEW = 1;
const RANK_FAIL = 2;

type Outcome = readonly [number, Finding | null];

const GOVERNED_EN = " SAP's governed alternative is the ATC exemption workflow.";
const GOVERNED_DE = " SAPs geregelte Alternative ist der ATC-Exemption-Workflow.";
const UNCATALOGED_EN =
  " The ID is not in the suppression catalog \u2014 unknown IDs are always " + "flagged, never silently dropped.";
const UNCATALOGED_DE =
  " Die ID steht nicht im Unterdr\u00fcckungskatalog \u2014 unbekannte IDs werden " + "immer markiert, nie stumm verworfen.";
/** `_KNOWN_EN.format(ident=..., note=...)` and its German twin: each name occurs once. */
function knownSuffix(ident: string, entry: SuppressionEntry): [string, string] {
  return [
    " Catalog note on " + ident + ": " + entry.note_en + ". A known suppression of this kind is reported for review, never as a failure \u2014 decide whether hiding this message is acceptable here.",
    " Kataloghinweis zu " + ident + ": " + entry.note_de + ". Eine bekannte Unterdr\u00fcckung dieser Art wird zur Pr\u00fcfung gemeldet, nie als Fehlschlag \u2014 entscheiden, ob das Ausblenden dieser Meldung hier vertretbar ist.",
  ];
}
const NOT_FAIL_CAPABLE_EN =
  " The container was paired by similarity only, so this is reported " + "for review instead of as a failure.";
const NOT_FAIL_CAPABLE_DE =
  " Der Container wurde nur \u00fcber \u00c4hnlichkeit gepaart, daher wird dies " + "zur Pr\u00fcfung statt als Fehlschlag gemeldet.";

function movedFinding(obj: AlignedObject, ident: string, stmt: Statement, file: string): Finding {
  return mk("DR-SUP-001", obj, {
    sev: "review",
    detail_en:
      `Suppression ${ident} on ${quoted(stmt.raw)} in ${file} of ` +
      `${obj.obj_name} \u2014 the statement is absent from this object's old ` +
      "state but present verbatim elsewhere in the old wave; the " +
      "suppression moved with the code, it was not newly authored here. " +
      "Verify.",
    detail_de:
      `Unterdr\u00fcckung ${ident} zu ${quoted(stmt.raw, QUOTES_DE)} in ` +
      `${file} von ${obj.obj_name} \u2014 die Anweisung fehlt im Altstand dieses ` +
      "Objekts, ist aber wortgleich an anderer Stelle der alten Welle " +
      "vorhanden; die Unterdr\u00fcckung ist mit dem Code verschoben, nicht " +
      "hier neu verfasst. Pr\u00fcfen.",
    new_ex: stmt.raw,
    file,
    line: stmt.line_start,
    tags: [`sup:${ident}`],
  });
}

function rewrittenFinding(obj: AlignedObject, ident: string, stmt: Statement, file: string, oldExcerpt: string): Finding {
  return mk("DR-SUP-001", obj, {
    sev: "review",
    // The heading is the rule's catalog title ("New check suppression added"), frozen in the
    // catalog; "possibly pre-existing" has to come first.
    detail_en:
      `Suppression ${ident} on ${quoted(stmt.raw)} in ${file} of ` +
      `${obj.obj_name} \u2014 possibly pre-existing: the statement was rewritten ` +
      "in this wave (its old " +
      `counterpart exists but reads differently and carried no ${ident}), so ` +
      "whether the suppression was authored here or migrated with the " +
      "rewritten code cannot be decided automatically. Reported for review " +
      "instead of as a failure; compare both statements.",
    detail_de:
      `Unterdr\u00fcckung ${ident} zu ${quoted(stmt.raw, QUOTES_DE)} in ${file} ` +
      `von ${obj.obj_name} \u2014 m\u00f6glicherweise nicht neu: die Anweisung wurde in ` +
      "dieser Welle umgeschrieben " +
      "(das alte Gegenst\u00fcck existiert, lautet aber anders und trug kein " +
      `${ident}); ob die Unterdr\u00fcckung hier verfasst wurde oder mit dem ` +
      "umgeschriebenen Code mitgewandert ist, l\u00e4sst sich nicht automatisch " +
      "entscheiden. Zur Pr\u00fcfung statt als Fehlschlag gemeldet; beide " +
      "Anweisungen vergleichen.",
    old_ex: oldExcerpt,
    new_ex: stmt.raw,
    file,
    line: stmt.line_start,
    tags: [`sup:${ident}`],
  });
}

/** The two "authored in this wave" cases (docstring 4 and 5) and their severity. */
function authoredFinding(
  obj: AlignedObject,
  ident: string,
  stmt: Statement,
  file: string,
  oldExcerpt: string,
  counterpartLess: boolean,
  mayFail: boolean,
): Outcome {
  let baseEn: string;
  let baseDe: string;
  if (counterpartLess) {
    baseEn =
      `New suppression ${ident} on ${quoted(stmt.raw)} in ${file} of ` +
      `${obj.obj_name} \u2014 the statement has no counterpart in this object's ` +
      "old state, so the suppression was authored together with it.";
    baseDe =
      `Neue Unterdr\u00fcckung ${ident} zu ${quoted(stmt.raw, QUOTES_DE)} in ` +
      `${file} von ${obj.obj_name} \u2014 die Anweisung hat kein Gegenst\u00fcck im ` +
      "Altstand dieses Objekts, die Unterdr\u00fcckung wurde also zusammen mit " +
      "ihr verfasst.";
  } else {
    baseEn =
      `New suppression ${ident} added to ${quoted(stmt.raw)} in ${file} of ` +
      `${obj.obj_name} \u2014 the statement itself is unchanged and carried no ` +
      `${ident} before.`;
    baseDe =
      `Neue Unterdr\u00fcckung ${ident} zu ${quoted(stmt.raw, QUOTES_DE)} in ` +
      `${file} von ${obj.obj_name} hinzugef\u00fcgt \u2014 die Anweisung selbst ist ` +
      `unver\u00e4ndert und trug vorher kein ${ident}.`;
  }
  let rank: number;
  let sev: FindingSeverity | null;
  let suffixEn: string;
  let suffixDe: string;
  if (REVIEW_ONLY_IDS.has(ident)) {
    // Known, behaviour-relevant, ordinary in hand-written code: explained, never FAIL.
    // `ENTRIES_BY_ID[ident]`: every review-only id is a catalog entry by construction.
    rank = RANK_REVIEW;
    sev = "review";
    [suffixEn, suffixDe] = knownSuffix(ident, ENTRIES_BY_ID.get(ident)!);
  } else if (!SUPPRESSING_IDS.has(ident)) {
    rank = RANK_REVIEW;
    sev = "review";
    suffixEn = UNCATALOGED_EN;
    suffixDe = UNCATALOGED_DE;
  } else if (mayFail) {
    rank = RANK_FAIL;
    sev = null; // `sev=None`: the rule's default severity
    suffixEn = GOVERNED_EN;
    suffixDe = GOVERNED_DE;
  } else {
    rank = RANK_REVIEW;
    sev = "review";
    suffixEn = GOVERNED_EN + NOT_FAIL_CAPABLE_EN;
    suffixDe = GOVERNED_DE + NOT_FAIL_CAPABLE_DE;
  }
  return [
    rank,
    mk("DR-SUP-001", obj, {
      sev,
      detail_en: baseEn + suffixEn,
      detail_de: baseDe + suffixDe,
      old_ex: oldExcerpt,
      new_ex: stmt.raw,
      file,
      line: stmt.line_start,
      tags: [`sup:${ident}`],
    }),
  ];
}

/** One occurrence, one verdict - the six cases of the module docstring, in order. */
function classify(
  obj: AlignedObject,
  ctx: WaveContext,
  container: AlignedContainer,
  pair: StatementPair,
  stmt: Statement,
  ident: string,
  oldTexts: ReadonlySet<string>,
): Outcome {
  const file = container.file;
  const oldStmt = pair.old;
  if (hasIdent(oldStmt, ident)) {
    return [SILENT, null]; // 2: rode along
  }
  if (!oldTexts.has(stmt.normalized) && movedContains(ctx.moved_index_old, stmt.normalized)) {
    // 3: the text exists nowhere in THIS object's old side but somewhere in the old wave - the code
    // moved in from another object. Checked before the counterpart cases on purpose: the aligner
    // may still have paired the statement positionally with an unrelated old statement.
    return [RANK_REVIEW, movedFinding(obj, ident, stmt, file)];
  }
  if (oldStmt === null) {
    // 4: counterpart-less. `fail_capable` is deliberately NOT consulted.
    return authoredFinding(obj, ident, stmt, file, "", true, true);
  }
  if (oldStmt.normalized !== stmt.normalized) {
    return [RANK_REVIEW, rewrittenFinding(obj, ident, stmt, file, oldStmt.raw)]; // 6
  }
  return authoredFinding(obj, ident, stmt, file, oldStmt.raw, false, failCapable(container, pair)); // 5
}

export function detectNewSuppression(obj: AlignedObject, ctx: WaveContext): Finding[] {
  if (obj.family_old === null || obj.family_new === null) {
    return [];
  }
  const oldPairs = suppressionPairs(obj.containers, "old");
  const oldTexts = normalizedTexts(obj.containers, "old");
  // `best[(normalized, ident)]` as text -> id -> outcome; the tuple is the two levels.
  const best = new Map<string, Map<string, Outcome>>();
  for (const container of obj.containers) {
    for (const pair of container.pairs) {
      const stmt = pair.new;
      if (stmt === null || stmt.opaque) {
        continue;
      }
      const oldIdents = oldPairs.get(stmt.normalized);
      for (const ident of sortedIdents(stmt)) {
        if (oldIdents !== undefined && oldIdents.has(ident)) {
          continue; // 1: pre-existing pair
        }
        const outcome = classify(obj, ctx, container, pair, stmt, ident, oldTexts);
        let byIdent = best.get(stmt.normalized);
        if (byIdent === undefined) {
          byIdent = new Map<string, Outcome>();
          best.set(stmt.normalized, byIdent);
        }
        const previous = byIdent.get(ident);
        if (previous === undefined || outcome[0] < previous[0]) {
          byIdent.set(ident, outcome);
        }
      }
    }
  }
  // `sorted(best)`: the (normalized, id) tuples in code-point order - the texts, then the ids of each.
  const out: Finding[] = [];
  for (const normalized of sortedStr(best.keys())) {
    const byIdent = best.get(normalized)!;
    for (const ident of sortedStr(byIdent.keys())) {
      const finding = byIdent.get(ident)![1];
      if (finding !== null) {
        out.push(finding);
      }
    }
  }
  return out;
}
register("sup_new", detectNewSuppression);
