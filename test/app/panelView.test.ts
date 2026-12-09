import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEMO_NEW, DEMO_OLD } from "../../src/app/demo/demoWave";
import type { GateState, RecordPageNotice } from "../../src/app/domain/types";
import { fakeJira, makeDeps } from "../../src/app/testing/fakes";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getObjectDetail } from "../../src/app/usecases/objectDetail";
import { getPanelState, type ObjectView, type PanelState } from "../../src/app/usecases/panel";
import { startDemoRun, startRun } from "../../src/app/usecases/startRun";
import { defaultWaveConfig } from "../../src/engine";
import type { Finding } from "../../src/engine";
import {
  attachmentLabel, attachmentPath, browsePath, decideArea, inputValue, sizeList, decisionState, demoSteps, errorKey, findingCounts, findingDocs, gateLine, isActive,
  independentApprovalLine, locationText, notCompared, objectSubline, phaseOf, RECORD_MAX_POLLS, recordRefusalKey, recordWaitStep, refusalKey, runErrorText,
  readOnPress, recordConfluenceKey, runLines, shownNotices, startOnPress, startPayload, summaryLines, verdictAppearance, verdictKey, verdictTally, waveAckArea, notCountedLine, historyDecisionNote, acknowledgedAppearance,
  RECORD_NOTICES, recordNoticeKey, recordPageLink, contextView, CONTEXT_TEXTS, siteLink, carriedText, recordFileName, shortRunId, selfApprovalText,
} from "../../src/frontend/panel/view";
import { fakeConfluence, fakeSearch } from "../../src/app/testing/fakes";
import { getObjectContext, type ObjectContext } from "../../src/app/usecases/objectContext";
import { listFiles } from "../helpers/files";
import { STALE_RUN_MS } from "../../src/app/domain/inputs";

// The panel's state-to-view mapping (plan 2, Task 10; src/frontend/panel/view.ts) over the states
// that getPanelState gives for the demo and for runs on attachments, with the English texts.

const en: Record<string, string> = JSON.parse(readFileSync("locales/en-US.json", "utf8"));
const de: Record<string, string> = JSON.parse(readFileSync("locales/de-DE.json", "utf8"));
const t = (k: string): string => en[k] ?? `<<${k}>>`;
const tde = (k: string): string => de[k] ?? `<<${k}>>`;

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
const alice = { accountId: "alice", canEdit: true, canTransition: true };
const bob = { accountId: "bob", canEdit: true, canTransition: true };
const viewer = { accountId: "eve", canEdit: false, canTransition: false };
/** Past the stale limit (domain STALE_RUN_MS) by a minute. */
const PAST_STALE = STALE_RUN_MS + 60_000;

async function demoState(step: 1 | 2 = 1, by = alice) {
  const deps = makeDeps();
  const r = (await startDemoRun(deps, alice, issue, step)) as { runId: string };
  await executeRun(deps, r.runId);
  return { deps, runId: r.runId, state: await getPanelState(deps, by, issue) };
}

const gate = (over: Partial<GateState>): GateState => ({
  status: "blocked", reason: "fail_objects", runId: "r", waveVerdict: "fail", fails: 0, rejected: 0, openReviews: 0, ...over,
});

describe("phases", () => {
  test("setting up, no run, in progress, failed and done", async () => {
    const deps = makeDeps();
    expect(phaseOf({ ready: false, run: null })).toBe("setting_up");
    expect(phaseOf(await getPanelState(deps, alice, issue))).toBe("no_run");
    await startDemoRun(deps, alice, issue);
    const queued = await getPanelState(deps, alice, issue);
    expect(phaseOf(queued)).toBe("in_progress");
    expect(isActive(queued)).toBe(true);
    deps.clock.advance(PAST_STALE);
    const stale = await getPanelState(deps, alice, issue);
    expect(phaseOf(stale)).toBe("failed");
    expect(isActive(stale)).toBe(false);
    expect(phaseOf((await demoState()).state)).toBe("done");
  });

  test("a status outside the type shows as failed", () => {
    const run = { status: "exploded" } as unknown as PanelState["run"];
    expect(phaseOf({ ready: true, run })).toBe("failed");
  });
});

describe("the gate line", () => {
  test("each reason's text with its counts, and the lozenge's word", () => {
    expect(gateLine(gate({ status: "none", reason: "no_run" }), t)).toEqual({ status: "NO RUN", appearance: "neutral", text: "No acceptance run yet." });
    expect(gateLine(gate({ fails: 6, openReviews: 2 }), t)).toEqual({
      status: "BLOCKED", appearance: "danger", text: "Blocked: 6 object(s) failed. Correct the code and run again.",
    });
    expect(gateLine(gate({ reason: "review_rejected", rejected: 1 }), t).text).toBe("Blocked: 1 review(s) rejected.");
    expect(gateLine(gate({ reason: "reviews_open", openReviews: 2 }), t).text).toBe("Blocked: 2 review(s) waiting for a decision.");
    expect(gateLine(gate({ status: "cleared", reason: "cleared" }), t)).toEqual({
      status: "CLEARED", appearance: "success", text: "Cleared: every object passed or was approved.",
    });
    expect(gateLine(gate({ reason: "nothing_audited" }), t).text).toMatch(/^Blocked: the run audited no object/);
    expect(gateLine(gate({ fails: 6 }), tde).text).toBe("Gesperrt: 6 Objekt(e) nicht bestanden. Korrigiere den Code und starte einen neuen Lauf.");
  });

  test("a status or reason outside the types reads as blocked and failed (fail closed)", () => {
    const odd = gate({ status: "weird" as GateState["status"], reason: "weird" as GateState["reason"] });
    expect(gateLine(odd, t)).toMatchObject({ status: "BLOCKED", appearance: "danger", text: "The last acceptance run failed. Start a new run." });
  });

  test("the demo's gate after step 1, after deciding its reviews, and after step 2 with its reviews approved", async () => {
    const one = await demoState(1);
    expect(gateLine(one.state.gate, t).text).toBe("Blocked: 6 object(s) failed. Correct the code and run again.");
    const two = await demoState(2);
    expect(gateLine(two.state.gate, t).text).toBe("Blocked: 3 review(s) waiting for a decision.");
    for (const o of two.state.objects.filter((x) => x.verdict === "review")) {
      await decide(two.deps, alice, issue, { runId: two.runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" });
    }
    const after = await getPanelState(two.deps, alice, issue);
    expect(gateLine(after.gate, t)).toMatchObject({ status: "CLEARED", text: "Cleared: every object passed or was approved." });
  });
});

describe("the demo actions (ruling F4a)", () => {
  test("step 1 always; step 2 once the current run is a finished demo run", async () => {
    const deps = makeDeps();
    expect(demoSteps(await getPanelState(deps, alice, issue))).toEqual([1]);
    await startDemoRun(deps, alice, issue, 1);
    expect(demoSteps(await getPanelState(deps, alice, issue))).toEqual([1]);
    expect(demoSteps((await demoState(1)).state)).toEqual([1, 2]);
    expect(demoSteps((await demoState(2)).state)).toEqual([1, 2]);
  });

  test("a finished run on attachments offers step 1 only", async () => {
    const atts = [{ id: "1", filename: "old.zip", size: DEMO_OLD.length, created: "T" }, { id: "2", filename: "new.zip", size: DEMO_NEW.length, created: "T" }];
    const deps = makeDeps({ jira: fakeJira(atts, { "1": DEMO_OLD, "2": DEMO_NEW }) });
    const r = (await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() })) as { runId: string };
    await executeRun(deps, r.runId);
    const s = await getPanelState(deps, alice, issue);
    expect(phaseOf(s)).toBe("done");
    expect(demoSteps(s)).toEqual([1]);
  });
});

