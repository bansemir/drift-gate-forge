// Runs the port's parseZip, matchObjects, buildMovedIndex and alignObject on every generated case
// and compares with the reference's results (scratch only).
// usage: node cmp.js <cases.bin> <labels.jsonl> <ref.jsonl> [maxShown] [buildDir]
const fs = require("node:fs"); const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const B = process.argv[6] || path.join(__dirname, "build");
const { parseZip } = require(path.join(B, "parsers/zipReader.js"));
const { matchObjects } = require(path.join(B, "engines/objectMatcher.js"));
const { buildMovedIndex } = require(path.join(B, "engines/movedIndex.js"));
const { alignObject, failCapable } = require(path.join(B, "engines/align.js"));
const { sortedStr } = require(path.join(B, "util/pycompat.js"));
const { familyKey } = require(path.join(B, "models/parsed.js"));
const [binPath, labelPath, refPath, maxShown] = process.argv.slice(2);
const bin = fs.readFileSync(binPath);
const labels = fs.readFileSync(labelPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const refs = fs.readFileSync(refPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));

const stmt = (s) => [s.raw, s.tokens, s.normalized, s.keyword, s.line_start, s.line_end, s.pragmas,
  s.pseudo_comments, s.chain_head, s.comments, s.opaque];
const cont = (c) => c === null ? null : ({ kind: c.kind, name: c.name, statements: c.statements.map(stmt),
  blocks: c.blocks.map((b) => [b.kind, b.open_index, b.close_index]) });
const indexOf = (st, c) => {
  if (st === null) return -1;
  if (c === null) return "NO-CONTAINER";
  const k = c.statements.indexOf(st); // identity
  return k < 0 ? "NOT-FOUND" : k;
};
const aligned = (a, fo, fn) => ({ obj_type: a.obj_type, obj_name: a.obj_name, change: a.change,
  fo: a.family_old === fo, fn: a.family_new === fn,
  containers: a.containers.map((c) => ({ name: c.name, kind: c.kind, match: c.match, file: c.file,
    old: cont(c.old), new: cont(c.new),
    pairs: c.pairs.map((p) => [indexOf(p.old, c.old), indexOf(p.new, c.new), p.confidence, failCapable(c, p)]) })) });

function run(oldZip, newZip) {
  const old = parseZip(oldZip); const neu = parseZip(newZip);
  const out = { moved_new: sortedStr(buildMovedIndex(neu)._hashes), moved_old: sortedStr(buildMovedIndex(old)._hashes), matches: [] };
  for (const [t, n, change, fo, fn] of matchObjects(old, neu)) {
    const a = alignObject(t, n, change, fo, fn);
    out.matches.push([t, n, change, fo !== null ? fo === old.families.get(familyKey(t, n)) : null,
      fn !== null ? fn === neu.families.get(familyKey(t, n)) : null, aligned(a, fo, fn)]);
  }
  return out;
}

let p = 0; let bad = 0; let total = 0n; const stats = { cases: 0, objects: 0, containers: 0, pairs: 0, renamed: 0, matched: 0, added: 0, removed: 0, exact: 0, unique: 0, ambiguous: 0, unmatched: 0, near: 0 };
for (let i = 0; i < refs.length; i++) {
  const zs = [];
  for (let k = 0; k < 2; k++) { const n = bin.readUInt32LE(p); zs.push(new Uint8Array(bin.subarray(p + 4, p + 4 + n))); p += 4 + n; }
  const t0 = process.hrtime.bigint();
  let got;
  try { got = run(zs[0], zs[1]); } catch (e) { got = { crash: String(e && e.stack) }; }
  total += process.hrtime.bigint() - t0;
  const ref = refs[i];
  stats.cases++;
  if (labels[i].log.some((l) => l.startsWith("near:"))) stats.near++;
  for (const m of ref.matches) {
    stats.objects++;
    for (const c of m[5].containers) { stats.containers++; stats[c.match]++; for (const q of c.pairs) { stats.pairs++; stats[q[2]]++; } }
  }
  if (!isDeepStrictEqual(got, ref)) {
    bad++;
    if (bad <= Number(maxShown || 5)) console.log("MISMATCH", i, JSON.stringify(labels[i]), "\n py:", JSON.stringify(ref).slice(0, 1500), "\n ts:", JSON.stringify(got).slice(0, 1500));
  }
}
console.log(JSON.stringify({ ...stats, bad, port_seconds: Number(total) / 1e9 }));
