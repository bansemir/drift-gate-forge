// Container and statement alignment with an explicit match confidence (app/engines/align.py,
// spec 5a).
//
// Every downstream detector reads the `MatchConfidence` assigned here, and the FAIL-precision
// doctrine (spec 3c) hangs off it: a FAIL finding may only be raised on a statement pair whose
// confidence is `exact` or `unique`. `ambiguous` and `unmatched` cap a finding at REVIEW. Two
// consequences are load-bearing and must survive any future edit:
// - `unique` is reserved for key-based DB matches. A DB statement never earns `unique` from
//   positional alignment, so a `SELECT` whose `FROM` table changed comes out
//   `ambiguous`/`unmatched` and can never produce a cross-table false FAIL (DR-DB-001).
// - A `renamed` container is not FAIL-capable. Its statements are paired exactly like a
//   `matched` container's - the container's `match` kind is how detectors learn to demote.
//
// `opaque` statements (`EXEC SQL ... ENDEXEC`) pair only with other opaque statements and never
// receive `unique`: native SQL is outside every rule's competence.
//
// `AlignedContainer.old`/`.new` hold the `Container` objects verbatim, so `Container.blocks` keeps
// its container-relative indices into `Container.statements` (NOT into `.pairs`).
//
// Python semantics kept on purpose:
// - the dicts keyed by tuples are Maps keyed by a canonical string, iterated in insertion order as
//   the reference iterates its dicts: (file, kind, name) and the `db_key` triple
//   (kind, frozenset of tables, target) as JSON arrays, the tables sorted by code point (frozenset
//   equality is by content); (normalized, opaque) as the flag followed by the text;
// - the sets of indices (`used_old`, `used_new`) are membership tests only, never iterated;
// - `sorted(family.files.values(), key=lambda b: b.name)` and `sorted(entries, key=sort_key)` are
//   stable sorts, by cmpStr resp. by the (int, int, int) key compared numerically;
//   `candidates.sort()` orders the (-ratio, i, j) tuples by the exact double, then numerically;
// - `zip(olds, news, strict=False)` stops at the shorter list; `olds[len(news):]` is the surplus of
//   `olds` (empty when it is not the longer one), and likewise for `news`;
// - `SequenceMatcher(None, x, y, autojunk=False)` is `new SequenceMatcher(x, y)`. A body string is
//   handed to it as its code points (`Array.from`), which is what the class does with a string.
// The reference's dataclasses are interfaces; their defaults are noted at the fields.

import type { ContainerMatchKind, MatchConfidence, ObjectChange, ObjType } from "../models/enums";
import type { Container, Statement } from "../models/lexcore";
import type { ObjectFamily } from "../models/parsed";
import { splitContainers } from "../lang/containers";
import { lex } from "../lang/lexer";
import { dbKey } from "../lang/whereClause";
import { cmpStr, sortedStr } from "../util/pycompat";
import { SequenceMatcher } from "../util/sequenceMatcher";
import { LEXABLE_ROLES, type MovedIndex } from "./movedIndex";

/** Minimum `SequenceMatcher` ratio at which two left-over containers count as a rename. */
export const RENAME_RATIO = 0.6;

export interface StatementPair {
  old: Statement | null;
  new: Statement | null;
  confidence: MatchConfidence;
}

export interface AlignedContainer {
  name: string;
  kind: string;
  match: ContainerMatchKind;
  old: Container | null;
  new: Container | null;
  file: string; // source filename of the container (new side when present); default ""
  pairs: StatementPair[]; // default []
}

export interface AlignedObject {
  obj_type: ObjType;
  obj_name: string;
  change: ObjectChange;
  family_old: ObjectFamily | null;
  family_new: ObjectFamily | null;
  containers: AlignedContainer[]; // default []
}

/** Wave-wide services detectors may consult. */
export interface WaveContext {
  moved_index: MovedIndex; // NEW side; default an empty index
  moved_index_old: MovedIndex; // OLD side; default an empty index
}

/** Confidences a FAIL finding may be sourced from (spec 3c). */
export const FAIL_CAPABLE_CONFIDENCES: ReadonlySet<MatchConfidence> = new Set<MatchConfidence>(["exact", "unique"]);

/**
 * A pair may source a FAIL only inside a MATCHED container and only at exact/unique.
 *
 * The single gate every FAIL-capable detector must pass a pair through before raising at
 * severity `fail`. It folds the two independent halves of the FAIL-precision doctrine into one
 * call:
 * - the *statement* half - `ambiguous`/`unmatched` pairs cap a finding at REVIEW;
 * - the *container* half - a `renamed` container's statements are paired exactly like a
 *   `matched` container's and legitimately carry `exact`/`unique`, so the demotion for a renamed
 *   (or added/removed) container lives here and nowhere else.
 *
 * Detectors stay free to emit REVIEW/INFO findings on pairs this rejects.
 */
