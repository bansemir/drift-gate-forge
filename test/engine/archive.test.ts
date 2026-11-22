import { createHash } from "node:crypto";
import { deflateSync, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import type { FormatDriftNote } from "../../src/engine/models/audit";
import type { ObjType } from "../../src/engine/models/enums";
import type { ObjectFamily } from "../../src/engine/models/parsed";
import {
  crc32, DEFAULT_LIMITS, readCentralDirectory, readMember, validateArchive,
} from "../../src/engine/parsers/archiveGuard";
import { guardFamilies } from "../../src/engine/parsers/serializerGuard";
import { parseXml } from "../../src/engine/parsers/xml";
import { decodeUtf8, parseZip } from "../../src/engine/parsers/zipReader";
import { EngineInputError, XmlParseError } from "../../src/engine/util/errors";
import { buildZip, DOT_ABAPGIT, progFiles } from "./helpers/fixtureBuilder";
import { replay } from "./helpers/golden";

// parse_zip raises more than BadZipFile (zlib.error is named "error"); every one is invalid_zip.
const ZIP_ERRORS = Object.fromEntries(
  ["RuntimeError", "error", "NotImplementedError", "ValueError", "UnicodeDecodeError", "EOFError"]
    .map((name) => [name, EngineInputError]),
);
describe("parse_zip", () => replay("parse_zip", parseZip, ZIP_ERRORS));
describe("guard_families", () => replay("guard_families", guardFamilies));

const code = (fn: () => void): string => {
  try { fn(); } catch (e) { if (e instanceof EngineInputError) return e.code; throw e; }
  return "no error";
};
const good = buildZip(progFiles("ZDEMO", "REPORT zdemo.\nWRITE 'x'.\n"));

test("a readable archive passes", () => {
  expect(code(() => validateArchive(good, "old"))).toBe("no error");
});

const indexOfBytes = (hay: Uint8Array, needle: number[]): number =>
  hay.findIndex((_, i) => needle.every((b, k) => hay[i + k] === b));

test("unreadable input is invalid_zip", () => {
  expect(code(() => validateArchive(new TextEncoder().encode("hello"), "old"))).toBe("invalid_zip");
  expect(code(() => validateArchive(good.slice(0, good.length - 30), "new"))).toBe("invalid_zip");
});

test("a member whose content no longer matches its CRC is invalid_zip", () => {
  const stored = zipSync({ "src/zx.prog.abap": new TextEncoder().encode("REPORT zx. \"MARKER_MARKER\n") }, { level: 0 });
  const at = indexOfBytes(stored, [...new TextEncoder().encode("MARKER_MARKER")]);
  expect(at).toBeGreaterThan(0);
  stored[at] = stored[at]! ^ 0xff;
  expect(code(() => validateArchive(stored, "old"))).toBe("invalid_zip");
});

test("an encrypted member is invalid_zip", () => {
  const enc = good.slice();
  const at = indexOfBytes(enc, [0x50, 0x4b, 0x01, 0x02]);   // first central-directory header
  enc[at + 8] = enc[at + 8]! | 0x01;                         // general-purpose flag bit 0
  expect(code(() => validateArchive(enc, "old"))).toBe("invalid_zip");
});

test("limits are enforced from the central directory before anything is inflated", () => {
  expect(code(() => validateArchive(good, "old", { ...DEFAULT_LIMITS, max_zip_bytes: 10 }))).toBe("upload_too_large");
  expect(code(() => validateArchive(good, "old", { ...DEFAULT_LIMITS, max_decompressed_bytes: 5 }))).toBe("decompressed_too_large");
  expect(code(() => validateArchive(good, "old", { ...DEFAULT_LIMITS, max_members: 1 }))).toBe("too_many_members");
  const bomb = zipSync({ "src/big.prog.abap": new Uint8Array(4 * 1024 * 1024) }, { level: 9 });
  expect(bomb.length).toBeLessThan(64 * 1024);
  expect(code(() => validateArchive(bomb, "new", { ...DEFAULT_LIMITS, max_decompressed_bytes: 1024 * 1024 }))).toBe("decompressed_too_large");
});

test("error texts are bilingual and name the part", () => {
  let err: EngineInputError | null = null;
  try { validateArchive(new Uint8Array(4), "new"); } catch (e) { err = e as EngineInputError; }
  expect(err).toBeInstanceOf(EngineInputError);
  expect(err!.message_en).toBe("The 'new' upload is not a readable ZIP archive (corrupt, truncated, or password-protected).");
  expect(err!.message_de).toBe("Der Upload 'new' ist kein lesbares ZIP-Archiv (besch\u00e4digt, unvollst\u00e4ndig oder passwortgesch\u00fctzt).");
});

test("member names without the UTF-8 flag are read as CP437, like Python's zipfile", () => {
  const z = zipSync({ "src/a.prog.abap": new Uint8Array(1) });
  const at = indexOfBytes(z, [0x50, 0x4b, 0x01, 0x02]);
  z[at + 46] = 0x81;                       // first name byte in the central directory
  expect(readCentralDirectory(z)[0]!.name.startsWith("\u00fc")).toBe(true);
});

// --- Hand-written tests beyond the corpus --------------------------------------------------------
// Expected values marked "reference:" were printed by the reference interpreter for the same input.

const enc = new TextEncoder();
const SRC = enc.encode("REPORT zx.\nWRITE 'x'.\n");
const hex = (h: string): Uint8Array => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));

