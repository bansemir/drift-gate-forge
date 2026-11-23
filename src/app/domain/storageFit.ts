// What the app stores of an engine result must fit one Forge SQL statement, which is limited to 1 MiB,
// with room for the rest of the statement (ruling F8): one object's audit, and a run's header (the
// audit without its objects), each at most MAX_OBJECT_BYTES as the statement's request carries it
// (requestBytes, ruling P15 of plan 2, Task 8). These functions never change what they are given; they
// return shortened copies. Verdicts, findings and their locations are never changed, only code
// excerpts and the header's long lists. Pure; no Forge import (test/app/layering.test.ts).
import type { ObjectAudit } from "../../engine";
import type { AuditHeader } from "./types";

/**
 * The most bytes one stored object audit, or a run's stored header, may take in its statement's
 * request (requestBytes). The rest of the 1 MiB (148,576 bytes) is for the statement's text and its
 * other parameters: the upsert's text has about 700 bytes, an object name of the schema's 1,024
 * characters at most about 6 KiB as JSON, and the error texts of a finish a few KiB.
 */
export const MAX_OBJECT_BYTES = 900_000;
/** An excerpt with more characters (code points) than this is shortened to its first EXCERPT_KEEP first. */
export const EXCERPT_KEEP = 2_000;
/** What follows a shortened excerpt. */
export const TRUNCATION_SUFFIX = " \u2026 [truncated for storage]";
/** What replaces every non-empty excerpt when shortening is not enough. */
export const OMITTED_EXCERPT = "[omitted for storage]";
/** How many entries of each long header list are kept, tried in this order, when the header is too large. */
const HEADER_KEEP = [1_000, 100, 10, 0] as const;

const encoder = new TextEncoder();

/** The size of a value's JSON in UTF-8 bytes, which is what the store's column holds. */
export function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/**
 * The bytes a value takes in the request of the statement that stores it (ruling P15): the store
 * binds the value's JSON text as a string parameter, and the Forge SQL client sends the statement as
 * `JSON.stringify({query, params, method})`, so the JSON text is escaped once more: every quote and
 * backslash, and every escape the first pass wrote (a line break, a tab, a lone surrogate), takes one
 * byte more. Characters outside ASCII are not escaped by either pass and travel as UTF-8. Forge SQL's
 * request limit of 1 MiB counts these bytes (the statement-size probe on the site, plan 2, Task 8).
 */
export function requestBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(JSON.stringify(value))).length;
}

/** `audit` as it can be stored; `truncated` when an excerpt was shortened or omitted, `fits` when it is within MAX_OBJECT_BYTES. */
export interface ObjectFit { audit: ObjectAudit; truncated: boolean; fits: boolean }
/** `header` as it can be stored; `truncated` when a list was cut, `fits` when it is within MAX_OBJECT_BYTES. */
export interface HeaderFit { header: AuditHeader; truncated: boolean; fits: boolean }

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;

/** The first `n` code points of `s` when it has more than `n`, else null. A surrogate pair is never split. */
function firstCodePoints(s: string, n: number): string | null {
  if (s.length <= n) return null; // n code units hold at most n code points
  let i = 0;
  for (let count = 0; count < n && i < s.length; count += 1) {
    i += isHigh(s.charCodeAt(i)) && i + 1 < s.length && isLow(s.charCodeAt(i + 1)) ? 2 : 1;
  }
  return i < s.length ? s.slice(0, i) : null;
}

function shorten(excerpt: string): string {
  const head = firstCodePoints(excerpt, EXCERPT_KEEP);
  return head === null ? excerpt : head + TRUNCATION_SUFFIX;
}

const omit = (excerpt: string): string => (excerpt === "" ? excerpt : OMITTED_EXCERPT);

/** The audit with `f` applied to every excerpt, sharing what did not change; `changed` when an excerpt did. */
function mapExcerpts(audit: ObjectAudit, f: (excerpt: string) => string): { audit: ObjectAudit; changed: boolean } {
  let changed = false;
  const findings = audit.findings.map((finding) => {
    const e = finding.evidence;
    const oldExcerpt = f(e.old_excerpt);
    const newExcerpt = f(e.new_excerpt);
    if (oldExcerpt === e.old_excerpt && newExcerpt === e.new_excerpt) return finding;
    changed = true;
    return { ...finding, evidence: { ...e, old_excerpt: oldExcerpt, new_excerpt: newExcerpt } };
  });
  return { audit: changed ? { ...audit, findings } : audit, changed };
}

