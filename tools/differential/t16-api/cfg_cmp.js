const { validateWaveConfig } = require("./build/models/request.js");
const cases = require(process.argv[2] || "./cfg_cases.json");
let ok = 0, bad = 0, acc = 0, rej = 0; const classes = {};
for (const c of cases) {
  let port; // {ok, values}
  let parsed;
  try { parsed = JSON.parse(c.text); } catch { parsed = undefined; port = { ok: false, why: "json" }; }
  if (!port) {
    try { port = { ok: true, values: validateWaveConfig(parsed) }; }
    catch (e) { port = { ok: false, why: e.code === "invalid_config" ? "cfg" : "OTHER:" + e }; }
  }
  const same = port.ok === c.ok && (!c.ok || JSON.stringify(port.values) === JSON.stringify(c.values));
  if (same) { ok++; if (c.ok) acc++; else { rej++; classes[port.why] = (classes[port.why] ?? 0) + 1; } }
  else { bad++; if (bad < 15) console.log("MISMATCH", JSON.stringify(c), JSON.stringify(port)); }
}
console.log({ total: cases.length, same: ok, mismatches: bad, accepted: acc, rejected: rej, classes });
