// Compares parseXml with the reference results (scratch only).
const fs = require("node:fs"); const path = require("node:path"); const { isDeepStrictEqual } = require("node:util");
const { parseXml } = require(path.join(__dirname, "build/parsers/xml.js"));
const { XmlParseError } = require(path.join(__dirname, "build/util/errors.js"));
const docs = fs.readFileSync(process.argv[2], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l).doc);
const exp = fs.readFileSync(process.argv[3], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const plain = (e) => ({ tag: e.tag, attrib: [...e.attrib.entries()], text: e.text, tail: e.tail, children: e.children.map(plain) });
let bad = 0, raised = 0, trees = 0, other = 0;
for (let i = 0; i < docs.length; i++) {
  let got;
  try { got = { tree: plain(parseXml(docs[i])) }; } catch (e) { if (!(e instanceof XmlParseError)) { got = { crash: String(e) }; } else got = { raises: "ParseError", msg: e.message }; }
  const e = exp[i];
  if (e.raises && e.raises !== "ParseError") other++;
  const ok = e.raises ? (got.raises === "ParseError") : isDeepStrictEqual(got.tree, e.tree);
  if (e.raises) raised++; else trees++;
  if (!ok) { bad++; if (bad <= Number(process.argv[4] || 15)) console.log("MISMATCH", i, JSON.stringify(docs[i]).slice(0, 300), "\n  py:", JSON.stringify(e).slice(0, 300), "\n  ts:", JSON.stringify(got).slice(0, 300)); }
}
console.log(JSON.stringify({ n: docs.length, bad, trees, raised, otherExceptions: other }));
