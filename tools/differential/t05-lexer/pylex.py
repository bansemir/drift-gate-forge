import sys, json, dataclasses
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex, _PSEUDO_RE, _ENDEXEC_RE
from app.lang.normalizer import normalize_tokens
cases = [
    "EXEC SQL.\n  x = 1\n\u017fENDEXEC.\nWRITE 'a'.\n",
    "EXEC SQL.\n  x = 1\nENDEXEC\x85.\nWRITE 'a'.\n",
    "EXEC SQL.\n  x = 1\nENDEXEC\ufeff.\nWRITE 'a'.\n",
    "WRITE a. \"#EC\ufeffCI_X\n",
    "WRITE a. \"#EC CI_X\x85Y\n",
    "WRITE a. \"#EC\x1cci_x\n",
    "DATA \u0264 TYPE i ##\u0264. \"#EC \u0264\n",
]
for c in cases:
    out = [dataclasses.asdict(s) for s in lex(c)]
    print(json.dumps({"src": c, "out": out}, ensure_ascii=True))
