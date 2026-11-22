"""Reference statements for one line of n times "EXEC SQL. ENDEXEC. " (fix wave, step 4).
usage: execline_ref.py n ...   prints n, the time, the number of statements and the distinct statement summaries."""
import sys, time
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex  # noqa: E402
for n in map(int, sys.argv[1:]):
    src = "EXEC SQL. ENDEXEC. " * n
    t = time.perf_counter(); st = lex(src); secs = time.perf_counter() - t
    kinds = sorted({(s.raw, s.tokens, s.line_start, s.line_end, s.pragmas, s.pseudo_comments, s.comments, s.opaque) for s in st})
    print(n, f"{secs:.3f}s", len(st), kinds)
