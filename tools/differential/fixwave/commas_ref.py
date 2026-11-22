"""Reference statements for the rstrip(",") shapes of the fix wave (step 3).
usage: commas_ref.py [n ...]   prints the small cases, then for each n the statements of DATA: x( + n commas + )."""
import dataclasses, json, sys, time
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex  # noqa: E402
SMALL = ["DATA: a, b.", "DATA: f( 1,,,", "DATA: g( 1, 2 ,, ,", "DATA: h(,,x,,\n", "DATA: k , , l.", "DATA:\n  m ,\n  n."]
for src in SMALL:
    print(json.dumps({"src": src, "out": [[s.raw, list(s.tokens), s.line_start, s.line_end] for s in lex(src)]}, ensure_ascii=True))
for n in map(int, sys.argv[1:]):
    src = "DATA: x(" + "," * n + ")."
    t = time.perf_counter(); st = lex(src); secs = time.perf_counter() - t
    d = [dataclasses.asdict(s) for s in st]
    print(n, f"{secs:.3f}s", json.dumps([{k: (v if k != "raw" else [len(v), v[:12], v[-12:]]) for k, v in x.items()} for x in d], ensure_ascii=True))
