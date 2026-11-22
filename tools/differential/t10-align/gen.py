"""Differential-check generator for match_objects / align_object (scratch only).

Writes <out>.bin: per case two records (u32 length + archive bytes), old then new, and
<out>.jsonl: one label per case (seed, edits applied).

Idea: a random model of 1-3 ABAP objects (PROG with FORMs/MODULEs, CLAS with METHODs in the
main source and in locals_imp/testclasses, FUGR with function-module includes holding FORMs),
each container a list of statements drawn from a small vocabulary (plain, DB with WHERE
conjuncts, opaque EXEC SQL, blocks, chains, comments, pragmas). The new side is derived from
the old by edits aimed at the aligner's tie-breaks: container reorder/rename/duplicate/delete/
insert, identical bodies, renames whose body ratio lies just above or below 0.6 (measured with
the reference's own lexer + SequenceMatcher), statement reorder/duplicate/delete/insert/repeat,
moves between containers, one WHERE conjunct changed, FROM table / INTO target changed,
strict-mode rewrite.
"""
import copy
import json
import random
import struct
import sys
from difflib import SequenceMatcher

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.lang.containers import split_containers  # noqa: E402
from app.lang.lexer import lex  # noqa: E402
from tests.fixture_builder import build_zip, clas_files, fugr_files, prog_files  # noqa: E402

PLAIN = [
    "lv = 1.", "lv = 2.", "lv = 3.", "lv = 9.", "WRITE 'x'.", "WRITE / lv.", "CLEAR ls.",
    "CALL FUNCTION 'Z_NEW'.", "AUTHORITY-CHECK OBJECT 'Z_SEC' ID 'ACTVT' FIELD '02'.",
    "COMMIT WORK.", "DATA: a TYPE i, b TYPE i.", "APPEND ls TO lt.", "MESSAGE e001(zz).",
    "READ TABLE lt INTO ls INDEX 1.", "lv = 1. \" a comment",
    "CALL METHOD zcl_helper=>step EXPORTING iv_value = lv_amount.", "lv = 1 ##NEEDED.",
    "MODIFY SCREEN.", "DELETE ADJACENT DUPLICATES FROM lt.", "INSERT ls INTO TABLE lt.",
    "lv_total = lv_total + lv_amount * lv_factor.", "RETURN.", "ENQUEUE_EZLOCK.",
    "CALL FUNCTION 'ENQUEUE_EZ' EXPORTING id = lv.", "lv_s = |Total: { lv }|.",
]
OPAQUE = ["EXEC SQL.\n      SELECT * FROM t1 INTO :lv\n    ENDEXEC.",
          "EXEC SQL.\n      UPDATE t1 SET a = 1\n    ENDEXEC."]
BLOCKS = [["LOOP AT lt INTO ls.", "WRITE ls.", "ENDLOOP."],
          ["IF sy-subrc <> 0.", "RETURN.", "ENDIF."],
          ["SELECT * FROM mara INTO ls_m WHERE matnr = lv.", "WRITE ls_m.", "ENDSELECT."]]
TABLES = ["mara", "marc", "vbak", "vbap", "zsec"]
TARGETS = ["ls", "@ls", "TABLE lt_orders", "TABLE @DATA(lt)", "@DATA(ls_x)", "lv"]
CONDS = ["matnr = lv", "werks = lv2", "id = '1'", "status = 'O'", "plant = '1000'", "matnr = @lv"]


def db_stmt(rng):
    kind = rng.choice(["sel", "sel", "sel", "upd", "del", "mod"])
    return {"t": kind, "tab": rng.choice(TABLES), "tgt": rng.choice(TARGETS),
            "conds": rng.sample(CONDS, rng.randint(0, 3)), "order": rng.random() < 0.3,
            "cols": rng.choice(["*", "matnr", "matnr werks", "SINGLE *"])}


def render_stmt(s):
    if isinstance(s, str):
        return s
    where = (" WHERE " + " AND ".join(s["conds"])) if s["conds"] else ""
    if s["t"] == "sel":
        order = " ORDER BY PRIMARY KEY" if s["order"] else ""
        return f"SELECT {s['cols']} FROM {s['tab']} INTO {s['tgt']}{where}{order}."
    if s["t"] == "upd":
        return f"UPDATE {s['tab']} SET status = 'C'{where}."
    if s["t"] == "del":
        return f"DELETE FROM {s['tab']}{where}."
    return f"MODIFY {s['tab']} FROM ls."


