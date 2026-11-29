import { describe, expect, test, vi } from "vitest";
import { alignObject, type AlignedObject, type WaveContext } from "../../src/engine/engines/align";
import { detectContainerRestructured, detectDeletedSecurityInventory, detectEncodingDeviation, detectMetadataChanged, detectNewObject, detectTestclassesShrunk } from "../../src/engine/engines/detectors/hygieneRules";
import { loadAll } from "../../src/engine/engines/detectors/index";
import { DETECTOR_REGISTRY, type Detector } from "../../src/engine/engines/detectors/registry";
import { detectFugrSignatureDrift } from "../../src/engine/engines/detectors/signatureRules";
import { matchObjects } from "../../src/engine/engines/objectMatcher";
import { parseZip } from "../../src/engine/parsers/zipReader";
import type { FileRole } from "../../src/engine/models/enums";
import type { FileBlob, ObjectFamily } from "../../src/engine/models/parsed";
import { DRIFT_RULES, RULES_BY_ID } from "../../src/engine/rules/catalogs";
import { buildZip } from "./helpers/fixtureBuilder";
import { expectSame, loadCalls, replay } from "./helpers/golden";

describe("detector hyg_encoding", () => replay("detector__hyg_encoding", detectEncodingDeviation));
describe("detector hyg_family", () => replay("detector__hyg_family", detectTestclassesShrunk));
describe("detector str_renamed", () => replay("detector__str_renamed", detectContainerRestructured));
describe("detector side_deleted", () => replay("detector__side_deleted", detectDeletedSecurityInventory));
describe("detector side_new", () => replay("detector__side_new", detectNewObject));
describe("detector met_changed", () => replay("detector__met_changed", detectMetadataChanged));
describe("detector sig_fugr", () => replay("detector__sig_fugr", detectFugrSignatureDrift));

test("every rule with a detector key is registered, and nothing else", () => {
  loadAll();
  const wanted = DRIFT_RULES.filter((r) => r.detector_key !== null).map((r) => r.detector_key as string).sort();
  expect([...DETECTOR_REGISTRY.keys()].sort()).toEqual(wanted);
});

// --- the registry is complete when `detectors/index` alone is loaded ---------------------------------
//
// The static imports above load all six detector modules into this file's module graph, so a check
// against that graph would pass whatever `index.ts` imports. A fresh graph (`vi.resetModules()`, then
// dynamic imports of the registry and of the index only) holds exactly what the index loads.
type RegistryModule = typeof import("../../src/engine/engines/detectors/registry");
type IndexModule = typeof import("../../src/engine/engines/detectors/index");

/** A module from the graph that was reset a moment ago (an `import()` expression would need a ".js" suffix here). */
const fresh = <T>(path: string): Promise<T> => vi.importActual<T>(path);

describe("detectors/index loads every detector module", () => {
  const wanted = (): string[] => DRIFT_RULES.filter((r) => r.detector_key !== null).map((r) => r.detector_key as string).sort();

  test("a fresh load of the index alone registers exactly the keys the rule catalog names", async () => {
    vi.resetModules();
    const registry = await fresh<RegistryModule>("../../src/engine/engines/detectors/registry");
    expect(registry.DETECTOR_REGISTRY.size).toBe(0);
    const index = await fresh<IndexModule>("../../src/engine/engines/detectors/index");
    index.loadAll();
    expect([...registry.DETECTOR_REGISTRY.keys()].sort()).toEqual(wanted());
    for (const fn of registry.DETECTOR_REGISTRY.values()) expect(typeof fn).toBe("function");
  });

  test("calling loadAll again changes nothing", async () => {
    vi.resetModules();
    const registry = await fresh<RegistryModule>("../../src/engine/engines/detectors/registry");
    const index = await fresh<IndexModule>("../../src/engine/engines/detectors/index");
    index.loadAll();
    const before = [...registry.DETECTOR_REGISTRY.entries()];
    index.loadAll();
    index.loadAll();
    expect([...registry.DETECTOR_REGISTRY.entries()]).toEqual(before);
    expect(before.map(([key]) => key).sort()).toEqual(wanted());
  });

  test("the seven detectors are registered under their catalog keys", () => {
    loadAll();
    expect(DETECTOR_REGISTRY.get("hyg_encoding")).toBe(detectEncodingDeviation);
    expect(DETECTOR_REGISTRY.get("hyg_family")).toBe(detectTestclassesShrunk);
    expect(DETECTOR_REGISTRY.get("str_renamed")).toBe(detectContainerRestructured);
    expect(DETECTOR_REGISTRY.get("side_deleted")).toBe(detectDeletedSecurityInventory);
    expect(DETECTOR_REGISTRY.get("side_new")).toBe(detectNewObject);
    expect(DETECTOR_REGISTRY.get("met_changed")).toBe(detectMetadataChanged);
    expect(DETECTOR_REGISTRY.get("sig_fugr")).toBe(detectFugrSignatureDrift);
  });
});

