"""Reference statements for sources with characters outside the BMP (and lone surrogates) at the places
where the scanner's walk by code point matters (fix wave, step 4). Prints one JSON array per case,
[src, [[raw, tokens, line_start, line_end, pragmas, pseudo_comments, comments, opaque], ...]], as ASCII
(json.dumps with ensure_ascii, which is also a JavaScript literal). usage: astral_ref.py"""
import json
import sys

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import lex  # noqa: E402

E = chr(0x1F600)   # outside the BMP: two UTF-16 units
G = chr(0x10D70)   # outside the BMP, no upper case in Unicode 15.0
HS = chr(0xD800)   # lone high surrogate
LS = chr(0xDC00)   # lone low surrogate
BS = chr(92)

CASES = [
    # directly before a doubled quote
    "WRITE '" + E + "''x'.",
    "WRITE `" + E + "``x`.",
    "WRITE '" + E + "'.",
    "WRITE '" + HS + "''" + LS + "'.",
    # directly after a template backslash
    "WRITE |a" + BS + E + "b|.",
    "WRITE |" + BS + E + "|.",
    "WRITE |{ " + BS + E + " }|.",
    "WRITE |a" + BS + E,
    "WRITE |a" + BS + HS + "|.",
    "WRITE |a" + BS,
    # directly before a " comment
    "WRITE a" + E + '"c',
    "WRITE a. " + E + '"#EC CI_X',
    "WRITE a." + E + '"#EC CI_Y\nWRITE b.',
    "DATA: a" + E + ', b. "#EC CI_Z',
    # as the last character of a line
    "WRITE " + E + "\nWRITE b.",
    "WRITE '" + E + "\nWRITE b.",
    "WRITE |" + E + "\nWRITE b.",
    "WRITE a " + LS + "\nWRITE b.",
    "WRITE " + G,
    # inside an EXEC SQL remainder
    "EXEC SQL. " + E + " ENDEXEC. WRITE " + E + ".",
    "EXEC SQL." + E + "ENDEXEC." + E + ".",
    "EXEC SQL. x ENDEXEC. " + E + "EXEC SQL. y ENDEXEC.WRITE '" + E + "''z'.",
    "WRITE a. EXEC SQL. " + E + "\n" + E + " ENDEXEC. " + E + '"#EC CI_W',
    "EXEC SQL. " + HS + "ENDEXEC. " + LS + ".",
    # a column-1 star after a character outside the BMP on the previous line
    E + "\n* c\nWRITE " + E + ".",
]

for src in CASES:
    out = [[s.raw, list(s.tokens), s.line_start, s.line_end, list(s.pragmas), list(s.pseudo_comments),
            list(s.comments), s.opaque] for s in lex(src)]
    print(json.dumps([src, out], ensure_ascii=True) + ",")