/**
 * The audit as it can be stored. Within the limit it comes back as it is. Otherwise every excerpt
 * (`evidence.old_excerpt`, `evidence.new_excerpt`) longer than EXCERPT_KEEP characters is shortened to
 * them plus TRUNCATION_SUFFIX; if that is not enough, every non-empty excerpt becomes OMITTED_EXCERPT
 * (an empty one stays empty: nothing was left out). If even that does not fit, `fits` is false: the
 * caller must not store it (the run fails with `result_too_large`).
 */
export function fitForStorage(audit: ObjectAudit): ObjectFit {
  if (requestBytes(audit) <= MAX_OBJECT_BYTES) return { audit, truncated: false, fits: true };
  const shortened = mapExcerpts(audit, shorten);
  if (shortened.changed && requestBytes(shortened.audit) <= MAX_OBJECT_BYTES) return { audit: shortened.audit, truncated: true, fits: true };
  const omitted = mapExcerpts(audit, omit);
  return { audit: omitted.audit, truncated: omitted.changed, fits: requestBytes(omitted.audit) <= MAX_OBJECT_BYTES };
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

function warningsLeftOutEn(n: number): string {
  return `\u2026 ${n} more ${plural(n, "warning was", "warnings were")} left out for storage.`;
}

function warningsLeftOutDe(n: number): string {
  return `\u2026 ${n} weitere ${plural(n, "Warnung wurde", "Warnungen wurden")} f\u00fcr die Speicherung weggelassen.`;
}

function droppedLeftOut(n: number): AuditHeader["policy_result"]["dropped"][number] {
  return {
    rule_id: "\u2026",
    tag: "\u2026",
    obj_name:
      `${n} more ${plural(n, "entry was", "entries were")} left out for storage / ` +
      `${n} weitere ${plural(n, "Eintrag wurde", "Eintr\u00e4ge wurden")} f\u00fcr die Speicherung weggelassen`,
  };
}

/** The first `keep` entries and a count line for the rest, or the whole list when it has no more than `keep`. */
function cutList<T>(list: readonly T[], keep: number, leftOut: (n: number) => T): T[] {
  return list.length <= keep ? [...list] : [...list.slice(0, keep), leftOut(list.length - keep)];
}

function cutLists(header: AuditHeader, keep: number): AuditHeader {
  const f = header.footer;
  return {
    ...header,
    policy_result: { ...header.policy_result, dropped: cutList(header.policy_result.dropped, keep, droppedLeftOut) },
    footer: {
      ...f,
      serializer_warnings_en: cutList(f.serializer_warnings_en, keep, warningsLeftOutEn),
      serializer_warnings_de: cutList(f.serializer_warnings_de, keep, warningsLeftOutDe),
    },
  };
}

/**
 * The run's header as it can be stored. Within the limit it comes back as it is. Otherwise its two long
 * lists, the serializer warnings (both languages) and `policy_result.dropped`, keep their first 1,000
 * entries, then 100, 10 or none, the first of these that fits, and each cut list ends with one count
 * line that says how many entries were left out (in the dropped list an entry whose rule id and tag
 * are an ellipsis and whose object field holds the line in both languages). The count lines are the
 * mark of the cut in the record, which renders these lists. The reader's own warnings come first in
 * the footer's list, so they are the ones kept. The statistics, the verdict and the hashes never
 * change. `fits` is false when even empty lists do not fit (not possible with a wave name from
 * buildWaveConfig).
 */
export function fitHeaderForStorage(header: AuditHeader): HeaderFit {
  if (requestBytes(header) <= MAX_OBJECT_BYTES) return { header, truncated: false, fits: true };
  let cut = header;
  for (const keep of HEADER_KEEP) {
    cut = cutLists(header, keep);
    if (requestBytes(cut) <= MAX_OBJECT_BYTES) return { header: cut, truncated: true, fits: true };
  }
  const f = header.footer;
  const hadEntries = header.policy_result.dropped.length + f.serializer_warnings_en.length + f.serializer_warnings_de.length > 0;
  return { header: cut, truncated: hadEntries, fits: false };
}