// --- arguments are left alone and every result is a fresh array ------------------------------------

/** Freezes a revived argument all the way down; a Set or Map refuses to change as well. */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || ArrayBuffer.isView(value)) return value; // a byte array cannot be frozen
  const refuse = (): never => {
    throw new TypeError("argument mutated");
  };
  if (value instanceof Set) {
    for (const v of value) deepFreeze(v);
    Object.assign(value, { add: refuse, delete: refuse, clear: refuse });
  } else if (value instanceof Map) {
    for (const [k, v] of value) {
      deepFreeze(k);
      deepFreeze(v);
    }
    Object.assign(value, { set: refuse, delete: refuse, clear: refuse });
  } else {
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return Object.freeze(value);
}

const STRUCTURE_DETECTORS: readonly (readonly [string, Detector])[] = [
  ["detector__hyg_encoding", detectEncodingDeviation],
  ["detector__hyg_family", detectTestclassesShrunk],
  ["detector__str_renamed", detectContainerRestructured],
  ["detector__side_deleted", detectDeletedSecurityInventory],
  ["detector__side_new", detectNewObject],
  ["detector__met_changed", detectMetadataChanged],
  ["detector__sig_fugr", detectFugrSignatureDrift],
];

describe("the structure detectors leave their arguments alone and return their own arrays", () => {
  test.each(STRUCTURE_DETECTORS)("%s on every recorded call", (record, fn) => {
    const catalogAnchors = new Map([...RULES_BY_ID].map(([id, rule]) => [id, [...rule.anchor_refs]]));
    for (const call of loadCalls(record)) {
      const args = deepFreeze(call.args) as [AlignedObject, WaveContext];
      const result = fn(...args);
      expectSame(result, call.result);
      for (const finding of result) {
        // a fresh array per finding: pushing must neither throw nor reach the catalog
        finding.anchors.push("changed");
        finding.tags.push("changed");
      }
      expect(fn(...args)).not.toBe(result);
    }
    for (const [id, rule] of RULES_BY_ID) expect([...rule.anchor_refs]).toEqual(catalogAnchors.get(id));
  });
});

// --- metadata comparison without recursion ----------------------------------------------------------
//
// The reference compares `_canon(a) != _canon(b)`, which recurses once per nesting level and raises an
// uncaught RecursionError between nesting depths of 498 and 499 elements (measured with the reference
// on this machine; see the build record). The port compares with an explicit stack and must answer at
// any depth. Below the reference's limit the answers are the reference's: the corpus case
// `extra:structure:met_deep` (300 levels, four objects) is replayed above. The expected values for the
// depths here follow from the 300-level records (same shape, same differences).
const BOM_BYTES = Uint8Array.of(0xef, 0xbb, 0xbf);

function blob(name: string, role: FileRole, text: string): FileBlob {
  const body = new TextEncoder().encode(text);
  const raw = new Uint8Array(BOM_BYTES.length + body.length);
  raw.set(BOM_BYTES);
  raw.set(body, BOM_BYTES.length);
  return { name, role, raw, text, decode_failed: false, had_bom: true, had_crlf: false, had_final_newline: true };
}

