// The workflow validator (plan 2, Task 11; ruling F11): transitionCheck, the use case that decides, and
// runValidator, the adapter that only translates the validator's arguments. The unit tests stand for
// the site's blocked and allowed transitions; the site step shows the same on the demo site.
import { describe, expect, test } from "vitest";
import { VALIDATOR_NO_ISSUE_MESSAGE, VALIDATOR_UNREADABLE_MESSAGE } from "../../src/app/domain/messages";
import { runValidator, type ValidatorEnv } from "../../src/app/forge/validator";
import { makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getPanelState } from "../../src/app/usecases/panel";
import { startDemoRun } from "../../src/app/usecases/startRun";
import { transitionCheck } from "../../src/app/usecases/transition";
import { STALE_RUN_MS } from "../../src/app/domain/inputs";

const issue = { id: "10001", key: "CCR-1", projectId: "10000" };
const alice = { accountId: "alice", canEdit: true, canTransition: true };
const bob = { accountId: "bob", canEdit: true, canTransition: true };
/** Past the stale limit (domain STALE_RUN_MS) by a minute. */
const PAST_STALE = STALE_RUN_MS + 60_000;

async function demoDone(step: 1 | 2): Promise<{ deps: TestDeps; runId: string }> {
  const deps = makeDeps();
  const r = (await startDemoRun(deps, alice, issue, step)) as { runId: string };
  await executeRun(deps, r.runId);
  return { deps, runId: r.runId };
}

const blockedWith = (errorMessage: string, reason: string) => ({ result: false, errorMessage, reason });

