"""Runs the reference's route validation and run_audit on every generated case (scratch only).
usage: ref14.py <cases.bin> <out.jsonl>"""
import json, struct, sys, time
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from fastapi import HTTPException  # noqa: E402
from app.api.routes import _ensure_readable_zip  # noqa: E402
from app.engines.pipeline import run_audit  # noqa: E402
from app.models.request import WaveConfig  # noqa: E402


def main():
    blob = open(sys.argv[1], "rb").read()
    p, t_audit = 0, 0.0
    with open(sys.argv[2], "w") as fo:
        while p < len(blob):
            parts = []
            for _ in range(3):
                (n,) = struct.unpack("<L", blob[p:p + 4]); parts.append(blob[p + 4:p + 4 + n]); p += 4 + n
            old, new, cfg = parts[0], parts[1], json.loads(parts[2])
            rec = {"route": None, "audit": None, "raises": None}
            try:
                _ensure_readable_zip(old, "old_zip")
                _ensure_readable_zip(new, "new_zip")
            except HTTPException as exc:
                rec["route"] = exc.detail["code"]
            t = time.perf_counter()
            try:
                rec["audit"] = run_audit(old, new, WaveConfig(**cfg)).model_dump(mode="json")
            except Exception as exc:  # noqa: BLE001
                rec["raises"] = type(exc).__name__
            t_audit += time.perf_counter() - t
            fo.write(json.dumps(rec, ensure_ascii=True) + "\n")
    print(f"ref run_audit: {t_audit:.2f}s", file=sys.stderr)


main()
