"""Reference side, pipeline audits: run_audit on every case of a .bin (u32 len + old, new, config JSON), then
render_markdown(audit, en/de). Writes jsonl {audit, en, de} (audit = model_dump(mode='json')); a case whose
run_audit raises is {raises}. usage: ref15.py <cases.bin> <out.jsonl>"""
import json, struct, sys, time
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.engines.pipeline import run_audit  # noqa: E402
from app.formatter.output import render_markdown  # noqa: E402
from app.models.enums import Language  # noqa: E402
from app.models.request import WaveConfig  # noqa: E402

blob = open(sys.argv[1], "rb").read()
p, t_r = 0, 0.0
with open(sys.argv[2], "w") as fo:
    while p < len(blob):
        parts = []
        for _ in range(3):
            (n,) = struct.unpack("<L", blob[p:p + 4]); parts.append(blob[p + 4:p + 4 + n]); p += 4 + n
        try:
            cfg = WaveConfig.model_validate_json(parts[2])
        except Exception:
            cfg = WaveConfig(**json.loads(parts[2]))
        try:
            audit = run_audit(parts[0], parts[1], cfg)
        except Exception as exc:  # noqa: BLE001
            fo.write(json.dumps({"raises": type(exc).__name__}) + "\n"); continue
        t = time.perf_counter()
        en = render_markdown(audit, Language.EN); de = render_markdown(audit, Language.DE)
        t_r += time.perf_counter() - t
        fo.write(json.dumps({"audit": audit.model_dump(mode="json"), "en": en, "de": de}, ensure_ascii=True) + "\n")
print(f"ref render_markdown x2: {t_r:.2f}s", file=sys.stderr)