export function failCapable(container: AlignedContainer, pair: StatementPair): boolean {
  return container.match === "matched" && FAIL_CAPABLE_CONFIDENCES.has(pair.confidence);
}

// --- side inventory -----------------------------------------------------------------

/**
 * One container of one side, together with the file it was read from.
 *
 * The file is part of the identity key: a class may implement `METHOD constructor` in its main
 * source *and* in `locals_imp`, and pairing those two across sides would be a silent mis-match.
 * The basename doubles as the "file role or FM name" qualifier the spec asks for - it carries the
 * role for class parts and the FM name for `FUGR` includes, and it is identical on both sides for
 * the same file.
 */
interface SideContainer {
  key: string; // the tuple (file, kind, name), as a JSON array
  container: Container;
  file: string;
}

/** Lex every ABAP file of the family and split it into containers, files sorted. */
function collect(family: ObjectFamily | null): SideContainer[] {
  const out: SideContainer[] = [];
  if (family === null) {
    return out;
  }
  // Sorted on `blob.name` - the very field the identity key is built from - so the traversal
  // order and the container identity can never drift apart. (A stable sort, as Python's.)
  const blobs = [...family.files.values()].sort((a, b) => cmpStr(a.name, b.name));
  for (const blob of blobs) {
    if (!LEXABLE_ROLES.has(blob.role) || !blob.text) {
      continue;
    }
    for (const container of splitContainers(lex(blob.text))) {
      out.push({
        key: JSON.stringify([blob.name, container.kind, container.name]),
        container,
        file: blob.name,
      });
    }
  }
  return out;
}

function body(container: Container): string {
  return container.statements.map((st) => st.normalized).join("\n");
}

// --- container matching -------------------------------------------------------------

/**
 * Pair containers whose (file, kind, name) key is identical, in source order.
 *
 * A duplicated key (two `FORM`s of the same name in one file - malformed, but possible in a
 * hand-edited export) consumes one counterpart each; the surplus stays a left-over and can still
 * be picked up by the similarity pass.
 */
function matchByKey(old: readonly SideContainer[], neu: readonly SideContainer[]): [number, number][] {
  const buckets = new Map<string, number[]>();
  neu.forEach((sideNew, j) => {
    let bucket = buckets.get(sideNew.key);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(sideNew.key, bucket);
    }
    bucket.push(j);
  });
  const cursor = new Map<string, number>();
  const matched: [number, number][] = [];
  old.forEach((sideOld, i) => {
    const bucket = buckets.get(sideOld.key) ?? [];
    const position = cursor.get(sideOld.key) ?? 0;
    if (position >= bucket.length) {
      return; // continue
    }
    cursor.set(sideOld.key, position + 1);
    matched.push([i, bucket[position]!]);
  });
  return matched;
}

/**
 * Greedy best-first rename pairing over the left-over containers.
 *
 * Only containers of the same kind are considered - a `FORM` is never "renamed" into a `METHOD`,
 * and the `TOPLEVEL` pseudo-container never absorbs a procedure. Candidates are ranked by
 * descending ratio with the source positions as tie-breakers, so the result is independent of
 * dict/set iteration order.
 */
function matchBySimilarity(
  old: readonly SideContainer[],
  neu: readonly SideContainer[],
  oldLeft: readonly number[],
  newLeft: readonly number[],
): [number, number][] {
  // The reference joins `_body(...)` afresh for every (i, j); each body is a pure function of its
  // container, so it is built once per left-over container here, as the code points the matcher
  // takes a string apart into. The comparisons below are unchanged.
  const oldBodies = new Map<number, string[]>();
  for (const i of oldLeft) oldBodies.set(i, Array.from(body(old[i]!.container)));
  const newBodies = new Map<number, string[]>();
  for (const j of newLeft) newBodies.set(j, Array.from(body(neu[j]!.container)));

  const candidates: [number, number, number][] = [];
  for (const i of oldLeft) {
    for (const j of newLeft) {
      if (old[i]!.container.kind !== neu[j]!.container.kind) {
        continue;
      }
      // autojunk off: it is a speed heuristic that discards characters occurring in more than 1%
      // of a sequence of 200+ elements - i.e. it would silently distort the ratio of every
      // real-world method body, and with it the 0.6 threshold.
      const matcher = new SequenceMatcher(oldBodies.get(i)!, newBodies.get(j)!);
      // Both quick ratios are documented *upper bounds* on ratio(), so skipping on them cannot
      // change which candidates qualify - it only keeps this quadratic scan affordable when a
      // file has many left-over containers on both sides.
      if (matcher.realQuickRatio() < RENAME_RATIO || matcher.quickRatio() < RENAME_RATIO) {
        continue;
      }
      const ratio = matcher.ratio();
      if (ratio >= RENAME_RATIO) {
        candidates.push([-ratio, i, j]);
      }
    }
  }
  // candidates.sort(): the tuples (-ratio, i, j), the double first, then the positions.
  candidates.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || a[2] - b[2]));
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();
  const renamed: [number, number][] = [];
  for (const [, i, j] of candidates) {
    if (usedOld.has(i) || usedNew.has(j)) {
      continue;
    }
    usedOld.add(i);
    usedNew.add(j);
    renamed.push([i, j]);
  }
  return renamed;
}

