const fs = require("node:fs"), path = require("node:path"), { isDeepStrictEqual } = require("node:util");
const { classifyFilename, unescapeName } = require(path.join(__dirname, "build/parsers/filenameLogic.js"));
const ins = fs.readFileSync(process.argv[2], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l).name);
const exp = fs.readFileSync(process.argv[3], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
let bad = 0; const roles = {};
for (let i = 0; i < ins.length; i++) {
  const c = classifyFilename(ins[i]), u = unescapeName(ins[i]); roles[exp[i].c[2]] = (roles[exp[i].c[2]] || 0) + 1;
  if (!isDeepStrictEqual(c, exp[i].c) || u !== exp[i].u) { if (++bad <= 5) console.log("MISMATCH", JSON.stringify(ins[i]), JSON.stringify(exp[i]), JSON.stringify([c, u])); }
}
console.log(JSON.stringify({ n: ins.length, bad, roles }));
