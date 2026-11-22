import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test, vi } from "vitest";
import * as engine from "../../src/engine/index";
import type { ObjectAudit } from "../../src/engine/models/audit";
import type { ObjType } from "../../src/engine/models/enums";
import { validateWaveConfig, type WaveConfig } from "../../src/engine/models/request";
import { buildZip, clasFiles, progFiles } from "./helpers/fixtureBuilder";
import { canon, loadCalls } from "./helpers/golden";

const u8 = (s: string): Uint8Array => new TextEncoder().encode(s);

const OLD = "REPORT zdemo.\nSELECT * FROM ztab INTO TABLE @DATA(lt) WHERE a = 1 AND b = 2.\nAUTHORITY-CHECK OBJECT 'Z_OBJ' ID 'ACTVT' FIELD '03'.\n";
const NEW = "REPORT zdemo.\nSELECT * FROM ztab INTO TABLE @DATA(lt) WHERE a = 1. \"#EC CI_NOWHERE\n";

test("the public surface is exactly the documented one", () => {
  expect(Object.keys(engine).sort()).toEqual([
    "CATALOG_VERSION", "DEFAULT_LIMITS", "DOC_REFERENCES", "DRIFT_RULES", "ENGINE_VERSION",
    "EngineInputError", "RULES_BY_ID", "checkObjectPair", "defaultWaveConfig",
    "objectFileHashes", "renderMarkdown", "runAudit", "validateArchive",
  ]);
});

test("EngineInputErrorCode is exported and names exactly the codes the engine throws", () => {
  // A Record over the exported type: `npm run typecheck` fails when a code is added to the type or removed
  // from it without this list changing too.
  const codes: Record<engine.EngineInputErrorCode, true> = {
    invalid_zip: true, upload_too_large: true, decompressed_too_large: true, too_many_members: true,
    xml_doctype: true, unsupported_object_type: true, invalid_config: true, invalid_object_name: true,
    invalid_source: true,
  };
  expect(Object.keys(codes)).toHaveLength(9);
  let code: engine.EngineInputErrorCode | null = null;
  try { engine.validateArchive(new Uint8Array(4), "old"); } catch (e) { if (e instanceof engine.EngineInputError) code = e.code; }
  expect(code === null ? null : codes[code]).toBe(true);
});

test("object file hashes change exactly when an object's files change", () => {
  const a = engine.objectFileHashes(buildZip({ ...progFiles("ZDEMO", OLD), ...progFiles("ZOTHER", "REPORT zother.\n") }));
  const b = engine.objectFileHashes(buildZip({ ...progFiles("ZOTHER", "REPORT zother.\n"), ...progFiles("ZDEMO", NEW) }));
  expect([...a.keys()].sort()).toEqual(["PROG:ZDEMO", "PROG:ZOTHER"]);
  expect(a.get("PROG:ZOTHER")).toBe(b.get("PROG:ZOTHER"));
  expect(a.get("PROG:ZDEMO")).not.toBe(b.get("PROG:ZDEMO"));
  expect(a.get("PROG:ZDEMO")).toMatch(/^[0-9a-f]{64}$/);
});

test("a single-object check finds what the full audit finds for the same source", () => {
  const full = engine.runAudit(buildZip(progFiles("ZDEMO", OLD)), buildZip(progFiles("ZDEMO", NEW)), engine.defaultWaveConfig());
  const fromAudit = full.objects.find((o) => o.obj_name === "ZDEMO")!;
  const single = engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW);
  expect(single.object.verdict).toBe(fromAudit.verdict);
  expect(single.object.findings.map((f) => [f.rule_id, f.severity, f.evidence.line_start])).toEqual(
    fromAudit.findings.map((f) => [f.rule_id, f.severity, f.evidence.line_start]));
  expect(single.object.findings.length).toBeGreaterThan(0);
});

test("identical sources pass with no findings", () => {
  const r = engine.checkObjectPair("PROG", "ZDEMO", OLD, OLD);
  expect(r.object.change).toBe("unchanged");
  expect(r.object.verdict).toBe("pass");
  expect(r.object.findings).toEqual([]);
});

test("the result states its scope, and function groups are refused", () => {
  const r = engine.checkObjectPair("CLAS", "ZCL_X", "CLASS zcl_x DEFINITION.\nENDCLASS.\n", "CLASS zcl_x DEFINITION.\nENDCLASS.\n");
  expect(r.scope_note_en).toBe("Single-file check: only the given source was compared. Other files of the object (local includes, metadata) were not audited.");
  expect(r.scope_note_de).toBe("Einzeldatei-Pr\u00fcfung: Nur der \u00fcbergebene Quelltext wurde verglichen. Weitere Dateien des Objekts (lokale Includes, Metadaten) wurden nicht gepr\u00fcft.");
  expect(() => engine.checkObjectPair("FUGR", "ZFG", "", "")).toThrow(engine.EngineInputError);
});

// --- the audit configuration is validated at the public boundary --------------------------------------
//
// The expectations are what `WaveConfig.model_validate_json(...)` of the reference answers for the same
// JSON (scratch differential on 6,300 generated texts, see the Task 16 build record); the lines named
// "pydantic:" were also run one by one against it.

