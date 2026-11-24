import { describe, expect, test } from "vitest";
import { createHash } from "node:crypto";
import { decisionsDigest, nextRecordVersion, recordVersionDigest, verifyChain } from "../../src/app/domain/recordChain";
import type { Decision, RecordVersion } from "../../src/app/domain/types";
import { fakeConfluence, fakeSearch, makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getPanelState } from "../../src/app/usecases/panel";
import { exportRecord } from "../../src/app/usecases/record";
import { setConfluenceSpace } from "../../src/app/usecases/settings";
import { startDemoRun } from "../../src/app/usecases/startRun";

// Plan 3, Task 7: a tamper-evident digest chain over the record versions of a run. The brief's tests
// first (the digest over the decisions; verifyChain), then the record job's order (dispatch
// amendments: read the versions, number and digest, render, write, then append; a version number
// another export took makes the record be written again with the next number, so that a written record
// never shows a version whose row holds another digest; an append that finally fails is logged without
// customer text) and the Jira-only and Confluence paths.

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

describe("the record job appends a record version (plan 3, Task 7)", () => {
  test("Jira only: each export appends the next version; the Markdown record shows version, digest and previous digest", async () => {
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
  });

  test("a page write that fails appends no version, and says so in the log", async () => {
    const failing = makeDeps({ confluence: fakeConfluence({ connected: true, failCreate: true }), search: fakeSearch({ spaces: [QA] }) });
    await setConfluenceSpace(failing, true, "10000", "s1", await failing.search.listSpaces());
    const runId = await demoRun(failing);
    expect(await exportRecord(failing, runId, "en")).toBe("attached");
    expect((await failing.store.getRun(runId))!.recordNotice).toBe("confluence_failed");
    expect(await failing.store.listRecordVersions(runId)).toEqual([]);
    expect(failing.log.entries.map((e) => e.event)).toContain("record_version_skipped");
  });

  test("a version number another export took: the record is written again with the next number, which is appended", async () => {
    class Raced extends MemoryStore {
      raced = false;
      override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
        if (!this.raced) {
          this.raced = true;
          // another export of the run appends this number first, over other decisions
          await super.appendRecordVersion({ ...v, digest: "e".repeat(64) });
        }
        return super.appendRecordVersion(v);
      }
    }
    const store = new Raced();
    const deps = makeDeps({ store, confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA] }) });
    await setConfluenceSpace(deps, true, "10000", "s1", await deps.search.listSpaces());
    const runId = await demoRun(deps);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    const versions = await store.listRecordVersions(runId);
    expect(versions.map((v) => [v.version, v.digest === "e".repeat(64)])).toEqual([[1, true], [2, false]]);
    expect(versions[1]!.prevDigest).toBe("e".repeat(64));
    // the record was written twice; the latest attachment and the page's latest version show version 2 as its row holds it
    expect(deps.jira.attached).toHaveLength(2);
    expect(recordData(deps.jira.attached[1]!.text)).toContain(`- Record digest (SHA-256): ${versions[1]!.digest}`);
    expect(recordData(deps.jira.attached[1]!.text)).toContain("- Record version: 2");
    expect((await store.getRun(runId))!.recordAttachmentId).toBe(deps.jira.attached[1]!.id);
    expect(deps.confluence.created).toHaveLength(1);
    expect(deps.confluence.updated).toHaveLength(1);
    expect(deps.confluence.updated[0]!.storageBody).toContain(`<li>Record digest (SHA-256): ${versions[1]!.digest}</li>`);
  });

  test("an append lost in transport that was not applied is sent again without writing the record again", async () => {
    class Lost extends MemoryStore {
      lost = false;
      override async appendRecordVersion(v: RecordVersion): Promise<boolean> {
        if (!this.lost) {
          this.lost = true;
          throw new TypeError("fetch failed");
        }
        return super.appendRecordVersion(v);
      }
    }
    const store = new Lost();
    const deps = makeDeps({ store });
    const runId = await demoRun(deps);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    expect((await store.listRecordVersions(runId)).map((v) => v.version)).toEqual([1]);
    expect(deps.jira.attached).toHaveLength(1);
    expect(recordData(deps.jira.attached[0]!.text)).toContain((await store.listRecordVersions(runId))[0]!.digest);
  });

  test("an append that finally fails is logged without customer text, and the record stays as written", async () => {
    class Refusing extends MemoryStore {
      override async appendRecordVersion(): Promise<boolean> {
        throw Object.assign(new Error("Duplicate entry 'ZCL_SECRET checked with secret words' for key 'PRIMARY'"), { code: "ER_DUP_ENTRY" });
      }
    }
    const deps = makeDeps({ store: new Refusing() });
    const runId = await demoRun(deps);
    await approveOne(deps, runId, "secret words");
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    expect(deps.jira.attached).toHaveLength(1);
    const failed = deps.log.entries.filter((e) => e.event === "record_version_failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.fields).toMatchObject({ runId, version: "1", errorName: "Error", errorCode: "ER_DUP_ENTRY" });
    expect(JSON.stringify(failed[0]!.fields)).not.toMatch(/secret|ZCL_/);
  });
});
