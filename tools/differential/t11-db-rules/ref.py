"""Runs the reference's pipeline up to the two DB detectors on every generated case and writes one
JSON line per case (scratch only). usage: ref.py <cases.bin> <out.jsonl>"""
import json
import struct
import sys
import time

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.engines.align import WaveContext, align_object  # noqa: E402
from app.engines.detectors import DETECTOR_REGISTRY, load_all  # noqa: E402
from app.engines.moved_index import MovedIndex  # noqa: E402
from app.engines.object_matcher import match_objects  # noqa: E402
from app.models.enums import ObjectChange  # noqa: E402
from app.parsers.zip_reader import parse_zip  # noqa: E402

load_all()
ORDER, WHERE = DETECTOR_REGISTRY["db_order_by"], DETECTOR_REGISTRY["db_where_conjunct"]


def run(old_zip, new_zip, timing):
    old, new = parse_zip(old_zip), parse_zip(new_zip)
    matches = match_objects(old, new)
    ctx = WaveContext(moved_index=MovedIndex.build(new), moved_index_old=MovedIndex.build(old))
    out = []
    for obj_type, obj_name, change, fo, fn in matches:
        if change is ObjectChange.UNCHANGED:
            continue
        a = align_object(obj_type, obj_name, change, fo, fn)
        t = time.perf_counter()
        o = ORDER(a, ctx)
        w = WHERE(a, ctx)
        timing[0] += time.perf_counter() - t
        out.append([obj_type.value, obj_name, change.value,
                    [f.model_dump(mode="json") for f in o], [f.model_dump(mode="json") for f in w]])
    return out


def main():
    blob = open(sys.argv[1], "rb").read()
    p, timing = 0, [0.0]
    with open(sys.argv[2], "w") as fo:
        while p < len(blob):
            zs = []
            for _ in range(2):
                (n,) = struct.unpack("<L", blob[p:p + 4]); zs.append(blob[p + 4:p + 4 + n]); p += 4 + n
            fo.write(json.dumps(run(*zs, timing), ensure_ascii=True) + "\n")
    print(f"ref detectors: {timing[0]:.2f}s", file=sys.stderr)


main()