DENSE = len(sys.argv) > 4 and sys.argv[4] == "dense"


def rand_stmt(rng):
    r = rng.random()
    if DENSE and r < 0.3:
        return db_stmt(rng)
    if r < 0.45:
        return rng.choice(PLAIN)
    if r < 0.55:
        return f"lv_{rng.randint(0, 4)} = {rng.randint(0, 4)}."
    if r < 0.85:
        return db_stmt(rng)
    return rng.choice(OPAQUE)


def rand_body(rng, n=None):
    body = []
    for _ in range(n if n is not None else rng.randint(0, 7)):
        if rng.random() < 0.1:
            body.extend(rng.choice(BLOCKS))
        else:
            body.append(rand_stmt(rng))
    if rng.random() < 0.2 and body:          # the same statement several times
        s = rng.choice(body)
        for _ in range(rng.randint(1, 3)):
            body.insert(rng.randint(0, len(body)), copy.deepcopy(s))
    return body


NAMES = ["read", "write", "check", "save", "load", "run", "zif_x~read", "log_it", "init"]


def rand_container(rng, kinds):
    return {"kind": rng.choice(kinds), "name": rng.choice(NAMES), "body": rand_body(rng)}


def opener(c):
    k, n = c["kind"], c["name"]
    if k == "MODULE":
        return f"MODULE {n} OUTPUT."
    return f"{k} {n}."


def render_containers(cs, indent="  "):
    out = []
    for c in cs:
        out.append(indent + opener(c))
        out.extend(indent + "  " + render_stmt(s) for s in c["body"])
        out.append(indent + "END" + c["kind"] + ".")
    return out


def render_obj(o):
    t, n = o["type"], o["name"]
    if t == "PROG":
        lines = [f"REPORT {n.lower()}."] + [render_stmt(s) for s in o["top"]]
        lines += render_containers(o["files"]["main"], "")
        return prog_files(n, "\n".join(lines))
    if t == "CLAS":
        def cls(name, cs, top):
            return "\n".join([f"CLASS {name} IMPLEMENTATION."] + ["  " + render_stmt(s) for s in top]
                             + render_containers(cs) + ["ENDCLASS."])
        main = cls(n.lower(), o["files"]["main"], o["top"])
        loc = cls("lcl_h", o["files"]["loc"], []) if o["files"].get("loc") is not None else None
        tst = cls("ltc_t", o["files"]["tst"], []) if o["files"].get("tst") is not None else None
        return clas_files(n, main, locals_imp=loc, testclasses=tst)
    # FUGR: one include per function module (+ FORMs in it)
    fms = {}
    for fm, cs in o["files"].items():
        fms[fm] = "\n".join(render_containers(cs, ""))
    funcs = {fm: {"import": [], "exceptions": []} for fm in fms}
    return fugr_files(n, funcs, fms)


def kinds_for(o, fname):
    if o["type"] == "PROG":
        return ["FORM", "FORM", "MODULE"]
    if o["type"] == "CLAS":
        return ["METHOD"]
    return ["FORM"]


def rand_obj(rng, t, name):
    o = {"type": t, "name": name, "top": rand_body(rng, rng.randint(0, 2)), "files": {}}
    if t == "PROG":
        o["files"]["main"] = [rand_container(rng, ["FORM", "FORM", "MODULE"]) for _ in range(rng.randint(0, 5))]
    elif t == "CLAS":
        o["files"]["main"] = [rand_container(rng, ["METHOD"]) for _ in range(rng.randint(0, 5))]
        if rng.random() < 0.4:
            o["files"]["loc"] = [rand_container(rng, ["METHOD"]) for _ in range(rng.randint(0, 3))]
        if rng.random() < 0.2:
            o["files"]["tst"] = [rand_container(rng, ["METHOD"]) for _ in range(rng.randint(0, 2))]
    else:
        for fm in rng.sample(["Z_FM_A", "Z_FM_B", "Z_FM_C"], rng.randint(1, 3)):
            cs = [{"kind": "FUNCTION", "name": fm.lower(), "body": rand_body(rng)}]
            cs += [rand_container(rng, ["FORM"]) for _ in range(rng.randint(0, 2))]
            o["files"][fm] = cs
    if rng.random() < 0.2:                           # identical bodies in the old side already
        cs = [c for f in o["files"].values() for c in f]
        if len(cs) >= 2:
            a, b = rng.sample(cs, 2)
            if a["kind"] == b["kind"]:
                b["body"] = copy.deepcopy(a["body"])
    return o