const DEFAULTS = { wave_name: "wave", producer: "unknown", target_release: "pce_2023", policy_profile: "default", language: "en" };

/** An object whose depth is `d` levels of one-element arrays below the value that holds it. */
function nested(depth: number): unknown {
  let v: unknown = [];
  for (let i = 0; i < depth; i++) v = [v];
  return v;
}

describe("validateWaveConfig accepts what pydantic accepts", () => {
  const accepted: [string, unknown, Record<string, unknown>][] = [
    ["an empty object: every field defaults", {}, DEFAULTS],
    ["an empty wave name", { wave_name: "" }, { ...DEFAULTS, wave_name: "" }],
    ["a NUL and an astral character in a string", { wave_name: "\u0000\u{1F600}" }, { ...DEFAULTS, wave_name: "\u0000\u{1F600}" }],
    ["every enum value", { producer: "sap_ccm_agent", target_release: "pre_2022_or_ecc", language: "de" }, { ...DEFAULTS, producer: "sap_ccm_agent", target_release: "pre_2022_or_ecc", language: "de" }],
    ["any policy profile name", { policy_profile: "whatever" }, { ...DEFAULTS, policy_profile: "whatever" }],
    ["an unknown extra field is ignored", { language: "de", extra: [1] }, { ...DEFAULTS, language: "de" }],
    ["field names are matched exactly: Wave_Name is an extra field", { Wave_Name: 5, WAVE_NAME: 1 }, DEFAULTS],
    ["an own __proto__ key is an extra field", JSON.parse('{"__proto__": 1, "producer": "panaya"}') as unknown, { ...DEFAULTS, producer: "panaya" }],
    ["an object without prototype", Object.assign(Object.create(null) as object, { language: "de" }), { ...DEFAULTS, language: "de" }],
    ["an extra field with 199 nested arrays", { x: nested(198) }, DEFAULTS],
    ["200 nested arrays, the innermost empty (the parser's limit counts non-empty ones)", { x: nested(199) }, DEFAULTS],
  ];
  test.each(accepted)("%s", (_name, value, expected) => {
    expect(validateWaveConfig(value)).toEqual(expected);
  });

  test("the result is a new object with the five fields and the argument is not changed", () => {
    const given = Object.freeze({ wave_name: "w", extra: Object.freeze({ a: 1 }) });
    const out = validateWaveConfig(given);
    expect(out).not.toBe(given);
    expect(Object.keys(out)).toEqual(["wave_name", "producer", "target_release", "policy_profile", "language"]);
    expect(given).toEqual({ wave_name: "w", extra: { a: 1 } });
  });

  test("an unchanged default config is the default config", () => {
    expect(validateWaveConfig(engine.defaultWaveConfig())).toEqual(engine.defaultWaveConfig());
  });
});

