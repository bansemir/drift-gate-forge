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
import type { ObjType } from "../../engine";

/** The fewest code points a search term has: a shorter name would match too much to be context. */
export const MIN_TERM = 4;

/** Characters no query carries: the two that end a literal or a phrase, and control, format and line-separator characters. */
const DROPPED = /["\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** A term that names something: at least one letter or digit (punctuation alone finds nothing a person could mean). */
const NAMES_SOMETHING = /[\p{L}\p{N}]/u;
/** A work item key as Jira writes it: a project key (an upper-case letter, then upper-case letters, digits or `_`), a hyphen, a number. */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

/** `s` without the characters no query carries. */
const clean = (s: string): string => s.replace(DROPPED, "");

/** A double-quoted JQL or CQL string literal of `value`: each backslash and double quote escaped. */
const literal = (value: string): string => `"${value.replace(/[\\"]/g, "\\$&")}"`;

/** The phrase literal of a term, `"\"term\""`, the term cleaned first. */
const phrase = (term: string): string => literal(`"${clean(term)}"`);

/**
 * The term an object's context searches for: the name without double quotes, backslashes and
 * control, format or line-separator characters, trimmed. Null for UNKNOWN (a file, not an object), for
 * a term shorter than MIN_TERM code points, and for a term without a letter or a digit: nothing is
 * searched then.
 */
export function searchTerm(objType: ObjType, objName: string): string | null {
  if (objType === "UNKNOWN") return null;
  const term = clean(objName).trim();
  if (Array.from(term).length < MIN_TERM || !NAMES_SOMETHING.test(term)) return null;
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

/** The CQL of the pages that mention `term` as a phrase: `type = page AND text ~ "\"term\""`, the term cleaned again. */
export function cqlForObject(term: string): string {
  return `type = page AND text ~ ${phrase(term)}`;
}
