import { describe, expect, test } from "vitest";
import { createHash } from "node:crypto";
import { decisionsDigest, nextRecordVersion, recordVersionDigest, verifyChain } from "../../src/app/domain/recordChain";
import type { Decision, RecordVersion } from "../../src/app/domain/types";
import { fakeConfluence, fakeSearch, makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import type { FakeLog } from "../../src/app/testing/fakes";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getPanelState } from "../../src/app/usecases/panel";
import { exportRecord } from "../../src/app/usecases/record";
import { setConfluenceSpace } from "../../src/app/usecases/settings";
import { startDemoRun } from "../../src/app/usecases/startRun";

// Plan 3, Task 7: a tamper-evident digest chain over the record versions of a run. The brief's tests
// first (the digest over the decisions; verifyChain), then the record job under ruling P3-9 (reserve
// first): after the claim the job reads the versions and, once, the decisions, reserves the next version
// and only then renders and writes the record from that snapshot. The invariant every test checks
// (copiesMatchRows), in both directions: no written copy, attachment or page version, shows a version
// number whose stored row holds another digest; and every stored row has a copy, or a log line
// (record_version_unwritten or record_version_conflict) names its run and number (fix round 1, I1).

const hex64 = /^[0-9a-f]{64}$/;

function d(over: Partial<Decision> = {}): Decision {
  return {
    id: "d1", runId: "r1", objType: "CLAS", objName: "ZCL_A", decision: "approved", accountId: "acct-bob", decidedAt: "2026-12-01T10:01:00.000Z",
    comment: "ok", selfApproval: false, carriedFrom: null, ...over,
  };
}

const DECISIONS: Decision[] = [
  d(),
  d({ id: "d2", objName: "ZCL_B", decision: "rejected", decidedAt: "2026-12-01T10:02:00.000Z", comment: "no" }),
  d({ id: "d0", objType: "INTF", objName: "ZIF_C", decidedAt: "2026-12-01T10:02:00.000Z", carriedFrom: "r0", selfApproval: true }),
];

describe("decisionsDigest (the brief's Step 1)", () => {
  test("is a SHA-256 in hex, stable under the order of its input", () => {
    const digest = decisionsDigest(DECISIONS);
    expect(digest).toMatch(hex64);
    expect(decisionsDigest([...DECISIONS].reverse())).toBe(digest);
    expect(decisionsDigest([DECISIONS[2]!, DECISIONS[0]!, DECISIONS[1]!])).toBe(digest);
    expect(decisionsDigest([])).toMatch(hex64);
    expect(decisionsDigest([])).not.toBe(digest);
  });

  test("is the SHA-256 of the JSON array of the listed fields, by decidedAt and then id", () => {
    const ordered = [DECISIONS[0]!, DECISIONS[2]!, DECISIONS[1]!];
    const json = JSON.stringify(ordered.map((x) => [x.id, x.runId, x.objType, x.objName, x.decision, x.accountId, x.decidedAt, x.comment, x.selfApproval, x.carriedFrom]));
    expect(decisionsDigest(DECISIONS)).toBe(createHash("sha256").update(json, "utf8").digest("hex"));
  });

  test("changes when any listed field of any decision changes, carriedFrom included (A17)", () => {
    const base = decisionsDigest(DECISIONS);
    const changes: Partial<Decision>[] = [
      { id: "dX" }, { runId: "r2" }, { objType: "PROG" }, { objName: "ZCL_Z" }, { decision: "rejected" }, { accountId: "acct-eve" },
      { decidedAt: "2026-12-01T10:01:00.001Z" }, { comment: "ok." }, { selfApproval: true }, { carriedFrom: "r0" },
    ];
    for (const [i] of DECISIONS.entries()) {
      for (const change of changes) {
        const changed = DECISIONS.map((x, j) => (j === i ? { ...x, ...change } : x));
        if (JSON.stringify(changed) === JSON.stringify(DECISIONS)) continue;
        expect(decisionsDigest(changed), `${i} ${JSON.stringify(change)}`).not.toBe(base);
      }
    }
    // a carried decision is not the same as one made in its own run
    expect(decisionsDigest([d({ carriedFrom: "" })])).not.toBe(decisionsDigest([d({ carriedFrom: null })]));
  });
});