describe("validateWaveConfig refuses what pydantic refuses, and what JSON cannot say", () => {
  class Cfg { language = "de"; }
  const accessor = Object.defineProperty({}, "language", { get: () => "de", enumerable: true });
  const cyclic: Record<string, unknown> = { a: 1 };
  cyclic["self"] = cyclic;
  const shared = { a: 1 };
  const refused: [string, unknown][] = [
    ["pydantic: [] as the whole config", []],
    ["pydantic: null as the whole config", null],
    ["pydantic: a string as the whole config", "{}"],
    ["pydantic: a number as the whole config", 1],
    ["pydantic: true as the whole config", true],
    ["undefined as the whole config", undefined],
    ["a function", () => ({})],
    ["a Date", new Date(0)],
    ["an instance of a class", new Cfg()],
    ["an object whose prototype is another object", Object.create({ language: "de" }) as object],
    ["a Map", new Map([["language", "de"]])],
    ["pydantic: wave_name null", { wave_name: null }],
    ["pydantic: wave_name a number", { wave_name: 1 }],
    ["pydantic: wave_name with a lone surrogate (the text \"\\ud800\")", { wave_name: "a\ud800" }],
    ["pydantic: wave_name with a lone low surrogate", { wave_name: "\ude00" }],
    ["pydantic: policy_profile true", { policy_profile: true }],
    ["pydantic: producer in upper case", { producer: "SAP_CCM_AGENT" }],
    ["pydantic: producer with a leading blank", { producer: " sap_ccm_agent" }],
    ["pydantic: producer null", { producer: null }],
    ["pydantic: producer true", { producer: true }],
    ["pydantic: language in upper case", { language: "DE" }],
    ["pydantic: language an array", { language: ["de"] }],
    ["pydantic: language an object", { language: { a: 1 } }],
    ["pydantic: language 0", { language: 0 }],
    ["pydantic: target_release 5", { target_release: 5 }],
    ["pydantic: target_release not in the enum", { target_release: "pce_2024" }],
    ["a member name of the enum instead of its value", { producer: "SAP_CCM_AGENT", language: "EN" }],
    ["a prototype property name as an enum value", { language: "constructor" }],
    ["an undefined field", { wave_name: undefined }],
    ["a NaN in a known field", { wave_name: Number.NaN }],
    ["a bigint in a known field", { wave_name: 1n }],
    ["a symbol in an extra field", { x: Symbol("s") }],
    ["a function in an extra field", { x: () => 1 }],
    ["undefined in an extra field", { x: undefined }],
    ["an infinity in an extra field", { x: Number.POSITIVE_INFINITY }],
    ["a Date in an extra field", { x: new Date(0) }],
    ["a class instance in a nested array", { x: [new Cfg()] }],
    ["an accessor property", accessor],
    ["a cycle", cyclic],
    ["one object reachable twice", { x: shared, y: shared }],
    ["pydantic: a lone surrogate in an ignored field's value", { foo: "\ud800" }],
    ["pydantic: a lone surrogate in an ignored field's name", { "\ud800x": 1 }],
    ["pydantic: a lone surrogate deep in an extra field", { x: [{ y: ["\ude00"] }] }],
    ["pydantic: a non-empty array at nesting level 201", { x: nested(200) }],
    ["a hole in an array", { x: [, 1] }],
    ["a property on an array that is no index", { x: Object.assign([1], { extra: 1 }) }],
    ["a Proxy that throws", new Proxy({}, { getPrototypeOf: () => { throw new Error("trap"); } })],
  ];
  test.each(refused)("%s", (_name, value) => {
    let thrown: unknown;
    try {
      validateWaveConfig(value);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(engine.EngineInputError);
    const err = thrown as engine.EngineInputError;
    expect(err.code).toBe("invalid_config");
    expect(err.message_en).toBe("The audit configuration is not a valid WaveConfig.");
    expect(err.message_de).toBe("Die Pr\u00fcfkonfiguration ist keine g\u00fcltige WaveConfig.");
  });

  test("a config 100,000 levels deep is refused without a stack overflow", () => {
    let v: unknown = [1];
    for (let i = 0; i < 100_000; i++) v = [v];
    expect(() => validateWaveConfig({ x: v })).toThrow(engine.EngineInputError);
  });
});

describe("the public functions validate the config before they look at anything else", () => {
  const good = buildZip(progFiles("ZDEMO", OLD));

  test("runAudit refuses a bad config before it reads the archives, even unreadable ones", () => {
    const junk = Uint8Array.of(1, 2, 3);
    for (const bad of [null, undefined, [], { language: "DE" }, "{}", { producer: null }]) {
      let code = "";
      try {
        engine.runAudit(junk, junk, bad as unknown as WaveConfig);
      } catch (e) {
        code = (e as engine.EngineInputError).code;
      }
      expect(code).toBe("invalid_config");
    }
    // the same junk with a valid config is an invalid archive, so the order above is the ordering rule
    expect(() => engine.runAudit(junk, junk, engine.defaultWaveConfig())).toThrow(
      expect.objectContaining({ code: "invalid_zip" }) as Error);
  });

  test("runAudit completes a partial config with the defaults and does not change it", () => {
    const given = Object.freeze({ wave_name: "mine", language: "de" }) as unknown as WaveConfig;
    const audit = engine.runAudit(good, good, given);
    expect(audit.wave_name).toBe("mine");
    expect(audit.producer_declared).toBe("unknown");
    expect(audit.policy_result.profile_name).toBe("default");
    expect(given).toEqual({ wave_name: "mine", language: "de" });
  });

  test("checkObjectPair takes no config, the defaults, a partial one, and refuses a bad one", () => {
    const base = engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW);
    expect(engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW, engine.defaultWaveConfig())).toEqual(base);
    expect(engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW, {} as WaveConfig)).toEqual(base);
    for (const bad of [null, [], { language: "xx" }, "default"]) {
      expect(() => engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW, bad as unknown as WaveConfig)).toThrow(
        expect.objectContaining({ code: "invalid_config" }) as Error);
    }
  });
});

// --- checkObjectPair is runAudit on a one-file wave ------------------------------------------------------

/** The ObjectAudit runAudit returns when both archives hold exactly this one source file (raw bytes given). */
function viaArchives(fileName: string, oldBytes: Uint8Array, newBytes: Uint8Array, config?: WaveConfig): ObjectAudit {
  const audit = engine.runAudit(buildZip({ [fileName]: oldBytes }), buildZip({ [fileName]: newBytes }), config ?? engine.defaultWaveConfig());
  expect(audit.objects).toHaveLength(1);
  return audit.objects[0]!;
}

const CLAS_OLD =
  "CLASS zcl_x DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    METHODS run.\n    METHODS other.\nENDCLASS.\n" +
  "CLASS zcl_x IMPLEMENTATION.\n  METHOD run.\n    AUTHORITY-CHECK OBJECT 'Z_OBJ' ID 'ACTVT' FIELD '03'.\n" +
  "    SELECT * FROM ztab INTO TABLE @DATA(lt) WHERE a = 1 AND b = 2.\n    COMMIT WORK.\n  ENDMETHOD.\n" +
  "  METHOD other.\n    WRITE 'x'.\n  ENDMETHOD.\nENDCLASS.\n";
