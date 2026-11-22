"""Sweep generator for the quotation cut (scratch only): a removed AUTHORITY-CHECK / lock call / and a
new suppression whose statement has a total length around the limit of 120 code points, with a
character outside the BMP, assorted blanks and word boundaries at every position of a sweep."""
import json, struct, sys
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from tests.fixture_builder import build_zip, prog_files
EMO = "\U0001f600"
def prog(stmts):
    return build_zip(prog_files("zcut", "REPORT zcut.\nFORM a.\n" + "".join(f"  {s}\n" for s in stmts) + "ENDFORM."))
cases = []
for kind in ("auth", "lock", "sup", "txn"):
    for sep in (" ", "\t", "\u00a0", "\u3000", "  "):
        for filler_kind in ("words", "nospace", "short_head", "emo_run"):
            for total in range(96, 131, 1):
                # statement skeleton + payload of a computed length
                if kind == "auth":
                    head, tail = "AUTHORITY-CHECK OBJECT 'Z' ID 'ACTVT' FIELD '", "'."
                elif kind == "lock":
                    head, tail = "CALL FUNCTION 'ENQUEUE_EZ' EXPORTING v = '", "'."
                elif kind == "sup":
                    head, tail = "lv_text = '", "'. \"#EC CI_NOORDER"
                else:
                    head, tail = "SELECT * FROM vbak INTO ls.\n  COMMIT WORK\n  \" ", "\n  AND WAIT.\nENDSELECT."
                n = max(0, total - len(head) - len(tail)) if kind != "txn" else max(0, total - 17 - 13)
                if filler_kind == "words":
                    body = ""
                    i = 0
                    while len(body) < n:
                        body += ("w" * (1 + i % 5)) + sep
                        i += 1
                    body = body[:n]
                elif filler_kind == "nospace":
                    body = "x" * n
                elif filler_kind == "short_head":
                    body = "ab" + sep + "c" * max(0, n - 3)
                    body = body[:n]
                else:
                    body = ("a" + sep) * (n // 2)
                    body = body[: max(0, n - 2)] + EMO
                    body = body[:n] if len(body) > n else body
                stmt = head + body + tail
                if kind == "txn":
                    old = prog(["lv = 1."])
                    new = prog(["lv = 1.", stmt]) if False else None
                    new = build_zip(prog_files("zcut", "REPORT zcut.\nFORM a.\n  lv = 1.\n  " + stmt.replace("\n", "\n  ") + "\nENDFORM."))
                elif kind == "sup":
                    old = prog([head + body + "'."])
                    new = prog([stmt])
                else:
                    old = prog([stmt]); new = prog(["lv = 1."])
                cases.append((old, new, {"kind": kind, "sep": repr(sep), "fill": filler_kind, "total": total}))
with open("cut.bin", "wb") as fb, open("cut.jsonl", "w") as fl:
    for o, n, lab in cases:
        fb.write(struct.pack("<L", len(o)) + o + struct.pack("<L", len(n)) + n); fl.write(json.dumps(lab) + "\n")
print(len(cases))
