import { describe, expect, test } from "vitest";
import { find, findText, iter, parseXml, type XmlElement } from "../../src/engine/parsers/xml";
import { XmlParseError } from "../../src/engine/util/errors";
import { replay } from "./helpers/golden";

const DOC = '<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT_CLAS" serializer_version="v1.0.0">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n  <asx:values>\n   <VSEOCLASS>\n    <CLSNAME>ZCL_X</CLSNAME>\n   </VSEOCLASS>\n  </asx:values>\n </asx:abap>\n</abapGit>\n';

test("elements follow ElementTree naming", () => {
  const root = parseXml(DOC);
  expect(root.tag).toBe("abapGit");
  expect(root.attrib.get("serializer_version")).toBe("v1.0.0");
  expect(root.children[0]!.tag).toBe("{http://www.sap.com/abapxml}abap");
  expect(findText(root, ".//CLSNAME")).toBe("ZCL_X");
  expect(find(root, "VSEOCLASS")).toBeNull();
  expect(iter(root, "CLSNAME")).toHaveLength(1);
  expect(findText(root, ".//MISSING")).toBeNull();
});

test("malformed and hostile documents are parse errors, never expansions", () => {
  for (const bad of ["", "<a><b></a>", "<a>", "text only", "<a/><b/>",
    '<!DOCTYPE a [<!ENTITY x "yyyy">]><a>&x;</a>',
    '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>']) {
    expect(() => parseXml(bad), JSON.stringify(bad)).toThrow(XmlParseError);
  }
});

// ET.fromstring(text) as the reference interpreter computed it, for the documents of
// tools/golden/xml_cases.py (tag, attrib in document order, text, tail, children, or ParseError).
describe("xml_tree", () => replay("xml_tree", parseXml));

test("deliberate deviations: every DOCTYPE and every lone surrogate is a parse error", () => {
  // The reference parses the first two (expat reads the declaration and skips or expands it) and
  // raises UnicodeEncodeError, not ParseError, for the last two (pyexpat encodes the str as UTF-8).
  for (const doc of ["<!DOCTYPE a><a/>", '<!DOCTYPE a [<!ELEMENT a ANY>]><a>x</a>', "<a>\u{d800}</a>",
    '<a b="\u{dfff}"/>']) {
    expect(() => parseXml(doc), JSON.stringify(doc)).toThrow(XmlParseError);
  }
  expect(parseXml("<a>\u{d83d}\u{de00}</a>").text).toBe("\u{1f600}");
});

// Expected values printed by the reference interpreter (ElementTree's find, findtext and iter).
test("find, findText and iter follow ElementTree's path semantics", () => {
  const root = parseXml('<item><item><FUNCNAME/><x><item><FUNCNAME>B</FUNCNAME></item></x></item>' +
    '<FUNCNAME>top</FUNCNAME><asx:values xmlns:asx="http://www.sap.com/abapxml"><V>1</V></asx:values></item>');
  expect(findText(root, "FUNCNAME")).toBe("top");
  expect(findText(root.children[0]!, "FUNCNAME")).toBe("");
  expect(findText(root, ".//FUNCNAME")).toBe("");
  expect(findText(root, "MISSING")).toBeNull();
  expect(findText(find(root, ".//{http://www.sap.com/abapxml}values")!, "V")).toBe("1");
  expect(find(root, ".//item")).toBe(root.children[0]);
  expect(find(root, ".//{}FUNCNAME")).toBe(root.children[0]!.children[0]);
  expect(find(root, "{http://www.sap.com/abapxml}values")).toBe(root.children[2]);
  expect(find(root, "values")).toBeNull();
  expect(find(root, "V")).toBeNull();
  const items = iter(root, "item");
  expect(items).toHaveLength(3);
  expect(items[0]).toBe(root);
  expect(items.map((e) => findText(e, "FUNCNAME"))).toEqual(["top", "", "B"]);
  expect(() => find(root, "a/b")).toThrow(/unsupported path/);
  expect(() => find(root, ".//p:x")).toThrow(/unsupported path/);
});

