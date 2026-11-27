// The cost shapes of ruling F12 (plan 2, Task 8): the inputs of the README's cost table ("Measured
// costs"), built in memory so that the dev-only cost job (costJob.ts) can run each through the full
// executeRun sequence inside the 900-second consumer and log its time and memory. The archives are
// written with fflate (a runtime dependency for this purpose only; THIRD_PARTY_LICENSES.md) in the
// layout of an abapGit export: `.abapgit.xml` with the starting folder `/src/`, the sources below it.
//
// The plan-1 generators of the README's table were not kept (build record, plan 2, Task 0), so these
// are rebuilt from the table's descriptions; where a description leaves the content open (which
// statements a changed program changes), the choice is written next to the shape. The same builders
// run on the build machine (tools/cost-local.cjs), so the Forge figures are compared with local
// figures of identical bytes, not with the README's. Since the final fix wave two shapes are also
// pairs to attach on the site (tools/write-pairs.cjs writes them to files): `mixed1000`, a wave of
// FAIL, REVIEW and PASS objects, and `bulk1000`, the same wave with pseudo-random comment text that
// makes the larger archive about 19 MB.
import { unzipSync, zipSync, type Zippable } from "fflate";

const encoder = new TextEncoder();
const utf8 = (s: string): Uint8Array => encoder.encode(s);
const BOM = Uint8Array.of(0xef, 0xbb, 0xbf);

function withBom(body: string): Uint8Array {
  const bytes = utf8(body);
  const out = new Uint8Array(BOM.length + bytes.length);
  out.set(BOM);
  out.set(bytes, BOM.length);
  return out;
}

const DOT_ABAPGIT = withBom(
  '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n' +
    " <asx:values>\n  <DATA>\n   <MASTER_LANGUAGE>E</MASTER_LANGUAGE>\n" +
    "   <STARTING_FOLDER>/src/</STARTING_FOLDER>\n" +
    "   <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>\n  </DATA>\n </asx:values>\n</asx:abap>\n",
);

function progXml(name: string): Uint8Array {
  return withBom(
    '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<abapGit version="v1.0.0" serializer="LCL_OBJECT_PROG" serializer_version="v1.0.0">\n' +
      ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n' +
      `  <asx:values>\n   <PROGDIR>\n    <NAME>${name.toUpperCase()}</NAME>\n    <SUBC>1</SUBC>\n   </PROGDIR>\n   <TPOOL/>\n` +
      "  </asx:values>\n </asx:abap>\n</abapGit>\n",
  );
}

/** An archive of `files` (paths below `src/`), deflated at level 6 with a fixed time, so that its bytes do not depend on the clock. */
function archive(files: Iterable<readonly [path: string, bytes: Uint8Array]>): Uint8Array {
  const entries: Zippable = { ".abapgit.xml": DOT_ABAPGIT };
  for (const [path, bytes] of files) entries[`src/${path}`] = bytes;
  return zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1, 0, 0, 0) });
}

/** One program, `<name>.prog.abap`, with or without its metadata XML. */
function* program(name: string, source: string, withXml: boolean): Generator<readonly [string, Uint8Array]> {
  yield [`${name}.prog.abap`, utf8(source.endsWith("\n") ? source : `${source}\n`)];
  if (withXml) yield [`${name}.prog.xml`, progXml(name)];
}

const pad = (n: number, width: number): string => String(n).padStart(width, "0");

/** The comment text per program of the shape bulk1000, chosen so that its larger archive is about 19 MB (below the engine's 20 MiB). */
const BULK_NOISE_BYTES = 23_000;

// ---- the shapes ----------------------------------------------------------------------------------

/** Every cost run's id (and work item id) starts with this; the cost job refuses any other run, and `diag` cleans up by it. */
export const COST_PREFIX = "cost-";

/** A built shape: both archives. */
export interface CostInput { old: Uint8Array; new: Uint8Array }
export interface CostShape { id: string; describe: string; build(): CostInput }

