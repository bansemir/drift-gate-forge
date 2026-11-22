"""Run the reference read-only on the generated inputs (scratch only)."""
import dataclasses
import json
import sys

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.lexer import find_blocks, has_bigram, lex  # noqa: E402
from app.lang.normalizer import normalize_tokens  # noqa: E402

inp, outp = sys.argv[1], sys.argv[2]
with open(inp, encoding="utf-8") as fh, open(outp, "w", encoding="utf-8") as out:
    for line in fh:
        item = json.loads(line)
        if item["kind"] == "lex":
            st = lex(item["src"])
            res = {"lex": [dataclasses.asdict(s) for s in st],
                   "blocks": [dataclasses.asdict(b) for b in find_blocks(st)]}
        elif item["kind"] == "normalize_tokens":
            res = list(normalize_tokens(*item["args"]))
        else:
            res = has_bigram(tuple(item["args"][0]), item["args"][1], item["args"][2])
        out.write(json.dumps(res) + "\n")
