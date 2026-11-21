import { describe, expect, test } from "vitest";
import { find, findText, iter, parseXml } from "../../src/engine/parsers/xml";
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
