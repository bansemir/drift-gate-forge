// Runs the port's pipeline up to the four detectors on every generated case and compares the full
// finding lists with the reference's (scratch only).
// usage: node cmp.js <cases.bin> <labels.jsonl> <ref.jsonl> [maxShown] [buildDir]
const fs = require("node:fs"); const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const B = process.argv[6] || path.join(__dirname, "build");
const { parseZip } = require(path.join(B, "parsers/zipReader.js"));
const { matchObjects } = require(path.join(B, "engines/objectMatcher.js"));
const { buildMovedIndex } = require(path.join(B, "engines/movedIndex.js"));
const { alignObject } = require(path.join(B, "engines/align.js"));
const { detectAuthCount, detectLockCount } = require(path.join(B, "engines/detectors/authLockRules.js"));
const { detectCommitInSelect } = require(path.join(B, "engines/detectors/txnRules.js"));
const { detectNewSuppression } = require(path.join(B, "engines/detectors/suppressionRules.js"));
const DET = [detectAuthCount, detectLockCount, detectCommitInSelect, detectNewSuppression];
const [binPath, labelPath, refPath, maxShown] = process.argv.slice(2);
const bin = fs.readFileSync(binPath);
const labels = fs.readFileSync(labelPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const refs = fs.readFileSync(refPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
let detSeconds = 0n;
function run(oldZip, newZip) {
  const old = parseZip(oldZip); const neu = parseZip(newZip);
  const matches = matchObjects(old, neu);
  const ctx = { moved_index: buildMovedIndex(neu), moved_index_old: buildMovedIndex(old) };
  const out = [];
  for (const [t, n, change, fo, fn] of matches) {
    if (change === "unchanged") continue;
    const a = alignObject(t, n, change, fo, fn);
    const t0 = process.hrtime.bigint();
    const res = DET.map((d) => d(a, ctx));
    detSeconds += process.hrtime.bigint() - t0;
    out.push([t, n, change, ...res]);
  }
  return JSON.parse(JSON.stringify(out));
}
function branch(f) {
  const d = f.detail_en;
  switch (f.rule_id) {
    case "DR-AUTH-001": case "DR-LCK-001":
      return d.includes("changed, not removed") ? (d.includes("is unchanged") ? "modified-equal" : "modified-more") : d.includes("found verbatim elsewhere") ? "moved" : "removed";
    case "DR-TXN-001A":
      return d.includes("(renamed)") ? "renamed" : d.includes("new in this wave") ? "added" : "matched";
    default: {
      const id = f.tags[0].slice(4);
      const cat = d.includes("not in the suppression catalog") ? "uncataloged" : d.includes("paired by similarity only") ? "not-fail-capable" : "cataloged";
      const k = d.startsWith("Suppression") ? (d.includes("possibly pre-existing") ? "rewritten" : "moved") : d.includes("has no counterpart") ? "counterpart-less" : "same-text";
      return `${k} ${k === "rewritten" || k === "moved" ? "" : cat}`.trim();
    }
  }
}
let p = 0; let bad = 0;
const stats = { cases: 0, objects: 0, cases_with_findings: 0 };
const bump = (k) => { stats[k] = (stats[k] || 0) + 1; };
for (let i = 0; i < refs.length; i++) {
  const zs = [];
  for (let k = 0; k < 2; k++) { const n = bin.readUInt32LE(p); zs.push(new Uint8Array(bin.subarray(p + 4, p + 4 + n))); p += 4 + n; }
  let got;
  try { got = run(zs[0], zs[1]); } catch (e) { got = { crash: String(e && e.stack) }; }
  const ref = refs[i];
  stats.cases++;
  let any = false;
  for (const m of ref) {
    stats.objects++;
    for (const f of [...m[3], ...m[4], ...m[5], ...m[6]]) {
      any = true;
      bump(`${f.rule_id} ${f.severity}`);
      bump(`${f.rule_id} branch=${branch(f)} ${f.severity}`);
      if (f.detail_en.includes("\u2026")) bump(`${f.rule_id} quote-cut`);
    }
  }
  if (any) stats.cases_with_findings++;
  if (!isDeepStrictEqual(got, ref)) {
    bad++;
    if (bad <= Number(maxShown || 5)) console.log("MISMATCH", i, JSON.stringify(labels[i]), "\n py:", JSON.stringify(ref).slice(0, 3000), "\n ts:", JSON.stringify(got).slice(0, 3000));
  }
}
const sorted = Object.fromEntries(Object.entries(stats).sort(([a], [b]) => (a < b ? -1 : 1)));
console.log(JSON.stringify({ ...sorted, bad, port_detector_seconds: Number(detSeconds) / 1e9 }, null, 1));
