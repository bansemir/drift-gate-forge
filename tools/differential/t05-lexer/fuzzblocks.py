import sys, json, random, dataclasses
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex, find_blocks
STMTS = ["IF x = 1.", "ENDIF.", "LOOP AT lt INTO ls.", "ENDLOOP.", "SELECT * FROM t INTO ls.", "SELECT SINGLE * FROM t INTO ls.",
         "SELECT * FROM t INTO TABLE lt.", "SELECT * FROM t INTO TABLE lt PACKAGE SIZE 10.", "SELECT COUNT( * ) FROM t INTO c.",
         "SELECT COUNT(*) FROM t INTO c.", "SELECT MAX( a ) b FROM t INTO c.", "ENDSELECT.", "DO 3 TIMES.", "ENDDO.", "CASE x.", "ENDCASE.",
         "WHILE x < 3.", "ENDWHILE.", "EXEC SQL.\n SELECT 1 FROM dual\nENDEXEC.", "EXEC SQL. ENDSELECT. ENDEXEC.",
         "SELECT * FROM t INTO CORRESPONDING FIELDS OF TABLE lt.", "SELECT * FROM t INTO CORRESPONDING FIELDS OF ls.",
         "SELECT * FROM t APPENDING TABLE lt.", "select a, b from t into @data(ls).", "COMMIT WORK.", "WRITE: / a, b.",
         "IF: a = 1, b = 2.", "ENDIF: x, y.", "SELECT: * FROM t INTO ls, * FROM u INTO lu.", "lv = 1.", "."]
rng = random.Random(int(sys.argv[2]))
with open(sys.argv[1], "w", encoding="ascii") as f:
    for _ in range(int(sys.argv[3])):
        src = "\n".join(rng.choice(STMTS) for _ in range(rng.randint(0, 25))) + rng.choice(["", "\n"])
        st = lex(src)
        f.write(json.dumps({"src": src, "lex": [dataclasses.asdict(s) for s in st], "blocks": [dataclasses.asdict(b) for b in find_blocks(st)]}, ensure_ascii=True) + "\n")
