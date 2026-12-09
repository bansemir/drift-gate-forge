import { describe, expect, test } from "vitest";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../../src/app/demo/demoWave";
import {
  checkRecord, ENGINE_REPORT_START, escapeRecordText, RECORD_ENGINE_LINE, RECORD_ENGINE_LINE_WHOLE, recordFilename, withoutScopeLine,
} from "../../src/app/domain/record";
import { fitHeaderForStorage } from "../../src/app/domain/storageFit";
import type { Decision, ObjectResult, Run, Settings } from "../../src/app/domain/types";
import { PAGE_REQUEST_RESERVE, recordTitle } from "../../src/app/domain/recordPage";
import { fakeConfluence, fakeJira, fakeSearch, makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getPanelState } from "../../src/app/usecases/panel";
import { buildRecordMarkdown, exportRecord, requestRecord } from "../../src/app/usecases/record";
import { getSettingsPage, setAllowDemoRuns, setConfluenceSpace, setIndependentApproval } from "../../src/app/usecases/settings";
import { startDemoRun, startRun } from "../../src/app/usecases/startRun";
import { defaultWaveConfig, renderMarkdown } from "../../src/engine";
import { recordFileName } from "../../src/frontend/panel/view";

// Plan 2, Task 13. The brief's two tests come first, as written; then the rulings: F9 (the record
// treats the engine report as untrusted and writes the app's sections first), F10 (requestRecord's
// checks), F23 (a redelivered record job attaches once), the Task 6 carry (the cut header's pseudo
// entry renders and is never a rule), the wording rules of handoff section 7, and the settings.

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
/** The gate rules of a project that allows demo runs (the default). */
const ALLOWED = { demoRunsAllowed: true, independentApproval: true } as const;
const alice = { accountId: "alice", canEdit: true, canTransition: true };

test("the record contains the engine report, the decisions and the demo marker, in both languages", async () => {
  const deps = makeDeps({ demo: { old: DEMO_OLD, new: DEMO_NEW, fixed: DEMO_FIXED } });
  const runId = ((await startDemoRun(deps, alice, issue)) as { runId: string }).runId;
  await executeRun(deps, runId);
  const review = (await getPanelState(deps, alice, issue)).objects.find((o) => o.verdict === "review")!;
  await decide(deps, alice, issue, { runId, objType: review.objType, objName: review.objName, decision: "approved", comment: "checked with | pipe" });
  await exportRecord(deps, runId, "en");
  const en = deps.jira.attached.at(-1)!;
  expect(en.filename).toBe(`drift-gate-record-${runId.slice(0, 8)}.md`);
  expect(en.text).toContain("Demo data");
  expect(en.text).toContain("## Decisions");
  expect(en.text).toContain(review.objName);
  expect(en.text).toContain("self-approval");
  expect(en.text).toContain("checked with \\| pipe");
  expect((await deps.store.getRun(runId))!.recordAttachmentId).toBe(en.id);
  await exportRecord(deps, runId, "de");
  expect(deps.jira.attached.at(-1)!.text).toContain("## Entscheidungen");
});

// The brief's second test, on the setters of the final fix wave (ruling P24: each writes only its own setting; the use case saveSettings is gone).
test("only a project admin may change settings", async () => {
  const deps = makeDeps();
  expect(await setIndependentApproval(deps, false, "10000", false)).toEqual({ ok: false, reason: "not_permitted" });
  expect((await deps.store.getSettings("10000")).independentApproval).toBe(true);
  expect(await setIndependentApproval(deps, true, "10000", false)).toEqual({ ok: true, setting: "independentApproval", on: false });
  expect((await deps.store.getSettings("10000")).independentApproval).toBe(false);
});

// ---- helpers -------------------------------------------------------------------------------------

const bob = { accountId: "bob", canEdit: true, canTransition: true };
const viewer = { accountId: "eve", canEdit: false, canTransition: false };

async function demoDone(step: 1 | 2 = 1, deps: TestDeps = makeDeps()): Promise<{ deps: TestDeps; runId: string }> {
  const runId = ((await startDemoRun(deps, alice, issue, step)) as { runId: string }).runId;
  await executeRun(deps, runId);
  return { deps, runId };
}

/** The stored run, its object results in seq order and its decisions, as exportRecord reads them. */
async function stored(deps: TestDeps, runId: string): Promise<{ run: Run; objects: ObjectResult[]; decisions: Decision[] }> {
  const run = { ...(await deps.store.getRun(runId))!, auditHeader: await deps.store.getRunHeader(runId) };
  const objects: ObjectResult[] = [];
  for (const r of await deps.store.listObjectRows(runId)) objects.push((await deps.store.getObjectResult(runId, r.objType, r.objName))!);
  return { run, objects, decisions: await deps.store.listDecisions(runId) };
}

/** The app's part of a record: everything before the line that introduces the engine report. */
function appPart(record: string, lang: "en" | "de" = "en"): string {
  const at = record.indexOf(RECORD_ENGINE_LINE[lang]);
  return at < 0 ? record : record.slice(0, at);
}

/** The lines of the section under `heading` up to the next heading of level 1 or 2. */
function section(text: string, heading: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2} /.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

/** The pipes of a Markdown table row that are not escaped by a backslash. */
function cellBorders(row: string): number {
  let n = 0;
  for (let i = 0; i < row.length; i += 1) {
    if (row[i] === "\\") i += 1;
    else if (row[i] === "|") n += 1;
  }
  return n;
}

// ---- ruling F9: the app's sections first, every value escaped ------------------------------------