interface RawMember {
  name: string;
  data: Uint8Array;
  payload?: Uint8Array; // the bytes after the local header, default `data`
  method?: number;
  flags?: number;
  crc?: number;
  usize?: number; // declared uncompressed size, default data.length
  zip64Extra?: boolean; // sizes 0xFFFFFFFF in the central directory, the real ones in a ZIP64 field
}

/** zip64End: a ZIP64 end record and locator before the classic end record, whose fields hold
 * 0xFFFF/0xFFFFFFFF unless `filled` (then the real values, as some writers do). */
interface ZipOptions { zip64End?: boolean; filled?: boolean }

/** An archive written field by field (the TypeScript twin of tools/golden/extra_cases.py's _raw_zip). */
function rawZip(members: RawMember[], opts: ZipOptions = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const push = (b: Uint8Array): void => { chunks.push(b); size += b.length; };
  const fields = (spec: [number, number][]): Uint8Array => {
    const out = new Uint8Array(spec.reduce((n, [, w]) => n + w, 0));
    const v = new DataView(out.buffer);
    let at = 0;
    for (const [value, width] of spec) {
      if (width === 2) v.setUint16(at, value, true);
      else if (width === 4) v.setUint32(at, value, true);
      else v.setBigUint64(at, BigInt(value), true);
      at += width;
    }
    return out;
  };
  const central: Uint8Array[] = [];
  for (const m of members) {
    const name = enc.encode(m.name);
    const payload = m.payload ?? m.data;
    const method = m.method ?? 0;
    const flags = m.flags ?? 0;
    const crc = m.crc ?? crc32(m.data);
    const usize = m.usize ?? m.data.length;
    const offset = size;
    push(fields([[0x04034b50, 4], [20, 2], [flags, 2], [method, 2], [0, 2], [0x21, 2], [crc, 4],
      [payload.length, 4], [usize, 4], [name.length, 2], [0, 2]]));
    push(name);
    push(payload);
    const extra = m.zip64Extra ? fields([[1, 2], [16, 2], [usize, 8], [payload.length, 8]]) : new Uint8Array(0);
    const [cs, us] = m.zip64Extra ? [0xffffffff, 0xffffffff] : [payload.length, usize];
    central.push(fields([[0x02014b50, 4], [20, 2], [m.zip64Extra ? 45 : 20, 2], [flags, 2], [method, 2], [0, 2],
      [0x21, 2], [crc, 4], [cs, 4], [us, 4], [name.length, 2], [extra.length, 2], [0, 2], [0, 2], [0, 2], [0, 4],
      [offset, 4]]), name, extra);
  }
  const cdOffset = size;
  for (const c of central) push(c);
  const cdSize = size - cdOffset;
  const n = members.length;
  if (opts.zip64End) {
    const record = size;
    push(fields([[0x06064b50, 4], [44, 8], [45, 2], [45, 2], [0, 4], [0, 4], [n, 8], [n, 8], [cdSize, 8], [cdOffset, 8]]));
    push(fields([[0x07064b50, 4], [0, 4], [record, 8], [1, 4]]));
    push(opts.filled
      ? fields([[0x06054b50, 4], [0, 2], [0, 2], [n, 2], [n, 2], [cdSize, 4], [cdOffset, 4], [0, 2]])
      : fields([[0x06054b50, 4], [0, 2], [0, 2], [0xffff, 2], [0xffff, 2], [0xffffffff, 4], [0xffffffff, 4], [0, 2]]));
  } else {
    push(fields([[0x06054b50, 4], [0, 2], [0, 2], [n, 2], [n, 2], [cdSize, 4], [cdOffset, 4], [0, 2]]));
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** .abapgit.xml and src/zx.prog.abap, the program member with `over` applied. */
const progZip = (over: Partial<RawMember>, opts: ZipOptions = {}): Uint8Array =>
  rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zx.prog.abap", data: SRC, ...over }], opts);

test("the raw writer itself builds an archive both readers accept", () => {
  const side = parseZip(progZip({}));
  expect([...side.families.keys()]).toEqual(["PROG\u0000ZX"]);
  expect(code(() => validateArchive(progZip({}), "old"))).toBe("no error");
});

describe("deviations: archives the reference reads and the port refuses", () => {
  // reference: parse_zip returns the family PROG ZX for every archive in this block, with the
  // source bytes (or, for the size cases, the bytes noted).
  const cases: [string, Uint8Array][] = [
    ["ZIP64 end record and locator", progZip({}, { zip64End: true })],
    ["ZIP64 end record and locator, classic fields filled in", progZip({}, { zip64End: true, filled: true })],
    ["ZIP64 extra field with the real sizes", progZip({ zip64Extra: true })],
    // zipfile.ZIP_BZIP2 and ZIP_LZMA payloads of SRC as written by the reference interpreter
    ["bzip2 member", progZip({ method: 12, payload: hex(
      "425a6839314159265359415fa3af000006d680001040810220d4800050200022218267a8201a00546a1e3cb6971f071ab0d177245385090415fa3af0") })],
    ["LZMA member", progZip({ method: 14, payload: hex(
      "090405005d00008000002911464680ac5983a5b7de7357e1e5ebe22f73a51b08b1d2fe86f5ffff41a80000") })],
    // reference: the declared 22 bytes (data after them is cut off)
    ["stored member with more data than declared", progZip({ payload: new Uint8Array([...SRC, 0x78, 0x79, 0x7a]) })],
    ["deflated member yielding more than declared", progZip({ method: 8, payload: deflateSync(new Uint8Array([...SRC, 0x78])) })],
    // reference: the 20 bytes there are, their CRC-32 being the declared one
    ["stored member with less data than declared", progZip({ payload: SRC.subarray(0, 20), crc: crc32(SRC.subarray(0, 20)) })],
    ["deflated member yielding less than declared",
      progZip({ method: 8, payload: deflateSync(SRC.subarray(0, 20)), crc: crc32(SRC.subarray(0, 20)) })],
  ];
  for (const [label, zip] of cases) {
    test(label, () => {
      expect(code(() => parseZip(zip))).toBe("invalid_zip");
      expect(code(() => validateArchive(zip, "new"))).toBe("invalid_zip");
    });
  }
});

describe("inflation is bounded by the declared size", () => {
  const zeros = new Uint8Array(64 * 1024 * 1024);
  const bombStream = deflateSync(zeros, { level: 9 });
  test("a stream that yields far more than declared is refused once it passes the declared size", () => {
    expect(bombStream.length).toBeLessThan(128 * 1024);
    const zip = progZip({ method: 8, payload: bombStream, data: zeros.subarray(0, 1024), usize: 1024 });
    const [, member] = readCentralDirectory(zip);
    expect(code(() => readMember(zip, member!))).toBe("invalid_zip");
    expect(code(() => parseZip(zip))).toBe("invalid_zip");
  });
});

test("a name listed many times is read once (testzip() and parse_zip read it once per entry)", () => {
  // 1,999 empty entries and one 4 MiB member share a name. Reading the member once per entry, as
  // the reference does, took about a minute here; the test then exceeds Vitest's 5 s timeout.
  const big = new Uint8Array(4 * 1024 * 1024).fill(0x41);
  const zip = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT },
    ...Array.from({ length: 1999 }, () => ({ name: "src/zx.prog.abap", data: new Uint8Array(0) })),
    { name: "src/zx.prog.abap", data: big, method: 8, payload: deflateSync(big) }]);
  expect(code(() => validateArchive(zip, "old"))).toBe("no error");
  expect(parseZip(zip).families.get("PROG\u0000ZX")!.files.get("zx.prog.abap")!.raw).toEqual(big);
}, 30_000);

