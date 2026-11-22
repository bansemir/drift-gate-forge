"""Runs the reference's parse_zip, match_objects, MovedIndex.build and align_object on every
generated case and writes one JSON line per case (scratch only).
usage: ref.py <cases.bin> <out.jsonl>"""
import json
import struct
import sys
import time

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.engines.align import align_object, fail_capable  # noqa: E402
from app.engines.moved_index import MovedIndex  # noqa: E402
from app.engines.object_matcher import match_objects  # noqa: E402
from app.parsers.zip_reader import parse_zip  # noqa: E402


def stmt(s):
    return [s.raw, s.tokens, s.normalized, s.keyword, s.line_start, s.line_end, s.pragmas,
            s.pseudo_comments, s.chain_head, s.comments, s.opaque]


def cont(c):
    if c is None:
        return None
    return {"kind": c.kind, "name": c.name, "statements": [stmt(s) for s in c.statements],
            "blocks": [[b.kind, b.open_index, b.close_index] for b in c.blocks]}


def index_of(st, c):
    if st is None:
        return -1
    if c is None:
        return "NO-CONTAINER"
    for k, x in enumerate(c.statements):
        if x is st:
            return k
    return "NOT-FOUND"


def aligned(a, fam_old, fam_new):
    return {"obj_type": a.obj_type.value, "obj_name": a.obj_name, "change": a.change.value,
            "fo": a.family_old is fam_old, "fn": a.family_new is fam_new,
            "containers": [{"name": c.name, "kind": c.kind, "match": c.match.value, "file": c.file,
                            "old": cont(c.old), "new": cont(c.new),
                            "pairs": [[index_of(p.old, c.old), index_of(p.new, c.new), p.confidence.value,
                                       fail_capable(c, p)] for p in c.pairs]}
                           for c in a.containers]}


def run(old_zip, new_zip):
    old, new = parse_zip(old_zip), parse_zip(new_zip)
    out = {"moved_new": sorted(MovedIndex.build(new)._hashes),
           "moved_old": sorted(MovedIndex.build(old)._hashes), "matches": []}
    for obj_type, obj_name, change, fo, fn in match_objects(old, new):
        a = align_object(obj_type, obj_name, change, fo, fn)
        out["matches"].append([obj_type.value, obj_name, change.value,
                               fo is old.families.get((obj_type, obj_name)) if fo is not None else None,
                               fn is new.families.get((obj_type, obj_name)) if fn is not None else None,
                               aligned(a, fo, fn)])
    return out


def main():
    blob = open(sys.argv[1], "rb").read()
    p, total = 0, 0.0
    with open(sys.argv[2], "w") as fo:
        while p < len(blob):
            zs = []
            for _ in range(2):
                (n,) = struct.unpack("<L", blob[p:p + 4]); zs.append(blob[p + 4:p + 4 + n]); p += 4 + n
            t = time.perf_counter()
            rec = run(*zs)
            total += time.perf_counter() - t
            fo.write(json.dumps(rec, ensure_ascii=True) + "\n")
    print(f"ref: {total:.2f}s", file=sys.stderr)


main()