const CLAS_NEW =
  "CLASS zcl_x DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    METHODS run.\n    METHODS other.\nENDCLASS.\n" +
  "CLASS zcl_x IMPLEMENTATION.\n  METHOD run.\n    SELECT * FROM ztab INTO TABLE @DATA(lt) WHERE a = 1. \"#EC CI_NOWHERE\n" +
  "  ENDMETHOD.\n  METHOD other.\n    WRITE 'x'.\n    AUTHORITY-CHECK OBJECT 'Z_OBJ' ID 'ACTVT' FIELD '03'.\n    COMMIT WORK.\n  ENDMETHOD.\nENDCLASS.\n";
const INTF_OLD = "INTERFACE zif_x PUBLIC.\n  METHODS run IMPORTING a TYPE i.\n  METHODS stop.\nENDINTERFACE.\n";
const INTF_NEW = "INTERFACE zif_x PUBLIC.\n  METHODS run IMPORTING a TYPE i b TYPE i.\nENDINTERFACE.\n";

type Row = [label: string, type: ObjType, name: string, fileName: string, oldSource: string, newSource: string];
const ROWS: Row[] = [
  ["unchanged", "PROG", "ZDEMO", "zdemo.prog.abap", OLD, OLD],
  ["changed, findings of several rules", "PROG", "ZDEMO", "zdemo.prog.abap", OLD, NEW],
  ["the same change reversed", "PROG", "ZDEMO", "zdemo.prog.abap", NEW, OLD],
  ["a class: removed checks and a moved statement", "CLAS", "ZCL_X", "zcl_x.clas.abap", CLAS_OLD, CLAS_NEW],
  ["an interface: a method removed", "INTF", "ZIF_X", "zif_x.intf.abap", INTF_OLD, INTF_NEW],
  ["a byte order mark on the new side", "PROG", "ZDEMO", "zdemo.prog.abap", OLD, "\uFEFF" + NEW],
  ["a byte order mark on both sides", "PROG", "ZDEMO", "zdemo.prog.abap", "\uFEFF" + OLD, "\uFEFF" + NEW],
  ["CRLF on the new side", "PROG", "ZDEMO", "zdemo.prog.abap", OLD, NEW.replaceAll("\n", "\r\n")],
  ["CRLF on both sides", "PROG", "ZDEMO", "zdemo.prog.abap", OLD.replaceAll("\n", "\r\n"), NEW.replaceAll("\n", "\r\n")],
  ["no final newline on the new side", "PROG", "ZDEMO", "zdemo.prog.abap", OLD, NEW.trimEnd()],
  ["BOM, CRLF and no final newline together", "CLAS", "ZCL_X", "zcl_x.clas.abap", CLAS_OLD, "\uFEFF" + CLAS_NEW.replaceAll("\n", "\r\n").trimEnd()],
  ["an empty old source", "PROG", "ZDEMO", "zdemo.prog.abap", "", NEW],
  ["an empty new source", "PROG", "ZDEMO", "zdemo.prog.abap", OLD, ""],
  ["both sources empty", "PROG", "ZDEMO", "zdemo.prog.abap", "", ""],
  ["a source of one newline against an empty one", "PROG", "ZDEMO", "zdemo.prog.abap", "\n", ""],
  ["a lone surrogate, written as U+FFFD", "PROG", "ZDEMO", "zdemo.prog.abap", OLD + "* a\ud800b\n", NEW + "* a\ud800b\n"],
  ["non-ASCII name and content", "PROG", "Z\u00c4B", "z\u00e4b.prog.abap", "REPORT z\u00e4b.\n* gr\u00fc\u00dfe \u{1F600}\n" + OLD, "REPORT z\u00e4b.\n* gr\u00fc\u00dfe \u{1F600}\n" + NEW],
  ["a namespace name", "CLAS", "/NS/ZCL_X", "#ns#zcl_x.clas.abap", CLAS_OLD, CLAS_NEW],
  ["a name with a dot", "PROG", "Z.X", "z%2ex.prog.abap", OLD, NEW],
  ["a lower-case name is read back upper-case", "PROG", "zdemo", "zdemo.prog.abap", OLD, NEW],
];

