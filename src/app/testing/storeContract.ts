// The store contract (plan 2, Task 5): the behaviour every Store must have, as named checks with
// plain assertions and no test framework, so that the same list runs under Vitest against the
// MemoryStore and inside a Forge function against the Forge SQL store (Task 8, on the site). Every
// check can be met by an implementation without transactions whose every write is one guarded
// statement or an upsert (plan 2, Global Constraints). A failed check is a defect of the store, not
// of the contract.
//
// Every key the contract writes or queries by (run, issue, project and decision ids) and every object
// name it stores starts with `prefix`, then carries a random part and a counter: a run against a
// shared database touches only its own rows, a leftover of an earlier run that crashed cannot
// collide, the caller can delete the rows by prefix afterwards, and no object the contract stores can
// show up in the object history of a real object (plan 2, Task 8: the contract runs on the dev site's
// real store). With the prefix "contract-" an id has 21 characters, within the schema's 32. The one
// name without the prefix is the wave-level acknowledgement's empty name, a decision key and no object.
import type { ObjectAudit, ObjectVerdict, ObjType, WaveConfig } from "../../engine";
import { MAX_OBJECT_BYTES, requestBytes } from "../domain/storageFit";
import { verifyChain } from "../domain/recordChain";
import type { AuditHeader, Decision, ObjectResult, ObjectRow, RecordVersion, Run, Settings } from "../domain/types";
import type { Deps, FailPatch, FinishPatch, HistoryEntry, Store } from "../ports";
import { exportRecord } from "../usecases/record";
import { counterIds, fakeAccess, fakeConfluence, fakeJira, fakeLog, fakeQueue, fakeSearch, fixedClock, type FakeConfluence, type FakeJira } from "./fakes";

export interface ContractResult { name: string; ok: boolean; error?: string }

// ---- assertions ----------------------------------------------------------------------------------

/** JSON text of `value` with the keys of every object sorted, so that equal values give equal text; an undefined value shows as such. */
function canonical(value: unknown): string {
  return String(JSON.stringify(value, (_key, v: unknown) => {
    if (v === undefined) return "(undefined)";
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  }));
}

const SHOWN = 200;

/** Throws unless `actual` and `expected` are equal as JSON values; the message names `what` and shows where they differ. */
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = canonical(actual);
  const e = canonical(expected);
  if (a === e) return;
  let i = 0;
  while (i < a.length && i < e.length && a[i] === e[i]) i += 1;
  const from = Math.max(0, i - 40);
  const cut = (t: string): string => (t.length <= SHOWN ? t : `...${t.slice(from, from + SHOWN)}...`);
  throw new Error(`${what}: expected ${cut(e)}, got ${cut(a)}`);
}

/** Throws `failure` unless `condition` holds. */
function ok(condition: boolean, failure: string): void {
  if (!condition) throw new Error(failure);
}

// ---- data ----------------------------------------------------------------------------------------

/** `obj(base)`: an object name of this run of the contract, `<a fresh id>-<base>`. */
interface Ctx { s: Store; id: () => string; obj: (base: string) => string; project: string }
type Check = (c: Ctx) => Promise<void>;

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
/** The time `minutes` (and `ms`) after the contract's base time, as Date.prototype.toISOString writes it. */
const at = (minutes: number, ms = 0): string => new Date(T0 + minutes * 60_000 + ms).toISOString();
const sha = (ch: string): string => ch.repeat(64);
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Characters outside ASCII, built from code points so that this file stays ASCII (ruling F19):
 * umlauts, sharp s, the euro sign, a CJK character and one outside the BMP (a surrogate pair in
 * UTF-16, four bytes in UTF-8).
 */
const INTL = String.fromCodePoint(0xe4, 0xf6, 0xfc, 0xdf, 0x20ac, 0x4e2d, 0x1f600);
/** Quotes, a backslash, the LIKE wildcards, a pipe, a line break and a tab: what SQL text and JSON must escape. */
const TRICKY = `'q' "dq" \\b %_ |\n\tend`;
/** The per-object storage limit (ruling F8), counted as the statement's request carries the audit (ruling P15, plan 2, Task 8). */
const STORAGE_LIMIT_BYTES = MAX_OBJECT_BYTES;

const CONFIG: WaveConfig = { wave_name: "wave", producer: "unknown", target_release: "pce_2023", policy_profile: "default", language: "en" };

/** A queued run on `issueId`, started at the base time. */
function queued(c: Ctx, issueId: string, over: Partial<Run> = {}): Run {
  return {
    id: c.id(), issueId, issueKey: "CT-1", projectId: c.project, status: "queued", isDemo: false, demoStep: null,
    startedBy: "acct-alice", startedAt: at(0), claimedAt: null, finishedAt: null, config: { ...CONFIG },
    oldAttachmentId: "10100", newAttachmentId: "10101", oldName: "before.zip", newName: "after.zip",
    sha256Old: "", sha256New: "", identicalInputs: false, catalogVersion: "2026-08-17.1", engineVersion: "0.1.0",
    waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null,
    recordPageUrl: null, recordNotice: "", ...over,
  };
}

/** `run` as getRun and latestRunForIssue give it: without its header (final fix wave, I2). */
const read = (run: Run): Run => ({ ...copyOf(run), auditHeader: null });

/** A run created as done, finished at `finishedAt`. */
function done(c: Ctx, issueId: string, finishedAt: string, over: Partial<Run> = {}): Run {
  return queued(c, issueId, {
    status: "done", claimedAt: at(0, 1), finishedAt, sha256Old: sha("a"), sha256New: sha("b"), waveVerdict: "review", ...over,
  });
}

function header(): AuditHeader {
  return {
    wave_name: `Wave ${TRICKY}`, producer_declared: "joule_abap_ai", wave_verdict: "review",
    stats: {
      objects_total: 3, objects_changed: 2, objects_new: 0, objects_deleted: 0, objects_unchanged: 1, objects_not_audited: 0,
      findings_fail: 0, findings_review: 2, findings_info: 1,
    },
    policy_result: { profile_name: "default", dropped: [{ rule_id: "DR-SUP-001", tag: "sup:CI_NOORDER", obj_name: "ZCL_A" }] },
    footer: {
      app_version: "0.1.0", rule_catalog_version: "2026-08-17.1", input_sha256_old: sha("a"), input_sha256_new: sha("b"),
      timestamp_utc: at(2), serializer_warnings_en: ["A warning."], serializer_warnings_de: ["Eine Warnung."],
    },
  };
}

