import { expect, test } from "vitest";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../../src/app/demo/demoWave";
import { defaultWaveConfig, runAudit } from "../../src/engine";
import { loadCalls } from "../engine/helpers/golden";

test("the bundled demo is byte-identical to the audited sample and gives the recorded result", () => {
  const rec = loadCalls("run_audit").find((c) => c.tag === "extra:wave:demo")!;
  expect(DEMO_OLD).toEqual(rec.args[0]);
  expect(DEMO_NEW).toEqual(rec.args[1]);
  const got = runAudit(DEMO_OLD, DEMO_NEW, defaultWaveConfig());
  const want = rec.result as typeof got;
  expect(got.wave_verdict).toBe(want.wave_verdict);
  expect(got.objects.map((o) => [o.obj_name, o.verdict])).toEqual(want.objects.map((o) => [o.obj_name, o.verdict]));
  expect(got.footer.input_sha256_old).toBe(want.footer.input_sha256_old);
});

test("the bundled corrected step is byte-identical to its record and leaves no FAIL, only REVIEW", () => {
  const rec = loadCalls("run_audit").find((c) => c.tag === "extra:wave:demo_fixed")!;
  expect(DEMO_OLD).toEqual(rec.args[0]);
  expect(DEMO_FIXED).toEqual(rec.args[1]);
  const got = runAudit(DEMO_OLD, DEMO_FIXED, defaultWaveConfig());
  const want = rec.result as typeof got;
  expect(got.wave_verdict).toBe(want.wave_verdict);
  expect(got.objects.map((o) => [o.obj_name, o.verdict])).toEqual(want.objects.map((o) => [o.obj_name, o.verdict]));
  expect(got.footer.input_sha256_old).toBe(want.footer.input_sha256_old);
  expect(got.footer.input_sha256_new).toBe(want.footer.input_sha256_new);
  expect(got.objects.filter((o) => o.verdict === "fail").map((o) => o.obj_name)).toEqual([]);
  expect(got.objects.some((o) => o.verdict === "review")).toBe(true);
});