describe("checkObjectPair equals runAudit on a wave of one source file", () => {
  test.each(ROWS)("%s", (_label, type, name, fileName, oldSource, newSource) => {
    const single = engine.checkObjectPair(type, name, oldSource, newSource);
    const full = viaArchives(fileName, u8(oldSource), u8(newSource));
    expect(single.object).toEqual(full);
    expect(canon(single.object)).toStrictEqual(canon(full));
  });

  test("the table exercises findings, every change kind it can reach and every verdict", () => {
    const results = ROWS.map(([, t, n, , o, nw]) => engine.checkObjectPair(t, n, o, nw).object);
    expect(new Set(results.map((r) => r.change))).toEqual(new Set(["changed", "unchanged"]));
    expect(new Set(results.map((r) => r.verdict))).toEqual(new Set(["pass", "review", "fail"]));
    expect(new Set(results.flatMap((r) => r.findings.map((f) => f.rule_id))).size).toBeGreaterThanOrEqual(4);
    expect(results.some((r) => r.format_drift.length > 0 || r.not_audited_reason_en !== "")).toBe(false);
  });

  test("a lone surrogate is the replacement character: the archive bytes are EF BF BD", () => {
    const withSurrogate = engine.checkObjectPair("PROG", "ZDEMO", OLD + "* a\ud800b\n", NEW + "* a\ud800b\n").object;
    const explicit = (tail: string): Uint8Array => u8(tail + "* a\ufffdb\n");
    expect(withSurrogate).toEqual(viaArchives("zdemo.prog.abap", explicit(OLD), explicit(NEW)));
  });

  test("a leading U+FEFF is a byte order mark: the same result as the file with the three bytes", () => {
    const bom = Uint8Array.of(0xef, 0xbb, 0xbf);
    const withBom = (src: string): Uint8Array => Uint8Array.from([...bom, ...u8(src)]);
    expect(engine.checkObjectPair("PROG", "ZDEMO", "\uFEFF" + OLD, "\uFEFF" + NEW).object).toEqual(
      viaArchives("zdemo.prog.abap", withBom(OLD), withBom(NEW)));
    // and it is a flag, not text: the audit sees a BOM deviation only when the sides differ in it
    const same = engine.checkObjectPair("PROG", "ZDEMO", "\uFEFF" + OLD, "\uFEFF" + OLD).object;
    expect(same.change).toBe("unchanged");
    const differ = engine.checkObjectPair("PROG", "ZDEMO", OLD, "\uFEFF" + OLD).object;
    expect(differ.change).toBe("changed");
  });

  test("the change kind: an empty source is a present file, so never new or deleted", () => {
    const kind = (o: string, n: string): string => engine.checkObjectPair("PROG", "ZDEMO", o, n).object.change;
    expect(kind("", "")).toBe("unchanged");
    expect(kind("", NEW)).toBe("changed");
    expect(kind(OLD, "")).toBe("changed");
    expect(kind(OLD, OLD)).toBe("unchanged");
    expect(kind(OLD, OLD + "\n")).toBe("changed");
    expect(kind("a\r\nb", "a\nb")).toBe("changed");
  });

  test("the object carries the canonical name and the one file name on each side", () => {
    const r = engine.checkObjectPair("CLAS", "/ns/zcl_x", CLAS_OLD, CLAS_NEW).object;
    expect([r.obj_type, r.obj_name, r.files_old, r.files_new]).toEqual(["CLAS", "/NS/ZCL_X", ["#ns#zcl_x.clas.abap"], ["#ns#zcl_x.clas.abap"]]);
  });

  test("a policy profile that drops findings gives the same kept findings as runAudit", () => {
    const config = { ...engine.defaultWaveConfig(), policy_profile: "default" };
    expect(engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW, config).object).toEqual(
      viaArchives("zdemo.prog.abap", u8(OLD), u8(NEW), config));
  });

  test("it changes nothing it is given, and two calls give equal results that share nothing", () => {
    const config = Object.freeze({ ...engine.defaultWaveConfig() });
    const a = engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW, config);
    const b = engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW, config);
    expect(a).toEqual(b);
    expect(a.object).not.toBe(b.object);
    expect(a.object.findings[0]).not.toBe(b.object.findings[0]);
    a.object.findings.length = 0; // a caller may do what it likes with its result
    expect(engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW, config)).toEqual(b);
    expect(config).toEqual(engine.defaultWaveConfig());
  });
});

describe("checkObjectPair refuses what it cannot check", () => {
  const code = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      return e instanceof engine.EngineInputError ? e.code : `OTHER ${String(e)}`;
    }
    return "none";
  };

  test("object types other than PROG, CLAS and INTF", () => {
    for (const t of ["FUGR", "UNKNOWN", "prog", "DEVC", "", "constructor", "__proto__", "toString", null, undefined, 5, ["PROG"]]) {
      expect(code(() => engine.checkObjectPair(t as unknown as ObjType, "ZX", "", ""))).toBe("unsupported_object_type");
    }
    const err = (() => { try { engine.checkObjectPair("FUGR", "ZFG", "", ""); } catch (e) { return e as engine.EngineInputError; } throw new Error("no throw"); })();
    expect(err.message_en).toBe("Single-object checks support PROG, CLAS and INTF sources only.");
    expect(err.message_de).toBe("Einzelobjekt-Pr\u00fcfungen unterst\u00fctzen nur PROG-, CLAS- und INTF-Quelltexte.");
  });

  test("a name that cannot be written as an abapGit file name and read back as itself", () => {
    // read back as another name: the AFF form "(ns)name" is "/NS/NAME" to the reader
    expect(code(() => engine.checkObjectPair("PROG", "(NS)ZX", "", ""))).toBe("invalid_object_name");
    // zipfile cuts a member name at a NUL
    expect(code(() => engine.checkObjectPair("PROG", "Z\u0000X", "", ""))).toBe("invalid_object_name");
    // not a well-formed string, not a string
    expect(code(() => engine.checkObjectPair("PROG", "Z\ud800", "", ""))).toBe("invalid_object_name");
    expect(code(() => engine.checkObjectPair("PROG", 5 as unknown as string, "", ""))).toBe("invalid_object_name");
    expect(code(() => engine.checkObjectPair("PROG", null as unknown as string, "", ""))).toBe("invalid_object_name");
    // what does work: every character abapGit escapes, a namespace, an empty name
    for (const name of ["Z%X", "Z#X", "Z.X", "Z<=>?X", "/NS/Z", "", "Z X", "Z(X)", "(NS", "NS)Z"]) {
      expect(code(() => engine.checkObjectPair("PROG", name, OLD, NEW))).toBe("none");
    }
  });

  test("a source that is not a string", () => {
    for (const s of [null, undefined, 5, u8("x"), ["x"]]) {
      expect(code(() => engine.checkObjectPair("PROG", "ZX", s as unknown as string, ""))).toBe("invalid_source");
      expect(code(() => engine.checkObjectPair("PROG", "ZX", "", s as unknown as string))).toBe("invalid_source");
    }
  });

  test("a name the reader maps back to itself, for every character abapGit escapes", () => {
    for (const name of ["Z%41X", "Z#X", "Z.X.Y", "Z<=>?X", "/NS/ZCL_X", "Z%2eX"]) {
      const r = engine.checkObjectPair("PROG", name, OLD, NEW).object;
      expect(r.obj_name).toBe(name.toUpperCase());
      expect(r.files_old).toHaveLength(1);
    }
  });
});