describe("the result", () => {
  test("the demo's tally, summary and run lines", async () => {
    const { state } = await demoState(1);
    expect(verdictTally(state.objects)).toEqual({ total: 11, fail: 6, review: 3, pass: 2, open: 3 });
    const lines = summaryLines(state, t);
    expect(lines[0]).toBe("11 object(s): 6 FAIL \u00b7 3 REVIEW \u00b7 2 PASS");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatch(/^Findings: \d+ FAIL \u00b7 \d+ REVIEW \u00b7 \d+ INFO$/);
    const run = runLines(state.run!, t, "en-US");
    expect(run.archives).toBe("Before: drift-gate-demo-old.zip \u00b7 After: drift-gate-demo-new.zip");
    expect(run.wave).toBe("Wave: wave \u00b7 Producer (declared, not verified): Not declared");
    expect(run.demoStep).toBe("Demo step 1");
    expect(run.started).toMatch(/^Started on .+ by$/);
    expect(runLines(state.run!, tde, "de-DE").started).toMatch(/^Gestartet am .+ von$/);
  });

  test("notices: setting_up has its own screen, the others are shown in the state's order", () => {
    expect(shownNotices({ notices: ["demo_data", "setting_up", "attachments_unavailable"] })).toEqual(["demo_data", "attachments_unavailable"]);
  });

  test("the decision column: FAIL needs a new run, PASS no decision, REVIEW its latest decision or open", () => {
    expect(decisionState({ verdict: "fail", decision: null })).toBe("new_run");
    expect(decisionState({ verdict: "pass", decision: null })).toBe("not_needed");
    expect(decisionState({ verdict: "review", decision: null })).toBe("open");
    expect(decisionState({ verdict: "review", decision: "approved" })).toBe("approved");
    expect(decisionState({ verdict: "review", decision: "rejected" })).toBe("rejected");
    expect(decisionState({ verdict: "odd" as ObjectView["verdict"], decision: null })).toBe("new_run");
  });

  test("the findings column and the object's second line", () => {
    expect(findingCounts({ fails: 2, reviews: 1, infos: 0, notAudited: false }, t)).toBe("2 FAIL \u00b7 1 REVIEW");
    expect(findingCounts({ fails: 0, reviews: 0, infos: 3, notAudited: false }, t)).toBe("3 INFO");
    expect(findingCounts({ fails: 0, reviews: 0, infos: 0, notAudited: false }, t)).toBe("none");
    expect(findingCounts({ fails: 0, reviews: 0, infos: 0, notAudited: true }, t)).toBe("not audited");
    expect(objectSubline({ objType: "CLAS", change: "changed" }, t)).toBe("CLAS \u00b7 changed");
    expect(objectSubline({ objType: "CLAS", change: "new" }, tde)).toBe("CLAS \u00b7 neu");
  });

  test("verdict words and colours: a verdict outside the type shows as FAIL", () => {
    expect([verdictKey("pass"), verdictKey("review"), verdictKey("fail"), verdictKey("odd")]).toEqual(["verdict.pass", "verdict.review", "verdict.fail", "verdict.fail"]);
    expect([verdictAppearance("pass"), verdictAppearance("review"), verdictAppearance("fail"), verdictAppearance("odd")]).toEqual(["success", "warning", "danger", "danger"]);
  });

  test("a failed run's text in the reader's language; unknown codes and reasons take the fallbacks", () => {
    const run = { errorEn: "English text.", errorDe: "Deutscher Text." };
    expect(runErrorText(run, "en")).toBe("English text.");
    expect(runErrorText(run, "de")).toBe("Deutscher Text.");
    expect(runErrorText({ errorEn: "English text.", errorDe: "" }, "de")).toBe("English text.");
    expect(errorKey("run_interrupted")).toBe("error.run_interrupted");
    expect(errorKey("object_name_too_long")).toBe("error.object_name_too_long");
    expect(errorKey("something_new")).toBe("error.unknown");
    expect(errorKey(null)).toBe("error.unknown");
    expect(refusalKey("not_a_review_object")).toBe("refuse.not_a_review_object");
    expect(refusalKey("toString")).toBe("refuse.other");
    expect(refusalKey(undefined)).toBe("refuse.other");
  });
});

