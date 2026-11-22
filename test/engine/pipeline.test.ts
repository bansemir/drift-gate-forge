import { zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import type { WaveContext } from "../../src/engine/engines/align";
import { buildMovedIndex } from "../../src/engine/engines/movedIndex";
import { matchObjects } from "../../src/engine/engines/objectMatcher";
import { auditMatchedObject, runAudit } from "../../src/engine/engines/pipeline";
import { applyPolicy } from "../../src/engine/engines/policy";
import { objectVerdict, rollup } from "../../src/engine/engines/verdict";
import { ENGINE_VERSION } from "../../src/engine/index";
import type { WaveAudit } from "../../src/engine/models/audit";
import {
  type DroppedFinding,
  type Finding,
  newFinding,
  newObjectAudit,
  newWaveAudit,
  newWaveStats,
  type ObjectAudit,
} from "../../src/engine/models/audit";
import type { FindingSeverity, ObjectChange, ObjectVerdict, ObjType } from "../../src/engine/models/enums";
import { defaultWaveConfig, type WaveConfig } from "../../src/engine/models/request";
import { type ArchiveLimits, DEFAULT_LIMITS, readCentralDirectory } from "../../src/engine/parsers/archiveGuard";
import { parseZip } from "../../src/engine/parsers/zipReader";
import { EngineInputError } from "../../src/engine/util/errors";
import { buildZip, DOT_ABAPGIT, progFiles } from "./helpers/fixtureBuilder";
import { canon, loadCalls, replay } from "./helpers/golden";

describe("apply_policy", () => replay("apply_policy", applyPolicy));
describe("object_verdict", () => replay("object_verdict", objectVerdict));

// footer.app_version is the one field allowed to differ: the reference reports its own version.
const REFERENCE_VERSION = (loadCalls("run_audit")[0]!.result as WaveAudit).footer.app_version;

describe("run_audit equals the reference", () =>
  replay("run_audit", (oldZip: Uint8Array, newZip: Uint8Array, config) => {
    const audit = runAudit(oldZip, newZip, config);
    expect(audit.footer.app_version).toBe(ENGINE_VERSION);
    audit.footer.app_version = REFERENCE_VERSION;
    return audit;
  }));

function wave(objects: number, statements: number, edit: boolean): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < objects; i++) {
    const lines = [`REPORT zperf${i}.`];
    for (let s = 0; s < statements; s++) {
      lines.push(`SELECT * FROM ztab${s % 7} INTO TABLE @DATA(lt_${s}) WHERE a = ${s}${edit && s % 50 === 0 ? "" : " AND b = 1"}.`);
    }
    Object.assign(files, progFiles(`ZPERF${i}`, lines.join("\n") + "\n"));
  }
  return buildZip(files);
}

test("300 objects complete within 30 seconds", () => {
  const t0 = performance.now();
  const audit = runAudit(wave(300, 40, false), wave(300, 40, true), defaultWaveConfig());
  expect(audit.stats.objects_total).toBeGreaterThanOrEqual(300);
  expect(performance.now() - t0).toBeLessThan(30_000);
}, 60_000);

test("one routine of 2,000 statements completes within 30 seconds", () => {
  const t0 = performance.now();
  runAudit(wave(1, 2000, false), wave(1, 2000, true), defaultWaveConfig());
  expect(performance.now() - t0).toBeLessThan(30_000);
}, 60_000);

// --- runAudit is the engine's public boundary: both archives are validated before anything is parsed ---
// (Ruling R28. The reference validates in its HTTP route, app/api/routes.py `_ensure_readable_zip`,
// and its run_audit assumes validated input.)

const PROG_OLD = progFiles("ZVAL", "REPORT zval.\nWRITE 'a'.\n");
const PROG_NEW = progFiles("ZVAL", "REPORT zval.\nWRITE 'b'.\n");
const GOOD_OLD = buildZip(PROG_OLD); // three members: .abapgit.xml and the two program files
const GOOD_NEW = buildZip(PROG_NEW);
const NOT_A_ZIP = new TextEncoder().encode("this is not a zip archive");

/** The error runAudit throws, or null; anything but an EngineInputError fails the test. */
function auditError(oldZip: Uint8Array, newZip: Uint8Array, limits?: Partial<ArchiveLimits>): EngineInputError | null {
  try {
    runAudit(oldZip, newZip, defaultWaveConfig(), limits === undefined ? undefined : { ...DEFAULT_LIMITS, ...limits });
  } catch (e) {
    expect(e).toBeInstanceOf(EngineInputError);
    return e as EngineInputError;
  }
  return null;
}