// Regression (Task 7 review): namespace bindings were copied per declaring element, which made
// these documents quadratic in time and memory (the nested one aborted Node with an out-of-memory
// error at 10,000 levels). With per-prefix binding stacks each parses in well under a second; the
// default 5 s test timeout is the bound. Expected values follow expat's scoping rules (an element's
// declarations hold for itself and its descendants and end with its end tag).
test("20,000 nested namespace declarations resolve and unwind correctly in linear time", () => {
  const n = 20000;
  // level i declares p<i>, redeclares q, and declares (i % 3 == 0), undeclares (i % 3 == 1) or
  // inherits (i % 3 == 2) the default namespace
  const decl = (i: number): string =>
    ` xmlns:p${i}="u${i}" xmlns:q="w${i}"` + (i % 3 === 0 ? ` xmlns="d${i}"` : i % 3 === 1 ? ' xmlns=""' : "");
  const parts: string[] = [];
  for (let i = 0; i < n; i++) parts.push(`<a${decl(i)}>`);
  parts.push(`<p0:z p${n - 1}:k="v" q:k="w"/>`, "</a>", "<q:after/><after2/>");
  for (let i = n - 2; i >= 0; i--) parts.push("</a>");
  const root = parseXml(parts.join(""));

  const defaultAt = (i: number): string | null => {
    for (let j = i; j >= 0; j--) if (j % 3 !== 2) return j % 3 === 0 ? `d${j}` : null;
    return null;
  };
  const levels: XmlElement[] = [];
  for (let e: XmlElement | undefined = root; e !== undefined && e.tag.endsWith("a"); e = e.children[0]) {
    const d = defaultAt(levels.length);
    expect(e.tag, `level ${levels.length}`).toBe(d === null ? "a" : `{${d}}a`);
    expect(e.attrib.size).toBe(0);
    levels.push(e);
  }
  expect(levels).toHaveLength(n);
  const innermost = levels[n - 1]!.children;
  expect(innermost.map((e) => e.tag)).toEqual(["{u0}z"]);
  expect([...innermost[0]!.attrib]).toEqual([[`{u${n - 1}}k`, "v"], [`{w${n - 1}}k`, "w"]]);
  // after level n-1 closed, its q binding and its xmlns="" are gone again
  expect(levels[n - 2]!.children.map((e) => e.tag)).toEqual(["a", `{w${n - 2}}after`, `{d${n - 2}}after2`]);
}, 30_000);

test("2,000 prefixes on the root and 20,000 children declaring their own parse in linear time", () => {
  const prefixes = 2000;
  const children = 20000;
  const parts = ['<r xmlns:s="root"'];
  for (let i = 0; i < prefixes; i++) parts.push(` xmlns:q${i}="r${i}"`);
  parts.push(">");
  for (let j = 0; j < children; j++) {
    parts.push(`<c xmlns:p${j}="u${j}" xmlns:s="s${j}" q${j % prefixes}:k="${j}" p${j}:m="x"><s:in/></c>`);
  }
  parts.push("<s:last/></r>");
  const root = parseXml(parts.join(""));

  expect(root.tag).toBe("r");
  expect(root.children).toHaveLength(children + 1);
  for (let j = 0; j < children; j++) {
    const c = root.children[j]!;
    expect(c.tag).toBe("c");
    expect([...c.attrib]).toEqual([[`{r${j % prefixes}}k`, String(j)], [`{u${j}}m`, "x"]]);
    expect(c.children.map((e) => e.tag)).toEqual([`{s${j}}in`]);
  }
  expect(root.children[children]!.tag).toBe("{root}last");
  // a child's own prefix does not outlive it
  expect(() => parseXml('<r><c xmlns:p="u"/><p:d/></r>')).toThrow(XmlParseError);
}, 30_000);