/** Two FORMs of six statements each; a changed program assigns 2 instead of 1 in the first. */
function smallProgram(i: number, changed: boolean): string {
  const form = (f: string, v: number) =>
    `FORM ${f}.\n  DATA lv TYPE i.\n  lv = ${v}.\n  lv = lv + 1.\n  WRITE lv.\n  CLEAR lv.\nENDFORM.\n`;
  return `REPORT zcs${pad(i, 5)}.\nSTART-OF-SELECTION.\n  PERFORM a.\n  PERFORM b.\n${form("a", changed ? 2 : 1)}${form("b", 1)}`;
}

/** FORMs per program of the wave shapes: 57 FORMs give about 24.85 KB of source, as the README's wave (99.4 MB for 4,000 programs). */
const WAVE_FORMS = 57;

/** What the new side of a wave program changes (waveProgram). */
interface WaveEdits { dropConjunct: boolean; removeAuth: boolean; changeAssign: boolean; renameLast: boolean }
const NO_EDITS: WaveEdits = { dropConjunct: false, removeAuth: false, changeAssign: false, renameLast: false };
/** A changed program of the wave shapes: every edit, FAIL (DR-DB-002, DR-AUTH-001). */
const ALL_EDITS: WaveEdits = { dropConjunct: true, removeAuth: true, changeAssign: true, renameLast: true };

/**
 * One program of the wave shapes, `REPORT <name>`: FORMs with an AUTHORITY-CHECK of an object unique
 * to the FORM, a SELECT with three WHERE conjuncts and two assignments. A changed program of the wave
 * shapes (every third, ALL_EDITS) drops the conjunct `AND loekz = @space` in the FORMs j % 15 == 0
 * (DR-DB-002), removes the AUTHORITY-CHECK and its sy-subrc test in the FORMs j % 15 == 1
 * (DR-AUTH-001: the text is unique, so it is found nowhere else in the wave), changes an assignment in
 * the FORMs j % 15 == 2 and renames its last FORM: the README's "a WHERE conjunct dropped, an
 * AUTHORITY-CHECK removed, assignments changed, a FORM renamed". The mixed shapes apply single edits.
 */
function waveProgram(name: string, i: number, edits: WaveEdits, forms: number = WAVE_FORMS): string {
  const parts: string[] = [`REPORT ${name}.\nSTART-OF-SELECTION.\n`];
  const formName = (j: number) => (edits.renameLast && j === forms - 1 ? `g${pad(j, 2)}` : `f${pad(j, 2)}`);
  for (let j = 0; j < forms; j += 1) parts.push(`  PERFORM ${formName(j)} USING '1000'.\n`);
  for (let j = 0; j < forms; j += 1) {
    const drop = edits.dropConjunct && j % 15 === 0;
    const noAuth = edits.removeAuth && j % 15 === 1;
    const assign = edits.changeAssign && j % 15 === 2;
    parts.push(
      `FORM ${formName(j)} USING iv_werks TYPE werks_d.\n` +
        "  DATA lt_aufk TYPE STANDARD TABLE OF aufk.\n" +
        "  DATA lv_count TYPE i.\n" +
        (noAuth ? "" : `  AUTHORITY-CHECK OBJECT 'ZA${pad(i, 5)}${pad(j, 2)}' ID 'WERKS' FIELD iv_werks ID 'ACTVT' FIELD '03'.\n  IF sy-subrc <> 0.\n    RETURN.\n  ENDIF.\n`) +
        "  SELECT aufnr, werks FROM aufk INTO TABLE @lt_aufk\n" +
        `    WHERE werks = @iv_werks AND auart = 'PM${pad(j, 2)}'${drop ? "" : " AND loekz = @space"}.\n` +
        "  lv_count = lines( lt_aufk ).\n" +
        `  lv_count = lv_count + ${assign ? j + 1000 : j}.\n` +
        "ENDFORM.\n",
    );
  }
  return parts.join("");
}