function expectRefusal(err: EngineInputError | null, code: string, part: "old" | "new"): void {
  expect(err).not.toBeNull();
  expect(err!.code).toBe(code);
  const other = part === "old" ? "new" : "old";
  expect(err!.message_en).toContain(`'${part}'`);
  expect(err!.message_de).toContain(`'${part}'`);
  expect(err!.message_en).not.toContain(`'${other}'`);
  expect(err!.message_de).not.toContain(`'${other}'`);
}

describe("runAudit validates both archives before it parses them", () => {
  test("the two well-formed archives pass", () => {
    expect(auditError(GOOD_OLD, GOOD_NEW)).toBeNull();
  });

  test("an unreadable old archive is invalid_zip naming 'old'", () => {
    expectRefusal(auditError(NOT_A_ZIP, GOOD_NEW), "invalid_zip", "old");
  });

  test("an unreadable new archive is invalid_zip naming 'new'", () => {
    expectRefusal(auditError(GOOD_OLD, NOT_A_ZIP), "invalid_zip", "new");
  });

  test("the old archive is validated first", () => {
    expectRefusal(auditError(NOT_A_ZIP, NOT_A_ZIP), "invalid_zip", "old");
    expectRefusal(auditError(GOOD_OLD, GOOD_NEW, { max_members: 2 }), "too_many_members", "old");
  });

  test("a truncated new archive is invalid_zip naming 'new'", () => {
    expectRefusal(auditError(GOOD_OLD, GOOD_NEW.slice(0, GOOD_NEW.length - 30)), "invalid_zip", "new");
  });

  test("each limit is applied to each archive through runAudit", () => {
    const bigger = buildZip({ ...PROG_NEW, ...progFiles("ZVAL2", "REPORT zval2.\nWRITE 'c'.\n") });
    // upload size: the new archive is larger than the old one
    const zipLimit = Math.max(GOOD_OLD.length, GOOD_NEW.length);
    expect(bigger.length).toBeGreaterThan(zipLimit);
    expect(auditError(GOOD_OLD, GOOD_NEW, { max_zip_bytes: zipLimit })).toBeNull();
    expectRefusal(auditError(GOOD_OLD, bigger, { max_zip_bytes: zipLimit }), "upload_too_large", "new");
    expectRefusal(auditError(bigger, GOOD_NEW, { max_zip_bytes: zipLimit }), "upload_too_large", "old");
    // member count: three members pass a limit of three, five do not
    expect(auditError(GOOD_OLD, GOOD_NEW, { max_members: 3 })).toBeNull();
    expectRefusal(auditError(GOOD_OLD, bigger, { max_members: 3 }), "too_many_members", "new");
    expectRefusal(auditError(bigger, GOOD_NEW, { max_members: 3 }), "too_many_members", "old");
    // declared decompressed size
    const declared = (data: Uint8Array): number => {
      let sum = 0;
      for (const m of readCentralDirectory(data)) sum += m.uncompressed_size;
      return sum;
    };
    const sizeLimit = Math.max(declared(GOOD_OLD), declared(GOOD_NEW));
    expect(declared(bigger)).toBeGreaterThan(sizeLimit);
    expect(auditError(GOOD_OLD, GOOD_NEW, { max_decompressed_bytes: sizeLimit })).toBeNull();
    expectRefusal(auditError(GOOD_OLD, bigger, { max_decompressed_bytes: sizeLimit }), "decompressed_too_large", "new");
    expectRefusal(auditError(bigger, GOOD_NEW, { max_decompressed_bytes: sizeLimit }), "decompressed_too_large", "old");
  });

  test("a member that declares 4 GiB is refused by the default limits before anything is inflated", () => {
    // The central directory's uncompressed size of the last member, patched to 0xFFFFFFF0. parseZip alone
    // would try to read it; runAudit refuses it from the central directory.
    const zip = GOOD_NEW.slice();
    let cd = -1;
    for (let p = zip.length - 22; p >= 0; p--) {
      if (zip[p] === 0x50 && zip[p + 1] === 0x4b && zip[p + 2] === 1 && zip[p + 3] === 2) {
        cd = p;
        break;
      }
    }
    expect(cd).toBeGreaterThan(0);
    new DataView(zip.buffer).setUint32(cd + 24, 0xfffffff0, true);
    expectRefusal(auditError(GOOD_OLD, zip), "decompressed_too_large", "new");
  });
});

// --- runAudit refuses an archive whose XML carries a DOCTYPE (xml_doctype; the user's decision of 2026-11-22) ---

