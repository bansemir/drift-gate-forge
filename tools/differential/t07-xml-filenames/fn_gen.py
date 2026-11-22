# Random abapGit-like file names and function-group documents (scratch only).
import json, random, sys
R = random.Random(int(sys.argv[2])); N = int(sys.argv[1])
P = ["zcl_x", "ZGRP", "zgrp", "lzgrp", "saplzgrp", "#ns#", "(ns)", "%23", "%3d", "%2e", "%25", "%e4", "%4", "%%", "(", ")",
     "clas", "CLAS", "prog", "fugr", "intf", "unknown", "tabl", "xml", "json", "abap", "ABAP", "i18n", "I18N", "de", "po",
     "locals_imp", "LOCALS_DEF", "macros", "testclasses", "screen_", "SCREEN_", "\u017fcreen_", "0100", "1", "\u0661",
     "\U00010d40", "\U0001d7ce", "\n", "\r", "\u03a3", "\u03c3", "\u03c2", "\u0130", "i\u0307", "\u00df", "\ufb02",
     "\U00010d50", "\U00010d70", "\u0345", "'", ".", "_", "-", "a", "Z", "constructor", "__proto__", "toString", " "]
with open("fn_gen.jsonl", "w") as out:
    for _ in range(N):
        piece = lambda k: "".join(R.choice(P) for _ in range(R.randint(0, k)))
        grp = piece(2)
        parts = [grp, R.choice(["clas", "prog", "fugr", "intf", "CLAS", "Fugr", "tabl", piece(1)])]
        for _ in range(R.choice([0, 0, 1, 1, 2, 3])):
            parts.append(R.choice([piece(2), "l" + grp + piece(1), "sapl" + grp, "screen_" + piece(1), "i18n", "locals_imp"]))
        parts.append(R.choice(["abap", "xml", "json", "ABAP", "Xml", "po", piece(1)]))
        name = ".".join(parts[:R.randint(1, len(parts))]) if R.random() < 0.1 else ".".join(parts)
        out.write(json.dumps({"name": name}) + "\n")