function audit(objType: ObjType, objName: string, verdict: ObjectVerdict, excerpt = "AUTHORITY-CHECK OBJECT 'Z_AUTH' ID 'ACTVT' FIELD '03'."): ObjectAudit {
  return {
    obj_type: objType, obj_name: objName, change: "changed", verdict,
    findings: [{
      rule_id: "DR-AUTH-001", severity: "review", title_en: "Authority check removed", title_de: "Berechtigungspruefung entfernt",
      detail_en: TRICKY, detail_de: `${TRICKY} ${INTL}`, match_confidence: "unique", derived_rule: false,
      anchors: ["auth-check"], tags: ["sup:CI_NOORDER"],
      evidence: { old_excerpt: excerpt, new_excerpt: "", file: "src/zcl_a.clas.abap", line_start: 12, line_end: 14 },
    }],
    format_drift: [{ file: "src/zcl_a.clas.xml", note_en: "Serializer version differs.", note_de: "Serializer-Version weicht ab.", downgrade: true }],
    containers: [{ name: "GET_DATA", kind: "method", match: "renamed" }],
    files_old: ["src/zcl_a.clas.abap", "src/zcl_a.clas.xml"], files_new: ["src/zcl_a.clas.abap"],
    not_audited_reason_en: "", not_audited_reason_de: "",
  };
}

function result(runId: string, seq: number, objType: ObjType, objName: string, over: Partial<ObjectResult> = {}): ObjectResult {
  const verdict = over.verdict ?? "review";
  return {
    runId, seq, objType, objName, change: "changed", verdict,
    fails: verdict === "fail" ? 1 : 0, reviews: verdict === "review" ? 1 : 0, infos: 1, notAudited: false,
    fileHashOld: sha("0"), fileHashNew: sha("1"), findingsHash: sha("f"), audit: audit(objType, objName, verdict), truncated: false, ...over,
  };
}

/** The row of a result: every field but `audit` and `truncated`. */
function rowOf(r: ObjectResult): ObjectRow {
  return {
    runId: r.runId, seq: r.seq, objType: r.objType, objName: r.objName, change: r.change, verdict: r.verdict,
    fails: r.fails, reviews: r.reviews, infos: r.infos, notAudited: r.notAudited, fileHashOld: r.fileHashOld, fileHashNew: r.fileHashNew,
    findingsHash: r.findingsHash,
  };
}
const ROW_KEYS = Object.keys(rowOf(result("r", 0, "CLAS", "Z"))).sort();

function decision(c: Ctx, runId: string, objType: ObjType, objName: string, over: Partial<Decision> = {}): Decision {
  return {
    id: c.id(), runId, objType, objName, decision: "approved", accountId: "acct-bob", decidedAt: at(1), comment: "", selfApproval: false,
    carriedFrom: null, ...over,
  };
}

/** The history entry of `run` (a done run) for an object with `verdict` whose latest decision is `d`. */
function entry(run: Run, verdict: ObjectVerdict, d: Decision | null): HistoryEntry {
  return {
    runId: run.id, issueId: run.issueId, issueKey: run.issueKey, finishedAt: run.finishedAt ?? "", isDemo: run.isDemo, demoStep: run.demoStep, verdict,
    decision: d?.decision ?? null, decidedBy: d?.accountId ?? null, decidedAt: d?.decidedAt ?? null, selfApproval: d?.selfApproval ?? false,
  };
}

function donePatch(): FinishPatch {
  return {
    status: "done", finishedAt: at(2), sha256Old: sha("a"), sha256New: sha("a"), identicalInputs: true, waveVerdict: "review",
    auditHeader: header(), objectsTotal: 3, readerWarnings: 1, errorCode: null, errorEn: "", errorDe: "",
  };
}

function brokenPatch(): FinishPatch {
  return {
    status: "failed", finishedAt: at(2), sha256Old: sha("c"), sha256New: sha("d"), identicalInputs: false, waveVerdict: null,
    auditHeader: null, objectsTotal: null, readerWarnings: null, errorCode: "invalid_zip",
    errorEn: `The archive 'old' is not a valid ZIP file. ${TRICKY}`, errorDe: `Das Archiv 'old' ist keine gueltige ZIP-Datei. ${TRICKY}`,
  };
}

function failPatch(finishedAt: string): FailPatch {
  return { finishedAt, errorCode: "run_interrupted", errorEn: "The run did not finish.", errorDe: "Der Lauf wurde nicht abgeschlossen." };
}

async function create(c: Ctx, ...runs: Run[]): Promise<void> {
  for (const r of runs) eq(await c.s.createRun(r), { ok: true }, `createRun of ${r.id} (${r.status})`);
}

async function claim(c: Ctx, run: Run, nowIso: string): Promise<void> {
  ok(await c.s.claimRun(run.id, nowIso), `the queued run ${run.id} was not claimed`);
}

const REFUSED = { ok: false, reason: "run_in_progress" };

/** The settings of a project that has none saved. */
const defaults = (projectId: string): Settings => ({ projectId, independentApproval: true, allowDemoRuns: true, confluenceSpaceId: null });

/**
 * The ports of the record job over the store under test, with a Jira that keeps what is attached (the
 * record check of ruling F23: the job runs against the real store on the site, its upload does not),
 * a Confluence that is not connected unless `connected` (then a fake that keeps its pages, plan 3,
 * Task 3) and a user search that finds nothing (plan 3, Task 1).
 */
function recordDeps(s: Store, connected = false): Deps & { jira: FakeJira; confluence: FakeConfluence } {
  const none = new Uint8Array(0);
  return {
    store: s, jira: fakeJira(), queue: fakeQueue(), clock: fixedClock(at(5)), ids: counterIds(), demo: { old: none, new: none, fixed: none },
    log: fakeLog(), access: fakeAccess(), confluence: fakeConfluence({ connected }), search: fakeSearch(),
  };
}

// ---- the checks ----------------------------------------------------------------------------------