function programs(count: number, withXml: boolean, source: (i: number, changed: boolean) => string, prefix: string) {
  return (side: "old" | "new"): Uint8Array => {
    const files: (readonly [string, Uint8Array])[] = [];
    for (let i = 0; i < count; i += 1) files.push(...program(`${prefix}${pad(i, 5)}`, source(i, side === "new" && i % 3 === 0), withXml));
    return archive(files);
  };
}

function pair(build: (side: "old" | "new") => Uint8Array): () => CostInput {
  // one side at a time, so that the sources of only one side are held while it is zipped
  return () => {
    const old = build("old");
    return { old, new: build("new") };
  };
}

function wave(count: number): CostShape {
  return {
    id: `wave${count}`,
    describe: `${count} programs without metadata, ${WAVE_FORMS} FORMs each (about 24.85 KB of source per program), a third changed`,
    build: pair(programs(count, false, (i, changed) => waveProgram(`zcw${pad(i, 5)}`, i, changed ? ALL_EDITS : NO_EDITS), "zcw")),
  };
}

/**
 * The edits of program i of the mixed shapes, in turn: every edit (FAIL), only the last FORM renamed
 * (DR-STR-001, REVIEW), only the assignments changed (no rule: a changed object that passes), none
 * (unchanged, PASS).
 */
const MIXED_EDITS: readonly WaveEdits[] = [ALL_EDITS, { ...NO_EDITS, renameLast: true }, { ...NO_EDITS, changeAssign: true }, NO_EDITS];

const NOISE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const NOISE_LINE = 70;

/**
 * At least `bytes` of full-line comments (`* ` and NOISE_LINE characters of the base64 alphabet from
 * a xorshift generator seeded with `seed`), the same on both sides of a pair: text that deflate
 * shrinks to only about three quarters, so that it makes an archive large. No rule reads comment text
 * that is the same on both sides.
 */
export function noiseComment(seed: number, bytes: number): string {
  let x = (Math.imul(seed + 1, 2654435761) >>> 0) || 1;
  const lines: string[] = [];
  const codes = new Array<number>(NOISE_LINE);
  for (let total = 0; total < bytes; total += NOISE_LINE + 3) {
    for (let k = 0; k < NOISE_LINE; k += 1) {
      x = (x ^ (x << 13)) >>> 0;
      x = (x ^ (x >>> 17)) >>> 0;
      x = (x ^ (x << 5)) >>> 0;
      codes[k] = NOISE_ALPHABET.charCodeAt(x & 63);
    }
    lines.push(`* ${String.fromCharCode(...codes)}\n`);
  }
  return lines.join("");
}

/** A mixed wave of `count` programs (MIXED_EDITS in turn on the new side), each followed by `noiseBytes` of noiseComment. */
export function mixedWave(id: string, prefix: string, count: number, noiseBytes: number, describe: string): CostShape {
  return {
    id,
    describe,
    build: pair((side) => {
      const files: (readonly [string, Uint8Array])[] = [];
      for (let i = 0; i < count; i += 1) {
        const name = `${prefix}${pad(i, 5)}`;
        const source = waveProgram(name, i, side === "new" ? MIXED_EDITS[i % MIXED_EDITS.length]! : NO_EDITS) + noiseComment(i, noiseBytes);
        files.push(...program(name, source, false));
      }
      return archive(files);
    }),
  };
}

/** One PROG `z` with `source(side)`. */
function oneProgram(source: (side: "old" | "new") => string): () => CostInput {
  return pair((side) => archive(program("z", source(side), false)));
}

function longStatement(chars: number, id: string): CostShape {
  return {
    id,
    describe: `one PROG with one statement of ${chars} characters ('lv = ' and that many 'a'); the new side adds 'lv = 1.'`,
    build: oneProgram((side) => `REPORT z.\nlv = ${"a".repeat(chars)}.\n${side === "new" ? "lv = 1.\n" : ""}`),
  };
}

/**
 * N distinct statements `lv = <k>.` (distinct, so that each pairs with its old counterpart: N equal
 * statements make the aligner's work explode instead); the new side gives each a suppression:
 * ##NO_TEXT, ##NEEDED (both allowed by the default policy, so dropped) or "#EC CI_NOORDER, in turn.
 */