/** A correct chain of `n` versions of run r1. */
function chain(n: number): RecordVersion[] {
  const out: RecordVersion[] = [];
  for (let i = 0; i < n; i += 1) out.push(nextRecordVersion("r1", out, DECISIONS.slice(0, i + 1), `2026-12-01T10:0${i}:00.000Z`));
  return out;
}

describe("verifyChain (the brief's Step 1)", () => {
  test("accepts a correct chain of three versions, and the empty chain", () => {
    const three = chain(3);
    expect(three.map((v) => v.version)).toEqual([1, 2, 3]);
    expect(three[0]!.prevDigest).toBe("");
    expect(three[1]!.prevDigest).toBe(three[0]!.digest);
    expect(three[2]!.prevDigest).toBe(three[1]!.digest);
    expect(verifyChain(three)).toEqual({ ok: true });
    expect(verifyChain([...three].reverse())).toEqual({ ok: true });
    expect(verifyChain([])).toEqual({ ok: true });
  });

  test("a changed digest breaks the chain at the version that links to it", () => {
    const three = chain(3);
    const changed = three.map((v) => (v.version === 2 ? { ...v, digest: "f".repeat(64) } : v));
    expect(verifyChain(changed)).toEqual({ ok: false, brokenAt: 3 });
    // a digest that is no SHA-256 in hex is broken where it stands, the last one included
    expect(verifyChain(three.map((v) => (v.version === 3 ? { ...v, digest: "not a digest" } : v)))).toEqual({ ok: false, brokenAt: 3 });
  });

  test("a wrong prevDigest breaks it at that version; the first version's must be empty", () => {
    const three = chain(3);
    expect(verifyChain(three.map((v) => (v.version === 2 ? { ...v, prevDigest: "0".repeat(64) } : v)))).toEqual({ ok: false, brokenAt: 2 });
    expect(verifyChain(three.map((v) => (v.version === 1 ? { ...v, prevDigest: "0".repeat(64) } : v)))).toEqual({ ok: false, brokenAt: 1 });
  });

  test("a gap in the version numbers breaks it at the version after the gap; a chain must start at 1", () => {
    const three = chain(3);
    expect(verifyChain([three[0]!, three[2]!])).toEqual({ ok: false, brokenAt: 3 });
    expect(verifyChain([three[1]!, three[2]!])).toEqual({ ok: false, brokenAt: 2 });
    expect(verifyChain([three[0]!, three[1]!, three[1]!, three[2]!])).toEqual({ ok: false, brokenAt: 2 });
    // a version of another run is no link of this chain
    expect(verifyChain([three[0]!, { ...three[1]!, runId: "r9" }, three[2]!])).toEqual({ ok: false, brokenAt: 2 });
  });

  test("the version digest covers the run, the number, the previous digest and the decisions", () => {
    const dd = decisionsDigest(DECISIONS);
    const v = recordVersionDigest("r1", 2, "a".repeat(64), dd);
    expect(v).toMatch(hex64);
    expect(recordVersionDigest("r2", 2, "a".repeat(64), dd)).not.toBe(v);
    expect(recordVersionDigest("r1", 3, "a".repeat(64), dd)).not.toBe(v);
    expect(recordVersionDigest("r1", 2, "b".repeat(64), dd)).not.toBe(v);
    expect(recordVersionDigest("r1", 2, "a".repeat(64), decisionsDigest([]))).not.toBe(v);
    const next = nextRecordVersion("r1", chain(1), DECISIONS, "2026-12-01T11:00:00.000Z");
    expect(next).toEqual({
      runId: "r1", version: 2, prevDigest: chain(1)[0]!.digest, createdAt: "2026-12-01T11:00:00.000Z",
      digest: recordVersionDigest("r1", 2, chain(1)[0]!.digest, dd),
    });
  });
});

