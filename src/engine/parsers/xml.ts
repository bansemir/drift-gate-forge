// Strict XML reader in the shape of xml.etree.ElementTree (the reference calls ET.fromstring(text)
// with a str, which CPython 3.12 runs on expat 2.7.4 through the C TreeBuilder).
//
// saxes does the tokenizing and most well-formedness checks (characters, comments, CDATA, entity
// references, tag nesting, a single root, raw duplicate attributes). Where expat, as driven by
// ElementTree, behaves differently, this file does the work itself, so that a document yields the
// same tree or the same failure:
// - Byte order mark and XML declaration. pyexpat encodes a str as UTF-8 and pins the encoding to
//   UTF-8: one leading U+FEFF is a byte order mark, the declaration's `encoding` is checked only for
//   its syntax, and `version` may be any run of [A-Za-z0-9._-] (expat accepts "2.0" and ""; saxes
//   insists on 1.x). `xmlDeclEnd` parses the declaration by expat's rules (xmltok.c
//   doParseXmlDecl); saxes then gets the rest behind an empty comment, so that it never sees a
//   declaration and never skips a second U+FEFF.
// - Names. Expat accepts the XML 1.0 (4th edition, Appendix B) name characters and no
//   supplementary-plane character; saxes accepts the far larger 5th-edition set. In namespace mode
//   expat also requires element and attribute names to be NCName (":" NCName)? and processing
//   instruction targets to be colon-free. Both are checked here with expat's tables.
// - Namespaces. saxes runs without namespace processing; prefixes are resolved here as expat's
//   storeAtts/addBinding do it: `xml` is predeclared, `xmlns` declarations are not attributes, an
//   unbound prefix, an undeclared prefix (xmlns:p=""), a reserved prefix or namespace name and a
//   namespace name containing "}" (expat's separator check) are errors, names become "{uri}local",
//   and two attributes that expand to the same name are duplicates. saxes would trim the URI. The
//   bindings are per-prefix stacks, as in expat, so no element copies its parent's bindings.
// - Text. ElementTree's TreeBuilder: `text` is the character data before the first child, `tail` the
//   data after the end tag, null when there is none; comments and processing instructions are
//   dropped and the data around them is joined; the root never has a tail.
//
// Deviations from the reference, both documented in docs/build-record/progress.md:
// - any DOCTYPE declaration is an XmlParseError (expat would read an internal subset and expand
//   its entities); abapGit never writes one. An archive with a DOCTYPE in any XML file is refused
//   earlier, by validateArchive (EngineInputError "xml_doctype"), so runAudit never reaches this
//   error; it stays as a defensive guard for any caller that parses without that check;
// - a lone surrogate is an XmlParseError, where ET.fromstring raises UnicodeEncodeError (which the
//   reference's callers do not catch).

import { SaxesParser } from "saxes";
import { XmlParseError } from "../util/errors";
import { codePointSet } from "../util/pycompat";

export interface XmlElement {
  tag: string;
  attrib: Map<string, string>;
  text: string | null;
  tail: string | null;
  children: XmlElement[];
}

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

