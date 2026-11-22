"""Seeded input generator for the task-5 review differential (scratch only)."""
import json
import random
import sys

rng = random.Random(int(sys.argv[2]) if len(sys.argv) > 2 else 5150)
out_path = sys.argv[1]

WS = [" ", "  ", "\t", "\r", "\u2028", "\u0085", "\u00a0", "\u3000", "\u001c", "\u001f",
      "\ufeff", "\u200b", "\x0b", "\x0c", "\u2029", "\u202f"]
UNI = ["\u00df", "\u0264", "\u01c5", "\u0130", "\u0131", "\u017f", "\u212a", "\u00e4",
       "\U0001F600", "\U00010D70", "\U00016EBB", "\u019b", "\ua7cb", "\u1f80", "\u0149"]
SPECIAL = [".", ",", ":", "(", ")", "'", "''", "`", "``", "|", "{", "}", "\\", '"', "*",
           "#", "##", "#EC", "#EC ", '"#EC ', '"#EC\t', "##needed", "##a[b]", "##[x]", "## ",
           "[", "]", "@", "@@", "=", "<>", "-", "_", "1", "x", "lv_a", "&&"]
KW = ["EXEC", "SQL", "EXEC SQL", "exec sql", "Exec  Sql", "ENDEXEC", "endexec", "ENDEXEC.",
      "IF", "ENDIF", "LOOP", "ENDLOOP", "SELECT", "ENDSELECT", "WHILE", "ENDWHILE", "DO",
      "ENDDO", "CASE", "ENDCASE", "INTO", "TABLE", "SINGLE", "PACKAGE", "SIZE", "COUNT",
      "CORRESPONDING", "FIELDS", "OF", "APPENDING", "EQ", "lt", "ge", "DATA", "WRITE",
      "constructor", "__proto__", "hasOwnProperty"]
NL = ["\n", "\n", "\r\n", "\n\n"]


def soup(n):
    parts = []
    for _ in range(n):
        r = rng.random()
        if r < 0.30:
            parts.append(rng.choice(SPECIAL))
        elif r < 0.50:
            parts.append(rng.choice(KW))
        elif r < 0.68:
            parts.append(rng.choice(WS[:3]) if rng.random() < 0.7 else rng.choice(WS))
        elif r < 0.78:
            parts.append(rng.choice(NL))
        elif r < 0.86:
            parts.append(rng.choice(UNI))
        elif r < 0.90 and rng.random() < 0.05:
            parts.append("\ud800")  # rare lone surrogate
        else:
            parts.append(rng.choice(["a", "b", "mara", "matnr", "lt_x", "ls_y", "0", "42"]))
    return "".join(parts)


def endexec_variant():
    pre = rng.choice(["", "", " ", "  ", "x", "_", "1", "\u017f", "\u0130", "\u0131", "\u212a",
                      "K", "\u00e4", "\U0001F600", ".", "'", '"', "*", "\u00df"])
    word = rng.choice(["ENDEXEC", "endexec", "EndExec", "ENDEXE", "ENDEXECX", "END EXEC"])
    sep = rng.choice(["", "", " ", "\t", "\u0085", "\u001c", "\ufeff", "\u200b", "\u3000",
                      "  \u2028 ", "\u00a0"])
    tail = rng.choice([".", ".", ". WRITE a.", '. "#EC CI_X', ".\"#EC  ci_y z", ",", "", ". DATA: a, b."])
    return pre + word + sep + tail


def literal():
    k = rng.random()
    if k < 0.3:
        body = soup(rng.randint(0, 4)).replace("\n", "")
        return "'" + body + rng.choice(["'", "''", "", "'''"])
    if k < 0.5:
        body = soup(rng.randint(0, 4)).replace("\n", "")
        return "`" + body + rng.choice(["`", "``", ""])
    pieces = ["|"]
    for _ in range(rng.randint(0, 6)):
        pieces.append(rng.choice(["{", "}", " ", "a", "\\|", "\\{", "\\}", "\\", "|", "'", '"',
                                  ".", ",", ":", "{ x }", "{ |in| }", "\U0001F600"]))
    pieces.append(rng.choice(["|", "|", "", "\\"]))
    return "".join(pieces)


