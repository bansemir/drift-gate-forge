// Compare the compiled port against the reference outputs (scratch only).
const fs = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const path = require("node:path");
const B = path.join(__dirname, "build/src/engine/lang");
const { lex, findBlocks, hasBigram } = require(path.join(B, "lexer.js"));
const { normalizeTokens } = require(path.join(B, "normalizer.js"));

const inputs = fs.readFileSync(process.argv[2], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const expected = fs.readFileSync(process.argv[3], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
if (inputs.length !== expected.length) throw new Error("length mismatch");
let bad = 0;
const stats = { lex: 0, stmts: 0, opaque: 0, chain: 0, pseudo: 0, pragmas: 0, comments: 0, spans: 0, nt: 0, hb: 0, sharing: 0 };
const mixes = {};
for (let i = 0; i < inputs.length; i++) {
  const item = inputs[i];
  let got;
  if (item.kind === "lex") {
    const st = lex(item.src);
    got = { lex: st, blocks: findBlocks(st) };
    stats.lex++;
    mixes[item.mix] = (mixes[item.mix] || 0) + 1;
    stats.stmts += st.length;
    stats.spans += got.blocks.length;
    // shared-array check: no two statements share an array object
    const seen = new Set();
    for (const s of st) {
      if (s.opaque) stats.opaque++;
      if (s.chain_head !== null) stats.chain++;
      if (s.pseudo_comments.length) stats.pseudo++;
      if (s.pragmas.length) stats.pragmas++;
      if (s.comments.length) stats.comments++;
      for (const k of ["tokens", "pragmas", "pseudo_comments", "comments"]) {
        if (seen.has(s[k])) stats.sharing++;
        seen.add(s[k]);
      }
    }
  } else if (item.kind === "normalize_tokens") {
    const arg = item.args[0];
    const copy = JSON.stringify(arg);
    got = normalizeTokens(arg);
    if (JSON.stringify(arg) !== copy) stats.sharing++;
    stats.nt++;
  } else {
    got = hasBigram(...item.args);
    stats.hb++;
  }
  if (!isDeepStrictEqual(got, expected[i])) {
    bad++;
    if (bad <= 5) {
      console.log("MISMATCH", i, JSON.stringify(item));
      console.log(" py:", JSON.stringify(expected[i]));
      console.log(" ts:", JSON.stringify(got));
    }
  }
}
console.log(JSON.stringify({ total: inputs.length, mismatches: bad, mixes, ...stats }));
