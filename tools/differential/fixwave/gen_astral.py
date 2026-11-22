"""Differential generator for the scanner's walk by code point (fix wave, step 4).

Sources of 1 to 8 lines. A line is built from fragments that put characters outside the BMP (U+1F600,
U+10D70, U+20000, U+10FFFF) and, rarely, lone surrogates directly next to everything the scanner decides
on: quotes and doubled quotes, backquotes, templates with backslash escapes and braces, `"` comments
(with and without #EC), pragmas, colons, commas, periods, parentheses, Python-only whitespace, a `*` in
column 1, and lines with several `EXEC SQL. ... ENDEXEC.` blocks, some of them spanning lines. The
reference's lex and find_blocks run on each source; records {src, lex, blocks}, as t05-lexer/fuzzgen.py
writes them, so t05-lexer/fuzzcmp.js compares them. A high surrogate directly followed by a low one is
never generated (JSON would read the two as one code point). usage: gen_astral.py <out.jsonl> <seed> <count>
"""
import dataclasses
import json
import random
import sys

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import find_blocks, lex  # noqa: E402

BS = chr(92)
ASTRAL = [chr(0x1F600), chr(0x10D70), chr(0x20000), chr(0x10FFFF)]
LONE = [chr(0xD800), chr(0xDBFF), chr(0xDC00), chr(0xDFFF)]
SPECIAL = ["'", "''", "`", "``", "|", BS, BS + "|", BS + "{", BS + "}", "{", "}", "{ ", " }", '"', '"#EC CI_X',
           '"#EC ', "##P", "##p[x]", "##", ":", ",", ".", "(", ")", " ", "  ", "\t", "\x85", "\x1c", "\u3000",
           "\ufeff", "*", "#EC", "@", "@@"]
WORDS = ["x", "lv", "WRITE", "DATA", "SELECT", "ENDSELECT", "IF", "ENDIF", "LOOP", "ENDLOOP", "TABLE", "INTO",
         "EXEC", "SQL", "ENDEXEC", "endexec", "COMMIT WORK"]
EXEC = ["EXEC SQL.", "EXEC SQL .", "exec sql.", "EXEC SQL", "ENDEXEC.", "ENDEXEC .", "ENDEXEC\x85.",
        "endexec.", "xENDEXEC.", "ENDEXECX."]


def astral(rng):
    if rng.random() < 0.04:
        return rng.choice(LONE)
    return rng.choice(ASTRAL)


def frag(rng):
    r = rng.random()
    if r < 0.30:
        return astral(rng)
    if r < 0.40:  # a character outside the BMP glued to a special one, on either side
        s = rng.choice(SPECIAL)
        return astral(rng) + s if rng.random() < 0.5 else s + astral(rng)
    if r < 0.70:
        return rng.choice(SPECIAL)
    if r < 0.85:
        return rng.choice(WORDS)
    return rng.choice(EXEC)


def line(rng):
    k = rng.random()
    if k < 0.15:  # several EXEC SQL blocks on one line
        parts = []
        for _ in range(rng.randint(1, 5)):
            parts.append(rng.choice(["EXEC SQL.", "exec sql.", "WRITE a. EXEC SQL."]))
            parts.append("".join(frag(rng) for _ in range(rng.randint(0, 4))))
            parts.append(rng.choice(["ENDEXEC.", "ENDEXEC .", "endexec.", " ENDEXEC.", ""]))
            parts.append("".join(frag(rng) for _ in range(rng.randint(0, 3))))
        return rng.choice(["", " "]).join(parts)
    text = "".join(frag(rng) for _ in range(rng.randint(0, 25)))
    if k < 0.25:
        return "*" + text
    if k < 0.32:
        return astral(rng) + text
    return text


def joined_pair(s):
    return any(0xD800 <= ord(a) <= 0xDBFF and 0xDC00 <= ord(b) <= 0xDFFF for a, b in zip(s, s[1:]))


def main():
    out, seed, count = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    rng = random.Random(seed)
    written = 0
    with open(out, "w", encoding="ascii") as fh:
        while written < count:
            src = rng.choice(["\n", "\n", "\r\n"]).join(line(rng) for _ in range(rng.randint(1, 8)))
            if rng.random() < 0.5:
                src += "\n"
            if joined_pair(src):
                continue
            st = lex(src)
            fh.write(json.dumps({"src": src, "lex": [dataclasses.asdict(s) for s in st],
                                 "blocks": [dataclasses.asdict(b) for b in find_blocks(st)]}, ensure_ascii=True) + "\n")
            written += 1
    print(written)


main()
