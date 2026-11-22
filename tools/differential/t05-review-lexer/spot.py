import dataclasses, json, sys
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex
srcs = []
for cp in [0x130, 0x131, 0x17f, 0x212a, 0x4b, 0xe4]:
    srcs.append("EXEC SQL.\n  x = 1\n" + chr(cp) + "ENDEXEC.\nWRITE 'a'.\n")
for sep in ["\x85", "\x1c", " \u3000 ", "\ufeff", "\u200b"]:
    srcs.append("EXEC SQL.\nENDEXEC" + sep + ".\nWRITE 'a'.\n")
for body in ["#EC\ufeffCI_X", "#EC CI_X\x85Y", "#EC\x1cci_x", "#EC\u3000ci_y\ufeffz", "#EC CI_\xdf"]:
    srcs.append('WRITE a. "' + body + "\n")
g = "\u0264"
srcs.append("DATA " + g + " TYPE i ##" + g + '. "#EC ' + g + "\n")
srcs.append("DATA " + g + "\xdf TYPE i ##stra\xdfe[x].\n")
json.dump([[s, [dataclasses.asdict(x) for x in lex(s)]] for s in srcs], sys.stdout)