def body_of(c):
    text = "\n".join([opener(c)] + [render_stmt(s) for s in c["body"]] + ["END" + c["kind"] + "."])
    conts = [x for x in split_containers(lex(text)) if x.kind != "TOPLEVEL"]
    return "\n".join(st.normalized for st in conts[0].statements) if conts else ""


def ratio(c1, c2):
    return SequenceMatcher(None, body_of(c1), body_of(c2), autojunk=False).ratio()


def stmt_edit(rng, body, log, others):
    op = rng.choice(["swap", "dup", "del", "ins", "repeat", "where", "table", "target", "rewrite",
                     "strict", "opaque", "move"])
    if op in ("swap", "dup", "del", "where", "table", "target", "rewrite", "strict", "move") and not body:
        op = "ins"
    if op == "swap" and len(body) >= 2:
        a, b = rng.sample(range(len(body)), 2)
        body[a], body[b] = body[b], body[a]
    elif op == "dup":
        k = rng.randrange(len(body))
        body.insert(rng.randint(0, len(body)), copy.deepcopy(body[k]))
    elif op == "del":
        del body[rng.randrange(len(body))]
    elif op == "ins":
        body.insert(rng.randint(0, len(body)), rand_stmt(rng))
    elif op == "repeat":
        s = body[rng.randrange(len(body))] if body else rand_stmt(rng)
        k = rng.randint(0, len(body))
        for _ in range(rng.randint(2, 4)):
            body.insert(k, copy.deepcopy(s))
    elif op in ("where", "table", "target", "strict"):
        dbs = [k for k, s in enumerate(body) if isinstance(s, dict)]
        if not dbs:
            body.insert(rng.randint(0, len(body)), db_stmt(rng))
        else:
            s = body[rng.choice(dbs)]
            if op == "where":
                if s["conds"] and rng.random() < 0.6:
                    s["conds"][rng.randrange(len(s["conds"]))] = rng.choice(CONDS)
                elif s["conds"] and rng.random() < 0.5:
                    s["conds"].pop()
                else:
                    s["conds"].append(rng.choice(CONDS))
            elif op == "table":
                s["tab"] = rng.choice(TABLES)
            elif op == "target":
                s["tgt"] = rng.choice(TARGETS)
            else:
                s["tgt"] = "@" + s["tgt"].lstrip("@") if not s["tgt"].startswith("TABLE") else s["tgt"]
                s["conds"] = [c.replace("= lv", "= @lv") for c in s["conds"]]
    elif op == "rewrite":
        body[rng.randrange(len(body))] = rand_stmt(rng)
    elif op == "opaque":
        body.insert(rng.randint(0, len(body)), rng.choice(OPAQUE))
    elif op == "move":
        if others:
            k = rng.randrange(len(body))
            s = body.pop(k)
            tgt = rng.choice(others)
            tgt["body"].insert(rng.randint(0, len(tgt["body"])), s)
    log.append(op)


