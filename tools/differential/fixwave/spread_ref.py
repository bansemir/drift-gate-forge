"""Reference outputs for the four spread shapes of the fix wave (step 2).
usage: spread_ref.py <n> <out-dir>   prints a summary per shape and writes <out-dir>/<shape>_<n>.json"""
import dataclasses
import json
import sys
import time

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.containers import split_containers  # noqa: E402
from app.lang.lexer import lex  # noqa: E402

n, out = int(sys.argv[1]), sys.argv[2]


def shapes(n):
    ids = ["A", "B", "C"]
    yield "forms", "FORM a. ENDFORM.\n" * n
    yield "orphan_pragmas", "DATA: " + "".join("##" + ids[i % 3] + " " for i in range(n)) + ", b.\n"
    yield "element_pragmas", "DATA: a " + "".join("##" + ids[i % 3] + " " for i in range(n)) + ", b.\n"
    yield "element_pseudo", "DATA: a\n" + "".join('"#EC ' + ids[i % 3] + "\n" for i in range(n)) + "  , b.\n"


for name, src in shapes(n):
    t = time.perf_counter()
    st = lex(src)
    if name == "forms":
        res = split_containers(st)
        data = [{"kind": c.kind, "name": c.name, "n": len(c.statements), "blocks": c.blocks,
                 "first": dataclasses.asdict(c.statements[0])} for c in res]
        summary = {"containers": len(res), "first": data[0] if data else None, "last": data[-1] if data else None}
    else:
        data = [dataclasses.asdict(s) for s in st]
        summary = [{k: (v if not isinstance(v, (list, tuple)) or len(v) < 8 else ["len", len(v), list(v[:3])])
                    for k, v in d.items() if k != "raw"} | {"raw_len": len(d["raw"]), "raw_head": d["raw"][:40],
                                                            "raw_tail": d["raw"][-40:]} for d in data]
    secs = time.perf_counter() - t
    with open(f"{out}/{name}_{n}.json", "w") as fh:
        json.dump(data, fh, ensure_ascii=True)
    print(name, n, f"{secs:.2f}s", json.dumps(summary, ensure_ascii=True)[:1500])
