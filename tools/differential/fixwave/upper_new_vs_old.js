const a = require("./build/engine/util/pycompat");
const b = require("./build2/engine/util/pycompat");
// every code point, alone and in context, old vs new implementation
let bad = 0;
let all = "";
for (let c = 0; c <= 0x10ffff; c++) {
  const ch = c >= 0xd800 && c <= 0xdfff ? String.fromCharCode(c) : String.fromCodePoint(c);
  const s1 = ch, s2 = "a" + ch + "b", s3 = ch + ch;
  for (const s of [s1, s2, s3]) if (a.pyUpper(s) !== b.pyUpper(s)) { bad++; if (bad < 5) console.log("diff at", c.toString(16)); }
  all += ch;
  if (all.length > 5000) { if (a.pyUpper(all) !== b.pyUpper(all)) { bad++; console.log("chunk diff near", c.toString(16)); } all = ""; }
}
// random mixes including lone surrogates next to each other
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pool = [0x61, 0xdf, 0x149, 0x1f0, 0x390, 0x3a3, 0x3c2, 0x19b, 0x264, 0x1c8a, 0xa7cd, 0x10d70, 0x16ebb, 0xd800, 0xdc00, 0x1f600, 0x130, 0x131, 0x17f, 0x212a, 0xfb00, 0x1f80, 0x1fb3, 0x345, 0x307, 0x20];
for (let k = 0; k < 200000; k++) {
  let s = "";
  const len = 1 + Math.floor(rnd() * 12);
  for (let i = 0; i < len; i++) { const c = pool[Math.floor(rnd() * pool.length)]; s += c >= 0xd800 && c <= 0xdfff ? String.fromCharCode(c) : String.fromCodePoint(c); }
  if (a.pyUpper(s) !== b.pyUpper(s)) { bad++; if (bad < 10) console.log("random diff", [...s].map((x) => x.codePointAt(0).toString(16))); }
}
console.log("differences:", bad);