test("validateArchive opens members by name, as testzip() does", () => {
  // reference: _ensure_readable_zip passes the first archive (the corrupt first copy is never read)
  // and rejects the second (testzip reads docs/secret.txt, which parse_zip skips).
  const firstCopyCorrupt = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT },
    { name: "src/zx.prog.abap", data: SRC, crc: 1 }, { name: "src/zx.prog.abap", data: SRC }]);
  expect(code(() => validateArchive(firstCopyCorrupt, "old"))).toBe("no error");
  expect(parseZip(firstCopyCorrupt).families.get("PROG\u0000ZX")!.files.get("zx.prog.abap")!.raw).toEqual(SRC);
  const encryptedOutside = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zx.prog.abap", data: SRC },
    { name: "docs/secret.txt", data: SRC, flags: 1 }]);
  expect(code(() => parseZip(encryptedOutside))).toBe("no error");
  expect(code(() => validateArchive(encryptedOutside, "old"))).toBe("invalid_zip");
});

test("the limit texts are bilingual and name the part", () => {
  const texts = (limits: Partial<typeof DEFAULT_LIMITS>, data = good): [string, string, string] => {
    try { validateArchive(data, "old", { ...DEFAULT_LIMITS, ...limits }); } catch (e) {
      const err = e as EngineInputError;
      return [err.code, err.message_en, err.message_de];
    }
    return ["no error", "", ""];
  };
  expect(texts({ max_zip_bytes: 3 * 1024 * 1024 - 1 }, new Uint8Array(3 * 1024 * 1024))).toEqual(["upload_too_large",
    "The 'old' archive is larger than the 2 MB limit for one upload.",
    "Das Archiv 'old' ist gr\u00f6\u00dfer als das Limit von 2 MB f\u00fcr einen Upload."]);
  expect(texts({ max_decompressed_bytes: 5 })).toEqual(["decompressed_too_large",
    "The 'old' archive decompresses to more than the 0 MB limit \u2014 refusing to expand it.",
    "Das Archiv 'old' entpackt sich auf mehr als das Limit von 0 MB \u2014 es wird nicht entpackt."]);
  expect(texts({ max_members: 2 })).toEqual(["too_many_members",
    "The 'old' archive has more than 2 entries \u2014 refusing to read it.",
    "Das Archiv 'old' enth\u00e4lt mehr als 2 Eintr\u00e4ge \u2014 es wird nicht gelesen."]);
  expect(code(() => parseZip(new Uint8Array(4)))).toBe("invalid_zip");
  try { parseZip(new Uint8Array(4)); } catch (e) {
    expect((e as EngineInputError).message_en).toBe("One of the uploaded files is not a valid ZIP archive.");
    expect((e as EngineInputError).message_de).toBe("Eine der hochgeladenen Dateien ist kein g\u00fcltiges ZIP-Archiv.");
  }
});

