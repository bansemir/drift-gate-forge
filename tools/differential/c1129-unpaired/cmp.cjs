// Compares the port's runAudit with the reference's recorded WaveAudit for every case of gen.py.
// usage: NODE_PATH=<repo>/node_modules node cmp.cjs <build-folder> <cases.jsonl>
// <build-folder> holds src/ as `npx tsc --outDir <build-folder> --noEmit false` wrote it.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const [, , buildDir, casesPath] = process.argv;
const engine = require(path.resolve(buildDir, "src/engine/index.js"));

function canon(value) {
  if (Array.isArray(value)) return value.map(canon);
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canon(value[key]);
    return out;
  }
  return value;
}

async function main() {
  let cases = 0;
  let different = 0;
  const rl = readline.createInterface({ input: fs.createReadStream(casesPath), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line === "") continue;
    const c = JSON.parse(line);
    const got = JSON.parse(JSON.stringify(engine.runAudit(
      new Uint8Array(Buffer.from(c.old, "base64")), new Uint8Array(Buffer.from(c.new, "base64")), engine.defaultWaveConfig())));
    const want = c.audit;
    delete got.footer.app_version;
    delete want.footer.app_version;
    cases += 1;
    if (JSON.stringify(canon(got)) !== JSON.stringify(canon(want))) {
      different += 1;
      if (different <= 3) {
        console.log(`case ${c.n} differs`);
        const a = canon(got).objects, b = canon(want).objects;
        for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
          if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) {
            console.log("  port:     ", JSON.stringify(a[i] && a[i].findings.map((f) => [f.rule_id, f.severity, f.evidence.line_start, f.evidence.new_excerpt])).slice(0, 600));
            console.log("  reference:", JSON.stringify(b[i] && b[i].findings.map((f) => [f.rule_id, f.severity, f.evidence.line_start, f.evidence.new_excerpt])).slice(0, 600));
          }
        }
      }
    }
  }
  console.log(`cmp: ${cases} cases, ${different} different`);
  process.exit(different === 0 ? 0 : 1);
}
main();
