"""Exhaustive per-code-point probes of the two reference regexes (scratch only)."""
import json
import sys

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang import lexer  # noqa: E402

E = lexer._ENDEXEC_RE
P = lexer._PSEUDO_RE
W = "ENDEXEC"
probes = {k: [] for k in ["p1_not_closed_after", "p2_sep", "p4_ec_sep", "p5_id_stops",
                          *[f"p3_{i}" for i in range(7)], *[f"p6_{i}" for i in range(3)]]}
for c in map(chr, range(0x110000)):
    cp = ord(c)
    if E.search(c + "ENDEXEC.") is None:
        probes["p1_not_closed_after"].append(cp)
    if E.search("ENDEXEC" + c + ".") is not None:
        probes["p2_sep"].append(cp)
    for i in range(7):
        if E.search(W[:i] + c + W[i + 1:] + ".") is not None:
            probes[f"p3_{i}"].append(cp)
    if P.match("#EC" + c + "X") is not None:
        probes["p4_ec_sep"].append(cp)
    m = P.match("#EC X" + c + "Y")
    if m is not None and m.group(1) == "X":
        probes["p5_id_stops"].append(cp)
    for i in range(3):
        if P.match("#EC"[:i] + c + "#EC"[i + 1:] + " X") is not None:
            probes[f"p6_{i}"].append(cp)
print(json.dumps(probes))
