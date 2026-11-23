// The cost shapes of ruling F12 on the build machine (plan 2, Task 8): the same builders as the
// dev-only cost job on Forge (src/app/forge/costShapes.ts), the same executeRun, with the in-memory
// store and fakes instead of Forge SQL and Jira. One shape per process, as the README's table.
//
// Usage: compile the sources with tsc into a folder outside the repository, then
//   NODE_PATH=<repo>/node_modules /usr/bin/time -l node tools/cost-local.cjs <build-folder> <shape>
// where <build-folder> holds src/ as tsc wrote it, for example
//   npx tsc --outDir <build-folder> --noEmit false --sourceMap false --declaration false
// It prints one JSON line: build time, executeRun time, the store's share, the verdict and counts,
// and the memory of the process (memoryUsage and the peak resident set so far).
"use strict";
const path = require("node:path");

const [, , buildDir, shapeId] = process.argv;
if (!buildDir || !shapeId) {
  console.error("usage: node tools/cost-local.cjs <build-folder> <shape>");
  process.exit(2);
}
const src = (p) => require(path.resolve(buildDir, "src", p));
const { COST_SHAPES, sourceBytes } = src("app/forge/costShapes.js");
const { executeRun } = src("app/usecases/executeRun.js");
const { makeDeps } = src("app/testing/fakes.js");
const { MemoryStore } = src("app/testing/memoryStore.js");
const { defaultWaveConfig, CATALOG_VERSION, ENGINE_VERSION } = src("engine/index.js");

const MB = 1024 * 1024;
const r1 = (n) => Math.round((n / MB) * 10) / 10;
function memory() {
  const m = process.memoryUsage();
  return { rssMB: r1(m.rss), heapUsedMB: r1(m.heapUsed), maxRssMB: r1(process.resourceUsage().maxRSS * 1024) };
}

async function main() {
  const base = makeDeps({ store: new MemoryStore() });
  let input;
  const t0 = performance.now();
  if (shapeId === "demo") input = { old: base.demo.old, new: base.demo.new };
  else {
    const shape = COST_SHAPES.find((s) => s.id === shapeId);
    if (!shape) throw new Error(`unknown shape ${shapeId}`);
    input = shape.build();
  }
  const buildMs = Math.round(performance.now() - t0);
  const built = memory();
  const run = {
    id: "cost-local", issueId: "cost-local", issueKey: "COST-1", projectId: "cost-project", status: "queued", isDemo: true, demoStep: 1,
    startedBy: "local", startedAt: base.clock.now(), claimedAt: null, finishedAt: null, config: defaultWaveConfig(),
    oldAttachmentId: null, newAttachmentId: null, oldName: "old.zip", newName: "new.zip", sha256Old: "", sha256New: "",
    identicalInputs: false, catalogVersion: CATALOG_VERSION, engineVersion: ENGINE_VERSION, waveVerdict: null, auditHeader: null, objectsTotal: null,
    errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null,
  };
  await base.store.createRun(run);
  const deps = { ...base, demo: { old: input.old, new: input.new, fixed: input.new } };
  const t1 = performance.now();
  const result = await executeRun(deps, run.id);
  const totalMs = Math.round(performance.now() - t1);
  const end = await base.store.getRun(run.id);
  const header = await base.store.getRunHeader(run.id);
  const stats = header ? header.stats : null;
  const rows = await base.store.listObjectRows(run.id);
  console.log(JSON.stringify({
    shape: shapeId, node: process.version, oldBytes: input.old.length, newBytes: input.new.length,
    oldSourceBytes: sourceBytes(input.old), newSourceBytes: sourceBytes(input.new), buildMs, built,
    result, totalMs, status: end && end.status, waveVerdict: end && end.waveVerdict, errorCode: end && end.errorCode,
    objects: stats ? stats.objects_total : -1, fail: stats ? stats.findings_fail : -1, review: stats ? stats.findings_review : -1,
    info: stats ? stats.findings_info : -1, rows: rows.length, memory: memory(),
    log: base.log.entries.map((e) => e.event),
  }));
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