// Expat's name tables above U+007F (nametab.h), printed by the reference interpreter by parsing
// "<" + c + "/>" and "<a" + c + "/>" for every code point: name-start characters, and the further
// characters allowed after the first. No supplementary-plane code point is in either.
const isNameStartTable = codePointSet(
  "c0-d6,d8-f6,f8-131,134-13e,141-148,14a-17e,180-1c3,1cd-1f0,1f4-1f5,1fa-217,250-2a8,2bb-2c1," +
  "386,388-38a,38c,38e-3a1,3a3-3ce,3d0-3d6,3da,3dc,3de,3e0,3e2-3f3,401-40c,40e-44f,451-45c," +
  "45e-481,490-4c4,4c7-4c8,4cb-4cc,4d0-4eb,4ee-4f5,4f8-4f9,531-556,559,561-586,5d0-5ea," +
  "5f0-5f2,621-63a,641-64a,671-6b7,6ba-6be,6c0-6ce,6d0-6d3,6d5,6e5-6e6,905-939,93d,958-961," +
  "985-98c,98f-990,993-9a8,9aa-9b0,9b2,9b6-9b9,9dc-9dd,9df-9e1,9f0-9f1,a05-a0a,a0f-a10," +
  "a13-a28,a2a-a30,a32-a33,a35-a36,a38-a39,a59-a5c,a5e,a72-a74,a85-a8b,a8d,a8f-a91,a93-aa8," +
  "aaa-ab0,ab2-ab3,ab5-ab9,abd,ae0,b05-b0c,b0f-b10,b13-b28,b2a-b30,b32-b33,b36-b39,b3d," +
  "b5c-b5d,b5f-b61,b85-b8a,b8e-b90,b92-b95,b99-b9a,b9c,b9e-b9f,ba3-ba4,ba8-baa,bae-bb5," +
  "bb7-bb9,c05-c0c,c0e-c10,c12-c28,c2a-c33,c35-c39,c60-c61,c85-c8c,c8e-c90,c92-ca8,caa-cb3," +
  "cb5-cb9,cde,ce0-ce1,d05-d0c,d0e-d10,d12-d28,d2a-d39,d60-d61,e01-e2e,e30,e32-e33,e40-e45," +
  "e81-e82,e84,e87-e88,e8a,e8d,e94-e97,e99-e9f,ea1-ea3,ea5,ea7,eaa-eab,ead-eae,eb0,eb2-eb3," +
  "ebd,ec0-ec4,f40-f47,f49-f69,10a0-10c5,10d0-10f6,1100,1102-1103,1105-1107,1109,110b-110c," +
  "110e-1112,113c,113e,1140,114c,114e,1150,1154-1155,1159,115f-1161,1163,1165,1167,1169," +
  "116d-116e,1172-1173,1175,119e,11a8,11ab,11ae-11af,11b7-11b8,11ba,11bc-11c2,11eb,11f0,11f9," +
  "1e00-1e9b,1ea0-1ef9,1f00-1f15,1f18-1f1d,1f20-1f45,1f48-1f4d,1f50-1f57,1f59,1f5b,1f5d," +
  "1f5f-1f7d,1f80-1fb4,1fb6-1fbc,1fbe,1fc2-1fc4,1fc6-1fcc,1fd0-1fd3,1fd6-1fdb,1fe0-1fec," +
  "1ff2-1ff4,1ff6-1ffc,2126,212a-212b,212e,2180-2182,3007,3021-3029,3041-3094,30a1-30fa," +
  "3105-312c,4e00-9fa5,ac00-d7a3",
);
const isNameOnlyTable = codePointSet(
  "b7,2d0-2d1,300-345,360-361,387,483-486,591-5a1,5a3-5b9,5bb-5bd,5bf,5c1-5c2,5c4,640,64b-652," +
  "660-669,670,6d6-6e4,6e7-6e8,6ea-6ed,6f0-6f9,901-903,93c,93e-94d,951-954,962-963,966-96f," +
  "981-983,9bc,9be-9c4,9c7-9c8,9cb-9cd,9d7,9e2-9e3,9e6-9ef,a02,a3c,a3e-a42,a47-a48,a4b-a4d," +
  "a66-a71,a81-a83,abc,abe-ac5,ac7-ac9,acb-acd,ae6-aef,b01-b03,b3c,b3e-b43,b47-b48,b4b-b4d," +
  "b56-b57,b66-b6f,b82-b83,bbe-bc2,bc6-bc8,bca-bcd,bd7,be7-bef,c01-c03,c3e-c44,c46-c48," +
  "c4a-c4d,c55-c56,c66-c6f,c82-c83,cbe-cc4,cc6-cc8,cca-ccd,cd5-cd6,ce6-cef,d02-d03,d3e-d43," +
  "d46-d48,d4a-d4d,d57,d66-d6f,e31,e34-e3a,e46-e4e,e50-e59,eb1,eb4-eb9,ebb-ebc,ec6,ec8-ecd," +
  "ed0-ed9,f18-f19,f20-f29,f35,f37,f39,f3e-f3f,f71-f84,f86-f8b,f90-f95,f97,f99-fad,fb1-fb7," +
  "fb9,20d0-20dc,20e1,3005,302a-302f,3031-3035,3099-309a,309d-309e,30fc-30fe",
);

function isNameStartCode(c: number): boolean {
  if (c < 0x80) return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f;
  return isNameStartTable(c);
}

