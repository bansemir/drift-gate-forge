// Same probes on the port's own (module-private) RegExp objects, loaded from the compiled
// lexer.js in memory with one export line appended (scratch only; nothing on disk changes).
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const file = path.join(__dirname, "build/src/engine/lang/lexer.js");
const src = fs.readFileSync(file, "utf8") + "\n;module.exports.__re = { PSEUDO_RE, ENDEXEC_RE };\n";
const mod = { exports: {} };
const req = (p) => require(path.resolve(path.dirname(file), p));
vm.runInThisContext(`(function (exports, require, module) {${src}\n})`)(mod.exports, req, mod);
const { PSEUDO_RE: P, ENDEXEC_RE: E } = mod.exports.__re;
console.error("flags:", JSON.stringify(P.flags), JSON.stringify(E.flags));
const W = "ENDEXEC";
const keys = ["p1_not_closed_after", "p2_sep", "p4_ec_sep", "p5_id_stops"];
for (let i = 0; i < 7; i++) keys.push(`p3_${i}`);
for (let i = 0; i < 3; i++) keys.push(`p6_${i}`);
const got = Object.fromEntries(keys.map((k) => [k, []]));
for (let cp = 0; cp <= 0x10ffff; cp++) {
  const c = String.fromCodePoint(cp);
  if (E.exec(c + "ENDEXEC.") === null) got.p1_not_closed_after.push(cp);
  if (E.exec("ENDEXEC" + c + ".") !== null) got.p2_sep.push(cp);
  for (let i = 0; i < 7; i++) if (E.exec(W.slice(0, i) + c + W.slice(i + 1) + ".") !== null) got[`p3_${i}`].push(cp);
  if (P.exec("#EC" + c + "X") !== null) got.p4_ec_sep.push(cp);
  const m = P.exec("#EC X" + c + "Y");
  if (m !== null && m[1] === "X") got.p5_id_stops.push(cp);
  for (let i = 0; i < 3; i++) if (P.exec("#EC".slice(0, i) + c + "#EC".slice(i + 1) + " X") !== null) got[`p6_${i}`].push(cp);
}
const want = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let ok = true;
for (const k of keys) {
  const a = JSON.stringify(got[k]);
  const b = JSON.stringify(want[k]);
  const same = a === b;
  ok &&= same;
  console.log(k, same ? "SAME" : "DIFF", "py:", want[k].length, "ts:", got[k].length, same ? "" : `py=${b.slice(0, 200)} ts=${a.slice(0, 200)}`);
}
console.log(ok ? "ALL SAME" : "DIFFERENCES");
