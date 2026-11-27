// What the app stores of an engine result must fit one Forge SQL statement, which is limited to 1 MiB,
// with room for the rest of the statement (ruling F8): one object's audit, and a run's header (the
// audit without its objects), each at most MAX_OBJECT_BYTES as the statement's request carries it
// (requestBytes, ruling P15 of plan 2, Task 8). These functions never change what they are given; they
// return shortened copies. Verdicts, findings and their locations are never changed, only code
// excerpts and the header's long lists. Pure; no Forge import (test/app/layering.test.ts).
//
// Since the final fix wave (I2) what is stored must also be readable again: a Forge SQL answer is
// limited to 4 MiB and the panel's answer through invoke to 5 MB, and a finished run whose rows or
// header could not be read back would make its work item unusable. So every stored value and every
// listing a reader gets back is budgeted at write time, as its JSON-encoded size (quotes and
// backslashes doubled, characters outside ASCII as UTF-8) times READ_ESCAPE_FACTOR, the one figure of
// how much larger Forge SQL's answer may be than that text, which the read-back probe measured as 1.
import type { ObjectAudit } from "../../engine";
import type { AuditHeader, Decision, ObjectResult, ObjectRow } from "./types";

/**
 * The most bytes one stored object audit, or a run's stored header, may take in its statement's
 * request (requestBytes). The rest of the 1 MiB (148,576 bytes) is for the statement's text and its
 * other parameters: the upsert's text has about 700 bytes, an object name of the schema's 1,024
 * characters at most about 6 KiB as JSON, and the error texts of a finish a few KiB.
 */
export const MAX_OBJECT_BYTES = 900_000;
/**
 * How many bytes of Forge SQL's answer one byte of a stored value's JSON text (as JSON.stringify
 * writes it, UTF-8) may take: ONE factor for every read budget (final fix wave, I2). Evidence: the
 * read-back probe (src/app/forge/readProbe.ts) on the demo site, development 5.13.0, 2026-11-23: every
 * character class (letters, `<`, `>`, `&`, quote, backslash, characters of 2, 3 and 4 UTF-8 bytes), in
 * both readers' shapes, read back at the probe's ceiling of 4.5 MiB stored (4,718,592 bytes; quote and
 * backslash rows 10,987,171 bytes as JSON, `<` `>` `&` rows 6,271,171): no read failed, so no escaping
 * of the answer reaches a response limit in this range. Ruling (the coordinator): 1, the budgets
 * measured on the JSON-encoded size, which already doubles quotes and backslashes.
 */
export const READ_ESCAPE_FACTOR = 1;
/**
 * The most bytes one answer of Forge SQL that the app reads may take, as estimated here: 3 MiB, a
 * quarter below the documented 4 MiB. The probe read 4.5 MiB without failing; the budget still keeps
 * to the documented limit (the coordinator's ruling).
 */
export const READ_BUDGET_BYTES = 3 * 1024 * 1024;
/** The most bytes the panel's answer (getPanel, through invoke, which is documented as limited to 5 MB) may take, as estimated here. */
export const PANEL_BUDGET_BYTES = 4_000_000;
/**
 * The most bytes one stored object audit or run header may take in its statement's request: the
 * request's MAX_OBJECT_BYTES, or less when its answer (about the request's size, times
 * READ_ESCAPE_FACTOR) would not fit READ_BUDGET_BYTES.
 */
export const MAX_STORED_BYTES = Math.min(MAX_OBJECT_BYTES, Math.floor(READ_BUDGET_BYTES / READ_ESCAPE_FACTOR));
/**
 * What one object of the panel's answer adds to its row: its latest decision, the person (an account id
 * of up to 128 characters), the time, the self-approval flag and (plan 3, Task 5, ruling F14) the run a
 * carried decision was made in (a run id of up to 32 characters). At their largest these fields take 274
 * bytes as JSON (test/app/domain.test.ts measures them); 320 keeps a margin (the ruling's floor).
 */
export const PANEL_DECISION_BYTES = 320;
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