/** Exact-key matches, then renames, then the single-sided remainder. */
function matchContainers(
  old: readonly SideContainer[],
  neu: readonly SideContainer[],
): Triple<ContainerMatchKind>[] {
  const entries: Triple<ContainerMatchKind>[] = [];
  const matched = matchByKey(old, neu);
  const usedOld = new Set(matched.map(([i]) => i));
  const usedNew = new Set(matched.map(([, j]) => j));
  for (const [i, j] of matched) entries.push([i, j, "matched"]);

  const oldLeft: number[] = [];
  for (let i = 0; i < old.length; i++) if (!usedOld.has(i)) oldLeft.push(i);
  const newLeft: number[] = [];
  for (let j = 0; j < neu.length; j++) if (!usedNew.has(j)) newLeft.push(j);
  for (const [i, j] of matchBySimilarity(old, neu, oldLeft, newLeft)) {
    entries.push([i, j, "renamed"]);
    usedOld.add(i);
    usedNew.add(j);
  }

  for (let i = 0; i < old.length; i++) if (!usedOld.has(i)) entries.push([i, null, "removed"]);
  for (let j = 0; j < neu.length; j++) if (!usedNew.has(j)) entries.push([null, j, "added"]);
  return entries;
}

// --- statement matching -------------------------------------------------------------

/** (old index, new index, payload); Python's `_Triple` when the payload is a confidence. */
type Triple<T> = [number | null, number | null, T];

/** The tuple (normalized, opaque) as one string: the flag, then the text. */
function identityKey(st: Statement): string {
  return (st.opaque ? "1" : "0") + st.normalized;
}

/**
 * Stage (a): identical normalized statements, greedy and in source order.
 *
 * `opaque` is part of the bucket key, so an opaque statement can never be joined to a plain ABAP
 * statement even if their normalized text were to coincide.
 */
function pairIdentical(old: readonly Statement[], neu: readonly Statement[]): [number, number][] {
  const buckets = new Map<string, number[]>();
  neu.forEach((st, j) => {
    const key = identityKey(st);
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(key, bucket);
    }
    bucket.push(j);
  });
  const cursor = new Map<string, number>();
  const exact: [number, number][] = [];
  old.forEach((st, i) => {
    const key = identityKey(st);
    const bucket = buckets.get(key) ?? [];
    const position = cursor.get(key) ?? 0;
    if (position >= bucket.length) {
      return; // continue
    }
    cursor.set(key, position + 1);
    exact.push([i, bucket[position]!]);
  });
  return exact;
}

/** The `db_key` tuple (kind, frozenset of tables, target) as one string, equal iff the tuples are. */
function dbKeyString(key: [string, Set<string>, string]): string {
  return JSON.stringify([key[0], sortedStr(key[1]), key[2]]);
}

/**
 * Remaining Open-SQL statements grouped by `db_key`, in first-appearance order.
 *
 * `opaque` is skipped here rather than relying on `dbKey` returning null for `EXEC SQL` blocks:
 * the "never UNIQUE for native SQL" invariant belongs to this module and must not depend on
 * another module keeping its side of the bargain.
 */
function dbGroups(statements: readonly Statement[], used: ReadonlySet<number>): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  statements.forEach((st, i) => {
    if (used.has(i) || st.opaque) {
      return; // continue
    }
    const key = dbKey(st);
    if (key !== null) {
      const text = dbKeyString(key);
      let group = groups.get(text);
      if (group === undefined) {
        group = [];
        groups.set(text, group);
      }
      group.push(i);
    }
  });
  return groups;
}

