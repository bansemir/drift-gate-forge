// Wave-wide index of every normalized statement on one side of the wave
// (app/engines/moved_index.py, spec 5a).
//
// Detectors use it to tell "this statement disappeared" apart from "this statement moved": a
// statement that is gone from its old container but still present *somewhere* on the new side
// was relocated, not dropped, and must not be reported as a removal at FAIL severity.
//
// The index is deliberately a flat set of normalized strings - no positions, no owners. It
// answers exactly one question ("does this text exist anywhere on that side?") and cannot be
// mistaken for evidence about *where* the statement now lives. The field keeps the reference's
// name `_hashes`, although it holds the normalized strings themselves, not hashes.
//
// The reference's class becomes an interface plus three functions: `MovedIndex.build(side)` is
// buildMovedIndex(side), `idx.contains(normalized)` is movedContains(idx, normalized),
// `idx.contains_production(normalized)` is movedContainsProduction(idx, normalized), and the
// dataclass default `MovedIndex()` is `{ _hashes: new Set(), _production_hashes: new Set() }`. The set is only filled and
// tested for membership, never iterated, so its insertion order cannot show.

import type { FileRole } from "../models/enums";
import type { ParsedSide } from "../models/parsed";
import { lex } from "../lang/lexer";

/**
 * Roles whose payload is ABAP source. Shared with align.ts, so that the aligner and the moved-code
 * index always see the same set of files.
 */
export const LEXABLE_ROLES: ReadonlySet<FileRole> = new Set<FileRole>([
  "main_abap", "locals_def", "locals_imp",
  "macros", "testclasses", "fm_abap", "include_abap",
]);

/** Set of the normalized statements of one wave side. */
export interface MovedIndex {
  _hashes: Set<string>;
  // The same statements without the class test includes ("testclasses"): test code is not
  // production code, so it is no place a production statement "moved" to.
  _production_hashes: Set<string>;
}

export function buildMovedIndex(side: ParsedSide): MovedIndex {
  const idx: MovedIndex = { _hashes: new Set(), _production_hashes: new Set() };
  for (const fam of side.families.values()) {
    for (const blob of fam.files.values()) {
      if (LEXABLE_ROLES.has(blob.role) && blob.text) {
        for (const st of lex(blob.text)) {
          idx._hashes.add(st.normalized);
          if (blob.role !== "testclasses") {
            idx._production_hashes.add(st.normalized);
          }
        }
      }
    }
  }
  return idx;
}

export function movedContains(idx: MovedIndex, normalized: string): boolean {
  return idx._hashes.has(normalized);
}

/** Like `movedContains`, but statements of test includes do not count (`MovedIndex.contains_production`). */
export function movedContainsProduction(idx: MovedIndex, normalized: string): boolean {
  return idx._production_hashes.has(normalized);
}
