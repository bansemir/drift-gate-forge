// Compares parseZip / validateArchive with the reference results (scratch only).
// usage: node cmp.js <cases.bin> <cases.jsonl> <ref.jsonl> [maxShown]
const fs = require("node:fs"); const path = require("node:path"); const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const B = path.join(__dirname, "build");
const { parseZip } = require(path.join(B, "parsers/zipReader.js"));
const { validateArchive } = require(path.join(B, "parsers/archiveGuard.js"));
const { EngineInputError } = require(path.join(B, "util/errors.js"));
const [binPath, labelPath, refPath, maxShown] = process.argv.slice(2);
const bin = fs.readFileSync(binPath);
const labels = fs.readFileSync(labelPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const refs = fs.readFileSync(refPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const enc = (side) => ({
  families: [...side.families.entries()].map(([k, f]) => [...k.split("\u0000"), {
    obj_type: f.obj_type, obj_name: f.obj_name,
    files: [...f.files.entries()].map(([n, b]) => [n, { name: b.name, role: b.role, raw: sha(b.raw), text: b.text, decode_failed: b.decode_failed, had_bom: b.had_bom, had_crlf: b.had_crlf, had_final_newline: b.had_final_newline }]),
    serializer: f.serializer, serializer_version: f.serializer_version, is_aff: f.is_aff }]),
  unknown_files: side.unknown_files, starting_folder: side.starting_folder, folder_logic: side.folder_logic,
  warnings: side.warnings, warnings_de: side.warnings_de,
});
const LIMITS = { max_zip_bytes: 1e12, max_decompressed_bytes: 100 * 1024 * 1024, max_members: 1e9 };
const counts = {}; const add = (k) => { counts[k] = (counts[k] || 0) + 1; };
let shown = 0; const show = (...a) => { if (shown++ < Number(maxShown || 10)) console.log(...a); };
let p = 0;
for (let i = 0; i < refs.length; i++) {
  const n = bin.readUInt32LE(p); const data = new Uint8Array(bin.subarray(p + 4, p + 4 + n)); p += 4 + n;
  const ref = refs[i];
  let got;
  try { got = { result: enc(parseZip(data)) }; } catch (e) { if (e instanceof EngineInputError && e.code === "invalid_zip") got = { raises: true }; else got = { crash: String(e && e.stack) }; }
  let v;
  try { validateArchive(data, "old", LIMITS); v = "ok"; } catch (e) { v = e instanceof EngineInputError ? e.code : "crash:" + String(e); }
  if (got.crash || v.startsWith("crash")) { add("CRASH"); show("CRASH", i, JSON.stringify(labels[i]), got.crash || v); continue; }
  if (v === "ok" && got.raises) { add("BAD validate-ok-but-parse-throws"); show("VALIDATE/PARSE", i, JSON.stringify(labels[i])); }
  // validate cross table (informative)
  const sharedHeader = (() => {
    try {
      const g = require(path.join(B, "parsers/archiveGuard.js"));
      const offs = [...new Set(g.indexByName(g.readCentralDirectory(data)).values())].map((m) => m.offset);
      return new Set(offs).size < offs.length;
    } catch { return false; }
  })();
  const gcls = ref.guard === "ok" && v !== "ok" ? (ref.guard_flags.length ? " " + ref.guard_flags.join("+") : sharedHeader ? " budget (shared header)" : " UNEXPLAINED") : "";
  add(`guard ref=${ref.guard.split(":")[0]} port=${v}${gcls}`);
  if (gcls === " UNEXPLAINED") show("GUARD", i, JSON.stringify(labels[i]));
  if (ref.raises) {
    if (got.raises) add(`both reject (${ref.raises})`);
    else { add("BAD port accepts, ref rejects"); show("PORT-ACCEPTS", i, JSON.stringify(labels[i]), ref.raises, ref.msg); }
  } else if (got.raises) {
    let cls = ref.flags.length ? ref.flags.join("+") : "UNEXPLAINED";
    if (!ref.flags.length) {
      // the work budget: distinct names (members) that share one local header
      try {
        const g = require(path.join(B, "parsers/archiveGuard.js"));
        const targets = [...new Set(g.indexByName(g.readCentralDirectory(data)).values())];
        const offs = targets.map((m) => m.offset);
        if (new Set(offs).size < offs.length) cls = "budget (shared header)";
      } catch { /* not readable */ }
    }
    add(`ref accepts, port rejects: ${cls}`);
    if (!ref.flags.length) show("PORT-REJECTS", i, JSON.stringify(labels[i]));
  } else if (isDeepStrictEqual(got.result, ref.result)) {
    add("both accept, agree");
  } else {
    add("BAD both accept, differ"); show("DIFF", i, JSON.stringify(labels[i]), "\n py:", JSON.stringify(ref.result).slice(0, 600), "\n ts:", JSON.stringify(got.result).slice(0, 600));
  }
}
console.log(JSON.stringify(counts, null, 1));
