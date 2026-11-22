import sys, json, dataclasses
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex
from app.lang.normalizer import normalize_tokens
def show(c):
    out = [(s.raw, s.tokens, s.line_start, s.line_end, s.pragmas, s.pseudo_comments, s.comments, s.opaque) for s in lex(c)]
    print(ascii(c)); [print("   ", ascii(o)) for o in out]
for cp in (0x130, 0x131, 0x17f, 0x212a, 0xe4, 0x4b):
    show("EXEC SQL.\n  x = 1\n" + chr(cp) + "ENDEXEC.\nWRITE 'a'.\n")
for sep in ("\x85", "\x1c", "\ufeff", "\u200b", " \u3000 "):
    show("EXEC SQL.\nENDEXEC" + sep + ".\nWRITE 'a'.\n")
for body in ("#EC\ufeffCI_X", "#EC CI_X\x85Y", "#EC\x1cci_x", "#EC\u3000ci_y\ufeffz", "#EC CI_\xdf"):
    show("WRITE a. \"" + body + "\n")
show("DATA \u0264 TYPE i ##\u0264. \"#EC \u0264\n")
show("DATA \u0264\xdf TYPE i ##stra\xdfe[x].\n")
print(ascii(normalize_tokens(["@\u0264", "\xdf", "'\u0264'", "lt", "@@", ","])))
