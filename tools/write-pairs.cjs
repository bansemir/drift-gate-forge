// Writes before/after pairs of abapGit ZIP files to a folder, to attach on the demo site (final fix
// wave, phase A: the download check of the final review's I3 and the large run of Task 14's exit
// check). The archives are the cost shapes of src/app/forge/costShapes.ts, built by the very
// builders the dev-only cost job runs on Forge, so the site and the cost table see identical bytes.
//
// Usage: compile the sources with tsc into a folder outside the repository, then
//   NODE_PATH=<repo>/node_modules node tools/write-pairs.cjs <build-folder> <out-folder> [--audit] [shape ...]
// for example
//   npx tsc --outDir <build-folder> --noEmit false --sourceMap false --declaration false
//   NODE_PATH=$PWD/node_modules node tools/write-pairs.cjs <build-folder> <out-folder> --audit
// The shapes default to the two pairs of the fix wave:
//   bulk1000   1,000 programs (FAIL, REVIEW, PASS objects), the larger archive about 19 MB
//   mixed1000  the same 1,000 programs without the comment text, about 1.4 MB per archive
// Each shape gives <shape>-old.zip and <shape>-new.zip. One JSON line per shape names both files with
// their size, SHA-256, members and uncompressed bytes, checks them against the engine's per-archive
// limit (DEFAULT_LIMITS.max_zip_bytes) with validateArchive, and with --audit also runs the engine
// once and adds the wave verdict and the objects by verdict.
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { createHash } = require("node:crypto");

const args = process.argv.slice(2);
const audit = args.includes("--audit");
const [buildDir, outDir, ...shapeIds] = args.filter((a) => a !== "--audit");
if (!buildDir || !outDir) {
  console.error("usage: node tools/write-pairs.cjs <build-folder> <out-folder> [--audit] [shape ...]");
  process.exit(2);
}
const src = (p) => require(path.resolve(buildDir, "src", p));
const { COST_SHAPES, sourceBytes } = src("app/forge/costShapes.js");
const { DEFAULT_LIMITS, defaultWaveConfig, runAudit, validateArchive } = src("engine/index.js");
const { unzipSync } = require("fflate");

const members = (zip) => {
  let n = 0;
  unzipSync(zip, { filter: () => ((n += 1), false) });
  return n;
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

fs.mkdirSync(outDir, { recursive: true });
for (const id of shapeIds.length > 0 ? shapeIds : ["bulk1000", "mixed1000"]) {
  const shape = COST_SHAPES.find((s) => s.id === id);
  if (!shape) {
    console.error(`unknown shape ${id}; known: ${COST_SHAPES.map((s) => s.id).join(", ")}`);
    process.exit(2);
  }
  const input = shape.build();
  const files = {};
  for (const side of ["old", "new"]) {
    const bytes = input[side];
    validateArchive(bytes, side);
    const file = path.join(outDir, `${id}-${side}.zip`);
    fs.writeFileSync(file, bytes);
    files[side] = { file, bytes: bytes.length, sha256: sha256(bytes), members: members(bytes), sourceBytes: sourceBytes(bytes) };
  }
  const line = { shape: id, describe: shape.describe, maxZipBytes: DEFAULT_LIMITS.max_zip_bytes, ...files };
  if (audit) {
    const result = runAudit(input.old, input.new, defaultWaveConfig());
    const verdicts = { fail: 0, review: 0, pass: 0 };
    for (const o of result.objects) verdicts[o.verdict] += 1;
    Object.assign(line, { waveVerdict: result.wave_verdict, objects: result.objects.length, verdicts });
  }
  console.log(JSON.stringify(line));
}
