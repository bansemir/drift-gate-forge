// The new pyLower (build2) against the old per-code-point one (build): every code point alone and in
// five contexts, consecutive chunks of all code points, and 300,000 random strings (scratch only).
const oldP = require("./build/engine/util/pycompat").pyLower;
const newP = require("./build2/engine/util/pycompat").pyLower;
const str = (c) => (c >= 0xd800 && c <= 0xdfff ? String.fromCharCode(c) : String.fromCodePoint(c));
let bad = 0, n = 0, chunk = "";
const SIG = String.fromCodePoint(0x3a3);
for (let c = 0; c <= 0x10ffff; c++) {
  const ch = str(c);
  for (const s of [ch, "a" + ch + "b", "A" + ch + "\u0307", ch + ch, SIG + ch, ch + SIG, "A" + SIG + ch]) { n++; if (newP(s) !== oldP(s)) { bad++; if (bad < 6) console.log("diff", c.toString(16)); } }
  chunk += ch; if (chunk.length > 4000) { n++; if (newP(chunk) !== oldP(chunk)) { bad++; console.log("chunk diff near", c.toString(16)); } chunk = ""; }
}
let seed = 99; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pool = [0x41, 0x61, 0xdf, 0x130, 0x131, 0x3a3, 0x3c2, 0x3c3, 0x307, 0x27, 0x2e, 0x1c89, 0xa7cb, 0x10d50, 0x16ea0, 0xd800, 0xdc00, 0x1f600, 0x212a, 0x1e9e, 0x345, 0x20, 0x49, 0x4a, 0x128, 0x10400];
for (let k = 0; k < 300000; k++) {
  let s = ""; const len = Math.floor(rnd() * 12);
  for (let i = 0; i < len; i++) s += str(pool[Math.floor(rnd() * pool.length)]);
  n++; if (newP(s) !== oldP(s)) { bad++; if (bad < 12) console.log("random diff", [...s].map((x) => x.codePointAt(0).toString(16)).join(" ")); }
}
console.log("pyLower new against old:", n, "strings,", bad, "differences");
