// Runs the port's pipeline up to the two DB detectors on every generated case and compares the
// full finding lists with the reference's (scratch only).
// usage: node cmp.js <cases.bin> <labels.jsonl> <ref.jsonl> [maxShown] [buildDir]
const fs = require("node:fs"); const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const B = process.argv[6] || path.join(__dirname, "build");
const { parseZip } = require(path.join(B, "parsers/zipReader.js"));
const { matchObjects } = require(path.join(B, "engines/objectMatcher.js"));
const { buildMovedIndex } = require(path.join(B, "engines/movedIndex.js"));
const { alignObject } = require(path.join(B, "engines/align.js"));
const { detectOrderBy, detectWhereConjunct } = require(path.join(B, "engines/detectors/dbRules.js"));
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
    for (const c of a.containers) {
      bump(`container ${c.match}`);
      for (const q of c.pairs) bump(`pair ${q.confidence}${q.old && q.new ? "" : " single-sided"}`);
    }
    const t0 = process.hrtime.bigint();
    const o = detectOrderBy(a, ctx); const w = detectWhereConjunct(a, ctx);
    detSeconds += process.hrtime.bigint() - t0;
    out.push([t, n, change, o, w]);
  }
  return JSON.parse(JSON.stringify(out));
}
function branch(f) {
  const d = f.detail_en;
  if (f.rule_id === "DR-DB-001") {
    if (d.includes("SORTED table")) return "sorted";
    if (d.includes("sorts the read target explicitly")) return "sort";
    if (d.includes("not exact/unique")) return "not_fail_capable";
    return "fail";
  }
  const gone = /^The WHERE clause changed: (one|\d+) conjuncts? .*?, (none|one|\d+) (are|is) new/.exec(d);
  const delta = gone ? `${gone[1] === "one" ? 1 : ">1"}/${gone[2] === "none" ? 0 : gone[2] === "one" ? 1 : ">1"}` : "";
  if (d.includes("narrow conjunct form")) return "form " + delta;
  if (d.startsWith("The WHERE clause was rewritten")) return "subst";
  if (d.includes("client clause changed")) return "client " + delta;
  if (d.includes("JOIN \u2026 ON")) return "join " + delta;
  if (d.includes("Another statement in this object")) return "statement " + delta;
  if (d.includes("not exact/unique")) return "not_fail_capable " + delta;
  return d.startsWith("One ") ? "fail 1" : "fail >1";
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
    for (const f of [...m[3], ...m[4]]) {
      any = true;
      bump(`${f.rule_id} ${f.severity}`);
      bump(`${f.rule_id} conf=${f.match_confidence}`);
      bump(`${f.rule_id} branch=${branch(f)}`);
    }
  }
  if (any) stats.cases_with_findings++;
  if (!isDeepStrictEqual(got, ref)) {
    bad++;
    if (bad <= Number(maxShown || 5)) console.log("MISMATCH", i, JSON.stringify(labels[i]), "\n py:", JSON.stringify(ref).slice(0, 2500), "\n ts:", JSON.stringify(got).slice(0, 2500));
  }
}
console.log(JSON.stringify({ ...stats, bad, port_detector_seconds: Number(detSeconds) / 1e9 }, null, 1));
