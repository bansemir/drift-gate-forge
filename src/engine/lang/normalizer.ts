// Strict-mode canonicalisation of ABAP statement tokens (app/lang/normalizer.py, spec 5b).
//
// Two statements that differ only in the strict-mode spellings ABAP accepts as equivalent must
// produce the same normalized string, so that a pure syntax modernisation is never reported as
// drift: case outside literals (`select` vs `SELECT`); the comma separators of the new field-list
// syntax (`matnr, werks` vs `matnr werks`); the `@` host-variable escape (`@ls_mara` vs
// `ls_mara`); the comparison-operator aliases (`EQ` vs `=`).
//
// Deliberately NOT canonicalised: the 7.40+ `SELECT FROM ... FIELDS ...` form against the classic
// field-list form. Those normalize to distinct strings and are paired downstream by
// `where_clause.db_key` instead (same kind/table/target => unique match).
//
// Known limitation of the reference, kept: the alias map is token-local. An identifier literally
// named `lt`, `eq`, `ne`, `gt`, `ge` or `le` folds onto its operator, so `INTO TABLE lt`
// normalizes to `INTO TABLE <`. Old and new source fold identically, so this cannot manufacture
// drift, but it does surface in report text.

import { pyUpper } from "../util/pycompat";

const LITERAL_PREFIXES = ["'", "`", "|"] as const;

// Comparison-operator aliases (spec 5b), applied to any non-literal token equal to a key.
const OPERATOR_ALIASES: ReadonlyMap<string, string> = new Map([
  ["EQ", "="],
  ["NE", "<>"],
  ["LT", "<"],
  ["LE", "<="],
  ["GT", ">"],
  ["GE", ">="],
]);

/** True for character/string/template literals; these are never case folded. */
export function isLiteral(token: string): boolean {
  return LITERAL_PREFIXES.some((prefix) => token.startsWith(prefix));
}

/** Canonicalise raw lexer tokens into the form used for hashing and matching. */
export function normalizeTokens(rawTokens: readonly string[]): string[] {
  const out: string[] = [];
  for (const token of rawTokens) {
    if (token === ",") continue;
    if (isLiteral(token)) {
      out.push(token);
      continue;
    }
    let folded = pyUpper(token.replace(/^@+/, "")); // token.lstrip("@").upper()
    folded = OPERATOR_ALIASES.get(folded) ?? folded;
    if (folded) out.push(folded);
  }
  return out;
}