describe("the record's order and escaping (ruling F9)", () => {
  test("escapeRecordText: backslash, pipe, backtick and brackets escaped, line breaks a space, < as &lt;", () => {
    expect(escapeRecordText("a|b")).toBe("a\\|b");
    expect(escapeRecordText("a\\|b")).toBe("a\\\\\\|b");
    expect(escapeRecordText("```abap\nx\r\ny\rz\u2028w")).toBe("\\`\\`\\`abap x y z w");
    expect(escapeRecordText("<script>[x](http://e)")).toBe("&lt;script>\\[x\\](http://e)");
    expect(escapeRecordText("ZCL_PM_ORDER_API /NS/ZX")).toBe("ZCL_PM_ORDER_API /NS/ZX");
  });

  test("an object name and a comment with a code fence and a line break leave the table intact, and the app's sections come before any engine text", async () => {
    const { deps, runId } = await demoDone();
    const s = await stored(deps, runId);
    const evil = "ZCL_```EVIL\n| x | y |\n## Decisions\n<b>bold</b> [link](http://e) \\";
    const target = s.objects.find((o) => o.verdict === "review")!;
    const objects = s.objects.map((o) => (o === target ? { ...o, objName: evil, audit: { ...o.audit, obj_name: evil } } : o));
    const decisions: Decision[] = [
      { id: "d1", runId, objType: target.objType, objName: evil, decision: "approved", accountId: "bob|`x`", decidedAt: "2026-12-01T10:05:00.000Z",
        comment: "```\nfence | pipe\r\n<i>it</i> `tick` \\ end", selfApproval: false, carriedFrom: null },
    ];
    const record = buildRecordMarkdown(s.run, objects, decisions, "en", { rules: ALLOWED, writtenAt: "2026-12-01T10:06:00.000Z" });
    const app = appPart(record);
    // the order: the app's Decisions heading, then the line, then the engine report, which ends the record
    const engine = withoutScopeLine(renderMarkdown({ ...s.run.auditHeader!, objects: objects.map((o) => o.audit) }, "en"), "en")!;
    expect(record.indexOf("\n## Decisions\n")).toBeLessThan(record.indexOf(RECORD_ENGINE_LINE.en));
    expect(record.indexOf(RECORD_ENGINE_LINE.en)).toBeLessThan(record.indexOf(engine));
    expect(record.endsWith(engine)).toBe(true);
    // the evil name's own "## Decisions" line is engine text only
    expect(app.split("\n").filter((l) => l === "## Decisions")).toHaveLength(1);
    // the decisions table: a header, a separator and one row, each with seven borders (six cells)
    const table = section(app, "## Decisions").filter((l) => l.startsWith("|"));
    expect(table).toHaveLength(3);
    for (const row of table) expect(cellBorders(row), row).toBe(7);
    expect(table[2]).toContain("\\`\\`\\`EVIL \\| x \\| y \\| ## Decisions &lt;b>bold&lt;/b> \\[link\\](http://e) \\\\");
    expect(table[2]).toContain("\\`\\`\\` fence \\| pipe &lt;i>it&lt;/i> \\`tick\\` \\\\ end");
    expect(table[2]).toContain("bob\\|\\`x\\`");
    // nothing the app wrote is HTML, a code span or a line of its own
    expect(app).not.toContain("<");
    expect(app.replace(/\\`/g, "")).not.toContain("`");
    expect(app).not.toContain("\n| x | y |");
  });

  test("the identical-inputs and nothing-audited notices, the shortened objects and a failed run's error text are the app's, escaped", () => {
    const run = baseRun({ identicalInputs: true, sha256Old: "a".repeat(64), sha256New: "a".repeat(64) });
    const unknown = objectResult(run.id, 0, "UNKNOWN", "src/readme|`x`.txt", { truncated: true });
    const ack: Decision = { id: "d1", runId: run.id, objType: "UNKNOWN", objName: "", decision: "approved", accountId: "bob", decidedAt: "t", comment: "", selfApproval: false, carriedFrom: null };
    const record = buildRecordMarkdown(run, [unknown], [ack], "en", { rules: ALLOWED });
    const app = appPart(record);
    expect(app).toContain("**Before and after are identical.**");
    expect(app).toContain("**Nothing was audited.**");
    expect(app).toContain("- UNKNOWN src/readme\\|\\`x\\`.txt");
    expect(app).toContain("| Run acknowledged (nothing audited, or archive reader warnings) | APPROVED | bob |");
    expect(app).toContain("**CLEARED.**");

    const failed = baseRun({ status: "failed", auditHeader: null, errorCode: "result_too_large", errorEn: "Too large. Object: CLAS <Z|X>\nnext", errorDe: "Zu gro\u00df. Objekt: CLAS <Z|X>" });
    const en = buildRecordMarkdown(failed, [], [], "en", { rules: ALLOWED });
    expect(en).toContain("**The run did not finish (status failed).** It is not accepted. Too large. Object: CLAS &lt;Z\\|X> next");
    expect(en).toContain("No engine report is stored for this run.");
    expect(en).not.toContain(RECORD_ENGINE_LINE.en);
    expect(en).toContain("**BLOCKED.** The run failed; it is not accepted.");
    expect(buildRecordMarkdown(failed, [], [], "de", { rules: ALLOWED })).toContain("Zu gro\u00df. Objekt: CLAS &lt;Z\\|X>");
  });

  test("the cut header's pseudo entry (rule id \u2026) renders as an entry of the policy table and is never looked up as a rule (Task 6 carry)", async () => {
    const { deps, runId } = await demoDone();
    const s = await stored(deps, runId);
    const dropped = Array.from({ length: 4000 }, (_, i) => ({ rule_id: "DR-SUP-001", tag: `sup:${i}`, obj_name: `ZCL_${"X".repeat(300)}_${i}` }));
    const big = { ...s.run.auditHeader!, policy_result: { ...s.run.auditHeader!.policy_result, dropped } };
    const fit = fitHeaderForStorage(big);
    expect(fit).toMatchObject({ fits: true, truncated: true });
    expect(fit.header.policy_result.dropped.at(-1)!.rule_id).toBe("\u2026");
    const record = buildRecordMarkdown({ ...s.run, auditHeader: fit.header }, s.objects, s.decisions, "en", { rules: ALLOWED });
    expect(record).toContain("| \u2026 | \u2026 | 3000 more entries were left out for storage / 3000 weitere Eintr\u00e4ge wurden f\u00fcr die Speicherung weggelassen |");
  });
});

// ---- the record's content ------------------------------------------------------------------------

describe("the record's content", () => {
  test("the gate status, the run and the input hashes match the panel; a replaced decision is marked", async () => {
    const { deps, runId } = await demoDone();
    const reviews = (await getPanelState(deps, alice, issue)).objects.filter((o) => o.verdict === "review");
    await decide(deps, bob, issue, { runId, objType: reviews[0]!.objType, objName: reviews[0]!.objName, decision: "approved", comment: "" });
    deps.clock.advance(1000);
    await decide(deps, bob, issue, { runId, objType: reviews[0]!.objType, objName: reviews[0]!.objName, decision: "rejected", comment: "on second thought" });
    const s = await stored(deps, runId);
    const panel = await getPanelState(deps, bob, issue);
    const record = buildRecordMarkdown(s.run, s.objects, s.decisions, "en", { rules: ALLOWED, writtenAt: deps.clock.now() });
    const app = appPart(record);
    expect(panel.gate).toMatchObject({ status: "blocked", reason: "fail_objects", fails: 6, rejected: 1, openReviews: 2 });
    expect(app).toContain("**BLOCKED.** FAIL objects remain. A FAIL is resolved by a new run with corrected code. 6 FAIL object(s), 1 rejected review(s), 2 open review(s).");
    expect(app).toContain(`- Work item: SAP-1`);
    expect(app).toContain(`- Run: ${runId} (demo step 1)`);
    expect(app).toContain(`- Started: ${s.run.startedAt} by alice`);
    expect(app).toContain(`- Record written: ${deps.clock.now()}`);
    expect(app).toContain(`| Before | drift-gate-demo-old.zip | ${s.run.sha256Old} |`);
    expect(app).toContain(`| After | drift-gate-demo-new.zip | ${s.run.sha256New} |`);
    const rows = section(app, "## Decisions").filter((l) => l.startsWith("| ") && !l.startsWith("| Object") && !l.startsWith("| ---"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/\| APPROVED \| bob \| .* \| \u2014 \| replaced by a later decision \|$/);
    expect(rows[1]).toMatch(/\| REJECTED \| bob \| .* \| on second thought \| \u2014 \|$/);
    // the engine report is the report of the same objects
    expect(record).toContain(withoutScopeLine(renderMarkdown({ ...s.run.auditHeader!, objects: s.objects.map((o) => o.audit) }, "en"), "en")!);
  });

  test("demo step 2 with every review approved is CLEARED; a record without decisions says so", async () => {
    const { deps, runId } = await demoDone(2);
    const empty = await stored(deps, runId);
    expect(appPart(buildRecordMarkdown(empty.run, empty.objects, empty.decisions, "en", { rules: ALLOWED }))).toContain("No decisions were recorded in this run.");
    for (const o of (await getPanelState(deps, bob, issue)).objects.filter((x) => x.verdict === "review")) {
      expect(await decide(deps, bob, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" })).toMatchObject({ ok: true });
    }
    const s = await stored(deps, runId);
    const app = appPart(buildRecordMarkdown(s.run, s.objects, s.decisions, "de", { rules: ALLOWED }), "de");
    expect(app).toContain("**FREIGEGEBEN.** Alle Objekte haben bestanden oder wurden freigegeben.");
    expect(app).toContain("Demodaten");
    expect(app).toContain("(Demo-Schritt 2)");
  });

  test("the wording rules (handoff section 7) in both languages", async () => {
    const { deps, runId } = await demoDone();
    const s = await stored(deps, runId);
    const en = appPart(buildRecordMarkdown(s.run, s.objects, s.decisions, "en", { rules: ALLOWED }));
    const de = appPart(buildRecordMarkdown(s.run, s.objects, s.decisions, "de", { rules: ALLOWED }), "de");
    expect(en).toContain("deterministic heuristic audit with REVIEW escalation");
    expect(en).toContain("The gate records the run, the decisions and the people who made them, and the hashes of both archives.");
    expect(en).toContain("It does not prove that the archives are the true before and after states");
    expect(en).toContain(
      "SAP and ABAP are trademarks or registered trademarks of SAP SE. Other product names are trademarks of their respective owners. Drift Gate is an independent app.",
    );
    expect(de).toContain("Heuristik-Audit mit REVIEW-Eskalation");
    expect(de).toContain("Es beweist nicht, dass die Archive die tats\u00e4chlichen Vorher- und Nachher-St\u00e4nde sind");
    expect(de).toContain("SAP und ABAP sind Marken oder eingetragene Marken der SAP SE. Andere Produktnamen sind Marken ihrer jeweiligen Inhaber.");
    for (const text of [en, de]) {
      expect(text).not.toMatch(/guarantee|garantie|verified correct|nachweislich korrekt|ai-powered|ki-gest\u00fctzt/i);
      // "proof" only where it is denied
      expect(text.replace(/not a proof of correctness|kein Korrektheitsbeweis|does not prove|beweist nicht/g, "")).not.toMatch(/proof|beweis/i);
    }
  });

  test("the file name, and the panel's copy of it", () => {
    expect(recordFilename("0123456789abcdef0123456789abcdef")).toBe("drift-gate-record-01234567.md");
    expect(recordFileName("0123456789abcdef0123456789abcdef")).toBe(recordFilename("0123456789abcdef0123456789abcdef"));
  });
});

// ---- ruling F10: requestRecord ---------------------------------------------------------------------

describe("requestRecord (ruling F10)", () => {
  test("a reader who may edit, a done current run of this work item: one record job with a new job id", async () => {
    const { deps, runId } = await demoDone();
    expect(await requestRecord(deps, bob, issue, runId, "de")).toEqual({ ok: true });
    expect(await requestRecord(deps, { ...bob, canTransition: false }, issue, runId, "en")).toEqual({ ok: true });
    // the work item's project from the context travels with the job (ruling F10)
    expect(deps.queue.records).toEqual([
      { runId, lang: "de", jobId: expect.stringMatching(/^[0-9a-f]{32}$/), projectId: "10000" },
      { runId, lang: "en", jobId: expect.stringMatching(/^[0-9a-f]{32}$/), projectId: "10000" },
    ]);
    expect(deps.queue.records[0]!.jobId).not.toBe(deps.queue.records[1]!.jobId);
  });

  test("refused: no edit permission, a run of another work item or none, a run not done, a superseded run", async () => {
    const { deps, runId } = await demoDone();
    expect(await requestRecord(deps, viewer, issue, runId, "en")).toEqual({ ok: false, reason: "not_permitted" });
    expect(await requestRecord(deps, { ...bob, canEdit: false }, issue, runId, "en")).toEqual({ ok: false, reason: "not_permitted" });
    expect(await requestRecord(deps, bob, { ...issue, id: "10002", key: "SAP-2" }, runId, "en")).toEqual({ ok: false, reason: "unknown_run" });
    expect(await requestRecord(deps, bob, issue, "f".repeat(32), "en")).toEqual({ ok: false, reason: "unknown_run" });
    const next = ((await startDemoRun(deps, alice, issue, 2)) as { runId: string }).runId;
    expect(await requestRecord(deps, bob, issue, next, "en")).toEqual({ ok: false, reason: "run_not_done" });
    expect(await requestRecord(deps, bob, issue, runId, "en")).toEqual({ ok: false, reason: "run_superseded" });
    expect(deps.queue.records).toEqual([]);
    expect(checkRecord(bob, { id: "r", status: "failed" }, "r")).toEqual({ ok: false, reason: "run_not_done" });
  });

  test("the panel offers the record exactly when requestRecord would accept it", async () => {
    const { deps, runId } = await demoDone();
    expect((await getPanelState(deps, alice, issue)).can.record).toBe(true);
    expect((await getPanelState(deps, viewer, issue)).can.record).toBe(false);
    await startDemoRun(deps, alice, issue, 2);
    expect((await getPanelState(deps, alice, issue)).can.record).toBe(false);
    expect(await requestRecord(deps, alice, issue, runId, "en")).toEqual({ ok: false, reason: "run_superseded" });
  });
});

// ---- ruling F23: exportRecord --------------------------------------------------------------------

describe("exportRecord (ruling F23)", () => {
  test("a redelivered record job attaches once; a new job attaches a new file and the run links the newest", async () => {
    const { deps, runId } = await demoDone();
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("attached");
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("skipped");
    expect(deps.jira.attached).toHaveLength(1);
    expect(deps.jira.attached[0]!.issueId).toBe(issue.id);
    expect(await exportRecord(deps, runId, "en", "job-2")).toBe("attached");
    expect(deps.jira.attached).toHaveLength(2);
    expect((await deps.store.getRun(runId))!.recordAttachmentId).toBe(deps.jira.attached[1]!.id);
  });

  test("a failed upload is logged and answered failed, never thrown; a link that cannot be stored too; an unknown run is skipped", async () => {
    const { deps, runId } = await demoDone();
    deps.jira.attachText = async () => {
      throw new Error("Jira upload to 10001: HTTP 413");
    };
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("failed");
    expect(deps.log.entries.at(-2)).toMatchObject({ event: "record_attach_failed", fields: { runId, jobId: "job-1", errorName: "Error" } });
    // plan 3, Task 7 (ruling P3-9): the version was reserved before the upload and stays without a copy, which is logged
    expect(deps.log.entries.at(-1)).toEqual({ event: "record_version_unwritten", fields: { runId, issueKey: "SAP-1", jobId: "job-1", version: "1" } });
    expect((await deps.store.getRun(runId))!.recordAttachmentId).toBeNull();
    // the claimed job stays claimed: a redelivery attaches nothing, a new request does
    const jira = fakeJira();
    deps.jira = jira;
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("skipped");
    deps.store.setRunRecord = async () => {
      throw new Error("Forge SQL is not reachable");
    };
    expect(await exportRecord(deps, runId, "en", "job-2")).toBe("failed");
    expect(jira.attached).toHaveLength(1);
    expect(deps.log.entries.at(-1)).toMatchObject({ event: "record_link_failed", fields: { runId, jobId: "job-2", attachmentId: jira.attached[0]!.id } });
    expect(await exportRecord(deps, "f".repeat(32), "en", "job-3")).toBe("skipped");
    expect(deps.log.entries.at(-1)).toEqual({ event: "record_unknown_run", fields: { runId: "f".repeat(32) } });
  });

  test("a read that fails throws before the job is claimed, so the platform's redelivery attaches the record", async () => {
    const { deps, runId } = await demoDone();
    const getSettings = deps.store.getSettings.bind(deps.store);
    deps.store.getSettings = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(exportRecord(deps, runId, "en", "job-1")).rejects.toThrow(/fetch failed/);
    deps.store.getSettings = getSettings;
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("attached");
    expect(deps.jira.attached).toHaveLength(1);
  });

  test("plan 3, Task 7 (ruling P3-9): the decisions are read after the claim; a read that fails there writes nothing and asks for the record again", async () => {
    const { deps, runId } = await demoDone();
    const listDecisions = deps.store.listDecisions.bind(deps.store);
    deps.store.listDecisions = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("failed");
    expect(deps.jira.attached).toEqual([]);
    expect(await deps.store.listRecordVersions(runId)).toEqual([]);
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("record_conflict");
    expect(deps.log.entries.at(-1)).toMatchObject({ event: "record_version_conflict", fields: { runId, reason: "reservation_failed", errorName: "TypeError" } });
    deps.store.listDecisions = listDecisions;
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("skipped");
    expect(await exportRecord(deps, runId, "en", "job-2")).toBe("attached");
    expect(deps.jira.attached).toHaveLength(1);
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("");
  });

  test("a listed object whose result cannot be read fails the job before the claim: no record leaves an object out", async () => {
    class LostResult extends MemoryStore {
      override async getObjectResult(): Promise<ObjectResult | null> {
        return null;
      }
    }
    const deps = makeDeps({ store: new LostResult() });
    const { runId } = await demoDone(1, deps);
    await expect(exportRecord(deps, runId, "en", "job-1")).rejects.toThrow(/cannot be read/);
    expect(deps.jira.attached).toEqual([]);
  });
});

// ---- the settings ----------------------------------------------------------------------------------

describe("the project settings", () => {
  test("the toggles: only a project admin, nothing read or written before the refusal, each writes its own setting and keeps the Confluence space", async () => {
    /** A store whose settings row can be seeded with a Confluence space (plan 3 writes it; nothing here does). */
    class Seeded extends MemoryStore {
      seed(s: Settings): void {
        this.settings.set(s.projectId, s);
      }
    }
    const store = new Seeded();
    store.seed({ projectId: "10000", independentApproval: true, allowDemoRuns: true, confluenceSpaceId: "SPACE" });
    const deps = makeDeps({ store });
    let reads = 0;
    let writes = 0;
    const getSettings = store.getSettings.bind(store);
    const updateSettings = store.updateSettings.bind(store);
    store.getSettings = async (p) => ((reads += 1), getSettings(p));
    store.updateSettings = async (p, patch) => ((writes += 1), updateSettings(p, patch));
    expect(await setIndependentApproval(deps, false, "10000", false)).toEqual({ ok: false, reason: "not_permitted" });
    expect(await setAllowDemoRuns(deps, false, "10000", false)).toEqual({ ok: false, reason: "not_permitted" });
    expect([reads, writes]).toEqual([0, 0]);
    expect(await setIndependentApproval(deps, true, "10000", false)).toEqual({ ok: true, setting: "independentApproval", on: false });
    expect(await getSettings("10000")).toEqual({ projectId: "10000", independentApproval: false, allowDemoRuns: true, confluenceSpaceId: "SPACE" });
    expect(await setAllowDemoRuns(deps, true, "10000", false)).toEqual({ ok: true, setting: "allowDemoRuns", on: false });
    expect(await getSettings("10000")).toEqual({ projectId: "10000", independentApproval: false, allowDemoRuns: false, confluenceSpaceId: "SPACE" });
    // Confluence is not connected here: the page shows the saved space by its id only and lists none (plan 3, Task 3)
    const noConfluence = { confluence: "not_connected", spaces: null };
    expect(await getSettingsPage(deps, false, "10000")).toEqual({
      ready: true, independentApproval: false, allowDemoRuns: false, canChange: false, ...noConfluence, space: { id: "SPACE", key: "", name: "", visible: false },
    });
    expect(await getSettingsPage(deps, true, "10001")).toEqual({ ready: true, independentApproval: true, allowDemoRuns: true, canChange: true, ...noConfluence, space: null });
  });

  test("independent approval off lets the person who started a run decide, marked as self-approval in the panel and the record; on, refused", async () => {
    const atts = [
      { id: "1", filename: "before.zip", size: DEMO_OLD.length, created: "T" },
      { id: "2", filename: "after.zip", size: DEMO_FIXED.length, created: "T" },
    ];
    const deps = makeDeps({ jira: fakeJira(atts, { "1": DEMO_OLD, "2": DEMO_FIXED }) });
    const r = await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
    if (!r.ok) throw new Error(r.reason);
    await executeRun(deps, r.runId);
    const review = (await getPanelState(deps, alice, issue)).objects.find((o) => o.verdict === "review")!;
    const input = { runId: r.runId, objType: review.objType, objName: review.objName, decision: "approved" as const, comment: "" };
    expect(await decide(deps, alice, issue, input)).toEqual({ ok: false, reason: "independent_approval_required" });
    expect(await setIndependentApproval(deps, true, issue.projectId, false)).toMatchObject({ ok: true });
    expect(await decide(deps, alice, issue, input)).toMatchObject({ ok: true });
    const row = (await getPanelState(deps, alice, issue)).objects.find((o) => o.objName === review.objName)!;
    expect(row).toMatchObject({ decision: "approved", decidedBy: "alice", selfApproval: true });
    expect(await exportRecord(deps, r.runId, "en")).toBe("attached");
    const rows = section(appPart(deps.jira.attached.at(-1)!.text), "## Decisions").filter((l) => l.includes("| alice |"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/\| APPROVED \| alice \| .* \| self-approval \|$/);
    expect(appPart(deps.jira.attached.at(-1)!.text)).not.toContain("Demo data");
    // switched on again: the decision made stands, a new one by the starter is refused
    await setIndependentApproval(deps, true, issue.projectId, true);
    expect(await decide(deps, alice, issue, { ...input, decision: "rejected" })).toEqual({ ok: false, reason: "independent_approval_required" });
  });
});

// ---- fixtures for the pure record ---------------------------------------------------------------

function baseRun(over: Partial<Run> = {}): Run {
  return {
    id: "r".repeat(32), issueId: "10001", issueKey: "SAP-1", projectId: "10000", status: "done", isDemo: false, demoStep: null,
    startedBy: "alice", startedAt: "2026-12-01T10:00:00.000Z", claimedAt: "2026-12-01T10:00:00.000Z", finishedAt: "2026-12-01T10:00:01.000Z",
    config: defaultWaveConfig(), oldAttachmentId: "1", newAttachmentId: "2", oldName: "before.zip", newName: "after.zip",
    sha256Old: "a".repeat(64), sha256New: "b".repeat(64), identicalInputs: false, catalogVersion: "c", engineVersion: "e", waveVerdict: "pass",
    auditHeader: {
      wave_name: "wave", producer_declared: "unknown", wave_verdict: "pass",
      stats: { objects_total: 1, objects_changed: 0, objects_new: 0, objects_deleted: 0, objects_unchanged: 1, objects_not_audited: 1, findings_fail: 0, findings_review: 0, findings_info: 0 },
      policy_result: { profile_name: "default", dropped: [] },
      footer: { app_version: "e", rule_catalog_version: "c", input_sha256_old: "a".repeat(64), input_sha256_new: "a".repeat(64), timestamp_utc: "t", serializer_warnings_en: [], serializer_warnings_de: [] },
    },
    objectsTotal: 1, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "", ...over,
  };
}

function objectResult(runId: string, seq: number, objType: ObjectResult["objType"], objName: string, over: Partial<ObjectResult> = {}): ObjectResult {
  return {
    runId, seq, objType, objName, change: "unchanged", verdict: "pass", fails: 0, reviews: 0, infos: 0, notAudited: true, fileHashOld: "", fileHashNew: "", findingsHash: "",
    truncated: false,
    audit: {
      obj_type: objType, obj_name: objName, change: "unchanged", verdict: "pass", findings: [], format_drift: [], containers: [], files_old: [objName],
      files_new: [objName], not_audited_reason_en: "Not an audited type.", not_audited_reason_de: "Kein gepr\u00fcfter Typ.",
    },
    ...over,
  };
}

// ---- the final fix wave --------------------------------------------------------------------------

describe("the engine report without its scope line (the user's decision of 2026-11-23)", () => {
  test("renderMarkdown starts with the pinned title and scope line in both languages, so a catalog change fails here", async () => {
    const { deps, runId } = await demoDone();
    const s = await stored(deps, runId);
    for (const lang of ["en", "de"] as const) {
      const report = renderMarkdown({ ...s.run.auditHeader!, objects: s.objects.map((o) => o.audit) }, lang);
      const { title, scope } = ENGINE_REPORT_START[lang];
      expect(report.startsWith(`${title}\n\n${scope}\n\n`), lang).toBe(true);
      // the title is kept; exactly the scope line and one blank line go
      expect(withoutScopeLine(report, lang)).toBe(`${title}\n\n${report.slice(title.length + 2 + scope.length + 2)}`);
      expect(withoutScopeLine(report, lang)!.length).toBe(report.length - scope.length - 2);
    }
    expect(ENGINE_REPORT_START.en.scope).toMatch(/^_Scope: this is not a code review of a single artifact/);
    expect(ENGINE_REPORT_START.de.scope).toMatch(/^_Abgrenzung: Dies ist kein Code-Review eines einzelnen Artefakts/);
  });

  test("removal is by position: a report that does not start exactly so is left whole", () => {
    const { title, scope } = ENGINE_REPORT_START.en;
    expect(withoutScopeLine(`${title}\n\nsomething else\n\n${scope}\n\n`, "en")).toBeNull();
    expect(withoutScopeLine(`${scope}\n\n`, "en")).toBeNull();
    expect(withoutScopeLine(`${ENGINE_REPORT_START.de.title}\n\n${ENGINE_REPORT_START.de.scope}\n\nrest`, "en")).toBeNull();
  });

  test("the record names the cut, holds the title and no scope line, in both languages", async () => {
    const { deps, runId } = await demoDone();
    const s = await stored(deps, runId);
    for (const lang of ["en", "de"] as const) {
      const record = buildRecordMarkdown(s.run, s.objects, s.decisions, lang, { rules: ALLOWED });
      expect(record).toContain(RECORD_ENGINE_LINE[lang]);
      expect(record).not.toContain(RECORD_ENGINE_LINE_WHOLE[lang]);
      expect(record).toContain(`${RECORD_ENGINE_LINE[lang]}\n\n${ENGINE_REPORT_START[lang].title}\n\n`);
      expect(record).not.toContain("toolkit app #2");
      expect(record).not.toContain("App #8");
      expect(record).not.toContain(lang === "en" ? "Scope: this is not a code review" : "Abgrenzung: Dies ist kein Code-Review");
    }
    expect(RECORD_ENGINE_LINE.en).toBe("The engine report below is reproduced verbatim, without its opening scope line, and quotes text from the archives.");
    expect(RECORD_ENGINE_LINE.de).toBe(
      "Der folgende Bericht der Engine ist unver\u00e4ndert wiedergegeben, ohne seine einleitende Abgrenzungszeile, und zitiert Text aus den Archiven.",
    );
  });
});

describe("the record's own text (final fix wave)", () => {
  test("bidirectional controls in archive-derived values are left out of the app's sections", () => {
    const rlo = String.fromCodePoint(0x202e);
    const values = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069].map((c) => String.fromCodePoint(c)).join("");
    expect(escapeRecordText(`ZCL_${values}A`)).toBe("ZCL_A");
    expect(escapeRecordText(`src/${rlo}txt.exe`)).toBe("src/txt.exe");
    // other format characters stay as they are
    expect(escapeRecordText("a\u200bb")).toBe("a\u200bb");
  });

  test("a record of a run that a newer start superseded says so (M4); the current run's record does not", async () => {
    const { deps, runId } = await demoDone();
    expect(await exportRecord(deps, runId, "en", "job-a")).toBe("attached");
    expect(deps.jira.attached.at(-1)!.text).not.toContain("**Superseded:**");
    deps.clock.advance(1000);
    await startDemoRun(deps, alice, issue, 2);
    expect(await exportRecord(deps, runId, "en", "job-b")).toBe("attached");
    expect(appPart(deps.jira.attached.at(-1)!.text)).toContain(
      "**Superseded:** a newer run was started on this work item after this record was requested. The gate status below is this run's, not the work item's.",
    );
    expect(await exportRecord(deps, runId, "de", "job-c")).toBe("attached");
    expect(appPart(deps.jira.attached.at(-1)!.text, "de")).toContain("**Abgel\u00f6st:**");
  });
});

// ---- plan 3, Task 3: the Confluence record page ------------------------------------------------------

// The brief's three tests, on the setter of ruling F6 (the space must be one the admin can see) and the
// fakes of ruling F8 (the user's spaces are fakeSearch's; Jira records each link); then ruling F9's flow
// (attach first, then the page: create, or update; a page whose id was never stored is found by its
// title; a deleted page is created again; the link; the notice, which every record job writes), F4's
// levels and F10 (the record job uses the work item's project from the event).

const QA = { id: "s1", key: "QA", name: "QA" };
const OPS = { id: "s2", key: "OPS", name: "Ops" };

/** Ports with Confluence connected and a user who may view QA and OPS. */
function confluenceDeps(over: Parameters<typeof fakeConfluence>[0] = {}): TestDeps {
  return makeDeps({ confluence: fakeConfluence({ connected: true, ...over }), search: fakeSearch({ spaces: [QA, OPS] }) });
}

async function chooseSpace(deps: TestDeps, spaceId: string, projectId = "10000"): Promise<void> {
  expect(await setConfluenceSpace(deps, true, projectId, spaceId, await deps.search.listSpaces())).toEqual({ ok: true, setting: "confluenceSpaceId", spaceId });
}

describe("the record page in Confluence (plan 3, Task 3)", () => {
  test("with a space configured the record becomes a page, and a second export updates it", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const runId = ((await startDemoRun(deps, alice, issue)) as { runId: string }).runId;
    await executeRun(deps, runId);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    expect(deps.confluence.created).toHaveLength(1);
    const page = deps.confluence.created[0]!;
    expect(page.spaceId).toBe("s1");
    expect(page.title).toBe(`Drift Gate record \u2014 SAP-1 \u2014 ${defaultWaveConfig().wave_name} \u2014 ${runId.slice(0, 8)}`);
    expect(page.storageBody).toContain("<h2>Decisions</h2>");
    expect(deps.jira.linked.at(-1)).toMatchObject({ issueId: "10001", globalId: `drift-gate-record-${runId}`, url: page.url, title: page.title });
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: page.id, recordPageUrl: page.url, recordNotice: "" });
    expect(deps.jira.attached).toHaveLength(1);
    expect((await deps.store.getRun(runId))!.recordAttachmentId).toBe(deps.jira.attached[0]!.id);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    expect(deps.confluence.created).toHaveLength(1);
    expect(deps.confluence.updated).toHaveLength(1);
    expect(deps.confluence.updated[0]).toMatchObject({ pageId: page.id, title: page.title, version: 2 });
    // one link per run: the second write updates it by its global id
    expect(deps.jira.linked.map((l) => l.globalId)).toEqual([`drift-gate-record-${runId}`, `drift-gate-record-${runId}`]);
    expect(deps.jira.attached).toHaveLength(2);
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: page.id, recordAttachmentId: deps.jira.attached[1]!.id, recordNotice: "" });
  });

  test("a failing space falls back to the attachment and says so", async () => {
    const deps = confluenceDeps({ failCreate: true });
    await chooseSpace(deps, "s1");
    const runId = ((await startDemoRun(deps, alice, issue)) as { runId: string }).runId;
    await executeRun(deps, runId);
    expect(await exportRecord(deps, runId, "en")).toBe("attached");
    const run = (await deps.store.getRun(runId))!;
    expect(run).toMatchObject({ recordPageId: null, recordPageUrl: null, recordNotice: "confluence_failed" });
    expect(run.recordAttachmentId).not.toBeNull();
    expect(deps.jira.linked).toEqual([]);
    expect(deps.log.entries.map((e) => e.event)).toContain("record_page_failed");
    expect(deps.log.entries.find((e) => e.event === "record_page_failed")!.fields).toMatchObject({ runId, spaceId: "s1" });
  });

  test("without Confluence nothing is attempted there, even with a space saved; connected without a space neither", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: false }) });
    await deps.store.updateSettings("10000", { confluenceSpaceId: "s1" });
    const runId = ((await startDemoRun(deps, alice, issue)) as { runId: string }).runId;
    await executeRun(deps, runId);
    await exportRecord(deps, runId, "en");
    expect(deps.confluence.created).toEqual([]);
    expect(deps.confluence.updated).toEqual([]);
    expect(deps.jira.linked).toEqual([]);
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("");
    expect(deps.jira.attached).toHaveLength(1);

    const none = confluenceDeps();
    const other = ((await startDemoRun(none, alice, issue)) as { runId: string }).runId;
    await executeRun(none, other);
    await exportRecord(none, other, "en");
    expect([none.confluence.created, none.confluence.updated, none.jira.linked]).toEqual([[], [], []]);
    expect(await none.store.getRun(other)).toMatchObject({ recordPageId: null, recordNotice: "" });
  });

  test("while the page is written the run holds the new attachment and the notice page_pending, so the panel waits for the page (F9)", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    const seen: unknown[] = [];
    const create = deps.confluence.createPage.bind(deps.confluence);
    deps.confluence.createPage = async (spaceId, title, body) => {
      const r = (await deps.store.getRun(runId))!;
      seen.push({ attachment: r.recordAttachmentId, notice: r.recordNotice });
      return create(spaceId, title, body);
    };
    await exportRecord(deps, runId, "en");
    expect(seen).toEqual([{ attachment: deps.jira.attached[0]!.id, notice: "page_pending" }]);
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("");
  });

  test("a page of the record's title that the run does not know (its id was never stored) is found and updated, not duplicated (F9)", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    const s = await stored(deps, runId);
    const title = recordTitle(s.run);
    const lost = await deps.confluence.createPage("s1", title, "<p>an earlier write</p>");
    await exportRecord(deps, runId, "en");
    expect(deps.confluence.created).toHaveLength(1);
    expect(deps.confluence.updated).toEqual([expect.objectContaining({ pageId: lost.id, title, version: 2 })]);
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: lost.id, recordPageUrl: lost.url, recordNotice: "" });
  });

  test("a page deleted in Confluence is written again as a new page, and the run links the new one (F9)", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    await exportRecord(deps, runId, "en");
    const first = deps.confluence.created[0]!;
    deps.confluence.remove(first.id);
    await exportRecord(deps, runId, "en");
    expect(deps.confluence.created).toHaveLength(2);
    const second = deps.confluence.created[1]!;
    expect(second.id).not.toBe(first.id);
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: second.id, recordPageUrl: second.url, recordNotice: "" });
    expect(deps.jira.linked.at(-1)).toMatchObject({ url: second.url, globalId: `drift-gate-record-${runId}` });
  });

  test("an update that fails for another reason is not retried as a create: the old page stays linked, the notice says it failed", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    await exportRecord(deps, runId, "en");
    const page = deps.confluence.created[0]!;
    deps.confluence.updatePage = async () => {
      throw Object.assign(new Error("Confluence update of page: HTTP 409 approval required"), { status: 409 });
    };
    await exportRecord(deps, runId, "en");
    expect(deps.confluence.created).toHaveLength(1);
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: page.id, recordPageUrl: page.url, recordNotice: "confluence_failed" });
  });

  // cut B exit check (the Task 3 review's minor): a run whose page cannot be found or edited stays on
  // confluence_failed at every record; no restore is built (SETUP's Known limits), but the log names the
  // case with its own event, without customer text (no title, wave name or error message)
  const unreachable = (deps: TestDeps) => deps.log.entries.filter((e) => e.event === "record_page_unreachable");

  test("a run's page that can no longer be edited (for example after a space change) logs record_page_unreachable, not_editable", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    await exportRecord(deps, runId, "en", "job-1");
    const page = deps.confluence.created[0]!;
    expect(unreachable(deps)).toEqual([]);
    await chooseSpace(deps, "s2");
    deps.confluence.updatePage = async (_id, title) => {
      throw Object.assign(new Error(`Confluence update of page "${title}": HTTP 403 not permitted for ZCL_SECRET_NAME`), { status: 403 });
    };
    await exportRecord(deps, runId, "en", "job-2");
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: page.id, recordNotice: "confluence_failed" });
    expect(unreachable(deps)).toEqual([{
      event: "record_page_unreachable",
      fields: { runId, issueKey: "SAP-1", jobId: "job-2", spaceId: "s2", pageId: page.id, reason: "not_editable", errorName: "Error", status: "403", errorCode: "" },
    }]);
    expect(JSON.stringify(unreachable(deps))).not.toContain("ZCL_SECRET_NAME");
    expect(JSON.stringify(unreachable(deps))).not.toContain(page.title);
  });

  test("a run's page that is gone and whose title is still taken (a trashed or archived page) logs record_page_unreachable, not_found, at every record", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    await exportRecord(deps, runId, "en", "job-1");
    const page = deps.confluence.created[0]!;
    // the adapter answers 404 for a page that is not current; Confluence keeps the trashed page's title,
    // so the create is refused; the lookup finds current pages only
    deps.confluence.updatePage = async (id) => {
      throw Object.assign(new Error(`Confluence page ${id} is trashed`), { status: 404 });
    };
    deps.confluence.createPage = async (_space, title) => {
      throw Object.assign(new Error(`A page titled "${title}" already exists (ZCL_SECRET_NAME)`), { status: 400 });
    };
    deps.confluence.findPageByTitle = async () => null;
    for (const job of ["job-2", "job-3"]) await exportRecord(deps, runId, "en", job);
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: page.id, recordNotice: "confluence_failed" });
    expect(unreachable(deps).map((e) => e.fields)).toEqual(["job-2", "job-3"].map((jobId) => ({
      runId, issueKey: "SAP-1", jobId, spaceId: "s1", pageId: page.id, reason: "not_found", errorName: "Error", status: "400", errorCode: "",
    })));
    expect(JSON.stringify(unreachable(deps))).not.toContain("ZCL_SECRET_NAME");
    expect(JSON.stringify(unreachable(deps))).not.toContain(page.title);
    // the general failure line and the 404's own line stay as before
    expect(deps.log.entries.filter((e) => e.event === "record_page_gone")).toHaveLength(2);
    expect(deps.log.entries.filter((e) => e.event === "record_page_failed")).toHaveLength(2);
  });

  // final review M1: the page path's log lines carry the error's kind only, never its message or stack,
  // which can quote the wave name (the adapters copy up to 300 characters of the product's answer)
  test("record_attach_failed, record_page_failed, record_page_gone and record_remote_link_failed log the error's kind only, never a message or stack that quotes a wave name", async () => {
    const quoting = (what: string, status?: number): Error => Object.assign(new Error(`${what} of "Wave ZCL_SECRET_NAME": HTTP ${status ?? 500} quoted ZCL_SECRET_NAME`), status === undefined ? {} : { status });
    const lines = (deps: TestDeps, event: string) => deps.log.entries.filter((e) => e.event === event);
    const clean = (deps: TestDeps, event: string, status: string) => {
      const found = lines(deps, event);
      expect(found, event).toHaveLength(1);
      expect(JSON.stringify(found), event).not.toContain("ZCL_SECRET_NAME");
      expect(found[0]!.fields, event).not.toHaveProperty("errorMessage");
      expect(found[0]!.fields, event).not.toHaveProperty("errorStack");
      expect(found[0]!.fields, event).toMatchObject({ errorName: "Error", status });
    };
    // the Jira upload
    const attach = confluenceDeps();
    await chooseSpace(attach, "s1");
    const a = await demoDone(1, attach);
    attach.jira.attachText = async () => {
      throw quoting("Jira upload", 413);
    };
    await exportRecord(attach, a.runId, "en", "job-1");
    clean(attach, "record_attach_failed", "413");
    // the page create
    const create = confluenceDeps();
    await chooseSpace(create, "s1");
    const c = await demoDone(1, create);
    create.confluence.createPage = async () => {
      throw quoting("Confluence create", 400);
    };
    await exportRecord(create, c.runId, "en", "job-1");
    clean(create, "record_page_failed", "400");
    // an update that answers 404, then a create that works: the 404's own line
    const gone = confluenceDeps();
    await chooseSpace(gone, "s1");
    const g = await demoDone(1, gone);
    await exportRecord(gone, g.runId, "en", "job-1");
    gone.confluence.updatePage = async () => {
      throw quoting("Confluence update", 404);
    };
    await exportRecord(gone, g.runId, "en", "job-2");
    clean(gone, "record_page_gone", "404");
    // the remote link
    const link = confluenceDeps();
    await chooseSpace(link, "s1");
    const l = await demoDone(1, link);
    link.jira.linkRecord = async () => {
      throw quoting("Jira remote link", 400);
    };
    await exportRecord(link, l.runId, "en", "job-1");
    clean(link, "record_remote_link_failed", "400");
  });

  test("no record_page_unreachable when the run has no page yet, or when its gone page is written again", async () => {
    const failing = confluenceDeps({ failCreate: true });
    await chooseSpace(failing, "s1");
    const { runId } = await demoDone(1, failing);
    await exportRecord(failing, runId, "en");
    expect((await failing.store.getRun(runId))!.recordNotice).toBe("confluence_failed");
    expect(unreachable(failing)).toEqual([]);

    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const other = (await demoDone(1, deps)).runId;
    await exportRecord(deps, other, "en");
    deps.confluence.remove(deps.confluence.created[0]!.id);
    await exportRecord(deps, other, "en");
    expect((await deps.store.getRun(other))!.recordNotice).toBe("");
    expect(unreachable(deps)).toEqual([]);
  });

  test("a link that cannot be written keeps the page and says so; the next success clears the notice", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    const link = deps.jira.linkRecord.bind(deps.jira);
    deps.jira.linkRecord = async () => {
      throw new Error("Jira remote link of 10001: HTTP 403 no Link issues permission");
    };
    await exportRecord(deps, runId, "en");
    const page = deps.confluence.created[0]!;
    expect(await deps.store.getRun(runId)).toMatchObject({ recordPageId: page.id, recordPageUrl: page.url, recordNotice: "link_failed" });
    expect(deps.log.entries.map((e) => e.event)).toContain("record_remote_link_failed");
    deps.jira.linkRecord = link;
    await exportRecord(deps, runId, "en");
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("");
  });

  test("a page over the budget is written shortened and says so; one that fits no level is not written (F4)", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    // excerpts heavy in umlauts and quotes: few characters, many request bytes
    const heavy = "\u00e4\"".repeat(600_000);
    const rows = await deps.store.listObjectRows(runId);
    const target = rows.find((r) => r.verdict === "fail")!;
    const o = (await deps.store.getObjectResult(runId, target.objType, target.objName))!;
    const findings = o.audit.findings.map((f) => ({ ...f, evidence: { ...f.evidence, old_excerpt: heavy, new_excerpt: heavy } }));
    await deps.store.replaceObjectResults(runId, [{ ...o, audit: { ...o.audit, findings } }]);
    await exportRecord(deps, runId, "en");
    expect(deps.confluence.created).toHaveLength(1);
    expect(deps.confluence.created[0]!.storageBody).not.toContain(heavy.slice(0, 100));
    expect((await deps.store.getRun(runId))!.recordNotice).toBe("page_without_excerpts");

    const big = confluenceDeps();
    await chooseSpace(big, "s1");
    const other = (await demoDone(1, big)).runId;
    const header = (await big.store.getRunHeader(other))!;
    const warnings = ["\u00fc\"".repeat(1_000_000)];
    big.store.getRunHeader = async () => ({ ...header, footer: { ...header.footer, serializer_warnings_en: warnings, serializer_warnings_de: warnings } });
    expect(await exportRecord(big, other, "en")).toBe("attached");
    expect(big.confluence.created).toEqual([]);
    expect(big.jira.linked).toEqual([]);
    expect(await big.store.getRun(other)).toMatchObject({ recordPageId: null, recordNotice: "page_too_large" });
    expect(big.log.entries.map((e) => e.event)).toContain("record_page_too_large");
    // plan 3, Task 7: the version reserved first stands with the attachment, its one copy
    expect((await big.store.listRecordVersions(other)).map((v) => v.version)).toEqual([1]);
    expect(big.jira.attached[0]!.text).toContain(`Record digest (SHA-256): ${(await big.store.listRecordVersions(other))[0]!.digest}`);
  });

  test("the version message stays within the budget's reserve", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    await exportRecord(deps, runId, "en");
    await exportRecord(deps, runId, "de");
    const message = deps.confluence.updated[0]!.message;
    expect(message).toContain(runId.slice(0, 8));
    expect(new TextEncoder().encode(JSON.stringify({ id: "1".repeat(20), status: "current", version: { number: 99999, message } })).length)
      .toBeLessThan(PAGE_REQUEST_RESERVE / 2);
  });

  test("a store that cannot take the page link logs it and answers failed; the page is in Confluence", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    const { runId } = await demoDone(1, deps);
    const set = deps.store.setRunRecord.bind(deps.store);
    deps.store.setRunRecord = async (id, patch) => {
      if (patch.recordPageId !== undefined) throw new Error("Forge SQL is not reachable");
      return set(id, patch);
    };
    expect(await exportRecord(deps, runId, "en")).toBe("failed");
    expect(deps.confluence.created).toHaveLength(1);
    expect(deps.log.entries.at(-1)).toMatchObject({ event: "record_page_link_failed", fields: { runId, pageId: deps.confluence.created[0]!.id } });
  });
});