function isNameCode(c: number): boolean {
  if (c < 0x80) return isNameStartCode(c) || (c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x2e;
  return isNameStartTable(c) || isNameOnlyTable(c);
}

/** Expat's name scanning in namespace mode: NCName, or NCName ":" NCName when `qname`. */
function isExpatName(name: string, qname: boolean): boolean {
  let atStart = true;
  let hadColon = false;
  for (const ch of name) {
    const c = ch.codePointAt(0)!;
    if (atStart) {
      if (!isNameStartCode(c)) return false;
      atStart = false;
    } else if (c === 0x3a) {
      if (!qname || hadColon) return false;
      hadColon = true;
      atStart = true;
    } else if (!isNameCode(c)) {
      return false;
    }
  }
  return !atStart;
}

function isXmlSpace(c: string | undefined): boolean {
  return c === " " || c === "\t" || c === "\r" || c === "\n";
}

interface PseudoAttribute {
  name: string;
  value: string;
  next: number;
}

/**
 * expat's parsePseudoAttribute over the declaration body `s` from `pos`: null when only white space
 * is left, false when malformed. A value may hold only [A-Za-z0-9._-].
 */
function pseudoAttribute(s: string, pos: number): PseudoAttribute | null | false {
  if (pos === s.length) return null;
  if (!isXmlSpace(s[pos])) return false;
  do pos++;
  while (isXmlSpace(s[pos]));
  if (pos === s.length) return null;
  const nameStart = pos;
  let nameEnd: number;
  for (;;) {
    const c = s[pos];
    if (c === undefined || c.charCodeAt(0) > 0x7f) return false; // toAscii() == -1
    if (c === "=") {
      nameEnd = pos;
      break;
    }
    if (isXmlSpace(c)) {
      nameEnd = pos;
      do pos++;
      while (isXmlSpace(s[pos]));
      if (s[pos] !== "=") return false;
      break;
    }
    pos++;
  }
  if (pos === nameStart) return false;
  pos++;
  while (isXmlSpace(s[pos])) pos++;
  const quote = s[pos];
  if (quote !== '"' && quote !== "'") return false;
  pos++;
  const valueStart = pos;
  for (;; pos++) {
    const c = s[pos];
    if (c === quote) break;
    if (c === undefined || !/^[A-Za-z0-9._-]$/.test(c)) return false;
  }
  return { name: s.slice(nameStart, nameEnd), value: s.slice(valueStart, pos), next: pos + 1 };
}

/** expat's doParseXmlDecl for the document entity: version, then optional encoding and standalone. */
function isXmlDeclBody(body: string): boolean {
  let attr = pseudoAttribute(body, 0);
  if (!attr || attr.name !== "version") return false;
  attr = pseudoAttribute(body, attr.next);
  if (attr === false) return false;
  if (attr === null) return true;
  if (attr.name === "encoding") {
    if (!/^[A-Za-z]/.test(attr.value)) return false;
    attr = pseudoAttribute(body, attr.next);
    if (attr === false) return false;
    if (attr === null) return true;
  }
  if (attr.name !== "standalone" || (attr.value !== "yes" && attr.value !== "no")) return false;
  let pos = attr.next;
  while (isXmlSpace(body[pos])) pos++;
  return pos === body.length;
}

/**
 * Index just behind the XML declaration at the start of `s`, or 0 when `s` does not start with one.
 * Expat reads "<?xml" followed by white space or "?" as the declaration; it ends at the first "?>".
 */
function xmlDeclEnd(s: string): number {
  if (!s.startsWith("<?xml")) return 0;
  const after = s[5];
  if (after === "?") throw new XmlParseError("XML declaration not well-formed");
  if (!isXmlSpace(after)) return 0;
  const close = s.indexOf("?>", 6);
  if (close < 0) throw new XmlParseError("unclosed token");
  if (!isXmlDeclBody(s.slice(5, close))) throw new XmlParseError("XML declaration not well-formed");
  return close + 2;
}

/**
 * The namespace bindings in force, kept as expat keeps them: one stack of namespace names per
 * prefix and one for the default namespace (null: undeclared with xmlns=""). An element pushes its
 * own declarations and pops them at its end tag, so declaring, looking up and leaving a scope cost
 * O(1) per binding, however deep the nesting or however many prefixes are in force.
 */
interface Bindings {
  prefixes: Map<string, string[]>;
  defaults: (string | null)[];
}

/** What one open element pushed: the prefixes (in order) and whether it declared the default. */
interface Declared {
  prefixes: string[];
  default: boolean;
}

/** expat's addBinding: the checks on one namespace declaration, then the binding itself. */
function bind(bindings: Bindings, prefix: string | null, uri: string): void {
  if (uri === "" && prefix !== null) throw new XmlParseError("must not undeclare prefix");
  if (prefix === "xmlns") throw new XmlParseError("reserved prefix (xmlns) must not be declared or undeclared");
  if (uri.includes("}")) throw new XmlParseError("syntax error"); // "}" is ElementTree's separator
  if ((prefix === "xml") !== (uri === XML_NAMESPACE) || uri === XMLNS_NAMESPACE) {
    throw new XmlParseError("prefix must not be bound to one of the reserved namespace names");
  }
  if (prefix === null) {
    bindings.defaults.push(uri === "" ? null : uri);
    return;
  }
  const stack = bindings.prefixes.get(prefix);
  if (stack === undefined) bindings.prefixes.set(prefix, [uri]);
  else stack.push(uri);
}

/** Undo what an element pushed (its end tag). */
function unbind(bindings: Bindings, declared: Declared): void {
  for (const prefix of declared.prefixes) bindings.prefixes.get(prefix)!.pop();
  if (declared.default) bindings.defaults.pop();
}

/** "{uri}local" for a prefixed name, as expat reports it and ElementTree's fixname spells it. */
function expandPrefixed(bindings: Bindings, name: string, colon: number): string {
  const stack = bindings.prefixes.get(name.slice(0, colon));
  const uri = stack === undefined ? undefined : stack[stack.length - 1]; // empty stack: unbound
  if (uri === undefined) throw new XmlParseError("unbound prefix");
  return `{${uri}}${name.slice(colon + 1)}`;
}

/** ET.fromstring(text): the root element, or XmlParseError where the reference raises ParseError. */
export function parseXml(text: string): XmlElement {
  if (/[\u{d800}-\u{dfff}]/u.test(text)) {
    // ET.fromstring raises UnicodeEncodeError here (deviation, see the file header)
    throw new XmlParseError("lone surrogate");
  }
  let rest = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  rest = rest.slice(xmlDeclEnd(rest));

  // The empty comment makes any later "<?xml" a misplaced declaration and keeps saxes from
  // skipping a second U+FEFF as a byte order mark; it produces no data.
  const input = "<!---->" + rest;
  const parser = new SaxesParser({ xmlns: false });
  // A lower bound for where the next markup starts in `input`: every event moves it (a text event
  // fires when saxes has just read the "<" of the following markup).
  let markupFrom = 0;
  const seen = (): void => {
    markupFrom = parser.position;
  };
  let root: XmlElement | null = null;
  const stack: XmlElement[] = [];
  const bindings: Bindings = { prefixes: new Map([["xml", [XML_NAMESPACE]]]), defaults: [] };
  // Per open element (parallel to `stack`): what it declared, or null when it declared nothing.
  const declaredStack: (Declared | null)[] = [];
  let rawAttributes: [string, string][] = [];
  // TreeBuilder: character data collects until the next start or end tag, then becomes the text of
  // the element last started or the tail of the element last ended.
  let data: string[] = [];
  let last: XmlElement | null = null;
  let toTail = false;

  const flush = (): void => {
    if (data.length === 0) return;
    if (last !== null) {
      if (toTail) last.tail = data.join("");
      else last.text = data.join("");
    }
    data = [];
  };
  const addData = (chunk: string): void => {
    // outside the root saxes reports only white space, which expat does not report at all
    if (stack.length > 0 && chunk !== "") data.push(chunk);
  };

  parser.on("doctype", () => {
    // Defensive: validateArchive refuses an archive whose XML has a DOCTYPE before anything is parsed.
    throw new XmlParseError("DOCTYPE declarations are not supported");
  });
  parser.on("processinginstruction", (pi) => {
    if (!isExpatName(pi.target, false)) throw new XmlParseError("not well-formed (invalid token)");
    // expat ends the target at white space or at "?>"; saxes also reads "<?t?x ...?>" as target
    // "t" with the body "?x ...", which expat rejects.
    const start = input.indexOf("<", markupFrom);
    if (!input.startsWith("<?" + pi.target, start)) throw new Error("xml: lost track of a processing instruction");
    const after = start + 2 + pi.target.length;
    if (input[after] === "?" && input[after + 1] !== ">") throw new XmlParseError("not well-formed (invalid token)");
    seen();
  });
  parser.on("comment", seen);
  parser.on("attribute", (attr) => {
    rawAttributes.push([attr.name, attr.value]);
  });
  parser.on("opentag", (tag) => {
    const raw = rawAttributes;
    rawAttributes = [];
    if (!isExpatName(tag.name, true)) throw new XmlParseError("not well-formed (invalid token)");
    // All of the start tag's declarations bind first (expat's storeAtts), so an attribute or the
    // element name may use a prefix declared after it on the same tag. A prefix cannot be declared
    // twice on one tag: that is a duplicate attribute, which saxes reports before this event. An
    // error part-way leaves bindings pushed, but it ends the whole parse.
    let declared: Declared | null = null;
    for (const [name, value] of raw) {
      if (!isExpatName(name, true)) throw new XmlParseError("not well-formed (invalid token)");
      if (name === "xmlns" || name.startsWith("xmlns:")) {
        const prefix = name === "xmlns" ? null : name.slice(6);
        bind(bindings, prefix, value);
        declared ??= { prefixes: [], default: false };
        if (prefix === null) declared.default = true;
        else declared.prefixes.push(prefix);
      }
    }
    const attrib = new Map<string, string>();
    for (const [name, value] of raw) {
      if (name === "xmlns" || name.startsWith("xmlns:")) continue;
      const colon = name.indexOf(":");
      const key = colon < 0 ? name : expandPrefixed(bindings, name, colon);
      if (attrib.has(key)) throw new XmlParseError("duplicate attribute");
      attrib.set(key, value);
    }
    const colon = tag.name.indexOf(":");
    const defaultUri = bindings.defaults.at(-1) ?? null; // nothing declared, or xmlns=""
    let elementTag = tag.name;
    if (colon >= 0) elementTag = expandPrefixed(bindings, tag.name, colon);
    else if (defaultUri !== null) elementTag = `{${defaultUri}}${tag.name}`;

    flush();
    const element: XmlElement = { tag: elementTag, attrib, text: null, tail: null, children: [] };
    const parent = stack[stack.length - 1];
    if (parent === undefined) root = element;
    else parent.children.push(element);
    stack.push(element);
    declaredStack.push(declared);
    last = element;
    toTail = false;
    seen();
  });
  parser.on("closetag", () => {
    flush();
    last = stack.pop()!;
    const declared = declaredStack.pop()!;
    if (declared !== null) unbind(bindings, declared);
    toTail = true;
    seen();
  });
  parser.on("text", (chunk) => {
    addData(chunk);
    markupFrom = parser.position - 1;
  });
  parser.on("cdata", (chunk) => {
    addData(chunk);
    seen();
  });

  // Every well-formedness error saxes finds goes through this handler; its first one ends the parse.
  parser.on("error", (err) => {
    throw new XmlParseError(err.message);
  });

  parser.write(input).close();
  if (root === null) throw new XmlParseError("no element found");
  return root;
}

/** True when ElementTree's C accelerator treats `path` as a plain tag (checkpath() is false). */
function isPlainTag(path: string): boolean {
  let outsideBraces = true;
  for (const ch of path) {
    if (ch === "{") outsideBraces = false;
    else if (ch === "}") outsideBraces = true;
    else if (outsideBraces && "/*[@.".includes(ch)) return false;
  }
  return true;
}

/**
 * Element.find(path) for the two path forms the reference uses: a plain tag (the first direct child
 * with that tag) and ".//TAG" (the first element with that tag below `el`, in document order, `el`
 * itself excluded).
 */
export function find(el: XmlElement, path: string): XmlElement | null {
  if (isPlainTag(path)) {
    return el.children.find((child) => child.tag === path) ?? null;
  }
  if (path.startsWith(".//")) {
    let tag = path.slice(3);
    const local = tag.startsWith("{") ? tag.slice(tag.indexOf("}") + 1) : tag;
    if (tag !== "" && isPlainTag(tag) && !local.includes(":")) {
      if (tag.startsWith("{}")) tag = tag.slice(2); // ElementPath: '{}tag' == 'tag'
      for (const e of iter(el, tag)) if (e !== el) return e;
      return null;
    }
  }
  throw new Error(`xml: unsupported path ${JSON.stringify(path)}`);
}

/** Element.findtext(path): the found element's text, "" when it has none, null when not found. */
export function findText(el: XmlElement, path: string): string | null {
  const found = find(el, path);
  return found === null ? null : (found.text ?? "");
}

/** Element.iter(tag): `el` and every element below it with that tag, in document order. */
export function iter(el: XmlElement, tag: string): XmlElement[] {
  const out: XmlElement[] = [];
  const pending: XmlElement[] = [el];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (e.tag === tag) out.push(e);
    for (let i = e.children.length - 1; i >= 0; i--) pending.push(e.children[i]!);
  }
  return out;
}