describe("the detector registry does not depend on runAudit", () => {
  test("checkObjectPair in a fresh module graph finds findings without runAudit having run", async () => {
    vi.resetModules();
    const registry = await vi.importActual<typeof import("../../src/engine/engines/detectors/registry")>("../../src/engine/engines/detectors/registry");
    expect(registry.DETECTOR_REGISTRY.size).toBe(0);
    const mod = await vi.importActual<typeof import("../../src/engine/engines/checkObjectPair")>("../../src/engine/engines/checkObjectPair");
    const r = mod.checkObjectPair("PROG", "ZDEMO", OLD, NEW);
    expect(registry.DETECTOR_REGISTRY.size).toBe(12);
    expect(r.object.findings.length).toBeGreaterThan(0);
    expect(r.object).toEqual(engine.checkObjectPair("PROG", "ZDEMO", OLD, NEW).object);
  });
});

// --- the public surface works as one import, and nothing inside the engine imports it --------------------

describe("the public entry point", () => {
  test("a fresh import of the index gives a working engine on the corpus's demo wave", async () => {
    vi.resetModules();
    const fresh = await vi.importActual<typeof engine>("../../src/engine/index");
    const demo = loadCalls("run_audit").find((c) => c.tag === "extra:wave:demo")!;
    const [oldZip, newZip, config] = demo.args as [Uint8Array, Uint8Array, WaveConfig];
    const audit = fresh.runAudit(oldZip, newZip, config);
    const recorded = demo.result as typeof audit;
    expect(audit.footer.app_version).toBe(fresh.ENGINE_VERSION);
    audit.footer.app_version = recorded.footer.app_version;
    expect(canon(audit)).toStrictEqual(canon(recorded));
    const first = audit.objects.find((o) => o.change === "changed")!;
    const markdown = fresh.renderMarkdown(audit, "en");
    expect(markdown).toContain(first.obj_name);
    const check = fresh.checkObjectPair("PROG", "ZDEMO", OLD, NEW);
    expect(check.object.findings.length).toBeGreaterThan(0);
    expect(fresh.objectFileHashes(oldZip).size).toBeGreaterThan(0);
    expect(fresh.validateArchive(oldZip, "old")).toBeUndefined();
    expect(fresh.RULES_BY_ID.size).toBe(fresh.DRIFT_RULES.length);
    expect(fresh.DOC_REFERENCES.size).toBeGreaterThan(0);
    expect(fresh.CATALOG_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
    expect(fresh.DEFAULT_LIMITS.max_members).toBe(5000);
  });

  test("no file under src/engine imports the index (no cycle)", () => {
    const root = resolve(__dirname, "../../src/engine");
    const indexFile = join(root, "index.ts");
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name));
        else if (e.name.endsWith(".ts")) files.push(join(dir, e.name));
      }
    };
    walk(root);
    const offenders: string[] = [];
    for (const file of files) {
      for (const m of readFileSync(file, "utf8").matchAll(/from\s+"(\.[^"]*)"/g)) {
        const target = resolve(join(file, ".."), m[1]!);
        if (target === indexFile.slice(0, -3) || target === indexFile) offenders.push(file);
      }
    }
    expect(files.length).toBeGreaterThan(30);
    expect(offenders).toEqual([]);
  });
});

// --- objectFileHashes ----------------------------------------------------------------------------------
//
// The expected values were computed outside the port: the archives built below were written to disk and a
// Python script (zipfile + hashlib.sha256) read them back, took every member under src/ whose file name
// is `<name>.<type>.<...>` with a known type, and hashed, per (type, upper-cased name), the member names in
// Python's string order (code point order), each as: the name as UTF-8, one zero byte, the member's length
// in bytes as decimal ASCII digits, one zero byte, the member's bytes (no trailing zero byte). The first
// layout of this task (name, zero byte, bytes, zero byte, without the length) gave the same value for two
// different file sets, see the collision tests below; the script printed both layouts for those archives.