function findings(count: number, id: string): CostShape {
  return {
    id,
    describe: `one program of ${count} distinct statements; the new side adds a suppression to each (two thirds allowed by the default policy)`,
    build: oneProgram((side) => {
      const lines: string[] = ["REPORT z.", "DATA lv TYPE i."];
      for (let k = 0; k < count; k += 1) {
        if (side === "old") lines.push(`lv = ${k}.`);
        else lines.push(k % 3 === 0 ? `lv = ${k} ##NO_TEXT.` : k % 3 === 1 ? `lv = ${k} ##NEEDED.` : `lv = ${k}. "#EC CI_NOORDER`);
      }
      return `${lines.join("\n")}\n`;
    }),
  };
}

function renamedForms(count: number, id: string): CostShape {
  return {
    id,
    describe: `one program with ${count} small FORMs, all renamed`,
    build: oneProgram((side) => {
      const parts: string[] = ["REPORT z.\nDATA lv TYPE i.\n"];
      for (let j = 0; j < count; j += 1) parts.push(`FORM ${side === "old" ? "f" : "g"}${pad(j, 5)}.\n  lv = ${j}.\n  WRITE lv.\nENDFORM.\n`);
      return parts.join("");
    }),
  };
}

/**
 * N statements of 16,400 characters (`lv = '`, 16,384 `a`, a side letter, seven digits, `'.`) with
 * a long common prefix; every statement of the old side differs from every one of the new side. The
 * README's 100, 400 and 1,200 "pairs" are 3.3, 13 and 39 MB of source per side, so 200, 800 and
 * 2,400 statements of this length.
 */
function longKeys(count: number, id: string): CostShape {
  const head = "a".repeat(16_384);
  return {
    id,
    describe: `one program of ${count} statements of 16,400 characters with a common prefix of 16,390 characters, all changed on the new side`,
    build: oneProgram((side) => {
      const parts: string[] = ["REPORT z.\n"];
      for (let k = 0; k < count; k += 1) parts.push(`lv = '${head}${side === "old" ? "o" : "n"}${pad(k, 7)}'.\n`);
      return parts.join("");
    }),
  };
}

/**
 * The README's lexer shape. Through executeRun it is also a shape of many identical statements (one
 * per block, 30,840 at 1 MiB), which the statement alignment handles far worse than linearly: on the
 * build machine 79 s at 1 MiB, against 0.06 s for the lexer alone (build record, plan 2, Task 8).
 */
function execSqlLine(bytes: number, id: string): CostShape {
  const block = "EXEC SQL.ENDEXEC.";
  return {
    id,
    describe: `one line of ${block} repeated over half of ${bytes} bytes, then blanks; the new side adds 'lv = 1.'`,
    build: oneProgram((side) => {
      const blocks = block.repeat(Math.floor(bytes / 2 / block.length));
      return `REPORT z.\n${blocks}${" ".repeat(bytes - blocks.length)}\n${side === "new" ? "lv = 1.\n" : ""}`;
    }),
  };
}

/** 1,000 XML members of 104 KB of `<a/>` (an object type the engine does not audit), the same on both sides, and one program that changes. */
function xmlMembers(count: number, id: string): CostShape {
  return {
    id,
    describe: `${count} XML members of 104 KB each (object type TABL, not audited), and one changed program`,
    build: pair((side) => {
      const body = withBom(`<?xml version="1.0" encoding="utf-8"?>\n<r>${"<a/>".repeat(26_000)}</r>\n`);
      const files: (readonly [string, Uint8Array])[] = [];
      for (let k = 0; k < count; k += 1) files.push([`zcx${pad(k, 5)}.tabl.xml`, body]);
      files.push(...program("zcx", `REPORT zcx.\nDATA lv TYPE i.\nlv = ${side === "old" ? 1 : 2}.\n`, true));
      return archive(files);
    }),
  };
}

