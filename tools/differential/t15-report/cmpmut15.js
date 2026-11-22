// Port side, edited audits: renderMarkdown on the audit dict (JSON-revived plain object) in both languages, twice,
// compared with the reference's strings; the argument must be unchanged. usage: node cmpmut15.js <jsonl> [buildDir]
const fs = require("node:fs"); const path = require("node:path");
const B = process.argv[3] || path.join(__dirname, "..", "build");
const { renderMarkdown } = require(path.join(B, "formatter/output.js"));
const rows = fs.readFileSync(process.argv[2], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
let n = 0, bad = 0; const cov = {};
for (const r of rows) {
  const before = JSON.stringify(r.audit);
  for (const lang of ["en", "de"]) {
    const a = renderMarkdown(r.audit, lang), b = renderMarkdown(r.audit, lang); n++;
    if (a !== r[lang] || a !== b) { bad++; if (bad < 4) { let i = 0; while (a[i] === r[lang][i]) i++; console.log("MISMATCH", lang, r.log, "at", i, JSON.stringify(a.slice(Math.max(0, i - 40), i + 80)), "vs", JSON.stringify(r[lang].slice(Math.max(0, i - 40), i + 80))); } }
  }
  if (JSON.stringify(r.audit) !== before) { bad++; console.log("mutated"); }
  for (const l of r.log) cov[l] = (cov[l] || 0) + 1;
}
console.log(JSON.stringify({ renders: n, bad, cov }));
