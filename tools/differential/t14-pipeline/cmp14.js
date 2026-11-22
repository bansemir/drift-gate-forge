// Runs the port's runAudit on every generated case and compares the complete WaveAudit with the
// reference's (only footer.app_version may differ). usage: node cmp14.js <cases.bin> <labels.jsonl> <ref.jsonl> [maxShown] [buildDir]
const fs = require("node:fs"); const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const B = process.argv[6] || path.join(__dirname, "..", "build");
const { runAudit } = require(path.join(B, "engines/pipeline.js"));
const { ENGINE_VERSION } = require(path.join(B, "version.js"));
const [binPath, labelPath, refPath, maxShown] = process.argv.slice(2);
const bin = fs.readFileSync(binPath);
const labels = fs.readFileSync(labelPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const refs = fs.readFileSync(refPath, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
let p = 0; let bad = 0; let portNs = 0n;
const st = {};
const bump = (k, n = 1) => { st[k] = (st[k] || 0) + n; };
for (let i = 0; i < refs.length; i++) {
  const parts = [];
  for (let k = 0; k < 3; k++) { const n = bin.readUInt32LE(p); parts.push(new Uint8Array(bin.subarray(p + 4, p + 4 + n))); p += 4 + n; }
  const cfg = JSON.parse(Buffer.from(parts[2]).toString("utf8"));
  const ref = refs[i];
  let got; let err = null;
  const t0 = process.hrtime.bigint();
  try { got = JSON.parse(JSON.stringify(runAudit(parts[0], parts[1], cfg))); } catch (e) { err = e; }
  portNs += process.hrtime.bigint() - t0;
  bump("cases");
  let ok;
  if (err) {
    bump(`port refused ${err.code || err.name}`);
    ok = ref.route !== null || ref.raises !== null; // the port may refuse only what the reference's route refuses
    if (ref.route === null && ref.raises === null) bump("port refused an archive the reference route accepts");
  } else if (ref.audit === null) {
    ok = false; bump(`reference raised ${ref.raises}`);
  } else {
    if (got.footer.app_version !== ENGINE_VERSION) ok = false;
    got.footer.app_version = ref.audit.footer.app_version;
    ok = isDeepStrictEqual(got, ref.audit);
    if (ref.route !== null) bump(`route refuses but run_audit returns (${ref.route})`);
    const a = ref.audit;
    bump(`wave ${a.wave_verdict}`);
    if (a.objects.length === 0) bump("waves without objects");
    bump("objects", a.objects.length);
    bump(`policy dropped`, a.policy_result.dropped.length);
    if (a.policy_result.dropped.length) bump("waves with dropped findings");
    bump(`profile ${JSON.stringify(a.policy_result.profile_name)}`);
    bump("serializer warnings", a.footer.serializer_warnings_en.length);
    for (const o of a.objects) {
      bump(`object ${o.obj_type === "UNKNOWN" ? "UNKNOWN" : "audited"} ${o.change} ${o.verdict}`);
      if (o.obj_type !== "UNKNOWN" && o.not_audited_reason_en) {
        bump("degraded objects");
        const m = o.not_audited_reason_en.includes("does not contain"), u = o.not_audited_reason_en.includes("could not be decoded");
        bump(`degraded ${m ? "missing" : ""}${m && u ? "+" : ""}${u ? "undecodable" : ""}`);
        if (o.verdict === "review" && o.findings.every((f) => f.severity !== "review" && f.severity !== "fail")) bump("degraded raised PASS->REVIEW");
      }
      if (o.format_drift.length) bump("objects with format drift");
      if (o.format_drift.some((n) => n.downgrade)) bump("objects with downgrade note");
      for (const f of o.findings) {
        bump(`finding ${f.rule_id} ${f.severity}`);
        if (f.detail_en.includes("[downgraded: serializer format drift")) bump("findings downgraded (format drift)");
        if (f.detail_en.includes("[downgraded: this finding's source file")) bump("findings degraded (capped)");
      }
    }
  }
  if (!ok) {
    bad++;
    if (bad <= Number(maxShown || 3)) console.log("MISMATCH", i, JSON.stringify(labels[i]), err ? String(err.stack) : "", "\n py:", JSON.stringify(ref).slice(0, 2500), "\n ts:", JSON.stringify(got || null).slice(0, 2500));
  }
}
const sorted = Object.fromEntries(Object.entries(st).sort(([a], [b]) => (a < b ? -1 : 1)));
console.log(JSON.stringify({ ...sorted, bad, port_runaudit_seconds: Number(portNs) / 1e9 }, null, 1));