describe("transitionCheck", () => {
  test("no run yet: blocked with the 'no acceptance run yet' message", async () => {
    expect(await transitionCheck(makeDeps(), issue.id)).toEqual(
      blockedWith("Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run.", "no_run"),
    );
  });

  test("a run in progress (queued, then running): blocked", async () => {
    const deps = makeDeps();
    const r = (await startDemoRun(deps, alice, issue)) as { runId: string };
    expect(await transitionCheck(deps, issue.id)).toEqual(blockedWith("Drift Gate: an acceptance run is still in progress.", "run_in_progress"));
    expect(await deps.store.claimRun(r.runId, deps.clock.now())).toBe(true);
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, reason: "run_in_progress" });
  });

  test("a failed run blocks, and so does a run that never reported back (stale queued or running)", async () => {
    const failed = "Drift Gate: the last acceptance run failed. Start a new run.";
    const queued = makeDeps();
    await startDemoRun(queued, alice, issue);
    queued.clock.advance(PAST_STALE);
    expect(await transitionCheck(queued, issue.id)).toEqual(blockedWith(failed, "run_failed"));

    const running = makeDeps();
    const r = (await startDemoRun(running, alice, issue)) as { runId: string };
    await running.store.claimRun(r.runId, running.clock.now());
    running.clock.advance(PAST_STALE);
    expect(await transitionCheck(running, issue.id)).toEqual(blockedWith(failed, "run_failed"));

    const done = makeDeps();
    const d = (await startDemoRun(done, alice, issue)) as { runId: string };
    await done.store.claimRun(d.runId, done.clock.now());
    await done.store.finishRun(d.runId, {
      status: "failed", finishedAt: done.clock.now(), sha256Old: "", sha256New: "", identicalInputs: false, waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null,
      errorCode: "invalid_zip", errorEn: "x", errorDe: "x",
    });
    expect(await transitionCheck(done, issue.id)).toEqual(blockedWith(failed, "run_failed"));
  });

  test("a done run that audited nothing: blocked until the wave is acknowledged", async () => {
    const deps = makeDeps();
    const r = (await startDemoRun(deps, alice, issue)) as { runId: string };
    await deps.store.claimRun(r.runId, deps.clock.now());
    await deps.store.finishRun(r.runId, {
      status: "done", finishedAt: deps.clock.now(), sha256Old: "a", sha256New: "b", identicalInputs: false, waveVerdict: "pass", auditHeader: null, objectsTotal: 0, readerWarnings: null,
      errorCode: null, errorEn: "", errorDe: "",
    });
    const check = await transitionCheck(deps, issue.id);
    expect(check).toMatchObject({ result: false, reason: "nothing_audited" });
    expect(check.errorMessage).toMatch(/audited no object/);
  });

  test("FAIL objects block, with the counts", async () => {
    const { deps } = await demoDone(1);
    expect(await transitionCheck(deps, issue.id)).toEqual(
      blockedWith("Drift Gate: blocked \u2014 6 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item.", "fail_objects"),
    );
  });

  test("open reviews block with their count, a rejected review with its count, and approving every review clears", async () => {
    const { deps, runId } = await demoDone(2);
    expect(await transitionCheck(deps, issue.id)).toEqual(
      blockedWith("Drift Gate: blocked \u2014 0 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item.", "reviews_open"),
    );
    const reviews = (await getPanelState(deps, alice, issue)).objects.filter((o) => o.verdict === "review");
    expect(reviews).toHaveLength(3);
    const [first, second, third] = reviews;
    await decide(deps, bob, issue, { runId, objType: first!.objType, objName: first!.objName, decision: "rejected", comment: "no" });
    expect(await transitionCheck(deps, issue.id)).toEqual(
      blockedWith("Drift Gate: blocked \u2014 0 failed, 1 rejected, 2 open review(s). Open the Drift Gate panel on this work item.", "review_rejected"),
    );
    await decide(deps, bob, issue, { runId, objType: first!.objType, objName: first!.objName, decision: "approved", comment: "ok" });
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, reason: "reviews_open" });
    await decide(deps, bob, issue, { runId, objType: second!.objType, objName: second!.objName, decision: "approved", comment: "ok" });
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, reason: "reviews_open" });
    await decide(deps, bob, issue, { runId, objType: third!.objType, objName: third!.objName, decision: "approved", comment: "ok" });
    // cleared: allowed, and no error message at all
    expect(await transitionCheck(deps, issue.id)).toEqual({ result: true, reason: "cleared" });
  });

  test("the answer follows the store, never the mirror: a mirror written as cleared changes nothing", async () => {
    const { deps } = await demoDone(1);
    deps.jira.mirrored.push({
      issueId: issue.id, gate: { status: "cleared", reason: "cleared", runId: null, waveVerdict: null, fails: 0, rejected: 0, openReviews: 0 },
      marks: { isDemo: false, identicalInputs: false },
    });
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, reason: "fail_objects" });
  });

  test("no issue id (null or empty): blocked with its own message, and logged", async () => {
    const deps = makeDeps();
    for (const id of [null, ""]) {
      expect(await transitionCheck(deps, id, "CCR-9")).toEqual(blockedWith(VALIDATOR_NO_ISSUE_MESSAGE, "no_issue"));
    }
    expect(deps.log.entries).toEqual([
      { event: "transition_check_no_issue", fields: { issueKey: "CCR-9" } },
      { event: "transition_check_no_issue", fields: { issueKey: "CCR-9" } },
    ]);
  });

  test("a store that throws blocks with 'could not be read' and logs the error without anything else (ruling F18)", async () => {
    const deps = makeDeps();
    deps.store.latestRunForIssue = async () => {
      throw new Error("the database is unavailable");
    };
    expect(await transitionCheck(deps, issue.id, issue.key)).toEqual(blockedWith(VALIDATOR_UNREADABLE_MESSAGE, "unreadable"));
    expect(VALIDATOR_UNREADABLE_MESSAGE).toBe("Drift Gate: the gate state could not be read. Try again.");
    expect(deps.log.entries).toHaveLength(1);
    expect(deps.log.entries[0]).toMatchObject({
      event: "transition_check_failed", fields: { issueId: issue.id, issueKey: issue.key, errorName: "Error", errorMessage: "the database is unavailable" },
    });
    // a store that throws a non-Error, and a logger that throws too, still block
    const odd = makeDeps();
    odd.store.latestRunForIssue = async () => {
      throw "boom";
    };
    odd.log.error = () => {
      throw new Error("log failed");
    };
    expect(await transitionCheck(odd, issue.id)).toEqual(blockedWith(VALIDATOR_UNREADABLE_MESSAGE, "unreadable"));
  });

  test("a store that throws while reading the rows of a done run blocks too", async () => {
    const { deps } = await demoDone(2);
    deps.store.listObjectRows = async () => {
      throw new Error("rows unavailable");
    };
    expect(await transitionCheck(deps, issue.id)).toMatchObject({ result: false, errorMessage: VALIDATOR_UNREADABLE_MESSAGE });
  });
});