/** The shapes, smallest first within each group; ids are what `diag({check: "cost", shape})` takes. */
export const COST_SHAPES: readonly CostShape[] = [
  {
    id: "small2000",
    describe: "2,000 small programs with metadata (two FORMs of six statements each), a third changed",
    build: pair(programs(2_000, true, smallProgram, "zcs")),
  },
  wave(400),
  wave(1_000),
  wave(2_000),
  wave(4_000),
  longStatement(5_000_000, "stmt5m"),
  longStatement(20_000_000, "stmt20m"),
  {
    id: "comment50m",
    describe: "one PROG with a comment line of 50,000,000 characters; the new side adds 'lv = 1.'",
    build: oneProgram((side) => `REPORT z.\n*${"x".repeat(50_000_000)}\n${side === "new" ? "lv = 1.\n" : ""}`),
  },
  findings(30_000, "findings30k"),
  findings(300_000, "findings300k"),
  renamedForms(500, "renamed500"),
  renamedForms(2_000, "renamed2000"),
  longKeys(200, "longkeys200"),
  longKeys(800, "longkeys800"),
  longKeys(2_400, "longkeys2400"),
  {
    // ruling P15: 0.8 MB of JSON in the column, 1.6 MB in the request, which Forge SQL refuses; stored with shortened excerpts
    id: "backslash200k",
    describe: "one PROG whose SELECT with a literal of 200,000 backslashes loses a WHERE conjunct (DR-DB-002)",
    build: oneProgram((side) => `REPORT z.\nDATA lt TYPE STANDARD TABLE OF aufk.\nSELECT * FROM aufk INTO TABLE @lt WHERE werks = '${"\\".repeat(200_000)}'${side === "old" ? " AND auart = 1" : ""}.\n`),
  },
  execSqlLine(256 * 1024, "execsql256k"),
  execSqlLine(1024 * 1024, "execsql1m"),
  execSqlLine(10 * 1024 * 1024, "execsql10m"),
  xmlMembers(1_000, "xml1000"),
  mixedWave(
    "mixed1000", "zcm", 1_000, 0,
    `1,000 wave programs, in turn: every edit (FAIL), the last FORM renamed (REVIEW), the assignments changed (PASS), unchanged (PASS)`,
  ),
  mixedWave(
    "bulk1000", "zcb", 1_000, BULK_NOISE_BYTES,
    `mixed1000 with ${BULK_NOISE_BYTES} bytes of pseudo-random comment lines after each program: the larger archive is about 19 MB`,
  ),
];

export const COST_SHAPE_IDS: readonly string[] = ["demo", ...COST_SHAPES.map((s) => s.id)];

/** The sum of the uncompressed sizes of an archive's members, read from its directory without inflating anything. */
export function sourceBytes(zip: Uint8Array): number {
  let total = 0;
  unzipSync(zip, {
    filter: (file) => {
      total += file.originalSize;
      return false;
    },
  });
  return total;
}

/** The shape of `id`; "demo" is the bundled demo's step 1, which the caller supplies. */
export function costShape(id: string): CostShape | null {
  return COST_SHAPES.find((s) => s.id === id) ?? null;
}

// ---- the single-object check's shapes (plan 3, Task 6; ruling F17) ---------------------------------

/** The two sources of one shape of the single-object check. */
export interface ObjectSources { old: string; new: string }
/** A shape of the single-object check: both sources, each at most `chars` characters (all ASCII, so characters are code points). */
export interface ObjectCostShape { id: string; describe: string; build(chars: number): ObjectSources }

type Side = "old" | "new";

/**
 * `head`, then `unit(i, side)` for i = 0, 1, ... as long as both sides stay within `chars` with their
 * `tail`, then the tail: the units of the README's shapes, as many as fit.
 */
