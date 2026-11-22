// The Task 5 reviewer's comparison, pointed at a build dir given on the command line.
const fs = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const B = process.argv[2] + "/engine/lang";
const { lex, findBlocks, hasBigram } = require(B + "/lexer.js");
const { normalizeTokens } = require(B + "/normalizer.js");
const inputs = fs.readFileSync(process.argv[3], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const expected = fs.readFileSync(process.argv[4], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
let bad = 0;
for (let i = 0; i < inputs.length; i++) {
  const item = inputs[i];
  let got;
  if (item.kind === "lex") { const st = lex(item.src); got = { lex: st, blocks: findBlocks(st) }; }
  else if (item.kind === "normalize_tokens") got = normalizeTokens(item.args[0]);
  else got = hasBigram(...item.args);
  if (!isDeepStrictEqual(got, expected[i])) bad++;
}
console.log(process.argv[3].split("/").pop(), "total", inputs.length, "mismatches", bad);
