// The dev-only cost check of the single-object check (plan 3, Task 6; ruling F17): its shapes, scaled
// to a number of characters per source, and its consumer, which runs one shape through
// checkObjectTool in a function of an action's size and logs the figures (src/app/forge/objectCost.ts).
import { describe, expect, test } from "vitest";
import { OBJECT_COST_SHAPES, objectCostShape } from "../../src/app/forge/costShapes";
import { costChars, makeDevCheckJob, MIN_COST_CHARS, type ObjectCostEnv } from "../../src/app/forge/objectCost";
import { checkObjectTool, MAX_SOURCE_CHARS } from "../../src/app/usecases/objectCheck";

describe("the shapes", () => {
  test("each fills both sources up to `chars` characters and never beyond, in ASCII", () => {
    for (const chars of [MIN_COST_CHARS, 5_000, 40_000, MAX_SOURCE_CHARS]) {
      for (const shape of OBJECT_COST_SHAPES) {
        const { old, new: neu } = shape.build(chars);
        for (const src of [old, neu]) {
          expect(src.length, `${shape.id} ${chars}`).toBeLessThanOrEqual(chars);
          expect(/^[\x00-\x7f]*$/.test(src)).toBe(true);
        }
        // a statement of 16,400 characters does not fit a smaller source
        if (shape.id !== "longkeys" || chars > 16_420) expect(old, `${shape.id} ${chars}`).not.toBe(neu);
        // a source of the long-statement shapes may stay one unit short of the bound, never more
        if (chars >= 40_000) expect(Math.max(old.length, neu.length), `${shape.id} ${chars}`).toBeGreaterThan(chars - 16_500);
      }
    }
  });

  test("small sizes give the verdict each shape is about", () => {
    const verdict = (id: string) => {
      const { old, new: neu } = objectCostShape(id)!.build(5_000);
      const r = checkObjectTool({ objectType: "PROG", objectName: "Z", oldSource: old, newSource: neu });
      if (!r.ok) throw new Error(r.message);
      return [r.verdict, r.findings_total];
    };
    expect(verdict("renamed")[0]).toBe("review");
    expect(verdict("suppress")[0]).toBe("fail");
    expect(verdict("forms")[0]).toBe("fail");
    expect(verdict("statement")[0]).toBe("pass");
    expect(objectCostShape("nope")).toBeNull();
  });

  test("costChars: MAX_SOURCE_CHARS by default, else a whole number within the bounds", () => {
    expect(costChars(undefined)).toBe(MAX_SOURCE_CHARS);
    expect(costChars(MIN_COST_CHARS)).toBe(MIN_COST_CHARS);
    expect(costChars(MAX_SOURCE_CHARS)).toBe(MAX_SOURCE_CHARS);
    for (const v of [MIN_COST_CHARS - 1, MAX_SOURCE_CHARS + 1, 2.5, "5000", null, Number.NaN]) expect(costChars(v), String(v)).toBeNull();
  });
});

describe("the consumer", () => {
  function env(over: Partial<ObjectCostEnv> = {}) {
    const lines: { event: string; fields: Record<string, unknown> }[] = [];
    let t = 0;
    const e: ObjectCostEnv = {
      environmentType: () => "DEVELOPMENT", variables: () => ({ DRIFT_GATE_DEV_CHECKS: "on" }), nowMs: () => (t += 10),
      log: (event, fields) => void lines.push({ event, fields }), memory: () => ({ rssMB: 1 }), ...over,
    };
    return { lines, job: makeDevCheckJob(e) };
  }
  const event = (body: unknown, retryCount?: number) =>
    ({ body, queueName: "drift-gate-dev-checks", jobId: "j", eventId: "e", ...(retryCount === undefined ? {} : { retryContext: { retryCount } }) }) as never;

  test("one shape through checkObjectTool: a start line before the engine call and the figures after it", async () => {
    const { lines, job } = env();
    await job(event({ kind: "objectCost", shape: "suppress", chars: 5_000 }, 1));
    expect(lines.map((l) => l.event)).toEqual(["object_cost_start", "object_cost"]);
    const { old, new: neu } = objectCostShape("suppress")!.build(5_000);
    const answer = checkObjectTool({ objectType: "PROG", objectName: "Z", oldSource: old, newSource: neu });
    expect(lines[0]!.fields).toEqual({ shape: "suppress", chars: 5_000, oldChars: old.length, newChars: neu.length, buildMs: 10, retry: 1, memory: { rssMB: 1 } });
    expect(lines[1]!.fields).toEqual({
      shape: "suppress", chars: 5_000, oldChars: old.length, newChars: neu.length, ms: 10, ok: true, verdict: "fail", change: "changed",
      findingsTotal: answer.ok ? answer.findings_total : -1, findingsShown: 50, answerChars: JSON.stringify(answer).length, retry: 1, memory: { rssMB: 1 },
    });
  });

  test("without chars the bound itself is measured", async () => {
    const { lines, job } = env();
    await job(event({ kind: "objectCost", shape: "statement" }));
    expect(lines[1]!.fields).toMatchObject({ shape: "statement", chars: MAX_SOURCE_CHARS, ok: true, retry: 0 });
  });

  test("outside DEVELOPMENT or without DRIFT_GATE_DEV_CHECKS=on nothing runs", async () => {
    for (const over of [{ environmentType: () => "PRODUCTION" }, { environmentType: () => null }, { variables: () => ({}) }, { variables: () => ({ DRIFT_GATE_DEV_CHECKS: "ON" }) }]) {
      const { lines, job } = env(over);
      await job(event({ kind: "objectCost", shape: "statement", chars: 5_000 }));
      expect(lines.map((l) => l.event)).toEqual(["dev_check_refused"]);
    }
  });

  test("an unknown kind, shape or size is dropped", async () => {
    for (const body of [{ kind: "cost", shape: "statement" }, { kind: "objectCost", shape: "nope" }, { kind: "objectCost", shape: "statement", chars: 10 }, undefined, null]) {
      const { lines, job } = env();
      await job(event(body));
      expect(lines.map((l) => l.event), JSON.stringify(body)).toEqual(["dev_check_dropped"]);
    }
    const { lines, job } = env();
    await job(undefined);
    expect(lines.map((l) => l.event)).toEqual(["dev_check_dropped"]);
  });
});