const CHECKS: readonly (readonly [name: string, check: Check])[] = [
  ["the store is ready", async ({ s }) => {
    ok(await s.ready(), "ready() is false");
  }],

  ["create and get round-trip a run", async (c) => {
    const demo = queued(c, c.id(), {
      isDemo: true, demoStep: 2, oldAttachmentId: null, newAttachmentId: null, oldName: "demo-before.zip", newName: "demo-after.zip",
      config: { wave_name: `Wave ${TRICKY}`, producer: "joule_abap_ai", target_release: "pce_2025", policy_profile: "default", language: "de" },
    });
    const finished = done(c, c.id(), at(3), {
      startedBy: "acct-bob", claimedAt: at(1), waveVerdict: "fail", auditHeader: header(), objectsTotal: 3, identicalInputs: true,
      sha256Old: sha("c"), sha256New: sha("c"), recordAttachmentId: "10200", recordPageId: "98765",
    });
    const failed = queued(c, c.id(), {
      status: "failed", isDemo: true, demoStep: 1, claimedAt: at(1), finishedAt: at(2),
      errorCode: "invalid_zip", errorEn: `The archive 'old' is not a ZIP file. ${TRICKY}`, errorDe: `Das Archiv 'old' ist keine ZIP-Datei. ${TRICKY}`,
    });
    const want = [demo, finished, failed].map(read);
    await create(c, demo, finished, failed);
    // the store keeps values: changing an object handed in, or one handed out, changes nothing stored
    demo.status = "done";
    demo.config.wave_name = "changed";
    const got = await c.s.getRun(finished.id);
    if (got?.auditHeader) {
      got.status = "failed";
      got.auditHeader.wave_name = "changed";
    }
    for (const w of want) eq(await c.s.getRun(w.id), w, `getRun of ${w.id}`);
    eq(await c.s.getRun(c.id()), null, "getRun of an unknown id");
    // the header is read on its own (final fix wave, I2)
    eq(await c.s.getRunHeader(finished.id), header(), "getRunHeader of the run created with a header");
    eq(await c.s.getRunHeader(demo.id), null, "getRunHeader of a run without one");
    eq(await c.s.getRunHeader(c.id()), null, "getRunHeader of an unknown id");
  }],

  ["getRun and latestRunForIssue never carry the header; getRunHeader reads it", async (c) => {
    const issue = c.id();
    const run = queued(c, issue);
    await create(c, run);
    await claim(c, run, at(1));
    ok(await c.s.finishRun(run.id, donePatch()), "a running run was not finished");
    eq((await c.s.getRun(run.id))?.auditHeader, null, "getRun's header");
    eq((await c.s.latestRunForIssue(issue))?.auditHeader, null, "latestRunForIssue's header");
    eq((await c.s.getRun(run.id))?.objectsTotal, 3, "the stored object count");
    eq((await c.s.getRun(run.id))?.readerWarnings, 1, "the stored count of the archive reader's warnings");
    const got = await c.s.getRunHeader(run.id);
    eq(got, header(), "getRunHeader");
    // a header handed out cannot change the stored one
    if (got) got.wave_name = "changed";
    eq(await c.s.getRunHeader(run.id), header(), "getRunHeader after the handed-out copy was changed");
  }],

  ["latest run is the one started last", async (c) => {
    const issue = c.id();
    const second = done(c, issue, at(10), { startedAt: at(2) });
    const third = done(c, issue, at(10), { startedAt: at(3) });
    const first = done(c, issue, at(10), { startedAt: at(1) });
    const elsewhere = done(c, c.id(), at(10), { startedAt: at(9) });
    await create(c, second, third, first, elsewhere);
    eq(await c.s.latestRunForIssue(issue), read(third), "the latest of three runs created out of order");
    // the same start time: the greater id wins, whatever the order of creation
    const lo = c.id();
    const hi = c.id();
    await create(c, done(c, issue, at(10), { id: hi, startedAt: at(4) }), done(c, issue, at(10), { id: lo, startedAt: at(4) }));
    eq((await c.s.latestRunForIssue(issue))?.id, hi, "the latest of two runs started at the same time");
    eq(await c.s.latestRunForIssue(c.id()), null, "the latest run of an issue without runs");
  }],

  ["previous done run skips failed and later runs", async (c) => {
    const issueId = c.id();
    const older = done(c, issueId, at(2), { startedAt: at(1) });
    const prev = done(c, issueId, at(3), { startedAt: at(2) });
    const failed = queued(c, issueId, { status: "failed", startedAt: at(3), claimedAt: at(3, 1), finishedAt: at(4), errorCode: "internal_error" });
    const tieLow = c.id();
    const current = queued(c, issueId, { startedAt: at(5) });
    const tieHigh = c.id();
    const later = done(c, issueId, at(7), { startedAt: at(6) });
    const elsewhere = done(c, c.id(), at(5), { startedAt: at(4) });
    await create(c, older, prev, failed, current, later, elsewhere);
    eq(await c.s.previousDoneRun(issueId, current.id), read(prev), "the previous done run, the failed and the later run skipped");
    eq(await c.s.previousDoneRun(issueId, prev.id), read(older), "the run before the previous one");
    eq(await c.s.previousDoneRun(issueId, older.id), null, "before the first run");
    eq(await c.s.previousDoneRun(issueId, later.id), read(prev), "before the later run: the current run is not done, the failed one is skipped");
    eq(await c.s.previousDoneRun(issueId, c.id()), null, "before a run that does not exist");
    eq(await c.s.previousDoneRun(elsewhere.issueId, current.id), null, "a run of another issue");
    // the same start time: the smaller id is before, the greater after (latestRunForIssue's order)
    const sameLow = done(c, issueId, at(8), { id: tieLow, startedAt: at(5) });
    const sameHigh = done(c, issueId, at(8), { id: tieHigh, startedAt: at(5) });
    await create(c, sameLow, sameHigh);
    eq(await c.s.previousDoneRun(issueId, current.id), read(sameLow), "a done run of the same start time and a smaller id");
    eq(await c.s.previousDoneRun(issueId, sameHigh.id), read(sameLow), "before the greater id of the same start time");
    // a header is never read here, as getRun's
    const withHeader = done(c, issueId, at(9), { startedAt: at(5, 1), auditHeader: header(), objectsTotal: 3 });
    await create(c, withHeader);
    eq(await c.s.previousDoneRun(issueId, later.id), read(withHeader), "the previous run, without its header");
  }],

  ["claim succeeds only for a queued run", async (c) => {
    const run = queued(c, c.id());
    await create(c, run);
    ok(await c.s.claimRun(run.id, at(1)), "a queued run was not claimed");
    const claimed = { ...run, status: "running", claimedAt: at(1) };
    eq(await c.s.getRun(run.id), claimed, "the claimed run");
    ok(!(await c.s.claimRun(run.id, at(1, 1))), "a running run was claimed again");
    ok(!(await c.s.claimRun(run.id, at(60))), "a running run was taken over an hour later (ruling F2: never)");
    eq(await c.s.getRun(run.id), claimed, "the running run after the refused claims");
    const finished = done(c, c.id(), at(2));
    const failed = queued(c, c.id(), { status: "failed", claimedAt: at(1), finishedAt: at(2), errorCode: "internal_error" });
    await create(c, finished, failed);
    ok(!(await c.s.claimRun(finished.id, at(3))), "a done run was claimed");
    ok(!(await c.s.claimRun(failed.id, at(3))), "a failed run was claimed");
    eq([await c.s.getRun(finished.id), await c.s.getRun(failed.id)], [finished, failed], "the finished runs after the refused claims");
    ok(!(await c.s.claimRun(c.id(), at(3))), "an unknown run was claimed");
    const contested = queued(c, c.id());
    await create(c, contested);
    const wins = await Promise.all([c.s.claimRun(contested.id, at(1)), c.s.claimRun(contested.id, at(1, 1))]);
    eq(wins.filter((w) => w).length, 1, "the claims won by two simultaneous workers");
  }],

  ["a stale running run is failed once; a fresh one is left", async (c) => {
    const run = queued(c, c.id());
    await create(c, run);
    await claim(c, run, at(1));
    ok(!(await c.s.failStaleRun(run.id, at(1), failPatch(at(16)))), "a run claimed exactly at the limit was failed (the limit is strict)");
    eq(await c.s.getRun(run.id), { ...run, status: "running", claimedAt: at(1) }, "the fresh run");
    ok(await c.s.failStaleRun(run.id, at(1, 1), failPatch(at(16))), "a run claimed before the limit was not failed");
    const failed = { ...run, status: "failed", claimedAt: at(1), ...failPatch(at(16)) };
    eq(await c.s.getRun(run.id), failed, "the stale run after failStaleRun");
    ok(!(await c.s.failStaleRun(run.id, at(60), { ...failPatch(at(60)), errorEn: "again" })), "a failed run was failed again");
    eq(await c.s.getRun(run.id), failed, "the failed run after a second failStaleRun");
    const finished = done(c, c.id(), at(2));
    await create(c, finished);
    ok(!(await c.s.failStaleRun(finished.id, at(60), failPatch(at(60)))), "a done run was failed");
    eq(await c.s.getRun(finished.id), finished, "the done run after failStaleRun");
    ok(!(await c.s.failStaleRun(c.id(), at(60), failPatch(at(60)))), "an unknown run was failed");
  }],

  ["a run's age is its claim, else its start, and a stale queued run is failed too", async (c) => {
    // started long ago, claimed recently: the claim counts
    const late = queued(c, c.id(), { startedAt: at(0) });
    await create(c, late);
    await claim(c, late, at(10));
    ok(!(await c.s.failStaleRun(late.id, at(5), failPatch(at(20)))), "a run with a fresh claim was failed for its old start");
    // running without a claim time: its start counts (COALESCE(claimed_at, started_at), as the domain's runIsStale)
    const unclaimed = queued(c, c.id(), { status: "running", startedAt: at(0) });
    await create(c, unclaimed);
    ok(!(await c.s.failStaleRun(unclaimed.id, at(0), failPatch(at(20)))), "a running run without a claim, started exactly at the limit, was failed");
    ok(await c.s.failStaleRun(unclaimed.id, at(0, 1), failPatch(at(20))), "a running run without a claim, started before the limit, was not failed");
    // queued, its job never delivered: its start counts
    const waiting = queued(c, c.id(), { startedAt: at(0) });
    await create(c, waiting);
    ok(!(await c.s.failStaleRun(waiting.id, at(0), failPatch(at(20)))), "a queued run started exactly at the limit was failed");
    ok(await c.s.failStaleRun(waiting.id, at(0, 1), failPatch(at(20))), "a stale queued run was not failed");
    eq(await c.s.getRun(waiting.id), { ...waiting, status: "failed", ...failPatch(at(20)) }, "the stale queued run after failStaleRun");
    ok(!(await c.s.claimRun(waiting.id, at(21))), "a run failed as stale was claimed");
  }],

  ["finish stores verdict, header and error fields", async (c) => {
    const good = queued(c, c.id());
    const bad = queued(c, c.id());
    await create(c, good, bad);
    await claim(c, good, at(1));
    await claim(c, bad, at(1));
    ok(await c.s.finishRun(good.id, donePatch()), "a running run was not finished as done");
    eq(await c.s.getRun(good.id), { ...good, claimedAt: at(1), ...donePatch(), auditHeader: null }, "the done run");
    eq(await c.s.getRunHeader(good.id), header(), "the done run's header");
    ok(await c.s.finishRun(bad.id, brokenPatch()), "a running run was not finished as failed");
    eq(await c.s.getRun(bad.id), { ...bad, claimedAt: at(1), ...brokenPatch() }, "the failed run");
  }],

  ["finish changes only a running run, and only once", async (c) => {
    const run = queued(c, c.id());
    await create(c, run);
    ok(!(await c.s.finishRun(run.id, donePatch())), "a queued run was finished");
    eq(await c.s.getRun(run.id), run, "the queued run after a refused finish");
    await claim(c, run, at(1));
    ok(await c.s.finishRun(run.id, donePatch()), "a running run was not finished");
    ok(!(await c.s.finishRun(run.id, brokenPatch())), "a done run was finished again");
    eq(await c.s.getRun(run.id), { ...run, claimedAt: at(1), ...donePatch(), auditHeader: null }, "the done run after a second finish");
    eq(await c.s.getRunHeader(run.id), header(), "the done run's header after a second finish");
    // the worker of a run failed as stale comes back late: its result is not taken
    const late = queued(c, c.id());
    await create(c, late);
    await claim(c, late, at(1));
    ok(await c.s.failStaleRun(late.id, at(20), failPatch(at(20))), "a stale run was not failed");
    ok(!(await c.s.finishRun(late.id, donePatch())), "a run failed as stale was finished");
    eq(await c.s.getRun(late.id), { ...late, status: "failed", claimedAt: at(1), ...failPatch(at(20)) }, "the run failed as stale after a late finish");
    ok(!(await c.s.finishRun(c.id(), donePatch())), "an unknown run was finished");
  }],

  ["of two simultaneous creates for one issue exactly one succeeds", async (c) => {
    const issue = c.id();
    const a = queued(c, issue);
    const b = queued(c, issue, { startedAt: at(0, 1) });
    const [ra, rb] = await Promise.all([c.s.createRun(a), c.s.createRun(b)]);
    eq([ra, rb].filter((r) => r.ok).length, 1, "the creates that succeeded");
    eq(ra.ok ? rb : ra, REFUSED, "the refused create");
    const winner = ra.ok ? a : b;
    const loser = ra.ok ? b : a;
    eq(await c.s.getRun(loser.id), null, "the refused run");
    eq(await c.s.latestRunForIssue(issue), winner, "the issue's latest run");
    await claim(c, winner, at(1));
    eq(await c.s.createRun(queued(c, issue, { startedAt: at(2) })), REFUSED, "a create while the issue's run is running");
    eq(await c.s.createRun(queued(c, issue, { status: "running", startedAt: at(2), claimedAt: at(2) })), REFUSED,
      "a create of a running run while the issue's run is running");
  }],

  ["after finish or fail a new create succeeds; other issues are independent", async (c) => {
    const issue = c.id();
    const first = queued(c, issue);
    await create(c, first);
    eq(await c.s.createRun(queued(c, c.id())), { ok: true }, "a create on another issue while this one has an active run");
    await claim(c, first, at(1));
    ok(await c.s.finishRun(first.id, donePatch()), "the first run was not finished");
    const second = queued(c, issue, { startedAt: at(3) });
    eq(await c.s.createRun(second), { ok: true }, "a create after the issue's run was done");
    await claim(c, second, at(3));
    ok(await c.s.finishRun(second.id, brokenPatch()), "the second run was not finished");
    const third = queued(c, issue, { startedAt: at(4) });
    eq(await c.s.createRun(third), { ok: true }, "a create after the issue's run failed");
    await claim(c, third, at(4));
    ok(await c.s.failStaleRun(third.id, at(30), failPatch(at(30))), "the third run was not failed as stale");
    const fourth = queued(c, issue, { startedAt: at(31) });
    eq(await c.s.createRun(fourth), { ok: true }, "a create after a stale running run was failed");
    ok(await c.s.failStaleRun(fourth.id, at(50), failPatch(at(50))), "the fourth run was not failed as stale");
    eq(await c.s.createRun(queued(c, issue, { startedAt: at(51) })), { ok: true }, "a create after a stale queued run was failed");
    // a run created done or failed never holds its issue
    const other = c.id();
    await create(c, done(c, other, at(2)), queued(c, other, { status: "failed", finishedAt: at(2), errorCode: "internal_error" }), queued(c, other));
  }],

  ["the record ids are stored", async (c) => {
    const run = done(c, c.id(), at(2));
    await create(c, run);
    await c.s.setRunRecord(run.id, { recordAttachmentId: "10300" });
    eq(await c.s.getRun(run.id), { ...run, recordAttachmentId: "10300" }, "the run after its record attachment was set");
    await c.s.setRunRecord(run.id, { recordPageId: "65538" });
    await c.s.setRunRecord(run.id, { recordAttachmentId: "10301" });
    eq(await c.s.getRun(run.id), { ...run, recordAttachmentId: "10301", recordPageId: "65538" }, "the run after both record ids were set");
  }],

  ["the record page's link and the notice are stored, and the notice can be cleared (plan 3, Task 3)", async (c) => {
    const run = done(c, c.id(), at(2));
    await create(c, run);
    eq(await c.s.getRun(run.id), run, "a new run has no page link and the notice \"\"");
    await c.s.setRunRecord(run.id, { recordAttachmentId: "10300", recordNotice: "page_pending" });
    eq(await c.s.getRun(run.id), { ...run, recordAttachmentId: "10300", recordNotice: "page_pending" }, "the run while its page is written");
    // a long link, as Confluence writes a title with umlauts, quotes and a colon into it: a VARCHAR would cut it
    const url = `https://example.atlassian.net/wiki/spaces/QA/pages/65538/${"Drift+Gate+record+%E2%80%94+".repeat(60)}${encodeURIComponent(INTL)}`;
    await c.s.setRunRecord(run.id, { recordPageId: "65538", recordPageUrl: url, recordNotice: "link_failed" });
    eq(await c.s.getRun(run.id), { ...run, recordAttachmentId: "10300", recordPageId: "65538", recordPageUrl: url, recordNotice: "link_failed" }, "the run after its page was written");
    await c.s.setRunRecord(run.id, { recordNotice: "" });
    eq(await c.s.getRun(run.id), { ...run, recordAttachmentId: "10300", recordPageId: "65538", recordPageUrl: url, recordNotice: "" }, "the run after the notice was cleared");
    const latest = await c.s.latestRunForIssue(run.issueId);
    eq(latest?.recordPageUrl, url, "the latest run's page link");
  }],

  ["the record page ids of an issue's runs, newest run first, each once, to the limit (plan 3, Task 4, ruling P3-7)", async (c) => {
    const issue = c.id();
    const other = c.id();
    eq(await c.s.recordPageIds(issue, 50), [], "an issue without runs");
    const first = done(c, issue, at(3), { startedAt: at(1) });
    const second = done(c, issue, at(4), { startedAt: at(2) });
    const third = done(c, issue, at(5), { startedAt: at(3) });
    const blank = done(c, issue, at(6), { startedAt: at(4) });
    const elsewhere = done(c, other, at(7), { startedAt: at(5) });
    await create(c, first, second, third, blank, elsewhere);
    eq(await c.s.recordPageIds(issue, 50), [], "runs without a record page");
    await c.s.setRunRecord(first.id, { recordPageId: "65538" });
    await c.s.setRunRecord(third.id, { recordPageId: "4456450" });
    await c.s.setRunRecord(blank.id, { recordPageId: "" });
    await c.s.setRunRecord(elsewhere.id, { recordPageId: "77777" });
    eq(await c.s.recordPageIds(issue, 50), ["4456450", "65538"], "the issue's page ids, newest run first, without the run that has none or \"\"");
    eq(await c.s.recordPageIds(issue, 1), ["4456450"], "to the limit");
    eq(await c.s.recordPageIds(issue, 0), [], "a limit of 0");
    eq(await c.s.recordPageIds(other, 50), ["77777"], "another issue's page id");
    // a second run of the same page (a record written again after a lost id) is listed once
    await c.s.setRunRecord(second.id, { recordPageId: "65538" });
    eq(await c.s.recordPageIds(issue, 50), ["4456450", "65538"], "a page id held by two runs, once");
  }],

  ["a record job writes its page and stores the page's id, link and notice (plan 3, Task 3)", async (c) => {
    const run = done(c, c.id(), at(2), { auditHeader: header() });
    await create(c, run);
    const name = c.obj("ZCL_PAGE");
    await c.s.replaceObjectResults(run.id, [result(run.id, 0, "CLAS", name)]);
    await c.s.updateSettings(c.project, { confluenceSpaceId: "4259844" });
    const deps = recordDeps(c.s, true);
    eq(await exportRecord(deps, run.id, "en", c.id(), c.project), "attached", "the record job with a space");
    const page = deps.confluence.created[0];
    ok(page !== undefined && page.spaceId === "4259844", "the record page was not created in the project's space");
    const stored = await c.s.getRun(run.id);
    eq(
      { pageId: stored?.recordPageId, url: stored?.recordPageUrl, notice: stored?.recordNotice, attachment: stored?.recordAttachmentId },
      { pageId: page!.id, url: page!.url, notice: "", attachment: deps.jira.attached[0]!.id },
      "the run's record after the page",
    );
    eq(await exportRecord(deps, run.id, "en", c.id(), c.project), "attached", "the second record job");
    eq([deps.confluence.created.length, deps.confluence.updated.length], [1, 1], "pages created and updated after the second record job");
  }],

  ["a record job is claimed once per job id (ruling F23)", async (c) => {
    const run = done(c, c.id(), at(2));
    await create(c, run);
    const first = c.id();
    ok(await c.s.claimRecordJob(run.id, first), "the first record job was not claimed");
    ok(!(await c.s.claimRecordJob(run.id, first)), "the same record job was claimed twice");
    const second = c.id();
    ok(await c.s.claimRecordJob(run.id, second), "a new record job was not claimed");
    ok(!(await c.s.claimRecordJob(run.id, second)), "the new record job was claimed twice");
    ok(!(await c.s.claimRecordJob(c.id(), c.id())), "a record job of a run that does not exist was claimed");
    // the job id is no field of the run
    eq(await c.s.getRun(run.id), run, "the run after its record jobs were claimed");
  }],

  ["a redelivered record job attaches once (ruling F23)", async (c) => {
    const run = done(c, c.id(), at(2), { auditHeader: header() });
    await create(c, run);
    const name = c.obj("ZCL_RECORD");
    await c.s.replaceObjectResults(run.id, [result(run.id, 0, "CLAS", name)]);
    await c.s.appendDecision(decision(c, run.id, "CLAS", name, { comment: TRICKY, decidedAt: at(3) }));
    const deps = recordDeps(c.s);
    const jobId = c.id();
    eq(await exportRecord(deps, run.id, "en", jobId), "attached", "the first delivery of the record job");
    eq(await exportRecord(deps, run.id, "en", jobId), "skipped", "the redelivery of the same record job");
    eq(deps.jira.attached.length, 1, "the files attached after the redelivery");
    eq((await c.s.getRun(run.id))?.recordAttachmentId, deps.jira.attached[0]!.id, "the run's record attachment");
    ok(deps.jira.attached[0]!.text.includes(name), "the record does not name the object");
    eq(await exportRecord(deps, run.id, "de", c.id()), "attached", "a new record job");
    eq(deps.jira.attached.length, 2, "the files attached after a new record job");
    eq((await c.s.getRun(run.id))?.recordAttachmentId, deps.jira.attached[1]!.id, "the run's record attachment after the new job");
  }],

  ["record versions: one per version number of a run, listed by number (plan 3, Task 7)", async (c) => {
    const run = done(c, c.id(), at(2));
    const other = done(c, c.id(), at(2));
    await create(c, run, other);
    const v = (version: number, digest: string, prevDigest: string, runId = run.id): RecordVersion => ({ runId, version, digest, prevDigest, createdAt: at(10 + version) });
    const v1 = v(1, sha("1"), "");
    const v2 = v(2, sha("2"), sha("1"));
    const v3 = v(3, sha("3"), sha("2"));
    eq(await c.s.listRecordVersions(run.id), [], "the versions of a run without any");
    // appended out of order, they are listed by number (an INT, so 10 comes after 9, not after 1)
    for (const x of [v2, v3, v1]) ok(await c.s.appendRecordVersion(x), `the version ${x.version} was not appended`);
    const v10 = v(10, sha("a"), sha("9"));
    ok(await c.s.appendRecordVersion(v10), "the version 10 was not appended");
    ok(!(await c.s.appendRecordVersion({ ...v2, digest: sha("e"), prevDigest: sha("e"), createdAt: at(30) })), "a second version 2 was appended");
    ok(!(await c.s.appendRecordVersion(v1)), "the same version 1 was appended twice");
    eq(await c.s.listRecordVersions(run.id), [v1, v2, v3, v10], "the versions, by number, the first version 2 kept");
    ok(await c.s.appendRecordVersion(v(1, sha("b"), "", other.id)), "the other run's version 1 was not appended");
    eq((await c.s.listRecordVersions(other.id)).map((x) => x.digest), [sha("b")], "the other run's versions");
    eq(await c.s.listRecordVersions(c.id()), [], "the versions of an unknown run");
  }],

  ["a record job appends one version per export, chained, and the record shows it (plan 3, Task 7)", async (c) => {
    const run = done(c, c.id(), at(2), { auditHeader: header() });
    await create(c, run);
    const name = c.obj("ZCL_CHAIN");
    await c.s.replaceObjectResults(run.id, [result(run.id, 0, "CLAS", name)]);
    const deps = recordDeps(c.s);
    eq(await exportRecord(deps, run.id, "en", c.id()), "attached", "the first record job");
    await c.s.appendDecision(decision(c, run.id, "CLAS", name, { comment: TRICKY, decidedAt: at(3) }));
    eq(await exportRecord(deps, run.id, "en", c.id()), "attached", "the second record job");
    const versions = await c.s.listRecordVersions(run.id);
    eq(versions.map((x) => x.version), [1, 2], "the record versions after two record jobs");
    eq(verifyChain(versions), { ok: true }, "the chain of the record versions");
    ok(versions[0]!.digest !== versions[1]!.digest, "a decision between two records did not change the digest");
    const [first, second] = deps.jira.attached;
    ok(first !== undefined && first.text.includes(`Record digest (SHA-256): ${versions[0]!.digest}`), "the first record does not show its digest");
    ok(second !== undefined && second.text.includes(`Previous record digest: ${versions[0]!.digest}`), "the second record does not show the previous digest");
  }],

  ["replaceObjectResults twice leaves one set", async (c) => {
    const run = done(c, c.id(), at(2));
    const other = done(c, c.id(), at(2));
    await create(c, run, other);
    const a = c.obj("ZCL_A");
    const b = c.obj("ZPROG_B");
    const set = [result(run.id, 0, "CLAS", a), result(run.id, 1, "PROG", b, { verdict: "fail" })];
    await c.s.replaceObjectResults(run.id, set);
    await c.s.replaceObjectResults(run.id, set);
    eq(await c.s.listObjectRows(run.id), set.map(rowOf), "the rows after the set was written twice");
    // written again with other values (an upsert): one set, with the new values
    const changed = [result(run.id, 0, "CLAS", a, { verdict: "pass", truncated: true }), result(run.id, 1, "PROG", b, { verdict: "review" })];
    await c.s.replaceObjectResults(run.id, changed);
    eq(await c.s.listObjectRows(run.id), changed.map(rowOf), "the rows after the set was written with other values");
    eq(await c.s.getObjectResult(run.id, "CLAS", a), changed[0], "the result written with other values");
    await c.s.replaceObjectResults(other.id, [result(other.id, 0, "CLAS", a, { verdict: "fail" })]);
    eq((await c.s.listObjectRows(run.id)).map((r) => r.verdict), ["pass", "review"], "the rows after another run wrote the same object");
    eq((await c.s.listObjectRows(other.id)).map((r) => r.verdict), ["fail"], "the rows of the other run");
    eq(await c.s.listObjectRows(c.id()), [], "the rows of an unknown run");
  }],

  ["object rows come back in seq order and without the audit", async (c) => {
    const run = done(c, c.id(), at(2));
    await create(c, run);
    const results = [
      result(run.id, 2, "INTF", c.obj("ZIF_C"), { change: "new", fileHashOld: "", findingsHash: "" }),
      result(run.id, 0, "UNKNOWN", c.obj("src/readme.txt"), { verdict: "pass", change: "unchanged", notAudited: true, fails: 0, reviews: 0, infos: 0 }),
      result(run.id, 1, "FUGR", c.obj("ZFG_D"), { verdict: "fail", change: "deleted", fileHashNew: "", fails: 3, reviews: 2, infos: 1, truncated: true }),
    ];
    await c.s.replaceObjectResults(run.id, results);
    const rows = await c.s.listObjectRows(run.id);
    eq(rows.map((r) => r.seq), [0, 1, 2], "the order of the rows");
    eq(rows, [results[1], results[2], results[0]].map((r) => rowOf(r!)), "the rows");
    for (const r of rows) eq(Object.keys(r).sort(), ROW_KEYS, `the fields of the row of ${r.objName}`);
  }],

  ["getObjectResult returns the audit unchanged", async (c) => {
    const run = done(c, c.id(), at(2));
    const other = done(c, c.id(), at(2));
    await create(c, run, other);
    const name = c.obj("ZCL_AUDIT");
    const stored = result(run.id, 0, "CLAS", name, {
      truncated: true, audit: audit("CLAS", name, "review", `METHOD get_data.\n  ${TRICKY}\nENDMETHOD.`),
    });
    const handed = copyOf(stored);
    await c.s.replaceObjectResults(run.id, [handed]);
    handed.audit.verdict = "fail";
    eq(await c.s.getObjectResult(run.id, "CLAS", name), stored, "the stored result");
    const got = await c.s.getObjectResult(run.id, "CLAS", name);
    got?.audit.findings.splice(0);
    eq(await c.s.getObjectResult(run.id, "CLAS", name), stored, "the stored result after the one handed out was changed");
    eq(await c.s.getObjectResult(run.id, "INTF", name), null, "the same name with another type");
    eq(await c.s.getObjectResult(other.id, "CLAS", name), null, "the same object in another run");
  }],

  ["an object name with slash, quote and 300 characters round-trips", async (c) => {
    const head = c.obj(`src/'q' "dq" \\ %_ /ZNS/CL_A:`);
    const name = head + "x".repeat(300 - head.length);
    ok(name.length === 300, `the test name has ${name.length} characters`);
    const run = queued(c, c.id());
    await create(c, run);
    await claim(c, run, at(1));
    const stored = result(run.id, 0, "UNKNOWN", name);
    await c.s.replaceObjectResults(run.id, [stored]);
    ok(await c.s.finishRun(run.id, donePatch()), "the run was not finished");
    const d = decision(c, run.id, "UNKNOWN", name, { decidedAt: at(3) });
    await c.s.appendDecision(d);
    eq(await c.s.listObjectRows(run.id), [rowOf(stored)], "the row");
    eq(await c.s.getObjectResult(run.id, "UNKNOWN", name), stored, "the result");
    eq(await c.s.listDecisions(run.id), [d], "the decision");
    const finished = { ...run, claimedAt: at(1), ...donePatch() };
    eq(await c.s.objectHistory("UNKNOWN", name, c.id(), 5), [entry(finished, "review", d)], "the history");
  }],

  ["object names that differ only in case or a trailing blank are different objects", async (c) => {
    // the prefix and the id are lower case, so the lower-case name keeps them
    const upper = c.obj("ZCL_CASE");
    const names = [upper, upper.toLowerCase(), `${upper} `];
    const verdicts: ObjectVerdict[] = ["fail", "review", "pass"];
    const run = done(c, c.id(), at(2));
    await create(c, run);
    const stored = names.map((n, i) => result(run.id, i, "CLAS", n, { verdict: verdicts[i]! }));
    await c.s.replaceObjectResults(run.id, stored);
    eq(await c.s.listObjectRows(run.id), stored.map(rowOf), "the rows");
    for (const r of stored) eq(await c.s.getObjectResult(run.id, "CLAS", r.objName), r, `the result of ${JSON.stringify(r.objName)}`);
    const d = decision(c, run.id, "CLAS", upper.toLowerCase(), { decision: "rejected", decidedAt: at(3) });
    await c.s.appendDecision(d);
    eq(await c.s.objectHistory("CLAS", upper.toLowerCase(), c.id(), 5), [entry(run, "review", d)], "the history of the lower-case name");
    eq(await c.s.objectHistory("CLAS", upper, c.id(), 5), [entry(run, "fail", null)], "the history of the upper-case name");
    eq(await c.s.objectHistory("CLAS", `${upper} `, c.id(), 5), [entry(run, "pass", null)], "the history of the name with a trailing blank");
  }],

  ["text outside ASCII round-trips", async (c) => {
    const run = queued(c, c.id(), {
      oldName: `vorher-${INTL}.zip`, errorEn: INTL, errorDe: `${INTL} ${TRICKY}`, config: { ...CONFIG, wave_name: `Welle ${INTL}` },
    });
    await create(c, run);
    eq(await c.s.getRun(run.id), run, "the run");
    const name = c.obj(`src/${INTL}.txt`);
    const stored = result(run.id, 0, "UNKNOWN", name, { audit: audit("UNKNOWN", name, "review", `WRITE '${INTL}'.`) });
    await c.s.replaceObjectResults(run.id, [stored]);
    eq(await c.s.getObjectResult(run.id, "UNKNOWN", name), stored, "the result");
    eq(await c.s.listObjectRows(run.id), [rowOf(stored)], "the row");
    const d = decision(c, run.id, "UNKNOWN", name, { comment: `${INTL}\n${TRICKY}` });
    await c.s.appendDecision(d);
    eq(await c.s.listDecisions(run.id), [d], "the decision");
  }],

  ["an audit just under the storage limit round-trips", async (c) => {
    const run = done(c, c.id(), at(2));
    await create(c, run);
    // two-byte characters: the limit is in UTF-8 bytes of the request, and the JSON text has about half as many characters
    const bigName = c.obj("ZCL_BIG");
    const big = result(run.id, 0, "CLAS", bigName, {
      truncated: true, audit: audit("CLAS", bigName, "review", String.fromCodePoint(0xe4).repeat(440_000)),
    });
    const bytes = requestBytes(big.audit);
    ok(bytes > STORAGE_LIMIT_BYTES - 20_000 && bytes < STORAGE_LIMIT_BYTES, `the test audit has ${bytes} bytes`);
    await c.s.replaceObjectResults(run.id, [big]);
    eq(await c.s.getObjectResult(run.id, "CLAS", bigName), big, "the large result");
    eq(await c.s.listObjectRows(run.id), [rowOf(big)], "the row of the large result");
  }],

  ["decisions are append-only and ordered", async (c) => {
    const run = done(c, c.id(), at(2));
    const other = done(c, c.id(), at(2));
    await create(c, run, other);
    const a = c.obj("ZCL_A");
    const b = c.obj("ZIF_B");
    const lo = c.id();
    const hi = c.id();
    const late = decision(c, run.id, "CLAS", a, { decision: "rejected", decidedAt: at(5), comment: TRICKY });
    const tieHigh = decision(c, run.id, "CLAS", a, { id: hi, decidedAt: at(3), accountId: "acct-alice", selfApproval: true });
    // a decision carried over from another run keeps that run's id (plan 3, Task 5)
    const tieLow = decision(c, run.id, "INTF", b, { id: lo, decidedAt: at(3), carriedFrom: other.id });
    // the wave-level acknowledgement of a run that audited nothing (ruling F1): type UNKNOWN, empty name
    const ack = decision(c, run.id, "UNKNOWN", "", { decidedAt: at(4) });
    for (const d of [late, tieHigh, ack, tieLow]) await c.s.appendDecision(d);
    await c.s.appendDecision(decision(c, other.id, "CLAS", a));
    const want = [tieLow, tieHigh, ack, late];
    eq(await c.s.listDecisions(run.id), want, "the decisions, by time and then id");
    try {
      await c.s.appendDecision({ ...late, decision: "approved", comment: "overwritten" });
    } catch {
      // refusing an id that exists is right; changing the stored decision is not
    }
    eq(await c.s.listDecisions(run.id), want, "the decisions after an existing id was appended again");
    eq((await c.s.listDecisions(other.id)).length, 1, "the number of decisions of the other run");
    eq(await c.s.listDecisions(c.id()), [], "the decisions of an unknown run");
  }],

  ["history lists done runs of other runs, any issue, newest first, with the latest decision", async (c) => {
    const name = c.obj("ZCL_H");
    const here = c.id();
    const there = c.id();
    const oldest = done(c, here, at(10), { issueKey: "CT-1" });
    const demo = done(c, there, at(20), { issueKey: "CT-2", isDemo: true, demoStep: 1 });
    const newer = done(c, here, at(30), { issueKey: "CT-1" });
    const current = done(c, here, at(40), { issueKey: "CT-1" });
    const unrelated = done(c, c.id(), at(50), { issueKey: "CT-3" });
    await create(c, oldest, demo, newer, current, unrelated);
    await c.s.replaceObjectResults(oldest.id, [result(oldest.id, 0, "CLAS", name), result(oldest.id, 1, "CLAS", `${name}_X`)]);
    await c.s.replaceObjectResults(demo.id, [result(demo.id, 0, "CLAS", name, { verdict: "pass" })]);
    await c.s.replaceObjectResults(newer.id, [result(newer.id, 0, "CLAS", name, { verdict: "fail" })]);
    await c.s.replaceObjectResults(current.id, [result(current.id, 0, "CLAS", name)]);
    await c.s.replaceObjectResults(unrelated.id, [result(unrelated.id, 0, "INTF", name), result(unrelated.id, 1, "CLAS", `${name}_X`)]);
    // appended out of time order: the latest by time counts
    const approved = decision(c, oldest.id, "CLAS", name, { decision: "approved", accountId: "acct-carol", decidedAt: at(12), selfApproval: true });
    const rejected = decision(c, oldest.id, "CLAS", name, { decision: "rejected", accountId: "acct-bob", decidedAt: at(11) });
    for (const d of [
      approved, rejected,
      decision(c, oldest.id, "CLAS", `${name}_X`, { decision: "rejected", decidedAt: at(13) }),
      decision(c, current.id, "CLAS", name, { decidedAt: at(41) }),
    ]) await c.s.appendDecision(d);
    eq(await c.s.objectHistory("CLAS", name, current.id, 10), [
      entry(newer, "fail", null), entry(demo, "pass", null), entry(oldest, "review", approved),
    ], "the history");
  }],

  ["history excludes the given run and unfinished runs", async (c) => {
    const name = c.obj("ZCL_H");
    const waiting = queued(c, c.id());
    const running = queued(c, c.id());
    const failed = queued(c, c.id(), { status: "failed", claimedAt: at(1), finishedAt: at(5), errorCode: "internal_error" });
    const excluded = done(c, c.id(), at(6));
    const kept = done(c, c.id(), at(7));
    await create(c, waiting, running, failed, excluded, kept);
    await claim(c, running, at(1));
    for (const r of [waiting, running, failed, excluded, kept]) await c.s.replaceObjectResults(r.id, [result(r.id, 0, "CLAS", name)]);
    eq((await c.s.objectHistory("CLAS", name, excluded.id, 10)).map((e) => e.runId), [kept.id], "the history without the excluded run");
    eq((await c.s.objectHistory("CLAS", name, kept.id, 10)).map((e) => e.runId), [excluded.id], "the history without the other done run");
  }],

  ["history keeps to the limit", async (c) => {
    const name = c.obj("ZCL_H");
    const lo = c.id();
    const hi = c.id();
    const oldest = done(c, c.id(), at(1));
    const middle = done(c, c.id(), at(2));
    const runs = [oldest, done(c, c.id(), at(3), { id: lo }), done(c, c.id(), at(3), { id: hi }), middle];
    await create(c, ...runs);
    for (const r of runs) await c.s.replaceObjectResults(r.id, [result(r.id, 0, "CLAS", name)]);
    eq((await c.s.objectHistory("CLAS", name, c.id(), 3)).map((e) => e.runId), [hi, lo, middle.id], "the three newest, ties by the greater id");
    eq(await c.s.objectHistory("CLAS", name, c.id(), 0), [], "the history with a limit of 0");
  }],

  ["settings default to independent approval and demo runs on", async (c) => {
    const project = c.id();
    eq(await c.s.getSettings(project), defaults(project), "the settings of a new project");
  }],

  ["settings round-trip, each toggle on its own (ruling P24)", async (c) => {
    const project = c.id();
    const other = c.id();
    await c.s.updateSettings(project, { independentApproval: false });
    eq(await c.s.getSettings(project), { ...defaults(project), independentApproval: false }, "after independent approval was switched off");
    await c.s.updateSettings(project, { allowDemoRuns: false });
    eq(await c.s.getSettings(project), { ...defaults(project), independentApproval: false, allowDemoRuns: false }, "after demo runs were switched off too");
    await c.s.updateSettings(project, { independentApproval: true });
    eq(await c.s.getSettings(project), { ...defaults(project), allowDemoRuns: false }, "after independent approval was switched on again");
    await c.s.updateSettings(project, {});
    eq(await c.s.getSettings(project), { ...defaults(project), allowDemoRuns: false }, "after an empty patch");
    await c.s.updateSettings(other, { allowDemoRuns: false });
    eq(await c.s.getSettings(other), { ...defaults(other), allowDemoRuns: false }, "a new project's row from one toggle");
    const third = c.id();
    eq(await c.s.getSettings(third), defaults(third), "the settings of a project without a saved row");
  }],

  ["the Confluence space round-trips and leaves both toggles (plan 3, Task 3; ruling F6)", async (c) => {
    const project = c.id();
    await c.s.updateSettings(project, { confluenceSpaceId: "4259844" });
    eq(await c.s.getSettings(project), { ...defaults(project), confluenceSpaceId: "4259844" }, "a new project's row from the space");
    await c.s.updateSettings(project, { independentApproval: false });
    await c.s.updateSettings(project, { allowDemoRuns: false });
    eq(await c.s.getSettings(project), { projectId: project, independentApproval: false, allowDemoRuns: false, confluenceSpaceId: "4259844" }, "after both toggles");
    await c.s.updateSettings(project, { confluenceSpaceId: "98765" });
    eq(await c.s.getSettings(project), { projectId: project, independentApproval: false, allowDemoRuns: false, confluenceSpaceId: "98765" }, "after another space");
    await c.s.updateSettings(project, { confluenceSpaceId: null });
    eq(await c.s.getSettings(project), { projectId: project, independentApproval: false, allowDemoRuns: false, confluenceSpaceId: null }, "after the space was cleared");
    await c.s.updateSettings(project, { independentApproval: true, confluenceSpaceId: "4259844" });
    eq(await c.s.getSettings(project), { projectId: project, independentApproval: true, allowDemoRuns: false, confluenceSpaceId: "4259844" }, "a toggle and the space at once");
  }],
];

/**
 * Runs every check, one after the other, each on a store from `make` (a fresh one, or the same
 * database again), and returns one result per check; an exception fails only its own check.
 */
export async function runStoreContract(make: () => Promise<Store>, prefix: string): Promise<ContractResult[]> {
  const nonce = Math.floor(Math.random() * 0x1_0000_0000).toString(16).padStart(8, "0");
  let n = 0;
  // the counter is zero-padded, so that ids made later compare greater as strings (up to 9,999 ids)
  const id = (): string => `${prefix}${nonce}${(n += 1).toString().padStart(4, "0")}`;
  const results: ContractResult[] = [];
  for (const [name, check] of CHECKS) {
    try {
      await check({ s: await make(), id, obj: (base) => `${id()}-${base}`, project: id() });
      results.push({ name, ok: true });
    } catch (e) {
      results.push({ name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}