test("decodeUtf8 is zip_reader._decode", () => {
  // reference: _decode(raw) for each input
  const cases: [string, [string, boolean, boolean, boolean, boolean]][] = [
    ["", ["", false, false, true, true]],
    ["efbbbf", ["", true, false, true, true]],
    ["efbbbfefbbbf780a", ["\ufeffx\n", true, false, true, true]],
    ["610d0a62", ["a\r\nb", false, true, false, true]],
    ["610d620a", ["a\rb\n", false, false, true, true]],
    ["c080", ["", false, false, true, false]],
    ["eda080", ["", false, false, true, false]],
    ["f4908080", ["", false, false, true, false]],
    ["e282", ["", false, false, true, false]],
    ["efbbbfff", ["", true, false, true, false]],
    ["78", ["x", false, false, false, true]],
    ["0a", ["\n", false, false, true, true]],
    ["c3a4e280a8", ["\u00e4\u2028", false, false, false, true]],
    ["efbb", ["", false, false, true, false]],
  ];
  for (const [raw, expected] of cases) expect(decodeUtf8(hex(raw)), raw).toEqual(expected);
});

test("member names without the UTF-8 flag decode as CP437 over the whole upper half", () => {
  const z = zipSync({ "src/a.prog.abap": new Uint8Array(1) });
  const at = indexOfBytes(z, [0x50, 0x4b, 0x01, 0x02]);
  const name = new Uint8Array(128).map((_, i) => 0x80 + i);
  const patched = new Uint8Array([...z.subarray(0, at + 28), 128, 0, ...z.subarray(at + 30, at + 46), ...name,
    ...z.subarray(at + 46 + 15)]);
  const eocd = patched.length - 22;
  new DataView(patched.buffer).setUint32(eocd + 12, 46 + 128, true);
  const decoded = readCentralDirectory(patched)[0]!.name;
  // reference: sha256(bytes(range(128, 256)).decode("cp437").encode("utf-8"))
  expect(createHash("sha256").update(decoded, "utf8").digest("hex"))
    .toBe("6395cab87eae09bf6758684afcf3c8ed89423d4805a965c1ff438bbdd71f5816");
});

