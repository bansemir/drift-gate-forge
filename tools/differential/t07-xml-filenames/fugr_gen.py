import json, random, sys
R = random.Random(int(sys.argv[2])); N = int(sys.argv[1])
TAGS = ["item", "item", "FUNCNAME", "FUNCNAME", "IMPORT", "CHANGING", "EXPORT", "TABLES", "EXCEPTION", "RSIMP", "RSEXC",
        "PARAMETER", "TYP", "OPTIONAL", "DEFAULT", "x", "p:item"]
TEXT = ["", "X", "x", " X", "z_fm", "Z_FM", "iv_\xdf", "\u03a3a\u03a3", "\U00010d70", " ", "\n", "&amp;", "EX"]
def el(d):
    t = R.choice(TAGS)
    if d > 4 or R.random() < 0.3:
        return f"<{t}>{R.choice(TEXT)}</{t}>" if R.random() < 0.7 else f"<{t}/>"
    return f"<{t}>" + R.choice(TEXT[:3]) + "".join(el(d + 1) for _ in range(R.randint(0, 4))) + f"</{t}>"
with open("fugr_gen.jsonl", "w") as out:
    for _ in range(N):
        doc = '<FUNCTIONS xmlns:p="u">' + "".join(el(0) for _ in range(R.randint(0, 4))) + "</FUNCTIONS>"
        if R.random() < 0.05: doc = doc[: R.randrange(len(doc))]
        out.write(json.dumps({"doc": doc}) + "\n")
