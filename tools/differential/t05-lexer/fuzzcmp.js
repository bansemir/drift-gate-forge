const fs = require("fs");
const { isDeepStrictEqual } = require("util");
const { lex, findBlocks } = require(process.argv[2] + "/lang/lexer.js");
const lines = fs.readFileSync(process.argv[3], "utf8").split("\n").filter((l) => l);
let bad = 0;
for (const l of lines) {
  const r = JSON.parse(l);
  const st = lex(r.src);
  const ok = isDeepStrictEqual(st, r.lex) && isDeepStrictEqual(findBlocks(st), r.blocks);
  if (!ok) { bad++; if (bad <= 3) console.log("MISMATCH", JSON.stringify(r.src), JSON.stringify(st), JSON.stringify(r.lex)); }
}
console.log(`${lines.length} sources, ${bad} mismatches`);