function metadataDoc(inner: string): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n<abapGit><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">' +
    `<asx:values>${inner}</asx:values></asx:abap></abapGit>\n`
  );
}

function progWith(oldInner: string, newInner: string): AlignedObject {
  const family = (inner: string): ObjectFamily => ({
    obj_type: "PROG",
    obj_name: "ZDEEP",
    files: new Map([["zdeep.prog.xml", blob("zdeep.prog.xml", "metadata_xml", metadataDoc(inner))]]),
    serializer: "LCL_OBJECT_PROG",
    serializer_version: "v1.0.0",
    is_aff: false,
  });
  return {
    obj_type: "PROG",
    obj_name: "ZDEEP",
    change: "changed",
    family_old: family(oldInner),
    family_new: family(newInner),
    containers: [],
  };
}

const deep = (n: number, leaf: string, tag = "A"): string => `<DEEP>${`<${tag}>`.repeat(n)}${leaf}${`</${tag}>`.repeat(n)}</DEEP>`;
const names = (obj: AlignedObject): string[] =>
  detectMetadataChanged(obj).map((f) => f.detail_en.replace(/^.*differs in: /, "").replace(/\.$/, ""));

describe("detectMetadataChanged compares metadata of any nesting depth", () => {
  const DEPTH = 100_000;

  test("two equal documents 100,000 levels deep are equal", () => {
    expect(detectMetadataChanged(progWith(deep(DEPTH, "x"), deep(DEPTH, "x")))).toEqual([]);
    // as the 300-level record `met_deep` d1/d3: whitespace around the document and around the leaf is not a difference
    expect(detectMetadataChanged(progWith(deep(DEPTH, "x"), deep(DEPTH, "x") + " "))).toEqual([]);
    expect(detectMetadataChanged(progWith(deep(DEPTH, "x"), deep(DEPTH, " x \n")))).toEqual([]);
  }, 30_000);

  test("a difference at the bottom of a 100,000-level chain is found, once, under its top-level child", () => {
    expect(names(progWith(deep(DEPTH, "x"), deep(DEPTH, "y")))).toEqual(["DEEP"]);
    expect(names(progWith(deep(DEPTH, "x"), deep(DEPTH, "x", "B")))).toEqual(["DEEP"]);
    expect(names(progWith(deep(DEPTH, "x"), deep(DEPTH + 1, "x")))).toEqual(["DEEP"]);
    const finding = detectMetadataChanged(progWith(deep(DEPTH, "x"), deep(DEPTH, "y")))[0]!;
    expect(finding.rule_id).toBe("DR-MET-001");
    expect(finding.severity).toBe("info");
    expect(finding.evidence.file).toBe("zdeep.prog.xml");
  }, 30_000);

  test("a deep chain next to a changed sibling reports the sibling, and a wide level is compared in full", () => {
    expect(names(progWith(`${deep(DEPTH, "x")}<SIDE>1</SIDE>`, `${deep(DEPTH, "x")}<SIDE>2</SIDE>`))).toEqual(["SIDE"]);
    const wide = (leaf: string) => `<WIDE>${"<C a='1'>t</C>".repeat(50_000)}<C>${leaf}</C></WIDE>`;
    expect(detectMetadataChanged(progWith(wide("x"), wide("x")))).toEqual([]);
    expect(names(progWith(wide("x"), wide("y")))).toEqual(["WIDE"]);
  }, 30_000);

  test("the answer does not depend on the order the two sides are given in", () => {
    expect(names(progWith(deep(2_000, "y"), deep(2_000, "x")))).toEqual(["DEEP"]);
    expect(names(progWith(deep(2_000, "x"), `<OTHER/>${deep(2_000, "x")}`))).toEqual(["OTHER"]);
  }, 30_000);

  // The reference's `ET.fromstring` accepts any DOCTYPE; the port's XML reader refuses one (xml.ts), so a
  // metadata file that has one is unparseable here and yields nothing, where the reference compares it.
  // (Through runAudit such a file never reaches the detector: validateArchive refuses the archive.)
  // Printed by the reference for this pair: one DR-MET-001 finding, "differs in: NAME.".
  test("a metadata file with a DOCTYPE yields no finding (documented deviation)", () => {
    const withDoctype = (text: string): string => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE abapGit>\n${text}`;
    const obj = progWith("<NAME>x</NAME>", "<NAME>y</NAME>");
    for (const side of [obj.family_old, obj.family_new]) {
      const file = side!.files.get("zdeep.prog.xml")!;
      file.text = withDoctype(file.text.replace(/^<\?xml[^>]*\?>\n/, ""));
    }
    expect(detectMetadataChanged(obj)).toEqual([]);
  });
});

// --- one function module with a very large number of findings -------------------------------------
//
// `findings.push(...compareFm(...))` passed one call argument per finding, and V8 throws a RangeError
// above about 120,000 arguments (125,000 at the top of the stack, fewer deeper in it), where the reference
// returns every finding. A function module that loses 200,000 parameters is several MB of archive, well inside
// the upload limits. The test builds the two archives in code and runs the port's own chain up to the
// detector (`parseZip`, `matchObjects`, `alignObject`; the wave context is not an argument of this detector). Expected texts: the reference prints, for the same shape with 3 removed parameters (`P0`..`P2`),
// DR-SIG-001 / FAIL / "Function module Z_BIG: IMPORTING parameter P0 was removed - existing callers passing
// it will fail." (and the German twin), old excerpt = the parameter, file `zg.fugr.xml`; and, compared in
// scratch for the full 200,000-parameter shape, the same 200,000 findings in the order P0 .. P199999.
describe("detectFugrSignatureDrift on a function module that loses 200,000 parameters", () => {
  const COUNT = 200_000;
  const text = new TextEncoder();

  function groupArchive(parameters: number): Uint8Array {
    const rows = Array.from({ length: parameters }, (_, j) => `<RSIMP><PARAMETER>P${j}</PARAMETER></RSIMP>`).join("");
    const doc = metadataDoc(`<FUNCTIONS><item><FUNCNAME>Z_BIG</FUNCNAME><IMPORT>${rows}</IMPORT></item></FUNCTIONS>`);
    const body = text.encode(doc);
    const bytes = new Uint8Array(BOM_BYTES.length + body.length);
    bytes.set(BOM_BYTES);
    bytes.set(body, BOM_BYTES.length);
    return buildZip({ "zg.fugr.xml": bytes });
  }

  test("every removed parameter is one finding, none is lost to the call stack", () => {
    const oldSide = parseZip(groupArchive(COUNT));
    const newSide = parseZip(groupArchive(0));
    const matches = matchObjects(oldSide, newSide).filter(([, , change]) => change !== "unchanged");
    expect(matches.map(([type, name, change]) => [type, name, change])).toEqual([["FUGR", "ZG", "changed"]]);
    const [type, name, change, familyOld, familyNew] = matches[0]!;
    const found = detectFugrSignatureDrift(alignObject(type, name, change, familyOld, familyNew));
    expect(found).toHaveLength(COUNT);
    const expected = (j: number) => ({
      rule_id: "DR-SIG-001",
      severity: "fail",
      detail_en: `Function module Z_BIG: IMPORTING parameter P${j} was removed \u2014 existing callers passing it will fail.`,
      detail_de:
        `Funktionsbaustein Z_BIG: IMPORTING-Parameter P${j} wurde entfernt \u2014 bestehende Aufrufer, die ihn ` +
        "\u00fcbergeben, schlagen fehl.",
      old_excerpt: `P${j}`,
      file: "zg.fugr.xml",
    });
    for (const j of [0, 1, COUNT - 2, COUNT - 1]) {
      const f = found[j]!;
      expect({
        rule_id: f.rule_id,
        severity: f.severity,
        detail_en: f.detail_en,
        detail_de: f.detail_de,
        old_excerpt: f.evidence.old_excerpt,
        file: f.evidence.file,
      }).toEqual(expected(j));
    }
  }, 30_000);
});