describe("the start form", () => {
  const state = { attachments: [{ id: "1", filename: "before.zip", size: 204_800, created: "2026-11-23T01:00:00.000Z" }, { id: "2", filename: "after.zip", size: 10, created: "T" }] };
  const sel = { before: "1", after: "2", waveName: "  PM wave 3  ", producer: "joule_abap_ai" as const };

  test("the payload: both attachments chosen among the offered ones, the name trimmed, the producer as chosen", () => {
    expect(startPayload(state, sel)).toEqual({ oldAttachmentId: "1", newAttachmentId: "2", waveName: "PM wave 3", producer: "joule_abap_ai" });
    expect(startPayload(state, { ...sel, after: "1" })).toEqual({ oldAttachmentId: "1", newAttachmentId: "1", waveName: "PM wave 3", producer: "joule_abap_ai" });
    expect(startPayload(state, { ...sel, waveName: "" })!.waveName).toBe("");
  });

  test("no payload without both attachments, for an attachment not offered, or for a name the backend refuses", () => {
    expect(startPayload(state, { ...sel, before: null })).toBeNull();
    expect(startPayload(state, { ...sel, after: "9" })).toBeNull();
    expect(startPayload(state, { ...sel, waveName: "x".repeat(121) })).toBeNull();
    expect(startPayload(state, { ...sel, waveName: "\u{1F600}".repeat(120) })).not.toBeNull();
    expect(startPayload(state, { ...sel, waveName: "two\nlines" })).toBeNull();
    expect(startPayload(state, { ...sel, waveName: "tab\there" })).toBeNull();
    expect(startPayload(state, { ...sel, waveName: "sep\u2028arator" })).toBeNull();
  });

  // SITE 2026-11-23: a press right after typing started a run named "Bul" instead of "Bulk 19 MB
  // pair". UI Kit runs the press callback of the render the host last received, whose closure can
  // predate the last change events; the press must read the selection when it happens.
  test("a press reads the selection at the moment of the press, not when the handler was made", () => {
    const latest = { current: { ...sel, waveName: "Bul" } };
    const started: unknown[] = [];
    const press = startOnPress(state, latest, (p) => started.push(p));
    latest.current = { ...latest.current, waveName: "Bulk 19 MB pair" };
    press();
    expect(started).toEqual([{ oldAttachmentId: "1", newAttachmentId: "2", waveName: "Bulk 19 MB pair", producer: "joule_abap_ai" }]);
  });

  test("a press with a selection the backend would refuse starts nothing", () => {
    const latest = { current: { ...sel, before: null } };
    const started: unknown[] = [];
    startOnPress(state, latest, (p) => started.push(p))();
    expect(started).toEqual([]);
  });

  test("readOnPress hands the press the holder's value at the moment of the press", () => {
    const latest = { current: "first words" };
    const seen: string[] = [];
    const press = readOnPress(latest, (v) => seen.push(v));
    latest.current = "first words and the rest";
    press();
    expect(seen).toEqual(["first words and the rest"]);
  });

  test("an attachment is offered with its name, size and upload time", () => {
    expect(attachmentLabel(state.attachments[0]!, "en-US")).toMatch(/^before\.zip \u00b7 200 KB \u00b7 Nov 23, 2026/);
    expect(attachmentLabel({ id: "3", filename: "x.zip", size: 10, created: "" }, "en-US")).toBe("x.zip \u00b7 10 B");
  });
});

describe("the object detail", () => {
  test("FAIL: the not_a_review_object text; PASS: no decision needed; REVIEW: the controls for another person", async () => {
    const { deps, runId, state } = await demoState(1);
    const pick = (verdict: string) => state.objects.find((o) => o.verdict === verdict)!;
    const detail = async (o: ObjectView, who = alice) => (await getObjectDetail(deps, who, issue, runId, o.objType, o.objName))!;
    expect(decideArea(await detail(pick("fail")))).toEqual({ kind: "refusal", key: "refuse.not_a_review_object" });
    expect(t("refuse.not_a_review_object")).toBe("Only REVIEW objects are decided. A FAIL is resolved by a new run with corrected code.");
    expect(decideArea(await detail(pick("pass")))).toEqual({ kind: "pass" });
    // the demo run is exempt from independent approval, so its starter may decide too
    expect(decideArea(await detail(pick("review")))).toEqual({ kind: "controls" });
    expect(decideArea(await detail(pick("review"), bob))).toEqual({ kind: "controls" });
    expect(decideArea(await detail(pick("review"), viewer))).toEqual({ kind: "refusal", key: "refuse.not_permitted" });
  });

  test("independent approval: the starter of a run on attachments sees the refusal, another person the controls", async () => {
    const atts = [{ id: "1", filename: "old.zip", size: DEMO_OLD.length, created: "T" }, { id: "2", filename: "new.zip", size: DEMO_NEW.length, created: "T" }];
    const deps = makeDeps({ jira: fakeJira(atts, { "1": DEMO_OLD, "2": DEMO_NEW }) });
    const r = (await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() })) as { runId: string };
    await executeRun(deps, r.runId);
    const review = (await getPanelState(deps, alice, issue)).objects.find((o) => o.verdict === "review")!;
    const forAlice = (await getObjectDetail(deps, alice, issue, r.runId, review.objType, review.objName))!;
    expect(decideArea(forAlice)).toEqual({ kind: "refusal", key: "refuse.independent_approval_required" });
    expect(decideArea((await getObjectDetail(deps, bob, issue, r.runId, review.objType, review.objName))!)).toEqual({ kind: "controls" });
  });

  test("a finding's location, and its documentation links from the detail's resolved references", async () => {
    const { deps, runId, state } = await demoState(1);
    let linked = 0;
    for (const o of state.objects) {
      const d = (await getObjectDetail(deps, alice, issue, runId, o.objType, o.objName))!;
      for (const f of d.object.audit.findings) {
        const links = findingDocs(f, d.docs, "en");
        expect(links.map((l) => l.key)).toEqual([...new Set(f.anchors)].filter((k) => d.docs.some((x) => x.key === k)));
        linked += links.length;
      }
    }
    expect(linked).toBeGreaterThan(0);
    const f = (file: string, start: number, end: number) => ({ evidence: { file, line_start: start, line_end: end } }) as unknown as Finding;
    expect(locationText(f("src/zcl_a.clas.abap", 10, 14), t)).toBe("src/zcl_a.clas.abap, lines 10 to 14");
    expect(locationText(f("src/zcl_a.clas.abap", 7, 7), t)).toBe("src/zcl_a.clas.abap, line 7");
    expect(locationText(f("src/zcl_a.clas.abap", 0, 0), t)).toBe("src/zcl_a.clas.abap");
    expect(locationText(f("", 3, 4), t)).toBe("");
    const docs = [{ key: "k1", labelEn: "Note", labelDe: "Hinweis", url: "https://example.invalid/1" }];
    expect(findingDocs({ anchors: ["k1", "k1", "nope"] }, docs, "de")).toEqual([{ key: "k1", label: "Hinweis", url: "https://example.invalid/1" }]);
  });

  test("history links go to the work item's browse path", () => {
    expect(browsePath("CCR-1")).toBe("/browse/CCR-1");
    expect(browsePath("A B/../x")).toBe("/browse/A%20B%2F..%2Fx");
  });
});

