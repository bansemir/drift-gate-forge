// The rule the gate's count of reader warnings relies on (fix round of 2026-12, G1; usecases/executeRun.ts
// readerWarningCount): the engine puts the archive reader's own warnings first in `footer.serializer_warnings_en`,
// then one note per entry of each object's `format_drift`, so "the list's length less the format-drift notes" is the
// number of warnings the reader returned. If a later engine change adds another kind of entry to that list, or
// reorders it, this test fails and the count (and with it the gate) must be revisited.
import { describe, expect, test } from "vitest";
import { readerWarningCount } from "../../src/app/usecases/executeRun";
import { runAudit } from "../../src/engine";
import type { WaveAudit, WaveConfig } from "../../src/engine";
import { parseZip } from "../../src/engine/parsers/zipReader";
import { loadCalls } from "../engine/helpers/golden";

const calls = loadCalls("run_audit").filter((c) => c.raises === null && c.args[0] instanceof Uint8Array && c.args[1] instanceof Uint8Array);

describe("the count of the archive reader's warnings (the gate's rule, pinned against the engine)", () => {
  test("the corpus has pairs with reader warnings, with format-drift notes and with both", () => {
    const audits = calls.map((c) => c.result as WaveAudit);
    const drift = (a: WaveAudit) => a.objects.reduce((n, o) => n + o.format_drift.length, 0);
    expect(calls.length).toBeGreaterThan(20);
    expect(audits.some((a) => a.footer.serializer_warnings_en.length - drift(a) > 0)).toBe(true);
    expect(audits.some((a) => drift(a) > 0)).toBe(true);
    expect(audits.some((a) => drift(a) > 0 && a.footer.serializer_warnings_en.length - drift(a) > 0)).toBe(true);
  });

  test("for every archive pair of the corpus, the list's length less the format-drift notes is the number of warnings the reader itself returns, and they are the list's first entries", () => {
    for (const c of calls) {
      const [oldZip, newZip, config] = c.args as [Uint8Array, Uint8Array, WaveConfig];
      const wave = runAudit(oldZip, newZip, config);
      const reader = [...parseZip(oldZip).warnings, ...parseZip(newZip).warnings];
      expect(readerWarningCount(wave), c.tag).toBe(reader.length);
      expect(wave.footer.serializer_warnings_en.slice(0, reader.length), c.tag).toEqual(reader);
      // both languages list the same number of entries
      expect(wave.footer.serializer_warnings_de.length, c.tag).toBe(wave.footer.serializer_warnings_en.length);
    }
  });
});