describe("guardFamilies branches the recorded calls do not reach", () => {
  const fam = (obj_type: ObjType, obj_name: string, serializer: string, serializer_version: string, is_aff = false): ObjectFamily =>
    ({ obj_type, obj_name, files: new Map(), serializer, serializer_version, is_aff });
  const version = (file: string, from: string, to: string): FormatDriftNote => ({
    file,
    note_en: `Serializer version changed from ${from} to ${to} \u2014 re-export both sides with the same abapGit version before trusting FAIL findings on this object.`,
    note_de: `Serializer-Version ge\u00e4ndert von ${from} zu ${to} \u2014 beide Seiten mit derselben abapGit-Version re-exportieren, bevor FAIL-Befunden zu diesem Objekt vertraut wird.`,
    downgrade: true,
  });
  const serializer = (file: string, from: string, to: string): FormatDriftNote => ({
    file,
    note_en: `Serializer changed from ${from} to ${to}.`,
    note_de: `Serializer ge\u00e4ndert von ${from} zu ${to}.`,
    downgrade: false,
  });
  // reference: guard_families(old, new) for each pair
  test("an empty OLD serializer_version reads (none)", () => {
    expect(guardFamilies(fam("CLAS", "ZCL_A", "LCL_OBJECT_CLAS", ""), fam("CLAS", "ZCL_A", "LCL_OBJECT_CLAS", "v1.1.0")))
      .toEqual([version("zcl_a.clas.xml", "(none)", "v1.1.0")]);
  });
  test("a changed serializer, alone and after each of the other notes", () => {
    expect(guardFamilies(fam("PROG", "ZREP", "LCL_OBJECT_PROG", "v1.0.0"), fam("PROG", "ZREP", "LCL_OBJECT_PROGX", "v1.0.0")))
      .toEqual([serializer("zrep.prog.xml", "LCL_OBJECT_PROG", "LCL_OBJECT_PROGX")]);
    expect(guardFamilies(fam("INTF", "ZIF_X", "LCL_OBJECT_INTF", "v1.0.0"), fam("INTF", "ZIF_X", "LCL_AFF", "", true)))
      .toEqual([{
        file: "zif_x.intf.json",
        note_en: "Serialization format switched between classic XML and AFF JSON \u2014 metadata is not comparable field-by-field.",
        note_de: "Serialisierungsformat zwischen klassischem XML und AFF-JSON gewechselt \u2014 Metadaten sind nicht Feld f\u00fcr Feld vergleichbar.",
        downgrade: false,
      }, serializer("zif_x.intf.json", "LCL_OBJECT_INTF", "LCL_AFF")]);
    expect(guardFamilies(fam("CLAS", "ZCL_B", "LCL_A", "v1.0.0"), fam("CLAS", "ZCL_B", "LCL_B", "v1.1.0")))
      .toEqual([version("zcl_b.clas.xml", "v1.0.0", "v1.1.0"), serializer("zcl_b.clas.xml", "LCL_A", "LCL_B")]);
    expect(guardFamilies(fam("FUGR", "ZGRP", "", "v1.0.0"), fam("FUGR", "ZGRP", "LCL_OBJECT_FUGR", "v1.0.0"))).toEqual([]);
  });
  test("the file name is lower-cased as CPython 3.12 does it", () => {
    expect(guardFamilies(fam("CLAS", "ZCL_\u0130\u1c89\u03a3", "", "v1"), fam("CLAS", "ZCL_\u0130\u1c89\u03a3", "", "v2")))
      .toEqual([version("zcl_i\u0307\u1c89\u03c3.clas.xml", "v1", "v2")]);
  });
});

// --- Fix round 1: the work budget and a stream error beyond the declared size --------------------

/** `blocks` non-final empty fixed-Huffman blocks (4 blocks to 5 bytes), then `tail`. */
function emptyBlocks(blocks: number, tail: number[]): Uint8Array {
  const out = new Uint8Array((blocks / 4) * 5 + tail.length);
  for (let i = 0; i < blocks / 4; i++) out.set([0x02, 0x08, 0x20, 0x80, 0x00], i * 5);
  out.set(tail, (blocks / 4) * 5);
  return out;
}

/**
 * One local header (name `stored`) followed by `payload`, and one central-directory entry per name
 * in `names`, all pointing at that header: each entry keeps `stored` as its own name and is renamed
 * by a Unicode Path Extra Field (0x7075). `after` members follow, written by rawZip's rules.
 */
function sharedHeaderZip(stored: string, names: string[], payload: Uint8Array, method: number,
  usize: number, crc: number, after: RawMember[] = []): Uint8Array {
  const storedName = enc.encode(stored);
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let size = 0;
  const u16 = (v: number): number[] => [v & 0xff, v >>> 8];
  const u32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24];
  const push = (b: Uint8Array): void => { parts.push(b); size += b.length; };
  push(new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(method), ...u16(0), ...u16(0x21),
    ...u32(crc), ...u32(payload.length), ...u32(usize), ...u16(storedName.length), ...u16(0)]));
  push(storedName);
  push(payload);
  const entry = (name: Uint8Array, extra: Uint8Array, m: number, c: number, cs: number, us: number, offset: number): Uint8Array =>
    new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(m), ...u16(0), ...u16(0x21),
      ...u32(c), ...u32(cs), ...u32(us), ...u16(name.length), ...u16(extra.length), ...u16(0), ...u16(0),
      ...u16(0), ...u32(0), ...u32(offset), ...name, ...extra]);
  for (const name of names) {
    const unicode = enc.encode(name);
    const extra = new Uint8Array([...u16(0x7075), ...u16(5 + unicode.length), 1, ...u32(crc32(storedName)), ...unicode]);
    central.push(entry(storedName, extra, method, crc, payload.length, usize, 0));
  }
  for (const m of after) {
    const name = enc.encode(m.name);
    const offset = size;
    const c = crc32(m.data);
    push(new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(c), ...u32(m.data.length), ...u32(m.data.length), ...u16(name.length), ...u16(0)]));
    push(name);
    push(m.data);
    central.push(entry(name, new Uint8Array(0), 0, c, m.data.length, m.data.length, offset));
  }
  const cdOffset = size;
  for (const c of central) push(c);
  const n = central.length;
  push(new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(n), ...u16(n), ...u32(size - cdOffset),
    ...u32(cdOffset), ...u16(0)]));
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

