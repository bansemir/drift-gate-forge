"""Micro generator (scratch only): one PROG, 1-3 FORMs, bodies over a tiny alphabet, so that
stage (a)/(b)/(c) ties, same-key DB groups, opaque blocks and anchors occur densely; the new
side is a random edit of the old (or an independent draw). usage: gen_micro.py seed count out"""
import json, random, struct, sys
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from tests.fixture_builder import build_zip, prog_files  # noqa: E402

ALPHA = ["lv = 1.", "lv = 2.", "lv = 3.", "WRITE lv.",
         "SELECT matnr FROM mara INTO ls WHERE matnr = lv.",
         "SELECT matnr FROM mara INTO ls WHERE matnr = lv AND werks = lv2.",
         "SELECT matnr FROM mara INTO @ls WHERE matnr = @lv2.",
         "SELECT matnr FROM marc INTO ls WHERE matnr = lv.",
         "UPDATE zsec SET status = 'C' WHERE id = '1'.",
         "UPDATE zsec SET status = 'D' WHERE id = '1'.",
         "EXEC SQL.\n  SELECT * FROM t1 INTO :lv\nENDEXEC.",
         "EXEC SQL.\n  UPDATE t1 SET a = 2\nENDEXEC.",
         "MODIFY SCREEN.", "LOOP AT lt INTO ls.", "ENDLOOP."]

def body(rng):
    k = rng.randint(1, len(ALPHA))
    alpha = rng.sample(ALPHA, rng.randint(1, min(k, 6)))
    return [rng.choice(alpha) for _ in range(rng.randint(0, 9))]

def edit(rng, b, pool):
    b = list(b)
    for _ in range(rng.randint(0, 4)):
        op = rng.choice(["ins", "del", "sub", "swap", "dup"])
        if op == "ins" or not b:
            b.insert(rng.randint(0, len(b)), rng.choice(pool))
        elif op == "del":
            del b[rng.randrange(len(b))]
        elif op == "sub":
            b[rng.randrange(len(b))] = rng.choice(pool)
        elif op == "swap" and len(b) > 1:
            x, y = rng.sample(range(len(b)), 2); b[x], b[y] = b[y], b[x]
        elif op == "dup":
            b.insert(rng.randint(0, len(b)), rng.choice(b))
    return b

def src(forms, top):
    lines = ["REPORT zmicro."] + top
    for name, b in forms:
        lines += [f"FORM {name}."] + ["  " + s for s in b] + ["ENDFORM."]
    return "\n".join(lines)

seed, count, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
rng = random.Random(seed)
with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
    for k in range(count):
        names = rng.sample(["a", "b", "c", "d"], rng.randint(1, 3))
        old = [(n, body(rng)) for n in names]
        top = [rng.choice(ALPHA[:4])] if rng.random() < 0.3 else []
        if rng.random() < 0.15:
            new = [(n, body(rng)) for n in names]
        else:
            new = [(n if rng.random() < 0.8 else rng.choice(["x", "y", "a", "b"]), edit(rng, b, ALPHA)) for n, b in old]
            if rng.random() < 0.2:
                rng.shuffle(new)
        for forms in (old, new):
            z = build_zip(prog_files("zmicro", src(forms, top)))
            fb.write(struct.pack("<L", len(z)) + z)
        fl.write(json.dumps({"seed": seed, "k": k, "log": []}) + "\n")
