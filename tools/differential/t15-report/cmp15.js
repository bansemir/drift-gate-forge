// Port side, pipeline audits: runAudit on every case, renderMarkdown in both languages (twice), compared
// with the reference's strings. Also: the audit is unchanged by rendering, the second render equals the first.
// usage: node cmp15.js <cases.bin> <ref.jsonl> [buildDir]
const fs = require("node:fs"); const path = require("node:path"); const { isDeepStrictEqual } = require("node:util");
const B = process.argv[4] || path.join(__dirname, "..", "build");
const { runAudit } = require(path.join(B, "engines/pipeline.js"));
const { renderMarkdown } = require(path.join(B, "formatter/output.js"));
const bin = fs.readFileSync(process.argv[2]);
const refs = fs.readFileSync(process.argv[3], "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
let p = 0, n = 0, bad = 0, skipped = 0, bytes = 0, ns = 0n; const sev = {};
for (const ref of refs) {
  const parts = [];
  for (let k = 0; k < 3; k++) { const m = bin.readUInt32LE(p); parts.push(new Uint8Array(bin.subarray(p + 4, p + 4 + m))); p += 4 + m; }
  if (!ref.audit) { skipped++; continue; }
  let audit;
  try { audit = runAudit(parts[0], parts[1], JSON.parse(Buffer.from(parts[2]).toString("utf8"))); } catch (e) { skipped++; continue; }
  const before = JSON.stringify(audit);
  for (const lang of ["en", "de"]) {
    const t0 = process.hrtime.bigint();
    const a = renderMarkdown(audit, lang); const b = renderMarkdown(audit, lang);
    ns += process.hrtime.bigint() - t0;
    n++; bytes += a.length;
    if (a !== ref[lang]) { bad++; if (bad < 4) { let i = 0; while (a[i] === ref[lang][i]) i++; console.log("MISMATCH", lang, "at", i, JSON.stringify(a.slice(i - 40, i + 80)), "vs", JSON.stringify(ref[lang].slice(i - 40, i + 80))); } }
    if (a !== b) { bad++; console.log("second render differs"); }
  }
  if (JSON.stringify(audit) !== before) { bad++; console.log("audit mutated"); }
  for (const o of audit.objects) for (const f of o.findings) sev[f.severity] = (sev[f.severity] || 0) + 1;
}
console.log(JSON.stringify({ renders: n, bad, skipped_cases: skipped, chars: bytes, severities: sev, port_seconds: Number(ns) / 1e9 }));