describe("the work budget: data read more than once beyond the archive's size", () => {
  // 300 entries share one local header and carry distinct 0x7075 names inside the starting folder;
  // the stream is 2 MiB of empty blocks (declared size 0, CRC 0). reference: _ensure_readable_zip
  // passes and parse_zip returns 300 PROG families, inflating the 2 MiB once per name. Without the
  // budget the port took about 7 s per function here (the test then exceeds Vitest's 5 s timeout).
  const names = Array.from({ length: 300 }, (_, i) => `src/z${i}.prog.abap`);
  const zip = sharedHeaderZip("src/zshared.prog.abap", names, emptyBlocks(4 * 419430, [0x03, 0x00]), 8, 0, 0);
  test("validateArchive and parseZip refuse it without inflating it per name", () => {
    expect(zip.length).toBeGreaterThan(2 * 1024 * 1024);
    expect(code(() => validateArchive(zip, "new"))).toBe("invalid_zip");
    expect(code(() => parseZip(zip))).toBe("invalid_zip");
  }, 30_000);
  test("a few names on one shared header stay within the budget and read as in the reference", () => {
    // reference: parse_zip returns PROG ZA, ZB and ZC (files za/zb/zc.prog.abap, raw = SRC each) and
    // PROG ZOK from the ordinary member, with no unknown file and no warning; _ensure_readable_zip passes.
    const few = sharedHeaderZip("src/zshared.prog.abap", ["src/za.prog.abap", "src/zb.prog.abap", "src/zc.prog.abap"],
      SRC, 0, SRC.length, crc32(SRC), [{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zok.prog.abap", data: SRC }]);
    expect(code(() => validateArchive(few, "old"))).toBe("no error");
    const side = parseZip(few);
    expect([...side.families.keys()]).toEqual(["PROG\u0000ZA", "PROG\u0000ZB", "PROG\u0000ZC", "PROG\u0000ZOK"]);
    for (const [key, fam] of side.families) {
      const basename = `${key.split("\u0000")[1]!.toLowerCase()}.prog.abap`;
      expect([...fam.files.keys()]).toEqual([basename]);
      expect(fam.files.get(basename)!.raw).toEqual(SRC);
    }
    expect([side.unknown_files, side.warnings, side.starting_folder]).toEqual([[], [], "/src/"]);
  });
});

test("a stream invalid beyond the declared size, in a member parse_zip never reads", () => {
  // docs/blob.bin: declared size 0, CRC 0; 1.5 MiB of empty blocks, then a block of type 3.
  // reference: _ensure_readable_zip passes (testzip() stops reading once the declared size is
  // reached, after the first 1 MiB chunk) and parse_zip returns PROG ZX, never reading docs/.
  // The port reads the stream to its end in validateArchive and refuses it (documented class).
  const zip = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zx.prog.abap", data: SRC },
    { name: "docs/blob.bin", data: new Uint8Array(0), method: 8, payload: emptyBlocks(4 * 314573, [0x07]) }]);
  expect(code(() => validateArchive(zip, "old"))).toBe("invalid_zip");
  expect([...parseZip(zip).families.keys()]).toEqual(["PROG\u0000ZX"]);
});

// --- A DOCTYPE in any XML file refuses the archive (xml_doctype; the user's decision of 2026-11-22) ------
// The reference parses such a file (expat reads the declaration and expands internal entities); the port
// refuses the whole archive in validateArchive, after the checks above, so that entity expansion stays out
// and a crafted DOCTYPE cannot lower a FAIL or empty a wave. "XML file": a member whose base name ends in
// ".xml" once lower-cased, the superset of what the reader parses.

describe("a DOCTYPE in any XML file refuses the archive (xml_doctype)", () => {
  const PROG = progFiles("ZX", "REPORT zx.\nWRITE 'x'.\n");
  const ABAP = PROG["zx.prog.abap"]!;
  const META = PROG["zx.prog.xml"]!; // UTF-8 with a byte order mark, as abapGit writes it
  const BOM_BYTES = [0xef, 0xbb, 0xbf];
  const text = (bytes: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes.subarray(3));
  /** A fixture XML file (BOM, declaration, document) with `insert` right behind its declaration. */
  const behindDecl = (xmlFile: Uint8Array, insert: string): Uint8Array => {
    expect([...xmlFile.subarray(0, 3)]).toEqual(BOM_BYTES);
    const body = text(xmlFile);
    const at = body.indexOf("?>\n") + 3;
    return Uint8Array.from([...BOM_BYTES, ...enc.encode(body.slice(0, at) + insert + body.slice(at))]);
  };
  const DECL = "<!DOCTYPE abapGit>\n";
  /** .abapgit.xml, src/zx.prog.abap and src/zx.prog.xml as the fixtures write them, `over` replacing or adding. */
  const archive = (over: Record<string, Uint8Array> = {}): Uint8Array => rawZip(Object.entries(
    { ".abapgit.xml": DOT_ABAPGIT, "src/zx.prog.abap": ABAP, "src/zx.prog.xml": META, ...over })
    .map(([name, data]) => ({ name, data })));

  test("the texts name the part in both languages", () => {
    const zip = archive({ "src/zx.prog.xml": behindDecl(META, DECL) });
    for (const part of ["old", "new"] as const) {
      let err: EngineInputError | null = null;
      try { validateArchive(zip, part); } catch (e) { err = e as EngineInputError; }
      expect(err).toBeInstanceOf(EngineInputError);
      expect([err!.code, err!.message_en, err!.message_de]).toEqual(["xml_doctype",
        `The '${part}' archive contains an XML file with a DOCTYPE declaration \u2014 refusing to read it.`,
        `Das Archiv '${part}' enth\u00e4lt eine XML-Datei mit DOCTYPE-Deklaration \u2014 es wird nicht gelesen.`]);
    }
  });

  test("in .abapgit.xml and in an object's metadata XML", () => {
    expect(code(() => validateArchive(archive(), "old"))).toBe("no error");
    expect(code(() => validateArchive(archive({ ".abapgit.xml": behindDecl(DOT_ABAPGIT, DECL) }), "old"))).toBe("xml_doctype");
    expect(code(() => validateArchive(archive({ "src/zx.prog.xml": behindDecl(META, DECL) }), "new"))).toBe("xml_doctype");
  });

  test("with a byte order mark, without one, and behind a second U+FEFF the reader also skips", () => {
    const doc = enc.encode(`${DECL}<abapGit version="v1.0.0" serializer="LCL_OBJECT_PROG" serializer_version="v1.0.0"/>\n`);
    for (const prefix of [[], BOM_BYTES, [...BOM_BYTES, ...BOM_BYTES]]) {
      const file = Uint8Array.from([...prefix, ...doc]);
      expect(code(() => validateArchive(archive({ "src/zx.prog.xml": file }), "old")), `${prefix.length}`).toBe("xml_doctype");
    }
  });

  test("behind an XML declaration and a comment, and with an internal subset", () => {
    for (const insert of [`<!-- exported by abapGit -->\n${DECL}`, '<!DOCTYPE abapGit [<!ENTITY e "x">]>\n',
      "<!DOCTYPE abapGit SYSTEM \"abapgit.dtd\">\n", "<?pi x?>\n<!-- c -->\n\n<!DOCTYPE abapGit>"]) {
      expect(code(() => validateArchive(archive({ "src/zx.prog.xml": behindDecl(META, insert) }), "old")), insert).toBe("xml_doctype");
    }
  });

  test("in an upper-case or mixed-case .XML name, which the reader lower-cases and parses", () => {
    // the reader parses an upper-case name as the metadata file (its serializer is read)
    const upper = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zx.prog.abap", data: ABAP },
      { name: "src/ZX.PROG.XML", data: META }]);
    expect(code(() => validateArchive(upper, "old"))).toBe("no error");
    expect(parseZip(upper).families.get("PROG\u0000ZX")!.serializer).toBe("LCL_OBJECT_PROG");
    for (const name of ["src/ZX.PROG.XML", "src/zx.prog.Xml"]) {
      const zip = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zx.prog.abap", data: ABAP },
        { name, data: behindDecl(META, DECL) }]);
      expect(code(() => validateArchive(zip, "old")), name).toBe("xml_doctype");
    }
  });

  test("in XML files the audit never parses: outside the starting folder, unknown types, other names", () => {
    for (const name of ["code/zx.prog.xml", "docs/notes.xml", "src/package.devc.xml", ".ABAPGIT.XML",
      "src/sub/zy.prog.xml", "x.xml", "src/zx.clas.locals_imp.xml"]) {
      const zip = archive({ [name]: behindDecl(META, DECL) });
      expect(code(() => validateArchive(zip, "old")), name).toBe("xml_doctype");
    }
  });

  test("whatever encoding the declaration names: the reader decodes every member as UTF-8", () => {
    // xml.ts checks the declaration's encoding for its syntax only; zipReader hands it the member decoded
    // strictly as UTF-8. A file that is not valid UTF-8 is never parsed; it is refused all the same.
    for (const encoding of ["UTF-16", "ISO-8859-1", "windows-1252", "EBCDIC-CP-US"]) {
      const file = enc.encode(`<?xml version="1.0" encoding="${encoding}"?>\n${DECL}<abapGit/>\n`);
      expect(code(() => validateArchive(archive({ "src/zx.prog.xml": file }), "old")), encoding).toBe("xml_doctype");
    }
    const latin1 = Uint8Array.from([...enc.encode(`<?xml version="1.0" encoding="ISO-8859-1"?>\n${DECL}<abapGit a="`), 0xe4,
      ...enc.encode('"/>\n')]);
    expect(decodeUtf8(latin1)[4]).toBe(false);
    expect(code(() => validateArchive(archive({ "src/zx.prog.xml": latin1 }), "old"))).toBe("xml_doctype");
  });

  test("a UTF-16 file is not refused: the reader decodes it as UTF-8 and never sees a declaration", () => {
    const doc = `<?xml version="1.0" encoding="UTF-16"?>\n${DECL}<abapGit/>\n`;
    const le = Uint8Array.from([...doc].flatMap((c) => [c.charCodeAt(0), 0]));
    const be = Uint8Array.from([...doc].flatMap((c) => [0, c.charCodeAt(0)]));
    for (const file of [le, be, Uint8Array.from([0xff, 0xfe, ...le]), Uint8Array.from([0xfe, 0xff, ...be])]) {
      expect(code(() => validateArchive(archive({ "src/zx.prog.xml": file }), "old"))).toBe("no error");
      const [decoded, , , , ok] = decodeUtf8(file);
      if (ok) {
        // valid UTF-8 (a zero byte after or before every character): the parse fails, but not at a DOCTYPE
        expect(() => parseXml(decoded)).toThrow(XmlParseError);
        expect(() => parseXml(decoded)).not.toThrow("DOCTYPE");
      }
      expect(parseZip(archive({ "src/zx.prog.xml": file })).families.get("PROG\u0000ZX")!.serializer).toBe("");
    }
  });

  test("a literal <!DOCTYPE in a comment or a CDATA section refuses as well (a false positive on the safe side)", () => {
    for (const inner of ["<!-- <!DOCTYPE abapGit> -->", "<![CDATA[<!DOCTYPE abapGit>]]>"]) {
      const doc = `<abapGit version="v1.0.0" serializer="LCL_OBJECT_PROG" serializer_version="v1.0.0">${inner}</abapGit>\n`;
      expect(parseXml(doc).tag).toBe("abapGit"); // the reader would parse it
      const file = Uint8Array.from([...BOM_BYTES, ...enc.encode(`<?xml version="1.0" encoding="utf-8"?>\n${doc}`)]);
      expect(code(() => validateArchive(archive({ "src/zx.prog.xml": file }), "old")), inner).toBe("xml_doctype");
    }
  });

  test("not refused: no declaration the reader would see, or no XML file that holds one", () => {
    // `<!doctype` in lower case is no declaration: saxes and expat both fail on it (reference: ParseError
    // "syntax error"), so the reader treats the file as unparseable, as the reference does.
    expect(code(() => validateArchive(archive({ "src/zx.prog.xml": behindDecl(META, "<!doctype abapGit>\n") }), "old")))
      .toBe("no error");
    // an ABAP source that builds HTML, and a non-XML file
    const html = enc.encode("REPORT zx.\nDATA(lv_html) = `<!DOCTYPE html><html></html>`.\n");
    expect(code(() => validateArchive(archive({ "src/zx.prog.abap": html, "docs/page.html": html }), "old"))).toBe("no error");
    // an earlier entry of a name that a later entry shadows: neither testzip() nor parse_zip reads it
    const shadowed = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zx.prog.abap", data: ABAP },
      { name: "src/zx.prog.xml", data: behindDecl(META, DECL) }, { name: "src/zx.prog.xml", data: META }]);
    expect(code(() => validateArchive(shadowed, "old"))).toBe("no error");
    expect(parseZip(shadowed).families.get("PROG\u0000ZX")!.serializer).toBe("LCL_OBJECT_PROG");
  });

  test("the existing checks keep their order and precedence", () => {
    const meta = behindDecl(META, DECL);
    const zip = archive({ "src/zx.prog.xml": meta });
    expect(code(() => validateArchive(zip, "old", { ...DEFAULT_LIMITS, max_zip_bytes: 10 }))).toBe("upload_too_large");
    expect(code(() => validateArchive(zip.slice(0, zip.length - 30), "old"))).toBe("invalid_zip");
    expect(code(() => validateArchive(zip, "old", { ...DEFAULT_LIMITS, max_members: 2 }))).toBe("too_many_members");
    expect(code(() => validateArchive(zip, "old", { ...DEFAULT_LIMITS, max_decompressed_bytes: 5 }))).toBe("decompressed_too_large");
    // an unreadable member before or after the XML file with the DOCTYPE: the archive is invalid_zip
    for (const order of [0, 1]) {
      const bad: RawMember = { name: "src/zy.prog.abap", data: SRC, crc: 1 };
      const doctype: RawMember = { name: "src/zx.prog.xml", data: meta };
      const members = order === 0 ? [bad, doctype] : [doctype, bad];
      const broken = rawZip([{ name: ".abapgit.xml", data: DOT_ABAPGIT }, { name: "src/zx.prog.abap", data: ABAP }, ...members]);
      expect(code(() => validateArchive(broken, "old")), `${order}`).toBe("invalid_zip");
    }
  });
});