/**
 * Stage (b): DB statements pair by *equal* `db_key` only.
 *
 * One candidate on each side => `unique` (the only way a DB statement ever becomes FAIL-capable).
 * Several candidates sharing a key => the whole group is `ambiguous`, including the surplus on the
 * longer side. A key that exists on one side only is left untouched here and falls through to the
 * single-sided `unmatched` remainder - which is exactly what happens when a `SELECT`'s `FROM`
 * table changed.
 */
function pairDb(
  old: readonly Statement[],
  neu: readonly Statement[],
  usedOld: Set<number>,
  usedNew: Set<number>,
): Triple<MatchConfidence>[] {
  const oldGroups = dbGroups(old, usedOld);
  const newGroups = dbGroups(neu, usedNew);
  const triples: Triple<MatchConfidence>[] = [];
  for (const [key, olds] of oldGroups) {
    const news = newGroups.get(key);
    if (news === undefined || news.length === 0) {
      continue; // `if not news`
    }
    const confidence: MatchConfidence = olds.length === 1 && news.length === 1 ? "unique" : "ambiguous";
    const paired = Math.min(olds.length, news.length); // zip(olds, news, strict=False)
    for (let n = 0; n < paired; n++) {
      const i = olds[n]!;
      const j = news[n]!;
      triples.push([i, j, confidence]);
      usedOld.add(i);
      usedNew.add(j);
    }
    for (const i of olds.slice(news.length)) {
      triples.push([i, null, "ambiguous"]);
      usedOld.add(i);
    }
    for (const j of news.slice(olds.length)) {
      triples.push([null, j, "ambiguous"]);
      usedNew.add(j);
    }
  }
  return triples;
}

/**
 * True when a statement may be paired positionally by stage (c).
 *
 * Neither a left-over DB statement nor an `opaque` block qualifies: a DB statement that stage (b)
 * could not key-match must stay `unmatched` rather than acquire a positional `unique`, and native
 * SQL is never reasoned about at all.
 */
function eligible(statements: readonly Statement[], index: number, used: ReadonlySet<number>): boolean {
  const statement = statements[index]!;
  return !used.has(index) && !statement.opaque && dbKey(statement) === null;
}

/**
 * Stage (c): the remaining non-DB, non-opaque statements, aligned by position.
 *
 * The matcher runs over the **full** normalized sequences of both sides, not over the residue
 * stage (a) left behind. That matters: after stage (a) the residues share no element at all, so
 * `getOpcodes()` would return a single maximal `replace` and a container with two or more
 * changed statements would collapse into one n:m block - every isolated rewrite would be demoted
 * to `ambiguous` and lose FAIL capability. Running over the full sequences lets the statements
 * stage (a) already paired act as anchors that split the `replace` blocks, so each isolated
 * rewrite regains `unique`.
 *
 * Only indices that are still unconsumed *and* eligible are emitted; the anchors themselves are
 * already in `usedOld`/`usedNew` and are skipped.
 */
function pairPositional(
  old: readonly Statement[],
  neu: readonly Statement[],
  usedOld: Set<number>,
  usedNew: Set<number>,
): Triple<MatchConfidence>[] {
  const matcher = new SequenceMatcher(
    old.map((st) => st.normalized),
    neu.map((st) => st.normalized),
  );
  const triples: Triple<MatchConfidence>[] = [];
  for (const [tag, i1, i2, j1, j2] of matcher.getOpcodes()) {
    if (tag === "equal") {
      // Identical normalized text at aligned offsets. Stage (a) has normally taken these
      // already; pair any survivor strictly by offset, never by compaction, so an `exact` label
      // can only ever land on genuinely identical text.
      for (let offset = 0; offset < i2 - i1; offset++) {
        const i = i1 + offset;
        const j = j1 + offset;
        if (eligible(old, i, usedOld) && eligible(neu, j, usedNew)) {
          triples.push([i, j, "exact"]);
          usedOld.add(i);
          usedNew.add(j);
        }
      }
      continue;
    }
    const olds: number[] = [];
    for (let i = i1; i < i2; i++) if (eligible(old, i, usedOld)) olds.push(i);
    const news: number[] = [];
    for (let j = j1; j < j2; j++) if (eligible(neu, j, usedNew)) news.push(j);
    const confidence: MatchConfidence = olds.length === 1 && news.length === 1 ? "unique" : "ambiguous";
    const paired = Math.min(olds.length, news.length); // zip(olds, news, strict=False)
    for (let n = 0; n < paired; n++) {
      const i = olds[n]!;
      const j = news[n]!;
      triples.push([i, j, confidence]);
      usedOld.add(i);
      usedNew.add(j);
    }
    for (const i of olds.slice(news.length)) {
      triples.push([i, null, "unmatched"]);
      usedOld.add(i);
    }
    for (const j of news.slice(olds.length)) {
      triples.push([null, j, "unmatched"]);
      usedNew.add(j);
    }
  }
  return triples;
}