describe("runValidator (the arguments only)", () => {
  function env(deps: TestDeps, over: Partial<ValidatorEnv> = {}): ValidatorEnv & { lines: string[]; resolved: string[] } {
    const lines: string[] = [];
    const resolved: string[] = [];
    let t = 0;
    return {
      lines, resolved,
      deps: () => deps,
      resolveIssue: async (key) => {
        resolved.push(key);
        return key === issue.key ? { id: issue.id, projectId: issue.projectId } : { id: "20000", projectId: null };
      },
      nowMs: () => (t += 7),
      log: (line) => void lines.push(line),
      ...over,
    };
  }

  test("a payload with the key of a work item with a cleared gate is allowed; the answer has result only", async () => {
    const { deps, runId } = await demoDone(2);
    for (const o of (await getPanelState(deps, alice, issue)).objects.filter((x) => x.verdict === "review")) {
      await decide(deps, bob, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "ok" });
    }
    const e = env(deps);
    expect(await runValidator({ issue: { key: "CCR-1" }, transition: { from: { id: "1" }, to: { id: "2" } }, configuration: {} }, e)).toEqual({ result: true });
    expect(e.resolved).toEqual(["CCR-1"]);
    expect(e.lines).toEqual(["drift-gate-validator issue=CCR-1 result=true reason=cleared ms=7"]);
  });

  test("the work item's project read with the key decides for a demo run (final fix wave, I1): demo runs off there block it", async () => {
    const { deps, runId } = await demoDone(2);
    for (const o of (await deps.store.listObjectRows(runId)).filter((r) => r.verdict === "review")) {
      await decide(deps, bob, issue, { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" });
    }
    expect(await runValidator({ issue: { key: "CCR-1" } }, env(deps))).toEqual({ result: true });
    // the work item now sits in project 20000, which switched demo runs off; the run's own project still allows them
    await deps.store.updateSettings("20000", { allowDemoRuns: false });
    const moved = env(deps, { resolveIssue: async () => ({ id: issue.id, projectId: "20000" }) });
    expect(await runValidator({ issue: { key: "CCR-1" } }, moved)).toEqual({
      result: false, errorMessage: "Drift Gate: the last acceptance run is a demo run, and demo runs are switched off for this project. Start a run on your own archives.",
    });
    expect(moved.lines.at(-1)).toMatch(/result=false reason=demo_disabled/);
    // no project in the answer: the run's project decides
    expect(await runValidator({ issue: { key: "CCR-1" } }, env(deps, { resolveIssue: async () => ({ id: issue.id, projectId: null }) }))).toEqual({ result: true });
  });

  test("a blocked gate gives the use case's message, and the log line has the key, answer, reason and duration only", async () => {
    const { deps } = await demoDone(1);
    const e = env(deps);
    const r = await runValidator({ issue: { key: "CCR-1" }, transition: { modifiedFields: { summary: "secret text" } } }, e);
    expect(r).toEqual({
      result: false,
      errorMessage: "Drift Gate: blocked \u2014 6 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item.",
    });
    expect(e.lines).toEqual(["drift-gate-validator issue=CCR-1 result=false reason=fail_objects ms=7"]);
    expect(e.lines.join("\n")).not.toContain("secret");
  });

  test("a work item without a run is blocked on the first transition", async () => {
    expect(await runValidator({ issue: { key: "CCR-1" } }, env(makeDeps()))).toMatchObject({ result: false, errorMessage: expect.stringContaining("no acceptance run yet") });
  });

  test("anything that is not a payload with a key blocks, and nothing is resolved", async () => {
    const deps = makeDeps();
    for (const payload of [undefined, null, 7, "x", {}, { issue: null }, { issue: {} }, { issue: { key: "" } }, { issue: { key: 5 } }]) {
      const e = env(deps);
      expect(await runValidator(payload, e)).toEqual({ result: false, errorMessage: VALIDATOR_NO_ISSUE_MESSAGE });
      expect(e.resolved).toEqual([]);
      expect(e.lines).toEqual(["drift-gate-validator issue=none result=false reason=no_issue ms=7"]);
    }
  });

  test("a key that cannot be resolved blocks with the no-issue message and logs the cause", async () => {
    const deps = makeDeps();
    const e = env(deps, {
      resolveIssue: async () => {
        throw new Error("Jira work item CCR-1: HTTP 503");
      },
    });
    expect(await runValidator({ issue: { key: "CCR-1" } }, e)).toEqual({ result: false, errorMessage: VALIDATOR_NO_ISSUE_MESSAGE });
    expect(deps.log.entries.map((x) => x.event)).toEqual(["transition_check_resolve_failed", "transition_check_no_issue"]);
    expect(deps.log.entries[0]!.fields).toMatchObject({ issueKey: "CCR-1", errorMessage: "Jira work item CCR-1: HTTP 503" });
  });

  test("a store that throws blocks with 'could not be read'", async () => {
    const deps = makeDeps();
    deps.store.latestRunForIssue = async () => {
      throw new Error("down");
    };
    const e = env(deps);
    expect(await runValidator({ issue: { key: "CCR-1" } }, e)).toEqual({ result: false, errorMessage: VALIDATOR_UNREADABLE_MESSAGE });
    expect(e.lines).toEqual(["drift-gate-validator issue=CCR-1 result=false reason=unreadable ms=7"]);
  });

  test("a failure of the wiring itself still blocks, and the odd key never reaches the log line", async () => {
    const e = env(makeDeps(), {
      deps: () => {
        throw new Error("no deps");
      },
    });
    expect(await runValidator({ issue: { key: "a b\nc" } }, e)).toEqual({ result: false, errorMessage: VALIDATOR_UNREADABLE_MESSAGE });
    expect(e.lines).toEqual(["drift-gate-validator issue=none result=false reason=error ms=7"]);
  });
});
