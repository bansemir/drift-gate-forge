const fs = require("node:fs"), path = require("node:path"), { isDeepStrictEqual } = require("node:util");
const { parseFugrFunctions } = require(path.join(__dirname, "build/parsers/fugrXml.js"));
const { XmlParseError } = require(path.join(__dirname, "build/util/errors.js"));
const ins = fs.readFileSync(process.argv[2], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l).doc);
const exp = fs.readFileSync(process.argv[3], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
let bad = 0, fns = 0, raised = 0;
for (let i = 0; i < ins.length; i++) {
  let got; try { got = { r: [...parseFugrFunctions(ins[i]).entries()] }; } catch (e) { if (!(e instanceof XmlParseError)) throw e; got = { raises: true }; }
  if (exp[i].r) fns += exp[i].r.length; else raised++;
  if (!isDeepStrictEqual(got, exp[i])) { if (++bad <= 3) console.log("MISMATCH", ins[i], JSON.stringify(exp[i]).slice(0, 300), JSON.stringify(got).slice(0, 300)); }
}
console.log(JSON.stringify({ n: ins.length, bad, functions: fns, raised }));
