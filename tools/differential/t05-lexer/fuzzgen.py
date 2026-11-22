import sys, json, random, dataclasses
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex, find_blocks
FRAGS = ["DATA", "data", ":", ",", ".", " ", "  ", "\n", "\r\n", "\r", "\t", "\xa0", "\u2028", "\x85", "\x1c", "\ufeff",
         "'", "`", "|", "{", "}", "\\", "''", "``", '"', '"#EC ci_x', '"#EC\u3000y', "*", "* c", "(", ")", "( ", " )",
         "##NEEDED", "##p[x]", "## ", "@", "@lv", "lt", "EQ", "ne", "EXEC SQL", "exec sql.", "ENDEXEC", "endexec .",
         "\u017fENDEXEC.", "ENDEXEC\x85.", "SELECT", "ENDSELECT", "LOOP", "ENDLOOP", "IF", "ENDIF", "INTO", "TABLE",
         "PACKAGE SIZE", "SINGLE", "COUNT(", "\xdf", "\u0264", "\U0001F600", "x", "lv_a", "1", "WRITE", "|a{ b }c|", "a.b",
         "\u01c5", "CORRESPONDING FIELDS OF", "APPENDING", "DO", "ENDDO", "CASE", "ENDCASE", "WHILE", "ENDWHILE", "-", "="]
rng = random.Random(int(sys.argv[2]))
with open(sys.argv[1], "w", encoding="ascii") as f:
    for _ in range(int(sys.argv[3])):
        src = "".join(rng.choice(FRAGS) for _ in range(rng.randint(0, 60)))
        st = lex(src)
        out = {"src": src, "lex": [dataclasses.asdict(s) for s in st],
               "blocks": [dataclasses.asdict(b) for b in find_blocks(st)]}
        f.write(json.dumps(out, ensure_ascii=True) + "\n")