const CLS = "CLASS zcl_x DEFINITION PUBLIC.\nENDCLASS.\nCLASS zcl_x IMPLEMENTATION.\nENDCLASS.\n";

describe("objectFileHashes", () => {
  const a1 = (): Uint8Array => buildZip({ ...progFiles("ZDEMO", OLD), ...progFiles("ZOTHER", "REPORT zother.\n") });
  const a2Files = (): Record<string, Uint8Array> => ({
    ...clasFiles("ZCL_X", CLS),
    "zcl_x.clas.locals_imp.abap": u8("CLASS lcl DEFINITION.\nENDCLASS.\n"),
    "zcl_x.clas.testclasses.abap": u8("CLASS ltc DEFINITION FOR TESTING.\nENDCLASS.\n"),
  });
  const a3Files = (): Record<string, Uint8Array> => ({
    "zx.prog.abap": u8("REPORT zx.\n"),
    "zx.prog.\u{1F600}.abap": u8("* one\n"),
    "zx.prog.\uff5e.abap": u8("* two\n"),
    "z\u00e4b.prog.abap": u8("REPORT z\u00e4b.\n"),
    "package.devc.xml": u8("<x/>"),
  });

  test("the layout, against values computed with Python's hashlib", () => {
    expect(Object.fromEntries(engine.objectFileHashes(a1()))).toEqual({
      "PROG:ZDEMO": "4108976f4635fdfab53c84a021633f7ff34aca56cb8db140715f4aebd28ff1f8",
      "PROG:ZOTHER": "a8d2b6cbad87cd3c34e477db2a0fc325a8314b8af98383c327388bd8f19a250b",
    });
    expect(Object.fromEntries(engine.objectFileHashes(buildZip(a2Files())))).toEqual({
      "CLAS:ZCL_X": "27084407ec9a15bbfde6d9db500e35f87e6c93d5a85a30d3d057c782ebf61a9b",
    });
  });

  test("file names in code point order, not UTF-16 order, and a non-ASCII name; unknown files get no entry", () => {
    // U+1F600 (UTF-16 D83D DE00) sorts before U+FF5E in UTF-16 order and after it in code point order
    expect(Object.fromEntries(engine.objectFileHashes(buildZip(a3Files())))).toEqual({
      "PROG:ZX": "8850e60e82d4f5a8d456c6d8f8a408caa63346fc27b5b838bdc250ebc17e27d8",
      "PROG:Z\u00c4B": "e0736bd56795eab8bda4df599e7831bf4ec923dad0274d8b472438d4da9e8cb1",
    });
  });

  test("the order of the archive's members does not matter", () => {
    const files = a2Files();
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    expect([...Object.keys(reversed)]).not.toEqual([...Object.keys(files)]);
    expect(engine.objectFileHashes(buildZip(reversed))).toEqual(engine.objectFileHashes(buildZip(files)));
  });

  test("an archive without an auditable object gives an empty Map", () => {
    expect(engine.objectFileHashes(buildZip({ "package.devc.xml": u8("<x/>") })).size).toBe(0);
    expect(engine.objectFileHashes(buildZip({})).size).toBe(0);
  });

  test("an unchanged object has the same hash in archives whose other members differ", () => {
    const other = buildZip({ ...progFiles("ZOTHER", "REPORT zother.\n"), ...progFiles("ZDEMO", OLD), "zextra.unknown.abap": u8("x\n") });
    const h1 = engine.objectFileHashes(a1());
    const h2 = engine.objectFileHashes(other);
    expect(h2.get("PROG:ZDEMO")).toBe(h1.get("PROG:ZDEMO"));
    expect([...h2.keys()].sort()).toEqual(["PROG:ZDEMO", "PROG:ZOTHER"]); // the unknown file is no object
    expect(Object.fromEntries(h2)).toEqual({
      "PROG:ZDEMO": "4108976f4635fdfab53c84a021633f7ff34aca56cb8db140715f4aebd28ff1f8",
      "PROG:ZOTHER": "a8d2b6cbad87cd3c34e477db2a0fc325a8314b8af98383c327388bd8f19a250b",
    });
  });

  test("a file added to, removed from or changed in an object changes its hash and no other", () => {
    const base = engine.objectFileHashes(buildZip(a2Files()));
    const withoutLocals = a2Files();
    delete withoutLocals["zcl_x.clas.locals_imp.abap"];
    const changed = { ...a2Files(), "zcl_x.clas.testclasses.abap": u8("CLASS ltc DEFINITION FOR TESTING.\nENDCLASS.\n\n") };
    for (const files of [withoutLocals, changed]) {
      expect(engine.objectFileHashes(buildZip(files)).get("CLAS:ZCL_X")).not.toBe(base.get("CLAS:ZCL_X"));
    }
  });

  test("a file set cannot imitate another: contents that look like the next file do not collide", () => {
    // The first layout (name, 0, bytes, 0) hashed both pairs of archives below to one value each
    // (Python: 1bf6f064...65d4 and ef68e82c...c2f43e); with the byte count in front of the bytes they differ.
    const nul = "\u0000";
    // the reviewer's pair: two files "A" and "X", against one file whose content imitates the second
    const two = engine.objectFileHashes(buildZip({ "zx.prog.abap": u8("A"), "zx.prog.xml": u8("X") }));
    const one = engine.objectFileHashes(buildZip({ "zx.prog.abap": u8("A" + nul + "zx.prog.xml" + nul + "X") }));
    expect(two.get("PROG:ZX")).toBe("65054fdf1d40cc23df4ddfd7dc09f3c1b012e640eeae1fa2c7aa49d284541cf0");
    expect(one.get("PROG:ZX")).toBe("71597863137064a810cf407fdfc0f06aaec89c70cd9984a23a7182282a483453");
    expect(two.get("PROG:ZX")).not.toBe(one.get("PROG:ZX"));
    // an empty file next to a file whose name sorts after it, against one file imitating the pair
    const empty = engine.objectFileHashes(buildZip({ "zx.prog.abap": u8(""), "zx.prog.xml": u8("X") }));
    const imitation = engine.objectFileHashes(buildZip({ "zx.prog.abap": u8(nul + "zx.prog.xml" + nul + "X") }));
    expect(empty.get("PROG:ZX")).toBe("72183f58bf2d292434b58daead7a5487b2326885fb463f7a4c34306b5b606c14");
    expect(imitation.get("PROG:ZX")).toBe("8f8ae18789d4834a8002e0b50f138ae4a62cc085fa47c02f7c78743c4457b7aa");
    expect(empty.get("PROG:ZX")).not.toBe(imitation.get("PROG:ZX"));
  });

  test("what changes the value and what does not: bytes, a file added or removed, a lower-cased base name; not the order, the folder, the case or other objects", () => {
    const base = { ...progFiles("ZDEMO", OLD) };
    const h = (files: Record<string, Uint8Array>, opts?: { wrapper?: string }): string | undefined =>
      engine.objectFileHashes(buildZip(files, opts)).get("PROG:ZDEMO");
    const reference = h(base);
    // changes
    expect(h({ ...base, "zdemo.prog.abap": u8(OLD + "\n") })).not.toBe(reference);
    expect(h({ ...base, "zdemo.prog.i18n.de.abap": u8("x") })).not.toBe(reference); // a file added
    const withoutXml = { ...base };
    delete withoutXml["zdemo.prog.xml"];
    expect(h(withoutXml)).not.toBe(reference); // a file removed
    const renamed = { ...base };
    renamed["zdemo.prog.other.xml"] = renamed["zdemo.prog.xml"]!;
    delete renamed["zdemo.prog.xml"];
    expect(h(renamed)).not.toBe(reference); // a file under another lower-cased base name
    // no change
    expect(h(Object.fromEntries(Object.entries(base).reverse()))).toBe(reference); // member order
    expect(h(base, { wrapper: "project" })).toBe(reference); // the archive's wrapper folder
    expect(h({ "SUB/zdemo.prog.abap": base["zdemo.prog.abap"]!, "sub/zdemo.prog.xml": base["zdemo.prog.xml"]! })).toBe(reference); // a sub-folder of the starting folder
    expect(h({ "ZDEMO.PROG.ABAP": base["zdemo.prog.abap"]!, "ZDEMO.PROG.XML": base["zdemo.prog.xml"]! })).toBe(reference); // the case of the names
    expect(h({ ...base, ...progFiles("ZOTHER", "REPORT zother.\n") })).toBe(reference); // another object
  });

  test("a file name with a zero byte is refused, not hashed (the archive reader cannot produce one)", async () => {
    vi.resetModules();
    const real = await vi.importActual<typeof import("../../src/engine/parsers/zipReader")>("../../src/engine/parsers/zipReader");
    vi.doMock("../../src/engine/parsers/zipReader", () => ({
      ...real,
      parseZip: () => {
        const side = real.parseZip(buildZip(progFiles("ZDEMO", OLD)));
        const fam = [...side.families.values()][0]!;
        fam.files.set("zdemo\u0000x.prog.abap", fam.files.get("zdemo.prog.abap")!);
        return side;
      },
    }));
    try {
      const mod = await vi.importActual<typeof import("../../src/engine/engines/checkObjectPair")>("../../src/engine/engines/checkObjectPair");
      expect(() => mod.objectFileHashes(Uint8Array.of(0))).toThrow(expect.objectContaining({ code: "invalid_zip" }) as Error);
    } finally {
      vi.doUnmock("../../src/engine/parsers/zipReader");
      vi.resetModules();
    }
  });

  test("it reads the archive with parseZip: an unreadable one is an invalid_zip error", () => {
    expect(() => engine.objectFileHashes(Uint8Array.of(1, 2, 3))).toThrow(expect.objectContaining({ code: "invalid_zip" }) as Error);
  });
});