// ---- the record job ------------------------------------------------------------------------------

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
const alice = { accountId: "alice", canEdit: true, canTransition: true };
const QA = { id: "s1", key: "QA", name: "QA" };

async function demoRun(deps: TestDeps): Promise<string> {
  const runId = ((await startDemoRun(deps, alice, issue)) as { runId: string }).runId;
  await executeRun(deps, runId);
  return runId;
}

async function approveOne(deps: TestDeps, runId: string, comment: string): Promise<void> {
  const review = (await getPanelState(deps, alice, issue)).objects.find((o) => o.verdict === "review")!;
  deps.clock.advance(1000);
  await decide(deps, alice, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment });
}

/** The chain lines of a Markdown record: its section "Record data". */
function recordData(markdown: string, heading = "## Record data"): string {
  const at = markdown.indexOf(heading);
  if (at < 0) return "";
  const end = markdown.indexOf("\n## ", at + heading.length);
  return markdown.slice(at, end < 0 ? undefined : end);
}

/** Every version, digest and previous digest a written copy shows: the attachments and every page version. */
function copies(deps: TestDeps): { where: string; version: number; digest: string; prevDigest: string }[] {
  const out: { where: string; version: number; digest: string; prevDigest: string }[] = [];
  const read = (where: string, text: string, item: (label: string) => RegExp): void => {
    // the labels in English and German
    const version = item("(?:Record version|Protokollversion)").exec(text);
    const digest = item("(?:Record digest|Protokoll-Digest) \\(SHA-256\\)").exec(text);
    const prev = item("(?:Previous record digest|Vorheriger Protokoll-Digest)").exec(text);
    expect(version && digest && prev, `${where} shows its version, digest and previous digest`).toBeTruthy();
    out.push({ where, version: Number(version![1]), digest: digest![1]!, prevDigest: /^[0-9a-f]{64}$/.test(prev![1]!) ? prev![1]! : "" });
  };
  for (const a of deps.jira.attached) read(`attachment ${a.id}`, a.text, (label) => new RegExp(`\\n- ${label}: ([^\\n]+)`));
  for (const p of deps.confluence.created) read(`page ${p.id}`, p.storageBody, (label) => new RegExp(`<li>${label}: ([^<]+)</li>`));
  for (const p of deps.confluence.updated) read(`page ${p.pageId} v${p.version}`, p.storageBody, (label) => new RegExp(`<li>${label}: ([^<]+)</li>`));
  return out;
}

/** The digest of the rows the Contested store writes for "another export", whose copies are outside these fakes. */
const COMPETITOR = "e".repeat(64);

/**
 * The invariant (ruling P3-9), both clauses: every copy shows a version whose stored row holds the digest
 * and previous digest it shows; and every stored row of the run has a copy, or a log line of the kinds
 * that leave a row without one (record_version_unwritten, record_version_conflict) names the run and its
 * number. A row of another export (the Contested store's, COMPETITOR) is that export's to copy.
 */
async function copiesMatchRows(deps: TestDeps, runId: string): Promise<void> {
  const rows = await deps.store.listRecordVersions(runId);
  const shown = copies(deps);
  for (const c of shown) {
    const row = rows.find((r) => r.version === c.version);
    expect(row, `${c.where}: the row of version ${c.version}`).toBeDefined();
    expect({ digest: c.digest, prevDigest: c.prevDigest }, c.where).toEqual({ digest: row!.digest, prevDigest: row!.prevDigest });
  }
  const named = new Set(
    deps.log.entries
      .filter((e) => (e.event === "record_version_unwritten" || e.event === "record_version_conflict") && e.fields.runId === runId)
      .map((e) => e.fields.version),
  );
  for (const r of rows) {
    if (r.digest === COMPETITOR) continue;
    expect(shown.some((c) => c.version === r.version) || named.has(String(r.version)), `the row of version ${r.version} has a copy or a log line`).toBe(true);
  }
}