describe("runAudit refuses an archive whose XML carries a DOCTYPE", () => {
  const BOM_BYTES = [0xef, 0xbb, 0xbf];
  const utf8 = new TextEncoder();
  const body = (xmlFile: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(xmlFile.subarray(3));
  /** A fixture XML file (BOM, declaration, document) with `insert` right behind its declaration. */
  const behindDecl = (xmlFile: Uint8Array, insert: string): Uint8Array => {
    const text = body(xmlFile);
    const at = text.indexOf("?>\n") + 3;
    return Uint8Array.from([...BOM_BYTES, ...utf8.encode(text.slice(0, at) + insert + text.slice(at))]);
  };
  const DECL = "<!DOCTYPE x>\n";
  // the new side drops an AUTHORITY-CHECK that appears nowhere else in it: DR-AUTH-001 FAIL
  const OLD = progFiles("ZX", "REPORT zx.\nAUTHORITY-CHECK OBJECT 'Z_OBJ' ID 'ACTVT' FIELD '03'.\nWRITE 'x'.\n");
  const NEW = progFiles("ZX", "REPORT zx.\nWRITE 'x'.\n");
  const metaDoctype = (files: Record<string, Uint8Array>): Record<string, Uint8Array> =>
    ({ ...files, "zx.prog.xml": behindDecl(files["zx.prog.xml"]!, DECL) });

  test("in the old side's metadata XML, in the new side's (formerly FAIL lowered to REVIEW), in both", () => {
    expect(runAudit(buildZip(OLD), buildZip(NEW), defaultWaveConfig()).wave_verdict).toBe("fail");
    expectRefusal(auditError(buildZip(metaDoctype(OLD)), buildZip(NEW)), "xml_doctype", "old");
    expectRefusal(auditError(buildZip(OLD), buildZip(metaDoctype(NEW))), "xml_doctype", "new");
    expectRefusal(auditError(buildZip(metaDoctype(OLD)), buildZip(metaDoctype(NEW))), "xml_doctype", "old");
  });

  test("the old archive is validated completely before the new one, and the earlier checks come first", () => {
    expectRefusal(auditError(buildZip(metaDoctype(OLD)), NOT_A_ZIP), "xml_doctype", "old");
    expectRefusal(auditError(NOT_A_ZIP, buildZip(metaDoctype(NEW))), "invalid_zip", "old");
    expectRefusal(auditError(buildZip(metaDoctype(OLD)), buildZip(NEW), { max_members: 2 }), "too_many_members", "old");
    expectRefusal(auditError(buildZip(OLD), buildZip(metaDoctype(NEW)), { max_members: 2 }), "too_many_members", "old");
  });

  test("in .abapgit.xml that declares another starting folder (formerly PASS with 0 objects)", () => {
    // final review of plan 1, finding I6: the sources under /code/, declared in .abapgit.xml
    const dotAbapgit = (insert: string): Uint8Array =>
      behindDecl(Uint8Array.from([...BOM_BYTES, ...utf8.encode(body(DOT_ABAPGIT).replace("/src/", "/code/"))]), insert);
    const wave = (files: Record<string, Uint8Array>, insert: string): Uint8Array => zipSync(
      { ".abapgit.xml": dotAbapgit(insert), ...Object.fromEntries(Object.entries(files).map(([n, d]) => [`code/${n}`, d])) },
      { level: 6, mtime: new Date(1980, 0, 1, 0, 0, 0) });
    const plain = runAudit(wave(OLD, ""), wave(NEW, ""), defaultWaveConfig());
    expect([plain.wave_verdict, plain.stats.objects_total]).toEqual(["fail", 1]);
    expectRefusal(auditError(wave(OLD, DECL), wave(NEW, DECL)), "xml_doctype", "old");
    expectRefusal(auditError(wave(OLD, ""), wave(NEW, DECL)), "xml_doctype", "new");
  });
});

// --- verdict.rollup: the reference's tests/test_policy_verdict.py (rollup is not a recorded call) ---

function finding(severity: FindingSeverity): Finding {
  return newFinding({ rule_id: "DR-TEST-001", severity, title_en: "t", title_de: "t" });
}

function object(init: { obj_type?: ObjType; obj_name: string; change?: ObjectChange; findings?: Finding[]; reason?: string }): ObjectAudit {
  const findings = init.findings ?? [];
  return newObjectAudit({
    obj_type: init.obj_type ?? "PROG",
    obj_name: init.obj_name,
    change: init.change ?? "changed",
    verdict: objectVerdict(findings),
    findings,
    not_audited_reason_en: init.reason ?? "",
    not_audited_reason_de: init.reason ? "x" : "",
  });
}

describe("rollup", () => {
  test("computes the stats, the wave verdict and the not-audited count", () => {
    const audit = newWaveAudit({
      objects: [
        object({ obj_name: "ZINFO", change: "changed", findings: [finding("info")] }),
        object({ obj_name: "ZREVIEW", change: "new", findings: [finding("review")] }),
        object({ obj_name: "ZFAIL", change: "deleted", findings: [finding("fail"), finding("review")] }),
        object({ obj_name: "ZUNCHANGED", change: "unchanged" }),
        object({ obj_type: "UNKNOWN", obj_name: "Z_WEIRD.TYPE", change: "unchanged", reason: "Object type outside the audit whitelist" }),
      ],
    });
    rollup(audit);
    expect(audit.stats).toStrictEqual(
      newWaveStats({
        objects_total: 5, objects_changed: 1, objects_new: 1, objects_deleted: 1, objects_unchanged: 2,
        objects_not_audited: 1, findings_fail: 1, findings_review: 2, findings_info: 1,
      }),
    );
    expect(audit.wave_verdict).toBe("fail");
  });

  test("an INFO-only object is PASS and its finding is counted", () => {
    const audit = newWaveAudit({ objects: [object({ obj_name: "ZINFO", findings: [finding("info")] })] });
    expect(audit.objects[0]!.verdict).toBe("pass");
    rollup(audit);
    expect(audit.wave_verdict).toBe("pass");
    expect([audit.stats.findings_info, audit.stats.findings_fail, audit.stats.findings_review]).toStrictEqual([1, 0, 0]);
  });

  test("the wave verdict is the highest object verdict, PASS for an empty wave", () => {
    const wv = (...verdicts: ObjectVerdict[]): ObjectVerdict => {
      const audit = newWaveAudit({
        objects: verdicts.map((v, i) => newObjectAudit({ obj_type: "PROG", obj_name: `Z${i}`, change: "changed", verdict: v })),
      });
      rollup(audit);
      return audit.wave_verdict;
    };
    expect(wv()).toBe("pass");
    expect(wv("pass", "pass")).toBe("pass");
    expect(wv("review", "pass")).toBe("review");
    expect(wv("pass", "fail", "review")).toBe("fail");
    expect(wv("fail", "review")).toBe("fail");
    const empty = newWaveAudit({ wave_verdict: "fail" });
    rollup(empty);
    expect(empty.wave_verdict).toBe("pass");
    expect(empty.stats.objects_total).toBe(0);
  });

  test("objects_not_audited ignores an object with an empty English reason", () => {
    const audit = newWaveAudit({ objects: [object({ obj_name: "ZOK" })] });
    audit.objects[0]!.not_audited_reason_de = "only German";
    rollup(audit);
    expect(audit.stats.objects_not_audited).toBe(0);
  });

  test("the counters are added to the stats already there", () => {
    // `s.objects_changed += ...`: rollup adds, it does not reset (only objects_total is assigned).
    const audit = newWaveAudit({ objects: [object({ obj_name: "ZA", findings: [finding("fail")] })] });
    rollup(audit);
    rollup(audit);
    expect(audit.stats).toStrictEqual(newWaveStats({ objects_total: 1, objects_changed: 2, findings_fail: 2 }));
  });
});

// --- auditMatchedObject is the loop body of runAudit, and neither changes its arguments ---

describe("auditMatchedObject and the arguments of runAudit", () => {
  // Every recorded wave with at least one object: auditing each match on its own gives the objects and the
  // dropped findings runAudit reports for it, in the same order (the unknown-file objects follow them).
  const waves = loadCalls("run_audit").filter((c) => (c.result as WaveAudit).objects.length > 0);

  test.each(waves.map((c) => [c.tag, c] as const))("%s", (_tag, call) => {
    const [oldZip, newZip, config] = call.args as [Uint8Array, Uint8Array, WaveConfig];
    const before = canon([oldZip.slice(), newZip.slice(), structuredClone(config)]);
    const audit = runAudit(oldZip, newZip, config);
    expect(canon([oldZip, newZip, config])).toStrictEqual(before);

    const oldSide = parseZip(oldZip);
    const newSide = parseZip(newZip);
    const matches = matchObjects(oldSide, newSide);
    const ctx: WaveContext = { moved_index: buildMovedIndex(newSide), moved_index_old: buildMovedIndex(oldSide) };
    const sidesBefore = canon([oldSide, newSide, ctx]);
    const objects: ObjectAudit[] = [];
    const dropped: DroppedFinding[] = [];
    for (const match of matches) {
      const outcome = auditMatchedObject(match, ctx, config);
      objects.push(outcome.object);
      for (const d of outcome.dropped) dropped.push(d);
    }
    expect(canon([oldSide, newSide, ctx])).toStrictEqual(sidesBefore);
    expect(objects).toStrictEqual(audit.objects.slice(0, matches.length));
    expect(dropped).toStrictEqual(audit.policy_result.dropped);
  });
});
