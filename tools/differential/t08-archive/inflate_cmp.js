// Compares inflateRaw with zlib on raw streams (scratch only).
// A probe copy of the compiled archiveGuard.js reports the length it reached instead of throwing on
// a size mismatch, so an undetected zlib error is visible as a returned length.
const fs = require("node:fs"); const path = require("node:path"); const crypto = require("node:crypto");
const B = path.join(__dirname, "build/parsers");
const src = fs.readFileSync(path.join(B, "archiveGuard.js"), "utf8");
const needle = "if (outLen !== size)";
if (src.split(needle).length !== 2) throw new Error("probe: needle not found once");
fs.writeFileSync(path.join(B, "archiveGuardProbe.js"), src.replace(needle, "if (outLen !== size) return { short: outLen }; if (false)"));
const probe = require(path.join(B, "archiveGuardProbe.js"));
const real = require(path.join(B, "archiveGuard.js"));
const [binPath, refPath, maxShown] = process.argv.slice(2);
const bin = fs.readFileSync(binPath);
const refs = fs.readFileSync(refPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const counts = {}; const add = (k) => { counts[k] = (counts[k] || 0) + 1; };
let shown = 0; const show = (...a) => { if (shown++ < Number(maxShown || 10)) console.log(...a); };
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let p = 0;
for (let i = 0; i < refs.length; i++) {
  const n = bin.readUInt32LE(p); const s = new Uint8Array(bin.subarray(p + 4, p + 4 + n)); p += 4 + n;
  const ref = refs[i];
  let reached;
  try { const r = probe.inflateRaw(s, 2 ** 31); reached = r.short !== undefined ? r.short : r.length; } catch (e) { reached = "error"; if (!e.code) throw e; }
  if (ref.error) {
    if (reached === "error") add(`${ref.kind}: both error`);
    else { add(`BAD ${ref.kind}: zlib error, port none`); show("MISSED ERROR", i, ref.msg, Buffer.from(s).toString("hex").slice(0, 200)); }
    continue;
  }
  if (reached === "error") { add(`BAD ${ref.kind}: port error, zlib none`); show("FALSE ERROR", i, JSON.stringify(ref), Buffer.from(s).toString("hex").slice(0, 200)); continue; }
  if (reached !== ref.len) { add(`BAD ${ref.kind}: length`); show("LENGTH", i, reached, JSON.stringify(ref), Buffer.from(s).toString("hex").slice(0, 200)); continue; }
  // the real function with the exact size returns zlib's bytes; one more or one fewer is refused
  let ok = false;
  try { ok = sha(real.inflateRaw(s, ref.len)) === ref.sha; } catch { ok = false; }
  let plus = "accepted"; try { real.inflateRaw(s, ref.len + 1); } catch { plus = "refused"; }
  let minus = "refused"; if (ref.len > 0) { minus = "accepted"; try { real.inflateRaw(s, ref.len - 1); } catch { minus = "refused"; } }
  if (!ok || plus !== "refused" || minus !== "refused") { add(`BAD ${ref.kind}: bytes/bound`); show("BYTES", i, ok, plus, minus); continue; }
  add(`${ref.kind}: same bytes (${ref.eof ? "ended" : "truncated"})`);
}
console.log(JSON.stringify(counts, null, 1));
