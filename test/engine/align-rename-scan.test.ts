import { expect, test, vi } from "vitest";
import { alignObject, type AlignedObject } from "../../src/engine/engines/align";
import type { ObjectChange } from "../../src/engine/models/enums";
import type { Container } from "../../src/engine/models/lexcore";
import type { ObjectFamily } from "../../src/engine/models/parsed";

// The rename scan does no work the reference does not do (Task 10 review, fix round 1). The
// reference joins a container's body only for a pair it examines: one left-over container on each
// side, of the same kind. A body reaches the matcher as its code points, and SequenceMatcher takes
// a string apart with Array.from; so the strings handed to Array.from during alignObject show
// which bodies were built. Every container below has two or more statements, so its body holds a
// "\n" and cannot be mistaken for a source line or a token, which the lexer and pyStrip take apart.

function family(name: string, source: string): ObjectFamily {
  const file = `${name.toLowerCase()}.prog.abap`;
  return {
    obj_type: "PROG",
    obj_name: name,
    files: new Map([[file, {
      name: file, role: "main_abap", raw: new TextEncoder().encode(source), text: source,
      decode_failed: false, had_bom: false, had_crlf: false, had_final_newline: true,
    }]]),
    serializer: "LCL_OBJECT_PROG",
    serializer_version: "v1.0.0",
    is_aff: false,
  };
}

const body = (c: Container): string => c.statements.map((st) => st.normalized).join("\n");

/** alignObject, and the bodies of its containers that were taken apart into code points. */
function align(change: ObjectChange, old: ObjectFamily | null, neu: ObjectFamily | null): [AlignedObject, string[]] {
  const spy = vi.spyOn(Array, "from");
  try {
    const aligned = alignObject("PROG", "ZAL", change, old, neu);
    const handed = new Set(spy.mock.calls.map((call) => call[0]).filter((x): x is string => typeof x === "string"));
    const built = aligned.containers
      .flatMap((c) => [c.old, c.new])
      .filter((c): c is Container => c !== null)
      .map(body)
      .filter((b) => handed.has(b));
    return [aligned, built];
  } finally {
    spy.mockRestore();
  }
}

const FORMS = "REPORT zal.\nDATA gv TYPE i.\nFORM a.\n  lv = 1.\n  lv = 2.\nENDFORM.\nFORM b.\n  WRITE lv.\n  CLEAR lv.\nENDFORM.";

test("a new object builds no body", () => {
  const [aligned, built] = align("new", null, family("ZAL", FORMS));
  expect(aligned.containers.map((c) => c.match)).toEqual(["added", "added", "added"]);
  expect(built).toEqual([]);
});

test("a deleted object builds no body", () => {
  const [aligned, built] = align("deleted", family("ZAL", FORMS), null);
  expect(aligned.containers.map((c) => c.match)).toEqual(["removed", "removed", "removed"]);
  expect(built).toEqual([]);
});

test("left-overs on one side only build no body", () => {
  const [aligned, built] = align("changed", family("ZAL", FORMS),
    family("ZAL", `${FORMS}\nFORM c.\n  lv = 3.\n  lv = 4.\nENDFORM.`));
  expect(aligned.containers.map((c) => c.match)).toEqual(["matched", "matched", "matched", "added"]);
  expect(built).toEqual([]);
});

test("left-overs with no kind in common build no body", () => {
  const [aligned, built] = align("changed", family("ZAL", FORMS),
    family("ZAL", "REPORT zal.\nDATA gv TYPE i.\nMODULE a OUTPUT.\n  lv = 1.\n  lv = 2.\nENDMODULE."));
  expect(aligned.containers.map((c) => [c.kind, c.match])).toEqual([
    ["TOPLEVEL", "matched"], ["MODULE", "added"], ["FORM", "removed"], ["FORM", "removed"],
  ]);
  expect(built).toEqual([]);
});

test("a pair of the same kind is compared by its bodies (the observation works)", () => {
  const renamed = FORMS.replace("FORM b.", "FORM c.");
  const [aligned, built] = align("changed", family("ZAL", FORMS), family("ZAL", renamed));
  const pair = aligned.containers.find((c) => c.match === "renamed")!;
  expect([pair.old!.name, pair.new!.name]).toEqual(["B", "C"]);
  expect(built).toEqual([body(pair.old!), body(pair.new!)]);
});
