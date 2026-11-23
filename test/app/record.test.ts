import { describe, expect, test } from "vitest";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../../src/app/demo/demoWave";
import {
  checkRecord, ENGINE_REPORT_START, escapeRecordText, RECORD_ENGINE_LINE, RECORD_ENGINE_LINE_WHOLE, recordFilename, withoutScopeLine,
} from "../../src/app/domain/record";
import { fitHeaderForStorage } from "../../src/app/domain/storageFit";
import type { Decision, ObjectResult, Run, Settings } from "../../src/app/domain/types";
import { fakeJira, makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { MemoryStore } from "../../src/app/testing/memoryStore";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getPanelState } from "../../src/app/usecases/panel";
import { buildRecordMarkdown, exportRecord, requestRecord } from "../../src/app/usecases/record";
import { getSettingsPage, setAllowDemoRuns, setIndependentApproval } from "../../src/app/usecases/settings";
import { startDemoRun, startRun } from "../../src/app/usecases/startRun";
import { defaultWaveConfig, renderMarkdown } from "../../src/engine";
import { recordFileName } from "../../src/frontend/panel/view";

// Plan 2, Task 13. The brief's two tests come first, as written; then the rulings: F9 (the record
// treats the engine report as untrusted and writes the app's sections first), F10 (requestRecord's
// checks), F23 (a redelivered record job attaches once), the Task 6 carry (the cut header's pseudo
// entry renders and is never a rule), the wording rules of handoff section 7, and the settings.

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
/** The gate rules of a project that allows demo runs (the default). */
const ALLOWED = { demoRunsAllowed: true } as const;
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
        comment: "```\nfence | pipe\r\n<i>it</i> `tick` \\ end", selfApproval: false },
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
    const ack: Decision = { id: "d1", runId: run.id, objType: "UNKNOWN", objName: "", decision: "approved", accountId: "bob", decidedAt: "t", comment: "", selfApproval: false };
    const record = buildRecordMarkdown(run, [unknown], [ack], "en", { rules: ALLOWED });
    const app = appPart(record);
    expect(app).toContain("**Before and after are identical.**");
    expect(app).toContain("**Nothing was audited.**");
    expect(app).toContain("- UNKNOWN src/readme\\|\\`x\\`.txt");
    expect(app).toContain("| Run acknowledged (nothing audited) | APPROVED | bob |");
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
    expect(panel.gate).toMatchObject({ status: "blocked", reason: "fail_objects", fails: 6, rejected: 1, openReviews: 1 });
    expect(app).toContain("**BLOCKED.** FAIL objects remain. A FAIL is resolved by a new run with corrected code. 6 FAIL object(s), 1 rejected review(s), 1 open review(s).");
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

  test("demo step 2 with both reviews approved is CLEARED; a record without decisions says so", async () => {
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
    expect(deps.queue.records).toEqual([
      { runId, lang: "de", jobId: expect.stringMatching(/^[0-9a-f]{32}$/) },
      { runId, lang: "en", jobId: expect.stringMatching(/^[0-9a-f]{32}$/) },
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
    expect(deps.log.entries.at(-1)).toMatchObject({ event: "record_attach_failed", fields: { runId, jobId: "job-1", errorMessage: "Jira upload to 10001: HTTP 413" } });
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
    const listDecisions = deps.store.listDecisions.bind(deps.store);
    deps.store.listDecisions = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(exportRecord(deps, runId, "en", "job-1")).rejects.toThrow(/fetch failed/);
    deps.store.listDecisions = listDecisions;
    expect(await exportRecord(deps, runId, "en", "job-1")).toBe("attached");
    expect(deps.jira.attached).toHaveLength(1);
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
    expect(await getSettingsPage(deps, false, "10000")).toEqual({ ready: true, independentApproval: false, allowDemoRuns: false, canChange: false });
    expect(await getSettingsPage(deps, true, "10001")).toEqual({ ready: true, independentApproval: true, allowDemoRuns: true, canChange: true });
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
    objectsTotal: 1, errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, ...over,
  };
}

function objectResult(runId: string, seq: number, objType: ObjectResult["objType"], objName: string, over: Partial<ObjectResult> = {}): ObjectResult {
  return {
    runId, seq, objType, objName, change: "unchanged", verdict: "pass", fails: 0, reviews: 0, infos: 0, notAudited: true, fileHashOld: "", fileHashNew: "",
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
    expect(ENGINE_REPORT_START.en.scope).toMatch(/^_Scope \(SAP toolkit app #2 vs\. app #8\)/);
    expect(ENGINE_REPORT_START.de.scope).toMatch(/^_Abgrenzung \(SAP-Toolkit-App #2 vs\. App #8\)/);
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