describe("the Context tab (plan 3, Task 4; ruling F15)", () => {
  const ctx = (over: Partial<ObjectContext>): ObjectContext => ({ term: "ZCL_PM_UTIL", issues: [], pages: [], confluence: "connected", jira: "ok", ...over });
  const hit = { key: "SAP-2", summary: "s", status: "Done", updated: "T" };
  const page = { id: "1", title: "t", url: "https://x.atlassian.net/wiki/spaces/QA/pages/1", lastModified: "T" };

  test("searched: hits, or the text for none, a failed search or Confluence not connected, per part", () => {
    expect(contextView(ctx({ issues: [hit], pages: [page] }))).toEqual({ searched: true, issues: { kind: "hits" }, pages: { kind: "hits" } });
    expect(contextView(ctx({}))).toEqual({
      searched: true, issues: { kind: "text", key: "context.issues_none" }, pages: { kind: "text", key: "context.pages_none" },
    });
    expect(contextView(ctx({ jira: "failed", confluence: "failed" }))).toEqual({
      searched: true, issues: { kind: "text", key: "context.jira_failed" }, pages: { kind: "text", key: "context.pages_failed" },
    });
    // not connected: the work items are still shown, and the pages part says why there are none
    expect(contextView(ctx({ issues: [hit], confluence: "not_connected" }))).toEqual({
      searched: true, issues: { kind: "hits" }, pages: { kind: "text", key: "context.confluence_not_connected" },
    });
  });

  test("nothing searched: the one line, and the not-connected line only when Confluence is not connected", () => {
    expect(contextView(ctx({ term: null }))).toEqual({ searched: false, issues: { kind: "text", key: "context.not_searched" }, pages: null });
    expect(contextView(ctx({ term: null, confluence: "not_connected" }))).toEqual({
      searched: false, issues: { kind: "text", key: "context.not_searched" }, pages: { kind: "text", key: "context.confluence_not_connected" },
    });
  });

  test("over the use case: a Jira-only installation shows the work items and the not-connected line, never a failure", async () => {
    const deps = makeDeps({ search: fakeSearch({ issues: [hit], pages: [page] }) });
    const a = await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL");
    if (!a.ok) throw new Error("refused");
    expect(contextView(a.context)).toEqual({ searched: true, issues: { kind: "hits" }, pages: { kind: "text", key: "context.confluence_not_connected" } });
    const on = makeDeps({ search: fakeSearch({ issues: [hit], pages: [page] }), confluence: fakeConfluence({ connected: true }) });
    const b = await getObjectContext(on, issue, "CLAS", "ZCL_PM_UTIL");
    if (!b.ok) throw new Error("refused");
    expect(contextView(b.context)).toEqual({ searched: true, issues: { kind: "hits" }, pages: { kind: "hits" } });
  });

  test("every key the view names has a text, the headings name the term, and a page link is opened only when it is safe", () => {
    for (const k of CONTEXT_TEXTS) {
      expect((en[k] ?? "").trim(), k).not.toBe("");
      expect((de[k] ?? "").trim(), k).not.toBe("");
    }
    expect(en["context.issues_heading"]).toBe("Work items that mention {term}");
    expect(en["context.pages_heading"]).toBe("Confluence pages that mention {term}");
    expect(t("tab.context")).toBe("Context");
    expect(tde("tab.context")).toBe("Kontext");
    expect(siteLink(page.url)).toBe(page.url);
    expect(siteLink("/wiki/spaces/QA/pages/1")).toBe("/wiki/spaces/QA/pages/1");
    for (const bad of [null, undefined, 5, "", "javascript:alert(1)", "//evil.example/x", "http://x.atlassian.net/wiki", "data:text/html,x", " https://x", "u"]) {
      expect(siteLink(bad), String(bad)).toBeNull();
    }
    expect(refusalKey("no_user")).toBe("refuse.no_user");
  });

  test("the modal: a third tab Context that asks getContext with the object's type and name only, once it is chosen", () => {
    const src = readFileSync(join("src", "frontend", "panel", "ObjectModal.tsx"), "utf8");
    const tabs = [...src.matchAll(/<Tab>\{t\("(tab\.[a-z]+)"\)\}<\/Tab>/g)].map((m) => m[1]);
    expect(tabs).toEqual(["tab.findings", "tab.history", "tab.context"]);
    expect(src).toMatch(/const CONTEXT_TAB = 2;/);
    expect(src).toMatch(/if \(index === CONTEXT_TAB\) setContextChosen\(true\);/);
    expect(src).toMatch(/\{contextChosen && <Context /);
    expect(src).toMatch(/call<ContextAnswer>\("getContext", \{ objType: object\.objType, objName: object\.objName \}\)/);
    // the Context tab shows no history: the History tab keeps it (ruling F15)
    const context = src.slice(src.indexOf("function Context("));
    expect(context).not.toMatch(/history/i);
    expect(context).toMatch(/contextView\(/);
    expect(context).toMatch(/siteLink\(/);
  });
});

describe("text fields (SITE step 4 of plan 2, Task 10: a controlled field lost keystrokes)", () => {
  const sources = listFiles(join("src", "frontend")).filter((f) => f.endsWith(".tsx")).map((f) => [f, readFileSync(f, "utf8")] as const);
  /** Every opening tag of `name` in the source, up to its first `>` that is not inside braces. */
  const tags = (src: string, name: string): string[] => {
    const out: string[] = [];
    for (let i = src.indexOf(`<${name}`); i >= 0; i = src.indexOf(`<${name}`, i + 1)) {
      if (/[A-Za-z]/.test(src[i + name.length + 1] ?? "")) continue;
      let depth = 0;
      let j = i;
      for (; j < src.length; j++) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        else if (src[j] === ">" && depth === 0) break;
      }
      out.push(src.slice(i, j + 1));
    }
    return out;
  };

  test("every Textfield and TextArea is uncontrolled: a defaultValue and an onChange, never a value", () => {
    let found = 0;
    for (const [file, src] of sources) {
      for (const name of ["Textfield", "TextArea"]) {
        for (const tag of tags(src, name)) {
          found += 1;
          expect(tag, file).not.toMatch(/\svalue=/);
          expect(tag, file).toMatch(/\sdefaultValue=/);
          expect(tag, file).toMatch(/\sonChange=\{\(e\) =>/);
        }
      }
    }
    // the wave name, the decision comment, the acknowledgement comment, (plan 3, Task 1) the dev-only Confluence probe's space,
    // (plan 3, Task 3) the dev-only size probe's request bytes and (plan 3, Task 6) the dev-only object cost check's characters
    expect(found).toBe(6);
  });

  test("the start form's state is updated functionally, so quick events never undo each other", () => {
    const src = readFileSync(join("src", "frontend", "panel", "StartControls.tsx"), "utf8");
    expect(src).not.toMatch(/setSel\(\{/);
    expect((src.match(/setSel\(\(s\) =>/g) ?? []).length).toBe(4);
  });

  test("sizeList reads a developer field's sizes, separated by commas, semicolons or blanks (plan 3, Task 6)", () => {
    expect(sizeList("25000, 50000;100000  150000")).toEqual([25_000, 50_000, 100_000, 150_000]);
    expect(sizeList(" 30000 ")).toEqual([30_000]);
    expect(sizeList("x")).toEqual([Number.NaN]);
  });

  test("inputValue reads the event's text and nothing else", () => {
    expect(inputValue({ target: { value: "SITE pair" } })).toBe("SITE pair");
    expect(inputValue({ target: { value: "" } })).toBe("");
    expect(inputValue({ target: { value: 3 } })).toBe("");
    expect(inputValue({ target: null })).toBe("");
    expect(inputValue({})).toBe("");
    expect(inputValue(null)).toBe("");
    expect(inputValue("text")).toBe("");
  });

  test("events in quick succession leave the field's last text, whatever the other fields did meanwhile", () => {
    // the start form's update, as StartControls applies it: functional, from each event's whole text
    type Sel = { before: string | null; waveName: string };
    const apply = (s: Sel, u: (s: Sel) => Sel) => u(s);
    let sel: Sel = { before: null, waveName: "" };
    const typed = ["S", "SI", "SIT", "SITE", "SITE ", "SITE p", "SITE pa", "SITE pai", "SITE pair"];
    const updates: ((s: Sel) => Sel)[] = typed.map((v) => (s) => ({ ...s, waveName: inputValue({ target: { value: v } }) }));
    // a select event in the middle of the typing
    updates.splice(4, 0, (s) => ({ ...s, before: "1" }));
    for (const u of updates) sel = apply(sel, u);
    expect(sel).toEqual({ before: "1", waveName: "SITE pair" });
  });
});

describe("the acceptance record (plan 2, Task 13)", () => {
  test("the wait for a record ends when the run holds another attachment id and no page is being written, or after RECORD_MAX_POLLS polls", () => {
    const at = (recordAttachmentId: string | null, recordNotice: RecordPageNotice = "") => ({ recordAttachmentId, recordNotice });
    expect(recordWaitStep({ before: null, polls: 0 }, null)).toBe("poll");
    expect(recordWaitStep({ before: null, polls: 0 }, at(null))).toBe("poll");
    expect(recordWaitStep({ before: null, polls: 0 }, at("30001"))).toBe("arrived");
    // a new record replaces the link of the earlier one
    expect(recordWaitStep({ before: "30001", polls: 3 }, at("30001"))).toBe("poll");
    expect(recordWaitStep({ before: "30001", polls: 3 }, at("30002"))).toBe("arrived");
    expect(recordWaitStep({ before: "30001", polls: RECORD_MAX_POLLS }, at("30001"))).toBe("gave_up");
    expect(recordWaitStep({ before: null, polls: RECORD_MAX_POLLS }, at("30002"))).toBe("arrived");
    // plan 3, Task 3 (ruling F9): the file is there, the page is being written: wait for the page too
    expect(recordWaitStep({ before: "30001", polls: 3 }, at("30002", "page_pending"))).toBe("poll");
    expect(recordWaitStep({ before: "30001", polls: RECORD_MAX_POLLS }, at("30002", "page_pending"))).toBe("gave_up");
    for (const notice of ["confluence_failed", "link_failed", "page_too_large", "page_without_excerpts"] as const) {
      expect(recordWaitStep({ before: "30001", polls: 3 }, at("30002", notice)), notice).toBe("arrived");
    }
  });

  test("the attachment link is Jira's content path on the site, its id encoded; a refusal names its text", () => {
    expect(attachmentPath("30001")).toBe("/rest/api/3/attachment/content/30001");
    expect(attachmentPath("1/../x")).toBe("/rest/api/3/attachment/content/1%2F..%2Fx");
    expect(recordRefusalKey("not_permitted")).toBe("record.not_permitted");
    expect(recordRefusalKey("run_superseded")).toBe(refusalKey("run_superseded"));
    expect(recordRefusalKey("anything")).toBe("refuse.other");
  });

  test("a done demo run offers the record to whoever may edit the work item", async () => {
    const deps = makeDeps();
    const issue = { id: "10001", key: "CCR-1", projectId: "10000" };
    const r = (await startDemoRun(deps, { accountId: "a", canEdit: true, canTransition: true }, issue)) as { runId: string };
    await executeRun(deps, r.runId);
    const editor: PanelState = await getPanelState(deps, { accountId: "b", canEdit: true, canTransition: false }, issue);
    expect(editor.can).toEqual({ start: false, decide: false, record: true });
    expect(editor.run?.recordAttachmentId).toBeNull();
  });
});

// plan 3, Task 1 (rulings F21 and F25): the not-connected line sits with the record, not among the
// notices at the top; the record's hint names the page; "instead" is gone, as the Markdown file is
// always attached.
describe("Confluence and the acceptance record (plan 3, Task 1)", () => {
  test("the record section names the missing Confluence while it is not connected, and the missing space once it is (Task 3, F21); an unknown value counts as not connected", () => {
    expect(recordConfluenceKey({ confluence: "not_connected", confluenceSpace: true })).toBe("notice.confluence_not_connected");
    expect(recordConfluenceKey({ confluence: "connected", confluenceSpace: true })).toBeNull();
    expect(recordConfluenceKey({ confluence: "connected", confluenceSpace: false })).toBe("notice.confluence_no_space");
    expect(recordConfluenceKey({ confluence: "later" as PanelState["confluence"], confluenceSpace: true })).toBe("notice.confluence_not_connected");
  });

  test("the not-connected line is no top notice: the notices and their list stay as they were", async () => {
    const { state } = await demoState();
    expect(state.confluence).toBe("not_connected");
    expect(shownNotices(state)).toEqual(["demo_data"]);
  });

  test("the texts: not connected without \"instead\", and the hint names the Markdown file and the page", () => {
    expect(en["notice.confluence_not_connected"]).toBe("Confluence is not connected to this app. The record is attached to the work item as a Markdown file.");
    expect(de["notice.confluence_not_connected"]).toBe("Confluence ist nicht mit dieser App verbunden. Das Protokoll wird als Markdown-Datei an den Vorgang geh\u00e4ngt.");
    for (const text of [en["notice.confluence_not_connected"]!, de["notice.confluence_not_connected"]!]) expect(text).not.toMatch(/instead|stattdessen/i);
    expect(en["record.hint"]).toMatch(/Markdown file attached to this work item/);
    expect(en["record.hint"]).toMatch(/Confluence page/);
    expect(de["record.hint"]).toMatch(/Markdown-Datei an diesem Vorgang/);
    expect(de["record.hint"]).toMatch(/Confluence-Seite/);
  });

  test("the record page (Task 3): the run's notice has a text in both languages, \"\" none; an unknown notice shows none", () => {
    expect(recordNoticeKey({ recordNotice: "" })).toBeNull();
    expect(recordNoticeKey({ recordNotice: "confluence_failed" })).toBe("notice.confluence_failed");
    expect(recordNoticeKey({ recordNotice: "page_pending" })).toBe("record.page_pending");
    expect(recordNoticeKey({ recordNotice: "later" as never })).toBeNull();
    for (const [code, key] of Object.entries(RECORD_NOTICES)) {
      if (key === null) {
        expect(code).toBe("");
        continue;
      }
      expect((en[key] ?? "").trim(), key).not.toBe("");
      expect((de[key] ?? "").trim(), key).not.toBe("");
    }
    expect(Object.keys(RECORD_NOTICES).sort()).toEqual(["", "confluence_failed", "link_failed", "page_findings_only", "page_pending", "page_too_large", "page_without_excerpts", "record_conflict"]);
    // the brief's text, with the panel's word for the record in German (Task 1, deviation 2)
    expect(en["notice.confluence_failed"]).toBe(
      "The Confluence page could not be written. Check that the space exists and that the app may create pages there. The Markdown record is attached.",
    );
    expect(de["notice.confluence_failed"]).toBe(
      "Die Confluence-Seite konnte nicht geschrieben werden. Pr\u00fcfe, ob der Bereich existiert und die App dort Seiten anlegen darf. Das Markdown-Protokoll ist angeh\u00e4ngt.",
    );
  });

  test("the record page's link: Confluence's own https link or a site path, nothing else", () => {
    const link = "https://one-atlas-ctzy.atlassian.net/wiki/spaces/DGR/pages/4325377/Drift+Gate+record+%E2%80%94+GEC-1";
    expect(recordPageLink({ recordPageUrl: link })).toBe(link);
    expect(recordPageLink({ recordPageUrl: "/wiki/spaces/DGR/pages/4325377" })).toBe("/wiki/spaces/DGR/pages/4325377");
    for (const bad of [null, "", "javascript:alert(1)", "//evil.example/x", "http://x.atlassian.net/wiki", "data:text/html,x", " https://x", "wiki/x"]) {
      expect(recordPageLink({ recordPageUrl: bad }), String(bad)).toBeNull();
    }
  });

  test("the panel state says whether the work item's project has a space (Task 3); the run carries the page's link and the notice", async () => {
    const { state } = await demoState();
    expect(state.confluenceSpace).toBe(false);
    expect(state.run).toMatchObject({ recordPageId: null, recordPageUrl: null, recordNotice: "" });
    const deps = makeDeps();
    await deps.store.updateSettings("10000", { confluenceSpaceId: "4259844" });
    expect((await getPanelState(deps, alice, { id: "10001", key: "CCR-1", projectId: "10000" })).confluenceSpace).toBe(true);
    // the setting-up state reads no settings
    deps.store.ready = async () => false;
    expect((await getPanelState(deps, alice, { id: "10001", key: "CCR-1", projectId: "10000" })).confluenceSpace).toBe(false);
  });

  test("the panel shows the line in the record section, keyed by the view's function", () => {
    const src = readFileSync(join("src", "frontend", "panel", "index.tsx"), "utf8");
    const section = src.slice(src.indexOf("function RecordSection"), src.indexOf("interface WaveAckProps"));
    expect(section).toMatch(/recordConfluenceKey\(/);
    // plan 3, Task 3: the page's link and the run's notice, through the view's functions
    expect(section).toMatch(/recordPageLink\(/);
    expect(section).toMatch(/recordNoticeKey\(/);
    expect(src.slice(0, src.indexOf("function RecordSection"))).not.toMatch(/confluence_not_connected/);
  });
});

// ---- the final fix wave --------------------------------------------------------------------------

describe("files the engine does not compare (final fix wave, M5)", () => {
  test("an unknown-type file on both sides reads 'not compared', never 'unchanged'; on one side its change stands", () => {
    expect(notCompared({ objType: "UNKNOWN", change: "unchanged" })).toBe(true);
    expect(notCompared({ objType: "CLAS", change: "unchanged" })).toBe(false);
    expect(objectSubline({ objType: "UNKNOWN", change: "unchanged" }, t)).toBe("UNKNOWN \u00b7 not compared");
    expect(objectSubline({ objType: "UNKNOWN", change: "unchanged" }, tde)).toBe("UNKNOWN \u00b7 nicht verglichen");
    expect(objectSubline({ objType: "UNKNOWN", change: "new" }, t)).toBe("UNKNOWN \u00b7 new");
    expect(objectSubline({ objType: "CLAS", change: "unchanged" }, t)).toBe("CLAS \u00b7 unchanged");
  });
  test("the summary counts them apart from the unchanged objects", () => {
    const o = (objType: ObjectView["objType"], change: ObjectView["change"]) => ({ objType, change, verdict: "pass", decision: null }) as ObjectView;
    const stats = { objects_total: 4, objects_changed: 1, objects_new: 0, objects_deleted: 0, objects_unchanged: 3, objects_not_audited: 2, findings_fail: 0, findings_review: 0, findings_info: 0 };
    const lines = summaryLines({ objects: [o("CLAS", "changed"), o("CLAS", "unchanged"), o("UNKNOWN", "unchanged"), o("UNKNOWN", "unchanged")], stats }, t);
    expect(lines[1]).toBe("1 changed \u00b7 0 new \u00b7 0 deleted \u00b7 1 unchanged \u00b7 2 not compared \u00b7 2 not audited");
  });
});

describe("the independent-approval line under the objects (final fix wave, M9)", () => {
  test("shown to whoever may not decide while a REVIEW object of a run on attachments waits; never for the demo, a reader who may decide, or nothing open", async () => {
    const atts = [{ id: "1", filename: "before.zip", size: DEMO_OLD.length, created: "T" }, { id: "2", filename: "after.zip", size: DEMO_NEW.length, created: "T" }];
    const deps = makeDeps({ jira: fakeJira(atts, { "1": DEMO_OLD, "2": DEMO_NEW }) });
    const r = await startRun(deps, alice, issue, { oldAttachmentId: "1", newAttachmentId: "2", config: defaultWaveConfig() });
    if (!r.ok) throw new Error(r.reason);
    await executeRun(deps, r.runId);
    // the starter: independent approval keeps them from deciding
    expect(independentApprovalLine(await getPanelState(deps, alice, issue))).toBe(true);
    // another person who may decide does not see it
    expect(independentApprovalLine(await getPanelState(deps, bob, issue))).toBe(false);
    // switched off, the starter may decide: no line
    await deps.store.updateSettings(issue.projectId, { independentApproval: false });
    expect(independentApprovalLine(await getPanelState(deps, alice, issue))).toBe(false);
    await deps.store.updateSettings(issue.projectId, { independentApproval: true });
    // every REVIEW object approved: nothing waits
    for (const o of (await getPanelState(deps, bob, issue)).objects.filter((x) => x.verdict === "review")) {
      await decide(deps, bob, issue, { runId: r.runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" });
    }
    expect(independentApprovalLine(await getPanelState(deps, alice, issue))).toBe(false);
    // the demo is exempt from independent approval
    const { state } = await demoState(1);
    expect(independentApprovalLine({ ...state, can: { ...state.can, decide: false } })).toBe(false);
  });
});

describe("approvals that do not count (fix round of 2026-12, G2)", () => {
  const objs = (flags: boolean[]) => flags.map((f, i) => ({ objName: `Z${i}`, verdict: "review" as const, decision: "approved", approvalNotCounted: f }));
  test("the line under the table counts the rows and the acknowledgement, in both languages, and is absent without any", () => {
    expect(notCountedLine({ objects: objs([false, false]), waveAck: null }, t)).toBeNull();
    expect(notCountedLine({ objects: objs([true, false, true]), waveAck: null }, t))
      .toBe("2 approval(s) by the person who started the run do not count while independent approval is on.");
    expect(notCountedLine({ objects: objs([true]), waveAck: { approvalNotCounted: true } }, tde)).toMatch(/^2 Freigabe\(n\)/);
    expect(notCountedLine({ objects: [], waveAck: { approvalNotCounted: true } }, t)).toMatch(/^1 approval/);
  });
  test("a history entry marks an approval that was a self-approval, and nothing else", () => {
    expect(historyDecisionNote({ decision: "approved", selfApproval: true }, t)).toBe(t("decision.self"));
    expect(historyDecisionNote({ decision: "approved", selfApproval: false }, t)).toBeNull();
    expect(historyDecisionNote({ decision: "rejected", selfApproval: true }, t)).toBeNull();
    expect(historyDecisionNote({ decision: null, selfApproval: false }, t)).toBeNull();
  });
  test("an acknowledged run of either kind looks like information, an unacknowledged one like a warning", () => {
    for (const n of ["notice.acknowledged", "notice.acknowledged_reader_warnings"]) expect(acknowledgedAppearance(n)).toBe("information");
    for (const n of ["notice.nothing_audited", "notice.reader_warnings"]) expect(acknowledgedAppearance(n)).toBe("warning");
  });
});

describe("the acknowledgement of a run that audited nothing (final fix wave, M2)", () => {
  const ok = { ok: true } as const;
  test("before: the call to action and the controls, or the refusal; after: the short acknowledged state and the decision's line", () => {
    expect(waveAckArea({ decision: null, decide: ok })).toEqual({ notice: "notice.nothing_audited", decisionLine: false, controls: true, refusal: null, notCounted: false });
    expect(waveAckArea({ decision: null, decide: { ok: false, reason: "not_permitted" } })).toEqual({
      notice: "notice.nothing_audited", decisionLine: false, controls: false, refusal: "refuse.not_permitted", notCounted: false,
    });
    expect(waveAckArea({ decision: "approved", decide: ok })).toEqual({ notice: "notice.acknowledged", decisionLine: true, controls: false, refusal: null, notCounted: false });
    expect(waveAckArea({ decision: "approved", decide: { ok: false, reason: "independent_approval_required" } })).toEqual({
      notice: "notice.acknowledged", decisionLine: true, controls: false, refusal: null, notCounted: false,
    });
    // a rejected acknowledgement (the API allows it) shows its line and the call to action again
    expect(waveAckArea({ decision: "rejected", decide: ok })).toEqual({ notice: "notice.nothing_audited", decisionLine: true, controls: true, refusal: null, notCounted: false });
  });
  test("a run whose reader reported warnings has its own notices; an approval the gate does not count is no acknowledgement (fix round of 2026-12)", () => {
    expect(waveAckArea({ kind: "reader_warnings", decision: null, decide: ok })).toEqual({
      notice: "notice.reader_warnings", decisionLine: false, controls: true, refusal: null, notCounted: false,
    });
    expect(waveAckArea({ kind: "reader_warnings", decision: "approved", decide: ok })).toMatchObject({ notice: "notice.acknowledged_reader_warnings", controls: false });
    expect(waveAckArea({ kind: "reader_warnings", decision: "approved", approvalNotCounted: true, decide: ok })).toEqual({
      notice: "notice.reader_warnings", decisionLine: true, controls: true, refusal: null, notCounted: true,
    });
    expect(waveAckArea({ kind: "nothing_audited", decision: "approved", approvalNotCounted: true, decide: { ok: false, reason: "independent_approval_required" } })).toMatchObject({
      notice: "notice.nothing_audited", controls: false, refusal: "refuse.independent_approval_required", notCounted: true,
    });
    for (const k of ["notice.reader_warnings", "notice.acknowledged_reader_warnings", "decision.not_counted", "gate.reader_warnings"]) {
      expect(t(k), k).not.toMatch(/^<</);
      expect(tde(k), k).not.toMatch(/^<</);
    }
  });
  test("the acknowledged notice names no time and no person: the decision's line shows both", () => {
    expect(t("notice.acknowledged")).not.toMatch(/\{|by$/);
    expect(tde("notice.acknowledged")).not.toMatch(/\{|von$/);
  });
});

// ---- plan 3, Task 5 ------------------------------------------------------------------------------

describe("a decision carried over from an earlier run (plan 3, Task 5, ruling F14)", () => {
  const runId = "3f9a1c2b0123456789abcdef01234567";
  test("the row's second line says so, with the run's short id, in both languages; a decision made here adds nothing", () => {
    expect(shortRunId(runId)).toBe("3f9a1c2b");
    expect(objectSubline({ objType: "CLAS", change: "changed", carriedFrom: runId }, t)).toBe("CLAS \u00b7 changed \u00b7 carried over from run 3f9a1c2b");
    expect(objectSubline({ objType: "CLAS", change: "changed", carriedFrom: runId }, tde)).toBe("CLAS \u00b7 ge\u00e4ndert \u00b7 \u00fcbernommen aus Lauf 3f9a1c2b");
    expect(objectSubline({ objType: "CLAS", change: "changed", carriedFrom: null }, t)).toBe("CLAS \u00b7 changed");
    expect(objectSubline({ objType: "CLAS", change: "changed", carriedFrom: "" }, t)).toBe("CLAS \u00b7 changed");
  });
  test("the decision line's mark is the same text; none without an origin", () => {
    expect(carriedText(runId, t)).toBe("carried over from run 3f9a1c2b");
    expect(carriedText(runId, tde)).toBe("\u00fcbernommen aus Lauf 3f9a1c2b");
    expect(carriedText(null, t)).toBeNull();
    expect(carriedText(undefined, t)).toBeNull();
  });
  test("the short id is the one the record's file name carries", () => {
    expect(recordFileName(runId)).toBe(`drift-gate-record-${shortRunId(runId)}.md`);
  });
  test("the object modal's decision line and the row both show the mark (source check)", () => {
    const modal = readFileSync(join("src", "frontend", "panel", "ObjectModal.tsx"), "utf8");
    expect(modal).toMatch(/const carried = carriedText\(d\.carriedFrom, t\);/);
    expect(modal).toMatch(/\{carried !== null && <Text size="small" color="color\.text\.subtle">\{carried\}<\/Text>\}/);
    const panel = readFileSync(join("src", "frontend", "panel", "index.tsx"), "utf8");
    expect(panel).toMatch(/\{objectSubline\(o, t\)\}/);
    // the wave-level acknowledgement is never carried
    expect(panel).toMatch(/selfApproval: ack\.selfApproval, carriedFrom: null \}/);
  });
  // cut B exit check (the Task 5 review's minor): a carried decision's self-approval flag describes the run
  // it was made in, so the modal names that run, never "Decided by the person who started the run."
  test("the self-approval line: this run's text for a decision made here, the run of origin for a carried one, none otherwise", () => {
    expect(selfApprovalText({ selfApproval: true, carriedFrom: null }, t)).toBe("Decided by the person who started the run.");
    expect(selfApprovalText({ selfApproval: true, carriedFrom: "" }, t)).toBe("Decided by the person who started the run.");
    expect(selfApprovalText({ selfApproval: true, carriedFrom: runId }, t)).toBe("Self-approval in run 3f9a1c2b.");
    expect(selfApprovalText({ selfApproval: true, carriedFrom: runId }, tde)).toBe("Selbstfreigabe in Lauf 3f9a1c2b.");
    expect(selfApprovalText({ selfApproval: false, carriedFrom: runId }, t)).toBeNull();
    expect(selfApprovalText({ selfApproval: false, carriedFrom: null }, t)).toBeNull();
    const modal = readFileSync(join("src", "frontend", "panel", "ObjectModal.tsx"), "utf8");
    expect(modal).toMatch(/const self = selfApprovalText\(d, t\);/);
    expect(modal).not.toMatch(/t\("notice\.self_approval"\)/);
  });
});