function filled(chars: number, head: string, unit: (i: number, side: Side) => string, tail: (side: Side) => string = () => ""): ObjectSources {
  const parts = { old: [head], new: [head] };
  const length = { old: head.length + tail("old").length, new: head.length + tail("new").length };
  for (let i = 0; ; i += 1) {
    const o = unit(i, "old");
    const n = unit(i, "new");
    if (length.old + o.length > chars || length.new + n.length > chars) break;
    parts.old.push(o);
    parts.new.push(n);
    length.old += o.length;
    length.new += n.length;
  }
  return { old: parts.old.join("") + tail("old"), new: parts.new.join("") + tail("new") };
}

/**
 * The README's worst shapes for one source ("What the caller must do" and "Measured costs"), each
 * scaled to `chars` characters per source, and one ordinary program for comparison. The dev-only cost
 * check (objectCost.ts) runs each through checkObjectTool as PROG `Z` in a function of an action's
 * size, so that the site shows which bound finishes in about 30 seconds (ruling F17).
 */
export const OBJECT_COST_SHAPES: readonly ObjectCostShape[] = [
  {
    id: "execsql",
    describe: "many identical statements: one line of EXEC SQL.ENDEXEC. blocks; the new side adds 'lv = 1.'",
    build: (chars) => {
      const block = "EXEC SQL.ENDEXEC.";
      const head = "REPORT z.\n";
      const add = "lv = 1.\n";
      const blocks = block.repeat(Math.max(0, Math.floor((chars - head.length - 1 - add.length) / block.length)));
      return { old: `${head}${blocks}\n`, new: `${head}${blocks}\n${add}` };
    },
  },
  {
    id: "renamed",
    describe: "small FORMs, all renamed on the new side",
    build: (chars) => filled(chars, "REPORT z.\nDATA lv TYPE i.\n", (j, side) => `FORM ${side === "old" ? "f" : "g"}${pad(j, 5)}.\n  lv = ${j}.\n  WRITE lv.\nENDFORM.\n`),
  },
  {
    id: "longkeys",
    describe: "statements of 16,400 characters with a common prefix of 16,390, all changed on the new side",
    build: (chars) => {
      const head = "a".repeat(16_384);
      return filled(chars, "REPORT z.\n", (k, side) => `lv = '${head}${side === "old" ? "o" : "n"}${pad(k, 7)}'.\n`);
    },
  },
  {
    id: "suppress",
    describe: "distinct statements; the new side adds a suppression to each (two thirds allowed by the default policy)",
    build: (chars) => filled(chars, "REPORT z.\nDATA lv TYPE i.\n", (k, side) =>
      side === "old" ? `lv = ${k}.\n` : k % 3 === 0 ? `lv = ${k} ##NO_TEXT.\n` : k % 3 === 1 ? `lv = ${k} ##NEEDED.\n` : `lv = ${k}. "#EC CI_NOORDER\n`),
  },
  {
    id: "statement",
    describe: "one statement filling the source ('lv = ' and 'a's); the new side adds 'lv = 1.'",
    build: (chars) => {
      const add = "lv = 1.\n";
      const fill = "a".repeat(Math.max(1, chars - "REPORT z.\nlv = .\n".length - add.length));
      return { old: `REPORT z.\nlv = ${fill}.\n`, new: `REPORT z.\nlv = ${fill}.\n${add}` };
    },
  },
  {
    id: "forms",
    describe: "an ordinary program of the wave shapes' FORMs (AUTHORITY-CHECK, SELECT, assignments), every edit on the new side (FAIL)",
    build: (chars) => {
      // about 440 characters per FORM; fewer until both sides fit
      for (let forms = Math.max(1, Math.floor(chars / 400)); forms >= 1; forms -= 1) {
        const old = waveProgram("z", 1, NO_EDITS, forms);
        const neu = waveProgram("z", 1, ALL_EDITS, forms);
        if (old.length <= chars && neu.length <= chars) return { old, new: neu };
      }
      return { old: "REPORT z.\n", new: "REPORT z.\nlv = 1.\n" };
    },
  },
];

/** The shape of the single-object check of `id`, or null. */
export function objectCostShape(id: string): ObjectCostShape | null {
  return OBJECT_COST_SHAPES.find((s) => s.id === id) ?? null;
}