describe("the record job uses the work item's project from the event (ruling F10, carried P34)", () => {
  test("a work item moved into a project with demo runs off gets a BLOCKED record and page, in that project's space", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1", "10000");
    await chooseSpace(deps, "s2", "20000");
    const { runId } = await demoDone(2, deps);
    for (const o of (await getPanelState(deps, bob, issue)).objects.filter((x) => x.verdict === "review")) {
      await decide(deps, bob, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" });
    }
    expect(await setAllowDemoRuns(deps, true, "20000", false)).toMatchObject({ ok: true });
    const moved = { ...issue, projectId: "20000" };
    expect(await requestRecord(deps, alice, moved, runId, "en")).toEqual({ ok: true });
    const job = deps.queue.records.at(-1)!;
    expect(job).toEqual({ runId, lang: "en", jobId: expect.stringMatching(/^[0-9a-f]{32}$/), projectId: "20000" });
    expect(await exportRecord(deps, runId, job.lang, job.jobId, job.projectId)).toBe("attached");
    expect(appPart(deps.jira.attached.at(-1)!.text)).toContain("**BLOCKED.** The run is a demo run, and demo runs are switched off for this project.");
    expect(deps.confluence.created[0]!.spaceId).toBe("s2");
    expect(deps.confluence.created[0]!.storageBody).toContain('<ac:parameter ac:name="title">BLOCKED</ac:parameter>');
    // an event without a project (queued before this version) uses the run's project: demo runs allowed there, CLEARED, its space
    expect(await exportRecord(deps, runId, "en", "job-old")).toBe("attached");
    expect(appPart(deps.jira.attached.at(-1)!.text)).toContain("**CLEARED.**");
    expect(deps.confluence.updated.at(-1)!.storageBody).toContain('<ac:parameter ac:name="title">CLEARED</ac:parameter>');
  });
});