/**
 * Sort (old index, new index, payload) triples into a stable diff-like reading order.
 *
 * Entries carrying an old index are ordered by it; a new-only entry is anchored behind the last
 * old index whose partner precedes it on the new side. The result is source order for both sides
 * and is a pure function of the indices, hence deterministic.
 */
function interleave<T>(entries: readonly Triple<T>[], newCount: number): Triple<T>[] {
  // partner = {j: i for i, j, _ in entries if i is not None and j is not None}
  const partner = new Map<number, number>();
  for (const [i, j] of entries) {
    if (i !== null && j !== null) partner.set(j, i);
  }
  const anchor: number[] = new Array<number>(newCount + 1).fill(-1);
  let running = -1;
  for (let j = 0; j < newCount; j++) {
    anchor[j] = running;
    const i = partner.get(j);
    if (i !== undefined) {
      running = Math.max(running, i);
    }
  }

  const sortKey = (entry: Triple<T>): [number, number, number] => {
    const [oldIndex, newIndex] = entry;
    if (oldIndex !== null) {
      return [oldIndex, 0, newIndex !== null ? newIndex : -1];
    }
    // Python: assert new_index is not None - an entry always carries at least one index.
    return [anchor[newIndex!]!, 1, newIndex!];
  };

  // sorted(entries, key=sort_key): the key computed once per entry, a stable sort on it.
  const keyed = entries.map((entry) => ({ key: sortKey(entry), entry }));
  keyed.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2]);
  return keyed.map((k) => k.entry);
}

/** Pair the statements of one container across the two sides (spec 5a stages a-c). */
function alignStatements(old: readonly Statement[], neu: readonly Statement[]): StatementPair[] {
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();
  const triples: Triple<MatchConfidence>[] = [];
  for (const [i, j] of pairIdentical(old, neu)) {
    triples.push([i, j, "exact"]);
    usedOld.add(i);
    usedNew.add(j);
  }
  // triples.extend(...), one push per element: a spread would put every element on the call stack.
  for (const triple of pairDb(old, neu, usedOld, usedNew)) triples.push(triple);
  for (const triple of pairPositional(old, neu, usedOld, usedNew)) triples.push(triple);
  // left-over DB statements and opaque blocks
  for (let i = 0; i < old.length; i++) if (!usedOld.has(i)) triples.push([i, null, "unmatched"]);
  for (let j = 0; j < neu.length; j++) if (!usedNew.has(j)) triples.push([null, j, "unmatched"]);
  return interleave(triples, neu.length).map(([i, j, confidence]) => ({
    old: i !== null ? old[i]! : null,
    new: j !== null ? neu[j]! : null,
    confidence,
  }));
}

// --- entry point --------------------------------------------------------------------

function alignedContainer(
  sideOld: SideContainer | null,
  sideNew: SideContainer | null,
  match: ContainerMatchKind,
): AlignedContainer {
  const present = sideNew !== null ? sideNew : sideOld;
  if (present === null) {
    throw new Error("align: a container entry without either side"); // Python: assert present is not None
  }
  const oldStatements = sideOld !== null ? sideOld.container.statements : [];
  const newStatements = sideNew !== null ? sideNew.container.statements : [];
  return {
    name: present.container.name,
    kind: present.container.kind,
    match,
    old: sideOld !== null ? sideOld.container : null,
    new: sideNew !== null ? sideNew.container : null,
    file: present.file,
    pairs: alignStatements(oldStatements, newStatements),
  };
}

/**
 * Align one object's containers and statements across the old and the new side.
 *
 * A missing family (`new` / `deleted` object) simply contributes no containers, so every
 * container of the surviving side comes out `added` resp. `removed` with single-sided `unmatched`
 * pairs - no special case needed.
 */
export function alignObject(
  objType: ObjType,
  objName: string,
  change: ObjectChange,
  familyOld: ObjectFamily | null,
  familyNew: ObjectFamily | null,
): AlignedObject {
  const aligned: AlignedObject = {
    obj_type: objType,
    obj_name: objName,
    change,
    family_old: familyOld,
    family_new: familyNew,
    containers: [],
  };
  const oldSide = collect(familyOld);
  const newSide = collect(familyNew);
  const entries = matchContainers(oldSide, newSide);
  for (const [i, j, match] of interleave(entries, newSide.length)) {
    aligned.containers.push(
      alignedContainer(i !== null ? oldSide[i]! : null, j !== null ? newSide[j]! : null, match),
    );
  }
  return aligned;
}