/** The first `n` code points of `s` when it has more than `n`, else null. A surrogate pair is never split (also the single-object check's cut, plan 3, Task 6). */
export function firstCodePoints(s: string, n: number): string | null {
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
 * The audit as it can be stored within `limit` (MAX_STORED_BYTES; the tests of the request measure pass
 * MAX_OBJECT_BYTES). Within the limit it comes back as it is. Otherwise every excerpt
 * (`evidence.old_excerpt`, `evidence.new_excerpt`) longer than EXCERPT_KEEP characters is shortened to
 * them plus TRUNCATION_SUFFIX; if that is not enough, every non-empty excerpt becomes OMITTED_EXCERPT
 * (an empty one stays empty: nothing was left out). If even that does not fit, `fits` is false: the
 * caller must not store it (the run fails with `result_too_large`).
 */
export function fitForStorage(audit: ObjectAudit, limit: number = MAX_STORED_BYTES): ObjectFit {
  if (requestBytes(audit) <= limit) return { audit, truncated: false, fits: true };
  const shortened = mapExcerpts(audit, shorten);
  if (shortened.changed && requestBytes(shortened.audit) <= limit) return { audit: shortened.audit, truncated: true, fits: true };
  const omitted = mapExcerpts(audit, omit);
  return { audit: omitted.audit, truncated: omitted.changed, fits: requestBytes(omitted.audit) <= limit };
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
 * The run's header as it can be stored within `limit` (MAX_STORED_BYTES, as fitForStorage's). Within the limit it comes back as it is. Otherwise its two long
 * lists, the serializer warnings (both languages) and `policy_result.dropped`, keep their first 1,000
 * entries, then 100, 10 or none, the first of these that fits, and each cut list ends with one count
 * line that says how many entries were left out (in the dropped list an entry whose rule id and tag
 * are an ellipsis and whose object field holds the line in both languages). The count lines are the
 * mark of the cut in the record, which renders these lists. The reader's own warnings come first in
 * the footer's list, so they are the ones kept. The statistics, the verdict and the hashes never
 * change. `fits` is false when even empty lists do not fit (not possible with a wave name from
 * buildWaveConfig).
 */
export function fitHeaderForStorage(header: AuditHeader, limit: number = MAX_STORED_BYTES): HeaderFit {
  if (requestBytes(header) <= limit) return { header, truncated: false, fits: true };
  let cut = header;
  for (const keep of HEADER_KEEP) {
    cut = cutLists(header, keep);
    if (requestBytes(cut) <= limit) return { header: cut, truncated: true, fits: true };
  }
  const f = header.footer;
  const hadEntries = header.policy_result.dropped.length + f.serializer_warnings_en.length + f.serializer_warnings_de.length > 0;
  return { header: cut, truncated: hadEntries, fits: false };
}

// ---- read-back budgets (final fix wave, I2) ----------------------------------------------------------

/** The estimated answer of a listing of `items` from Forge SQL: their JSON times READ_ESCAPE_FACTOR. */
export function listingReadBytes(items: readonly unknown[]): number {
  return jsonBytes(items) * READ_ESCAPE_FACTOR;
}

/**
 * The estimated size of the panel's answer for a done run with `rows` and `header` (no Forge SQL
 * escaping: the answer is the app's own JSON): every row with its latest decision at its largest, and
 * the header's serializer warnings, which the panel shows.
 */
export function panelReadBytes(rows: readonly ObjectRow[], header: AuditHeader): number {
  const f = header.footer;
  return jsonBytes(rows) + rows.length * PANEL_DECISION_BYTES + jsonBytes([f.serializer_warnings_en, f.serializer_warnings_de, header.stats]);
}

/** The row a listing gives of a stored result: every field but `audit` and `truncated`. */
export function rowOfResult(r: ObjectResult): ObjectRow {
  return {
    runId: r.runId, seq: r.seq, objType: r.objType, objName: r.objName, change: r.change, verdict: r.verdict,
    fails: r.fails, reviews: r.reviews, infos: r.infos, notAudited: r.notAudited, fileHashOld: r.fileHashOld, fileHashNew: r.fileHashNew,
    findingsHash: r.findingsHash,
  };
}

/**
 * Whether the stored result of a run can be read back by every reader (final fix wave, I2): the row
 * listing (Store.listObjectRows, which the gate, the panel, the validator, the agent and the record
 * read) within READ_BUDGET_BYTES, and the panel's answer within PANEL_BUDGET_BYTES. A run whose result
 * does not fit fails with `result_too_large`, so that a finished run never locks its work item.
 */
export function resultFitsReadBack(rows: readonly ObjectRow[], header: AuditHeader): boolean {
  return listingReadBytes(rows) <= READ_BUDGET_BYTES && panelReadBytes(rows, header) <= PANEL_BUDGET_BYTES;
}

/**
 * Whether a run's decisions with one more, `next`, can still be read back in one listing
 * (Store.listDecisions) within READ_BUDGET_BYTES (final fix wave, M15): decide refuses the decision
 * that would not fit, so that a run can never hold more decisions than its readers can read.
 */
export function decisionsFitReadBack(decisions: readonly Decision[], next: Decision): boolean {
  return listingReadBytes([...decisions, next]) <= READ_BUDGET_BYTES;
}

/**
 * How many of `next`, in order, can follow `decisions` (plan 3, Task 5, ruling F12: carried decisions
 * stop at the first that no longer fits): the greatest n for which decisionsFitReadBack holds for each
 * of the first n in turn. Counted incrementally, as a JSON array's text is its brackets, its entries and
 * a comma between two, so that a long list is not encoded once per entry.
 */
export function decisionsThatFit(decisions: readonly Decision[], next: readonly Decision[]): number {
  let bytes = jsonBytes(decisions);
  let count = decisions.length;
  for (const [i, d] of next.entries()) {
    bytes += jsonBytes(d) + (count > 0 ? 1 : 0);
    count += 1;
    if (bytes * READ_ESCAPE_FACTOR > READ_BUDGET_BYTES) return i;
  }
  return next.length;
}
