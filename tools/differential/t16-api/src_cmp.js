const fs = require("fs");
const { zipSync } = require("/Library/Vibes/toolkit/drift-gate-forge/node_modules/fflate");
const engine = require("./build/index.js");
const lines = fs.readFileSync("src_pairs.jsonl", "utf8").split("\n").filter(Boolean);
// deterministic sample
let seed = 99; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const sample = lines.filter(() => rnd() < Number(process.argv[2] || 0.03)).map((l) => JSON.parse(l));
const enc = new TextEncoder();
const DOT = enc.encode('<?xml version="1.0" encoding="utf-8"?>\n<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA><STARTING_FOLDER>/src/</STARTING_FOLDER><FOLDER_LOGIC>PREFIX</FOLDER_LOGIC></DATA></asx:values></asx:abap>\n');
const zip = (fname, text) => zipSync({ ".abapgit.xml": DOT, ["src/" + fname]: enc.encode(text) }, { level: 6, mtime: new Date(1980, 0, 1) });
let same = 0, diff = 0; const verdicts = {}, changes = {}, rules = new Set(), variants = {};
for (const r of sample) {
  const fname = r.name.toLowerCase() + "." + r.type.toLowerCase() + ".abap";
  const single = engine.checkObjectPair(r.type, r.name, r.old, r.new).object;
  const full = engine.runAudit(zip(fname, r.old), zip(fname, r.new), engine.defaultWaveConfig());
  if (full.objects.length !== 1) { console.log("NOT ONE OBJECT", r.src, full.objects.length); diff++; continue; }
  if (JSON.stringify(single) === JSON.stringify(full.objects[0])) same++; else { diff++; if (diff < 5) console.log("DIFF", r.src, r.variant, JSON.stringify(single).slice(0, 300), JSON.stringify(full.objects[0]).slice(0, 300)); }
  verdicts[single.verdict] = (verdicts[single.verdict] || 0) + 1;
  changes[single.change] = (changes[single.change] || 0) + 1;
  variants[r.variant] = (variants[r.variant] || 0) + 1;
  for (const f of single.findings) rules.add(f.rule_id);
}
console.log({ cases: sample.length, same, diff, verdicts, changes, rules: [...rules].sort(), variants });