def stmt_line():
    kind = rng.random()
    if kind < 0.12:
        return "*" + soup(rng.randint(0, 6)).replace("\n", "")
    if kind < 0.18:
        return rng.choice([" ", "\t", ""]) + '"' + soup(rng.randint(0, 6)).replace("\n", "")
    if kind < 0.40:
        head = rng.choice(["DATA", "WRITE", "TYPES", "CLEAR", "data", "MOVE", ""])
        elems = []
        for _ in range(rng.randint(0, 4)):
            e = rng.choice(["a", "b TYPE i", "c(10)", "d ##needed", "f( 1, 2 )", "", literal(),
                            "g " + rng.choice(['"#EC CI_A', '"c', "##p[1]", ""]) + "\n",
                            "h\n  ", "(x", "y)"])
            elems.append(e)
        colon = rng.choice([":", ":", " :", "::", "(:)", ""])
        return head + colon + " " + rng.choice([",", ", ", ",\n"]).join(elems) + rng.choice(
            [".", ". ", '. "#EC CI_Z', ".\"#EC", ",", ', "#EC Q', "", "."])
    if kind < 0.55:
        lines = ["EXEC SQL" + rng.choice([".", ".", " ##p.", ' . "c', ".  SELECT 1"])]
        if rng.random() < 0.2:
            lines = [rng.choice(["EXEC\nSQL.", "exec SQL .", "EXEC SQL", "EXEC: SQL.",
                                 "EXEC SQL 'x'.", "EXEC 'SQL'.", "EXEC(SQL)."])]
        for _ in range(rng.randint(0, 3)):
            lines.append(rng.choice(["  SELECT * FROM t.", "  x = 'a.b'.", "", "* note", '"c',
                                     "  y" + rng.choice(WS) + "z"]))
        if rng.random() < 0.85:
            lines.append(endexec_variant())
        return "\n".join(lines)
    if kind < 0.75:
        kw = rng.choice(["IF a EQ b", "ENDIF", "LOOP AT t", "ENDLOOP", "WHILE x LT 1",
                         "ENDWHILE", "DO 3 TIMES", "ENDDO", "CASE v", "ENDCASE",
                         "SELECT * FROM t INTO ls", "SELECT SINGLE * FROM t",
                         "SELECT * FROM t INTO TABLE lt", "SELECT * FROM t PACKAGE SIZE 10 INTO TABLE lt",
                         "SELECT COUNT( * ) FROM t INTO n", "SELECT a FROM t APPENDING CORRESPONDING FIELDS OF TABLE lt",
                         "SELECT a FROM t INTO CORRESPONDING FIELDS OF ls", "ENDSELECT", "select * from t into @ls",
                         "COMMIT WORK", "if", "endif", "WHEN 1"])
        return kw + rng.choice([".", ".", ". ", ",", "", ". " + kw + "."])
    if kind < 0.85:
        return "WRITE " + literal() + rng.choice([".", " .", "", ". WRITE 'x'."])
    return soup(rng.randint(1, 12))


inputs = []
for _ in range(2000):
    inputs.append({"kind": "lex", "mix": "A", "src": soup(rng.randint(0, 60))})
for _ in range(2500):
    n = rng.randint(1, 12)
    src = rng.choice(["\n", "\r\n", "\n"]).join(stmt_line() for _ in range(n))
    if rng.random() < 0.5:
        src += "\n"
    inputs.append({"kind": "lex", "mix": "B", "src": src})
for _ in range(1000):
    head = rng.choice(["EXEC SQL.", "exec sql.", "EXEC SQL. x", "WRITE a. EXEC SQL.", "DATA b. exec SQL ."])
    body = "\n".join(rng.choice(["  a", "", "*x", '"y', "  " + endexec_variant()]) for _ in range(rng.randint(0, 3)))
    src = head + "\n" + body + "\n" + endexec_variant() + rng.choice(["", "\n", "\nWRITE z.", "\nEXEC SQL.\nENDEXEC."])
    inputs.append({"kind": "lex", "mix": "C", "src": src})
BLK = ["IF a EQ b", "ENDIF", "LOOP AT t", "ENDLOOP", "WHILE x", "ENDWHILE", "DO", "ENDDO",
       "CASE v", "ENDCASE", "SELECT * FROM t INTO ls", "SELECT SINGLE * FROM t",
       "SELECT * FROM t INTO TABLE lt", "SELECT * FROM t PACKAGE SIZE 10 INTO TABLE lt",
       "SELECT COUNT( * ) FROM t INTO n", "SELECT COUNT(*) FROM t", "SELECT MAX ( a ) FROM t",
       "SELECT a FROM t APPENDING CORRESPONDING FIELDS OF TABLE lt", "SELECT a FROM t INTO TABLE OF x",
       "SELECT a FROM t INTO CORRESPONDING FIELDS OF ls", "ENDSELECT", "select * from t into @ls",
       "COMMIT WORK", "if", "endif", "WHEN 1", "IF: a, b", "ENDIF: x, y", "EXEC SQL. x. ENDEXEC",
       "SELECT", "select single", "SELECT * FROM t INTO", "ENDSELECT ##x", "loop"]
for _ in range(1500):
    src = rng.choice(["\n", " ", "\n  "]).join(rng.choice(BLK) + "." for _ in range(rng.randint(2, 20)))
    inputs.append({"kind": "lex", "mix": "D", "src": src})
for _ in range(1000):
    toks = [rng.choice(KW + SPECIAL + UNI + ["@lt", "@@eq", "'lit'", "`s`", "|t|", ",", "", "@", "Ge", "ne", "\u00dfe"])
            for _ in range(rng.randint(0, 8))]
    inputs.append({"kind": "normalize_tokens", "args": [toks]})
for _ in range(300):
    toks = [rng.choice(["PACKAGE", "SIZE", "INTO", "TABLE", "", "x"]) for _ in range(rng.randint(0, 6))]
    inputs.append({"kind": "has_bigram", "args": [toks, rng.choice(["PACKAGE", "INTO", ""]), rng.choice(["SIZE", "TABLE", ""])]})

with open(out_path, "w", encoding="utf-8") as fh:
    for item in inputs:
        fh.write(json.dumps(item) + "\n")
print(len(inputs))