const events = (log: FakeLog): string[] => log.entries.map((e) => e.event);

/** A MemoryStore whose next `n` reservations lose to another export: that export's row (another digest) takes the number first. */
class Contested extends MemoryStore {
  constructor(public contests: number) {
    super();
  }
  falses = 0;
  override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
    if (this.contests > 0) {
      this.contests -= 1;
      await super.appendRecordVersion({ ...v, digest: COMPETITOR, createdAt: "2026-12-01T09:59:59.000Z" });
    }
    const ok = await super.appendRecordVersion(v);
    if (!ok) this.falses += 1;
    return ok;
  }
}

describe("the record job reserves a record version first (plan 3, Task 7, ruling P3-9)", () => {
  test("Jira only: each export reserves the next version; the Markdown record shows version, digest and previous digest", async () => {
    const deps = makeDeps();
    const runId = await demoRun(deps);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    await approveOne(deps, runId, "checked");
    expect(await exportRecord(deps, runId, "de")).toBe("attached");
    const versions = await deps.store.listRecordVersions(runId);
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(verifyChain(versions)).toEqual({ ok: true });
    expect(versions[1]!.prevDigest).toBe(versions[0]!.digest);
    expect(versions[1]!.digest).toBe(recordVersionDigest(runId, 2, versions[0]!.digest, decisionsDigest(await deps.store.listDecisions(runId))));
    const [first, second] = deps.jira.attached;
    const en = recordData(first!.text);
    expect(en).toContain("- Record version: 1");
    expect(en).toContain(`- Record digest (SHA-256): ${versions[0]!.digest}`);
    expect(en).toContain("- Previous record digest: none, this is the first version");
    expect(en).toContain("tamper-evident, not tamper-proof");
    const de = recordData(second!.text, "## Protokolldaten");
    expect(de).toContain("- Protokollversion: 2");
    expect(de).toContain(`- Protokoll-Digest (SHA-256): ${versions[1]!.digest}`);
    expect(de).toContain(`- Vorheriger Protokoll-Digest: ${versions[0]!.digest}`);
    expect(versions[0]!.createdAt).toBe(first!.text.match(/- Record written: (\S+)/)![1]);
    await copiesMatchRows(deps, runId);
  });

  test("with a space: the page shows the same values in Record data, version 2 linking to version 1", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA] }) });
    expect(await setConfluenceSpace(deps, true, "10000", "s1", await deps.search.listSpaces())).toMatchObject({ ok: true });
    const runId = await demoRun(deps);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    await approveOne(deps, runId, "second look");
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    const [v1, v2] = await deps.store.listRecordVersions(runId);
    const first = deps.confluence.created[0]!.storageBody;
    const second = deps.confluence.updated[0]!.storageBody;
    const data = (body: string): string => body.slice(body.indexOf("<h2>Record data</h2>"));
    expect(data(first)).toContain("<li>Record version: 1</li>");
    expect(data(first)).toContain(`<li>Record digest (SHA-256): ${v1!.digest}</li>`);
    expect(data(second)).toContain("<li>Record version: 2</li>");
    expect(data(second)).toContain(`<li>Record digest (SHA-256): ${v2!.digest}</li>`);
    expect(data(second)).toContain(`<li>Previous record digest: ${v1!.digest}</li>`);
    expect(recordData(deps.jira.attached[1]!.text)).toContain(`- Previous record digest: ${v1!.digest}`);
    await copiesMatchRows(deps, runId);
  });

  test("two concurrent exports: the loser reserves N+1 and writes N+1", async () => {
    const store = new Contested(0);
    const deps = makeDeps({ store });
    const runId = await demoRun(deps);
    expect(await Promise.all([exportRecord(deps, runId, "en", "job-a"), exportRecord(deps, runId, "en", "job-b")])).toEqual(["attached", "attached"]);
    // they raced: both read no version, both tried number 1
    expect(store.falses).toBe(1);
    const versions = await store.listRecordVersions(runId);
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(verifyChain(versions)).toEqual({ ok: true });
    expect(copies(deps).map((c) => c.version).sort()).toEqual([1, 2]);
    await copiesMatchRows(deps, runId);

    // the same against a row of other decisions (deterministic): the loser's copy links to the winner's digest
    const raced = new Contested(1);
    const other = makeDeps({ store: raced });
    const otherRun = await demoRun(other);
    expect(await exportRecord(other, otherRun, "en")).toBe("attached");
    expect((await raced.listRecordVersions(otherRun)).map((v) => [v.version, v.digest === "e".repeat(64)])).toEqual([[1, true], [2, false]]);
    expect(other.jira.attached).toHaveLength(1);
    expect(copies(other)).toMatchObject([{ version: 2, prevDigest: "e".repeat(64) }]);
    await copiesMatchRows(other, otherRun);
  });

  test("three concurrent exports: the third writes nothing and gets the notice", async () => {
    const store = new Contested(0);
    const deps = makeDeps({ store });
    const runId = await demoRun(deps);
    const results = await Promise.all(["job-a", "job-b", "job-c"].map((j) => exportRecord(deps, runId, "en", j)));
    expect([...results].sort()).toEqual(["attached", "attached", "failed"]);
    expect((await store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1, 2]);
    expect(deps.jira.attached).toHaveLength(2);
    expect(events(deps.log).filter((e) => e === "record_version_conflict")).toHaveLength(1);
    await copiesMatchRows(deps, runId);

    // deterministic: both reservations lose; nothing is written, the run's notice asks for the record again, the log names no customer text
    const lost = new Contested(2);
    const other = makeDeps({ store: lost, confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA] }) });
    await setConfluenceSpace(other, true, "10000", "s1", await other.search.listSpaces());
    const otherRun = await demoRun(other);
    await approveOne(other, otherRun, "secret words");
    expect(await exportRecord(other, otherRun, "en", "job-x")).toBe("failed");
    expect(other.jira.attached).toEqual([]);
    expect(other.confluence.created).toEqual([]);
    expect((await lost.listRecordVersions(otherRun)).map((v) => v.digest)).toEqual(["e".repeat(64), "e".repeat(64)]);
    expect((await lost.getRun(otherRun))!.recordNotice).toBe("record_conflict");
    const conflict = other.log.entries.find((e) => e.event === "record_version_conflict")!;
    expect(conflict.fields).toEqual({ runId: otherRun, issueKey: "SAP-1", jobId: "job-x", version: "2", reason: "version_taken" });
    // asked again, the record takes the next number
    expect(await exportRecord(other, otherRun, "en", "job-y")).toBe("attached");
    expect(copies(other).map((c) => c.version)).toEqual([3, 3]);
    expect((await lost.getRun(otherRun))!.recordNotice).toBe("");
    await copiesMatchRows(other, otherRun);
  });

  test("the page fails and the attachment is written: the version stands, with the attachment as its copy", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true, failCreate: true }), search: fakeSearch({ spaces: [QA] }) });
    await setConfluenceSpace(deps, true, "10000", "s1", await deps.search.listSpaces());
    const runId = await demoRun(deps);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("confluence_failed");
    expect((await deps.store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1]);
    expect(copies(deps).map((c) => c.where.split(" ")[0])).toEqual(["attachment"]);
    expect(events(deps.log)).toContain("record_page_failed");
    expect(events(deps.log)).not.toContain("record_version_unwritten");
    await copiesMatchRows(deps, runId);
  });

  test("all writes fail: the reserved row stays without a copy, logged; the next export takes the next number", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA] }) });
    await setConfluenceSpace(deps, true, "10000", "s1", await deps.search.listSpaces());
    const runId = await demoRun(deps);
    const attachText = deps.jira.attachText.bind(deps.jira);
    deps.jira.attachText = async () => {
      throw new Error("Jira upload: HTTP 503");
    };
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("failed");
    expect(deps.confluence.created).toEqual([]);
    expect((await deps.store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1]);
    expect(deps.log.entries.at(-1)).toEqual({ event: "record_version_unwritten", fields: { runId, issueKey: "SAP-1", jobId: "job-1", version: "1" } });
    deps.jira.attachText = attachText;
    expect(await exportRecord(deps, runId, "en", "job-2")).toBe("attached");
    expect(copies(deps).map((c) => c.version)).toEqual([2, 2]);
    expect(verifyChain(await deps.store.listRecordVersions(runId))).toEqual({ ok: true });
    await copiesMatchRows(deps, runId);
  });

  test("the decisions are read once: the rendered decisions are the snapshot the digest covers, a decision made meanwhile is not", async () => {
    class LateDecision extends MemoryStore {
      reads = 0;
      late: Decision | null = null;
      override async listDecisions(runId: string): Promise<Decision[]> {
        this.reads += 1;
        return super.listDecisions(runId);
      }
      override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
        const ok = await super.appendRecordVersion(v);
        // a person decides right after the reservation, before the record is rendered
        if (this.late !== null) await this.appendDecision(this.late);
        this.late = null;
        return ok;
      }
    }
    const store = new LateDecision();
    const deps = makeDeps({ store });
    const runId = await demoRun(deps);
    await approveOne(deps, runId, "before the record");
    const snapshot = await store.listDecisions(runId);
    const review = (await getPanelState(deps, alice, issue)).objects.filter((o) => o.verdict === "review").at(-1)!;
    store.late = { ...snapshot[0]!, id: "f".repeat(32), objType: review.objType, objName: review.objName, comment: "made meanwhile", decidedAt: "2026-12-01T23:00:00.000Z" };
    store.reads = 0;
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    expect(store.reads).toBe(1);
    const [row] = await store.listRecordVersions(runId);
    expect(row!.digest).toBe(recordVersionDigest(runId, 1, "", decisionsDigest(snapshot)));
    const text = deps.jira.attached[0]!.text;
    expect(text).toContain("before the record");
    expect(text).not.toContain("made meanwhile");
    expect((await store.listDecisions(runId)).map((d) => d.comment)).toContain("made meanwhile");
    await copiesMatchRows(deps, runId);
  });

  test("a reservation lost in transport but applied is this export's; one not applied is sent again", async () => {
    class Lost extends MemoryStore {
      mode: "applied" | "not_applied" | null = null;
      override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
        const mode = this.mode;
        this.mode = null;
        if (mode === "applied") await super.appendRecordVersion(v);
        if (mode !== null) throw new TypeError("fetch failed");
        return super.appendRecordVersion(v);
      }
    }
    const store = new Lost();
    const deps = makeDeps({ store });
    const runId = await demoRun(deps);
    store.mode = "applied";
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("attached");
    store.mode = "not_applied";
    expect(await exportRecord(deps, runId, "en", "job-2")).toBe("attached");
    expect((await store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1, 2]);
    expect(copies(deps).map((c) => c.version)).toEqual([1, 2]);
    expect(events(deps.log)).not.toContain("record_version_conflict");
    await copiesMatchRows(deps, runId);
  });

  test("fix round 1 (I1): an applied reservation whose read-back fails is adopted by the next read and written, not left behind", async () => {
    class LostAndUnread extends MemoryStore {
      plan: ("append_applied_throws" | "read_throws")[] = [];
      appends = 0;
      override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
        this.appends += 1;
        if (this.plan[0] === "append_applied_throws") {
          this.plan.shift();
          await super.appendRecordVersion(v);
          throw new TypeError("fetch failed");
        }
        return super.appendRecordVersion(v);
      }
      override async listRecordVersions(runId: string): Promise<RecordVersion[]> {
        if (this.plan[0] === "read_throws") {
          this.plan.shift();
          throw new TypeError("fetch failed");
        }
        return super.listRecordVersions(runId);
      }
    }
    const store = new LostAndUnread();
    const deps = makeDeps({ store, confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA] }) });
    await setConfluenceSpace(deps, true, "10000", "s1", await deps.search.listSpaces());
    const runId = await demoRun(deps);
    // the job's first read works; the append is applied and throws; the read-back throws; the read after it works
    store.plan = ["append_applied_throws", "read_throws"];
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("attached");
    expect(store.plan).toEqual([]);
    expect(store.appends).toBe(1);
    expect((await store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1]);
    expect(copies(deps).map((c) => [c.where.split(" ")[0], c.version])).toEqual([["attachment", 1], ["page", 1]]);
    expect(events(deps.log)).not.toContain("record_version_conflict");
    await copiesMatchRows(deps, runId);

    // when the read after it fails too, nothing is written, and the conflict's log line names the number this export may have stored
    store.plan = ["append_applied_throws", "read_throws", "read_throws"];
    expect(await exportRecord(deps, runId, "en", "job-2")).toBe("failed");
    expect((await store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1, 2]);
    expect(copies(deps).map((c) => c.version)).toEqual([1, 1]);
    expect(deps.log.entries.find((e) => e.event === "record_version_conflict")!.fields).toMatchObject({ runId, version: "2", reason: "reservation_failed" });
    await copiesMatchRows(deps, runId);
    // the chain goes on after the logged gap
    expect(await exportRecord(deps, runId, "en", "job-3")).toBe("attached");
    expect(verifyChain(await store.listRecordVersions(runId))).toEqual({ ok: true });
    await copiesMatchRows(deps, runId);
  });

  test("an append that answers false is never adopted, even when the read-back fails and the row equals this export's", async () => {
    class Twin extends MemoryStore {
      twin = false;
      readFails = false;
      override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
        if (this.twin) {
          this.twin = false;
          // another export with the same snapshot and the same millisecond stored exactly this row first
          await super.appendRecordVersion(v);
          this.readFails = true;
          return false;
        }
        return super.appendRecordVersion(v);
      }
      override async listRecordVersions(runId: string): Promise<RecordVersion[]> {
        if (this.readFails) {
          this.readFails = false;
          throw new TypeError("fetch failed");
        }
        return super.listRecordVersions(runId);
      }
    }
    const store = new Twin();
    const deps = makeDeps({ store });
    const runId = await demoRun(deps);
    store.twin = true;
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("attached");
    // the twin's row is the other export's (its copy is outside these fakes); this export took the next number
    expect((await store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1, 2]);
    expect(copies(deps).map((c) => c.version)).toEqual([2]);
  });

  test("a reservation that keeps failing writes nothing and is logged without customer text", async () => {
    class Refusing extends MemoryStore {
      override async appendRecordVersion(): Promise<boolean> {
        throw Object.assign(new Error("Duplicate entry 'ZCL_SECRET checked with secret words' for key 'PRIMARY'"), { code: "ER_DUP_ENTRY" });
      }
    }
    const deps = makeDeps({ store: new Refusing() });
    const runId = await demoRun(deps);
    await approveOne(deps, runId, "secret words");
    expect(await exportRecord(deps, runId, "en")).toBe("failed");
    expect(deps.jira.attached).toEqual([]);
    const failed = deps.log.entries.filter((e) => e.event === "record_version_conflict");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.fields).toMatchObject({ runId, version: "1", reason: "reservation_failed", errorName: "Error", errorCode: "ER_DUP_ENTRY" });
    expect(JSON.stringify(failed[0]!.fields)).not.toMatch(/secret|ZCL_/);
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("record_conflict");
  });
});
