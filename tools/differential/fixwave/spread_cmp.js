// Compares the port's results on the four spread shapes with the reference's dumps (spread_ref.py).
// usage: node spread_cmp.js <build> <ref-dir> <n>
const fs = require("node:fs"); const { isDeepStrictEqual } = require("node:util");
const B = process.argv[2]; const R = process.argv[3]; const n = Number(process.argv[4]);
const { lex } = require(B + "/lang/lexer.js"); const { splitContainers } = require(B + "/lang/containers.js");
const ids = ["A", "B", "C"];
const shapes = {
  forms: "FORM a. ENDFORM.\n".repeat(n),
  orphan_pragmas: "DATA: " + Array.from({ length: n }, (_, i) => "##" + ids[i % 3] + " ").join("") + ", b.\n",
  element_pragmas: "DATA: a " + Array.from({ length: n }, (_, i) => "##" + ids[i % 3] + " ").join("") + ", b.\n",
  element_pseudo: "DATA: a\n" + Array.from({ length: n }, (_, i) => '"#EC ' + ids[i % 3] + "\n").join("") + "  , b.\n",
};
for (const [name, src] of Object.entries(shapes)) {
  const t = performance.now(); let got;
  try {
    const st = lex(src);
    got = name === "forms" ? splitContainers(st).map((c) => ({ kind: c.kind, name: c.name, n: c.statements.length, blocks: c.blocks, first: c.statements[0] })) : st;
  } catch (e) { got = String(e); }
  const want = JSON.parse(fs.readFileSync(`${R}/${name}_${n}.json`, "utf8"));
  console.log(name, n, isDeepStrictEqual(JSON.parse(JSON.stringify(got)), want) ? "EQUAL" : "DIFFERENT " + String(got).slice(0, 80), (performance.now() - t).toFixed(0) + " ms");
}
