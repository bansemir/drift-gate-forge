// The search term and the two queries of an object's context (plan 3, Task 4; spec 5.6 items 2 and 3):
// the work items and the Confluence pages that mention the object's name, found by a phrase search as
// the user (usecases/objectContext.ts). Pure. No Forge import (test/app/layering.test.ts).
//
// Review Focus 2: no object name may break a query. Both languages write the phrase the same way
// (the live JQL and CQL documentation, checked 2026-11-24): a double-quoted string literal whose value
// is the phrase in escaped double quotes, `text ~ "\"term\""`. Inside a literal a double quote ends it
// and a backslash escapes the next character, so the term holds neither (the brief's rule); inside the
// phrase the same two characters would end it early. Control, format and line-separator characters are
// dropped as well: they are no part of a name and a query must not carry them. Every other character
// (slashes, ampersands, brackets, wildcards, operators) stays: inside a quoted phrase it is text that
// the text search's analyzer splits or drops, not syntax. The CQL travels URL-encoded in the request's
// query string (adapters/userSearch.ts, `route`), the JQL as a JSON value, so neither can break the
// request either.
//
// Ruling P3-7 (plan 3, Task 4, phase 2, after the site check): the page query leaves out the work
// item's own record pages, as the JQL leaves out the work item: the panel and the History tab already
// show them, while the record pages of other work items stay (another acceptance touched the object).
// They are named by the page ids stored on the work item's runs, never by title, as `AND id NOT IN
// (...)` (the live CQL field reference, checked 2026-11-24: the field `id` supports `=`, `!=`, `IN` and
// `NOT IN`, example `id in (123, 223, 323)`; the operator reference: "a comma-delimited list,
// surrounded by parentheses"). Only digits-only ids are written, so the clause cannot break the query;
// anything else is dropped. The search's cut to five hits then stays exact.
import type { ObjType } from "../../engine";

/** The fewest code points a search term has: a shorter name would match too much to be context. */
export const MIN_TERM = 4;

/**
 * The most code points a search term has (cut B exit check, the Task 4 review's minor): a longer name is
 * not searched at all, and never cut, since a cut term would search for another name. An object name
 * may have up to MAX_OBJ_NAME (1,024) code points (inputs.ts), which would make a CQL query string of
 * about 12 KB; 120 is the bound of a wave name too (inputs.ts MAX_WAVE_NAME), and well above the at most
 * 40 characters of an ABAP object name, its namespace included.
 */
export const MAX_TERM = 120;

/** Characters no query carries: the two that end a literal or a phrase, and control, format and line-separator characters. */
const DROPPED = /["\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** A term that names something: at least one letter or digit (punctuation alone finds nothing a person could mean). */
const NAMES_SOMETHING = /[\p{L}\p{N}]/u;
/** A work item key as Jira writes it: a project key (an upper-case letter, then upper-case letters, digits or `_`), a hyphen, a number. */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;
/** A Confluence page id as the CQL clause may hold it: ASCII digits only, at most 20 (a 64-bit number). */
const PAGE_ID = /^[0-9]{1,20}$/;

/**
 * The most page ids one page query leaves out (ruling P3-7): the record pages of a work item's 50 most
 * recent runs that have one. An older run's page can then appear among the hits; a clause of 50 ids
 * keeps the query about 1,100 characters long.
 */
export const MAX_EXCLUDED_PAGES = 50;

/** The page ids of `ids` that the CQL clause may hold: digits only, each once, in the given order, at most MAX_EXCLUDED_PAGES. */
export function excludedPageIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (out.length === MAX_EXCLUDED_PAGES) break;
    if (typeof id === "string" && PAGE_ID.test(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/** `s` without the characters no query carries. */
const clean = (s: string): string => s.replace(DROPPED, "");

/** A double-quoted JQL or CQL string literal of `value`: each backslash and double quote escaped. */
const literal = (value: string): string => `"${value.replace(/[\\"]/g, "\\$&")}"`;

/** The phrase literal of a term, `"\"term\""`, the term cleaned first. */
const phrase = (term: string): string => literal(`"${clean(term)}"`);

/**
 * The term an object's context searches for: the name without double quotes, backslashes and
 * control, format or line-separator characters, trimmed. Null for UNKNOWN (a file, not an object), for
 * a term shorter than MIN_TERM or longer than MAX_TERM code points, and for a term without a letter or
 * a digit: nothing is searched then. A long term is never cut.
 */
export function searchTerm(objType: ObjType, objName: string): string | null {
  if (objType === "UNKNOWN") return null;
  const term = clean(objName).trim();
  const length = Array.from(term).length;
  if (length < MIN_TERM || length > MAX_TERM || !NAMES_SOMETHING.test(term)) return null;
  return term;
}

/**
 * The JQL of the work items that mention `term` as a phrase, without the work item `excludeIssueKey`,
 * the most recently updated first: `text ~ "\"term\"" AND key != KEY ORDER BY updated DESC`. The text
 * clause bounds the query, as the enhanced search requires ("a query with a search restriction"). A
 * key of Jira's shape stands bare, anything else as a literal, so no key breaks the query; the term
 * is cleaned again, so no term does.
 */
export function jqlForObject(term: string, excludeIssueKey: string): string {
  const key = ISSUE_KEY.test(excludeIssueKey) ? excludeIssueKey : literal(excludeIssueKey.replace(/\p{Cc}/gu, ""));
  return `text ~ ${phrase(term)} AND key != ${key} ORDER BY updated DESC`;
}

/**
 * The CQL of the pages that mention `term` as a phrase: `type = page AND text ~ "\"term\""`, the term
 * cleaned again; with `AND id NOT IN (1, 2)` for the ids of `excludePageIds` that excludedPageIds keeps
 * (ruling P3-7), and without the clause when it keeps none.
 */
export function cqlForObject(term: string, excludePageIds: readonly string[] = []): string {
  const ids = excludedPageIds(excludePageIds);
  return `type = page AND text ~ ${phrase(term)}${ids.length === 0 ? "" : ` AND id NOT IN (${ids.join(", ")})`}`;
}