def derive(rng, o, log):
    n = copy.deepcopy(o)
    files = list(n["files"].values())
    allc = [c for f in files for c in f]
    for _ in range(rng.randint(1, 5)):
        op = rng.choice(["reorder", "rename", "rename_near", "dup_same", "dup_new", "delete", "insert",
                         "insert_copy", "stmts", "stmts", "stmts", "move_file", "top"]
                        + (["stmts"] * 8 + ["rename_near"] * 3 if DENSE else []))
        f = rng.choice(files) if files else None
        if f is None:
            break
        if op in ("rename", "rename_near", "dup_same", "dup_new", "delete", "stmts") and not f:
            op = "insert"
        if op == "reorder" and len(f) >= 2:
            rng.shuffle(f)
        elif op == "rename":
            c = rng.choice(f)
            c["name"] = rng.choice(NAMES + ["renamed_x", "renamed_y"])
            if rng.random() < 0.5:
                for _ in range(rng.randint(1, 2)):
                    stmt_edit(rng, c["body"], log, [])
        elif op == "rename_near":
            c = rng.choice(f)
            want_above = rng.random() < 0.5
            best = None
            for _ in range(12):
                cand = copy.deepcopy(c)
                cand["name"] = rng.choice(["renamed_x", "renamed_y", "renamed_z"])
                for _ in range(rng.randint(1, max(1, len(c["body"])))):
                    stmt_edit(rng, cand["body"], [], [])
                r = ratio(c, cand)
                ok = (0.6 <= r < 0.68) if want_above else (0.52 <= r < 0.6)
                if ok:
                    best = (r, cand)
                    break
            if best is not None:
                c.update(best[1])
                log.append(f"near:{best[0]:.3f}")
        elif op == "dup_same":
            c = rng.choice(f)
            f.insert(rng.randint(0, len(f)), copy.deepcopy(c))
        elif op == "dup_new":
            c = copy.deepcopy(rng.choice(f))
            c["name"] = rng.choice(["copy_a", "copy_b"])
            f.insert(rng.randint(0, len(f)), c)
        elif op == "delete":
            del f[rng.randrange(len(f))]
        elif op == "insert":
            kinds = kinds_for(n, None)
            if n["type"] == "FUGR":
                kinds = ["FORM"]
            f.insert(rng.randint(0, len(f)), rand_container(rng, kinds))
        elif op == "insert_copy" and allc:
            src = rng.choice(allc)
            kinds = kinds_for(n, None) if n["type"] != "FUGR" else ["FORM"]
            if src["kind"] in kinds:
                c = copy.deepcopy(src)
                c["name"] = rng.choice(NAMES)
                f.insert(rng.randint(0, len(f)), c)
        elif op == "stmts":
            c = rng.choice(f)
            others = [x for x in allc if x is not c]
            for _ in range(rng.randint(1, 4)):
                stmt_edit(rng, c["body"], log, others)
        elif op == "move_file" and n["type"] == "CLAS" and f:
            c = f.pop(rng.randrange(len(f)))
            dest = n["files"].setdefault("loc", [])
            dest.insert(rng.randint(0, len(dest)), c)
            files = list(n["files"].values())
        elif op == "top":
            stmt_edit(rng, n["top"], log, [])
        log.append(op)
        allc = [c for f in files for c in f]
    return n


OBJS = [("PROG", "ZREP_A"), ("PROG", "ZREP_B"), ("CLAS", "ZCL_A"), ("CLAS", "ZCL_B"), ("FUGR", "ZFG")]


def main():
    seed, count, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
    rng = random.Random(seed)
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        for k in range(count):
            picks = rng.sample(OBJS, rng.randint(1, 3))
            old_objs, new_objs, log = [], [], []
            for t, name in picks:
                o = rand_obj(rng, t, name)
                r = rng.random() + (0.16 if DENSE else 0.0)
                if r < 0.08:
                    old_objs.append(o)                        # deleted
                    log.append(f"deleted:{name}")
                elif r < 0.16 and not DENSE:
                    new_objs.append(o)                        # new
                    log.append(f"new:{name}")
                elif r < 0.22:
                    old_objs.append(o)
                    new_objs.append(copy.deepcopy(o))         # unchanged
                    log.append(f"unchanged:{name}")
                else:
                    old_objs.append(o)
                    new_objs.append(derive(rng, o, log))
            old_zip = build_zip([render_obj(o) for o in old_objs]) if old_objs else build_zip({})
            new_zip = build_zip([render_obj(o) for o in new_objs]) if new_objs else build_zip({})
            for z in (old_zip, new_zip):
                fb.write(struct.pack("<L", len(z)) + z)
            fl.write(json.dumps({"seed": seed, "k": k, "log": log}) + "\n")


main()
