// The digest chain over a run's record versions (plan 3, Task 7; preflight ruling F22). Pure; no Forge
// import (test/app/layering.test.ts).
//
// Each record export of a run is one version (domain/types.ts RecordVersion). Its digest is a SHA-256
// over the run id, the version number, the previous version's digest and decisionsDigest of the
// decisions the record shows, so that every version commits to the whole chain before it. The record
// prints the version, its digest and the previous digest (domain/record.ts, the section "Record data"),
// and the record job appends the version after the record is written (usecases/record.ts).
//
// This is a per-export chain, not spec 5.4's per-decision chain (the build record, plan 3, Task 7: Forge
// SQL has no transactions, so a chain over decisions would fork when two people decide at once). The
// versions are stored in the same database as the decisions they guard; what resists a change is the
// copies, the Markdown records attached to the work item and the Confluence page's history. The chain is
// tamper-evident, not tamper-proof: verifyChain checks the stored links, and a changed decision shows
// when its digest is compared with a copy.
import { createHash } from "node:crypto";
import type { Decision, RecordVersion } from "./types";

const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const HEX64 = /^[0-9a-f]{64}$/;

/**
 * The SHA-256 (lower-case hex) of the JSON array of `[id, runId, objType, objName, decision, accountId,
 * decidedAt, comment, selfApproval, carriedFrom]` of each decision, ordered by decidedAt and then id (the
 * store's order), so that the input order does not count and any change of a listed field does.
 */
export function decisionsDigest(decisions: readonly Decision[]): string {
  const ordered = [...decisions].sort((a, b) => byString(a.decidedAt, b.decidedAt) || byString(a.id, b.id));
  return sha256Hex(JSON.stringify(ordered.map((d) => [
    d.id, d.runId, d.objType, d.objName, d.decision, d.accountId, d.decidedAt, d.comment, d.selfApproval, d.carriedFrom,
  ])));
}

/** A version's digest: the SHA-256 (hex) of the JSON array `[runId, version, prevDigest, decisionsDigest]`. */
export function recordVersionDigest(runId: string, version: number, prevDigest: string, decisionsDigestHex: string): string {
  return sha256Hex(JSON.stringify([runId, version, prevDigest, decisionsDigestHex]));
}

/**
 * The version a record of `runId` written at `createdAt` over `decisions` is, after the run's stored
 * `versions`: the greatest stored number plus 1 (1 for none), linked to that version's digest ("" for none).
 */
export function nextRecordVersion(runId: string, versions: readonly RecordVersion[], decisions: readonly Decision[], createdAt: string): RecordVersion {
  let last: RecordVersion | null = null;
  for (const v of versions) if (last === null || v.version > last.version) last = v;
  const version = (last?.version ?? 0) + 1;
  const prevDigest = last?.digest ?? "";
  return { runId, version, digest: recordVersionDigest(runId, version, prevDigest, decisionsDigest(decisions)), prevDigest, createdAt };
}

/** Whether `versions` hold `v` at its number: the same run, digest and previous digest (its time aside). */
export function holdsVersion(versions: readonly RecordVersion[], v: Pick<RecordVersion, "runId" | "version" | "digest" | "prevDigest">): boolean {
  return versions.some((s) => s.runId === v.runId && s.version === v.version && s.digest === v.digest && s.prevDigest === v.prevDigest);
}

/**
 * Whether the stored links of a run's versions hold, taken in the order of their numbers: the numbers
 * are 1, 2, 3 and so on without a gap or a repeat, every version is of the first one's run, every digest
 * is a SHA-256 in hex, the first prevDigest is "" and every other one is the digest of the version before
 * it. `brokenAt` is the number of the first version where a link does not hold: for a gap, the version
 * after it; for a changed digest, the version that links to it (the last version's digest can only be
 * checked against a copy of its record, unless it is no SHA-256 at all). The empty list holds.
 */
export function verifyChain(versions: readonly RecordVersion[]): { ok: true } | { ok: false; brokenAt: number } {
  const ordered = [...versions].sort((a, b) => a.version - b.version);
  let prev: RecordVersion | null = null;
  for (const v of ordered) {
    const linked = prev === null
      ? v.version === 1 && v.prevDigest === ""
      : v.version === prev.version + 1 && v.runId === prev.runId && v.prevDigest === prev.digest;
    if (!linked || !HEX64.test(v.digest)) return { ok: false, brokenAt: v.version };
    prev = v;
  }
  return { ok: true };
}