describe("the Confluence space setting (plan 3, Task 3; ruling F6)", () => {
  // security fix (the commit hook's finding, like plan 2's Task 7 fix): the record job writes as the app,
  // so the admin must be allowed to create pages in the space, not only to see it (no confused deputy)
  test("a space the admin may see but not create pages in is refused; the check is the user's own; a failing check refuses", async () => {
    const deps = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA, OPS], writable: ["s1"] }) });
    expect(await setConfluenceSpace(deps, true, "10000", "s2", [QA, OPS])).toEqual({ ok: false, reason: "space_not_writable" });
    expect((await deps.store.getSettings("10000")).confluenceSpaceId).toBeNull();
    expect(await setConfluenceSpace(deps, true, "10000", "s1", [QA, OPS])).toEqual({ ok: true, setting: "confluenceSpaceId", spaceId: "s1" });
    expect(deps.search.searched.filter((x) => x.kind === "operations").map((x) => x.query)).toEqual(["s2", "s1"]);
    // refused before the check: no admin, a space not visible
    expect(await setConfluenceSpace(deps, false, "10000", "s1", [QA, OPS])).toEqual({ ok: false, reason: "not_permitted" });
    expect(await setConfluenceSpace(deps, true, "10000", "s9", [QA, OPS])).toEqual({ ok: false, reason: "space_not_visible" });
    expect(deps.search.searched.filter((x) => x.kind === "operations")).toHaveLength(2);
    // a check that throws (a consent the platform asks for) saves nothing
    const failing = makeDeps({ confluence: fakeConfluence({ connected: true }), search: fakeSearch({ spaces: [QA], failWritable: true }) });
    await expect(setConfluenceSpace(failing, true, "10000", "s1", [QA])).rejects.toThrow(/permitted operations/);
    expect((await failing.store.getSettings("10000")).confluenceSpaceId).toBeNull();
    // clearing the space needs no check
    expect(await setConfluenceSpace(deps, true, "10000", null, null)).toMatchObject({ ok: true, spaceId: null });
    expect(deps.search.searched.filter((x) => x.kind === "operations")).toHaveLength(2);
  });

  test("only a project admin; a space the admin may view is saved and keeps both toggles; null clears it", async () => {
    const deps = confluenceDeps();
    let reads = 0;
    const getSettings = deps.store.getSettings.bind(deps.store);
    deps.store.getSettings = async (p) => ((reads += 1), getSettings(p));
    const visible = [QA, OPS];
    expect(await setConfluenceSpace(deps, false, "10000", "s1", visible)).toEqual({ ok: false, reason: "not_permitted" });
    expect(await setConfluenceSpace(deps, false, "10000", null, visible)).toEqual({ ok: false, reason: "not_permitted" });
    expect(reads).toBe(0);
    await setIndependentApproval(deps, true, "10000", false);
    expect(await setConfluenceSpace(deps, true, "10000", "s2", visible)).toEqual({ ok: true, setting: "confluenceSpaceId", spaceId: "s2" });
    expect(await getSettings("10000")).toEqual({ projectId: "10000", independentApproval: false, allowDemoRuns: true, confluenceSpaceId: "s2" });
    await setAllowDemoRuns(deps, true, "10000", false);
    expect((await getSettings("10000")).confluenceSpaceId).toBe("s2");
    expect(await setConfluenceSpace(deps, true, "10000", null, null)).toEqual({ ok: true, setting: "confluenceSpaceId", spaceId: null });
    expect(await getSettings("10000")).toEqual({ projectId: "10000", independentApproval: false, allowDemoRuns: false, confluenceSpaceId: null });
  });

  test("refused, and nothing written: a space the admin may not view, while Confluence is not connected, or when the spaces could not be read", async () => {
    const deps = confluenceDeps();
    await chooseSpace(deps, "s1");
    expect(await setConfluenceSpace(deps, true, "10000", "s9", [QA, OPS])).toEqual({ ok: false, reason: "space_not_visible" });
    expect(await setConfluenceSpace(deps, true, "10000", "s2", [QA])).toEqual({ ok: false, reason: "space_not_visible" });
    expect(await setConfluenceSpace(deps, true, "10000", "s2", null)).toEqual({ ok: false, reason: "spaces_unreadable" });
    expect((await deps.store.getSettings("10000")).confluenceSpaceId).toBe("s1");
    const off = makeDeps();
    expect(await setConfluenceSpace(off, true, "10000", "s1", [QA])).toEqual({ ok: false, reason: "confluence_not_connected" });
    expect((await off.store.getSettings("10000")).confluenceSpaceId).toBeNull();
    // clearing needs neither Confluence nor the list
    await off.store.updateSettings("10000", { confluenceSpaceId: "s1" });
    expect(await setConfluenceSpace(off, true, "10000", null, null)).toMatchObject({ ok: true, spaceId: null });
    expect((await off.store.getSettings("10000")).confluenceSpaceId).toBeNull();
  });

  test("the settings page: whether Confluence is connected (the backend's), the chosen space by name, or by id when the user cannot see it, and the user's spaces", async () => {
    const deps = confluenceDeps();
    expect(await getSettingsPage(deps, true, "10000", [QA, OPS])).toEqual({
      ready: true, independentApproval: true, allowDemoRuns: true, canChange: true, confluence: "connected", space: null, spaces: [QA, OPS],
    });
    await chooseSpace(deps, "s2");
    expect(await getSettingsPage(deps, false, "10000", [QA, OPS])).toMatchObject({ canChange: false, space: { ...OPS, visible: true }, spaces: [QA, OPS] });
    expect(await getSettingsPage(deps, true, "10000", [QA])).toMatchObject({ space: { id: "s2", key: "", name: "", visible: false }, spaces: [QA] });
    // the spaces could not be read: none to choose from, the saved one by its id
    expect(await getSettingsPage(deps, true, "10000", null)).toMatchObject({ confluence: "connected", space: { id: "s2", visible: false }, spaces: null });
    // not connected: no list, whatever the resolver passed
    expect(await getSettingsPage(makeDeps(), true, "10000", [QA])).toMatchObject({ confluence: "not_connected", spaces: null, space: null });
  });
});
