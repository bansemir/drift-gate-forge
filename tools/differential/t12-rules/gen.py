"""Differential-check generator for DR-AUTH-001, DR-LCK-001, DR-TXN-001A, DR-SUP-001 (scratch only).

Writes <out>.bin (per case: u32 length + old archive, u32 length + new archive) and <out>.jsonl (one
label per case: seed and the edits applied).

Idea: a case is a small wave of 1-3 objects (a CLAS with methods in the main source and optionally in
locals_imp, or a PROG with FORMs), each with 1-3 containers. Containers hold "units": an
AUTHORITY-CHECK (object, activity, extra IDs, spacing, case, trailing comment), a lock call
(CALL FUNCTION 'ENQUEUE_...' / 'DEQUEUE_...' with single-quoted, backquoted, lower-case, dynamic and
look-alike names), a COMMIT WORK (plain, AND WAIT, lower case) bare or inside SELECT...ENDSELECT loops
(plain, nested, inside LOOP / IF, SELECT SINGLE / INTO TABLE which are no loops, PACKAGE SIZE), a
statement carrying a suppression (pseudo comment "#EC or pragma ##, cataloged and unknown ids,
several ids, chains), and noise. Units may be long (a literal full of words separated by blanks, tabs,
no-break and ideographic spaces, with a character outside the BMP placed at random) so that the
quotation limit of 120 code points cuts through them at every kind of place. The new state is the old
state after random edits aimed at the branches: unit deleted, duplicated, rewritten (one parameter
changed), moved to another container, moved or copied to another object of the wave, a suppression
added or removed or changed, COMMIT wrapped into or taken out of a loop, a container renamed, removed
or added, an object added or removed.
"""
import json
import random
import struct
import sys

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from tests.fixture_builder import build_zip, clas_files, prog_files  # noqa: E402

OBJS = ["Z_OBJ_A", "Z_OBJ_B", "ZLONG_OBJECT_NAME"]
ACTVT = ["'01'", "'02'", "'03'", "lc_actvt", "'  02'"]
EXTRA = ["", " ID 'WERKS' FIELD lv_werks", " ID 'VKORG' DUMMY", " ID 'BUKRS' FIELD '1000'"]
FMS = ["ENQUEUE_EZORDER", "DEQUEUE_EZORDER", "ENQUEUE_E_TABLE", "DEQUEUE_ALL", "enqueue_ezorder",
       "Dequeue_Ezorder", "ENQUEUEX", "X_ENQUEUE_Y", "ENQUEUE_", "ENQUEUE_\u00df", "Enqueue_stra\u00dfe"]
IDS_CAT = ["CI_NOORDER", "CI_SUBRC", "CI_STDSEQ", "CI_SEL_NESTED", "*", "NEEDED", "NO_TEXT"]
IDS_UNK = ["CI_NOWHERE", "FOO", "CONSTRUCTOR", "ci_noorder", "Needed", "NO_TEXT_X"]
WS = [" ", " ", " ", "  ", "\t", "\u00a0", "\u2003", "\u3000", "\u0085", "\ufeff"]
WORDS = ["alpha", "b", "gamma", "delta12", "e", "zeta_zeta", "theta", "iota", "kappa", "lambda"]
SUP_BASE = ["lv = {n}.", "SELECT * FROM vbak INTO TABLE lt_o WHERE vbeln = lv{n}.", "DATA lv{n} TYPE i{pr}.",
            "CALL METHOD zcl=>go EXPORTING iv = {n}.", "lt_o = VALUE #( ( {n} ) ).",
            "READ TABLE lt_o INTO ls INDEX {n}."]
NOISE = ["lv = 1.", "lv_done = abap_true.", "CLEAR ls.", "WRITE / lv.", "APPEND ls TO lt_log.",
         "READ TABLE lt_o INTO ls INDEX 1.", "ROLLBACK WORK.", "IF sy-subrc <> 0. RETURN. ENDIF.",
         "SELECT SINGLE * FROM vbak INTO ls WHERE vbeln = lv.", "SELECT * FROM vbak INTO TABLE lt_o.",
         "EXEC SQL.\n  COMMIT\nENDEXEC.", "CALL FUNCTION 'ENQUEUE_NOT_ABAP' IN UPDATE TASK.x = 1."]


def filler(rng, base=0):
    """A long text of words separated by assorted blanks, with a character outside the BMP in it."""
    target = rng.choice([base + 60, base + 100, base + 110, base + 115, base + 118, base + 119, base + 120,
                         base + 121, base + 130, base + 200])
    out = ""
    emoji_at = rng.randint(max(1, target - 8), target + 2)
    while len(out) < target:
        out += rng.choice(WORDS) + rng.choice(WS)
        if len(out) >= emoji_at and "\U0001f600" not in out:
            out += "\U0001f600"
    return out.rstrip().replace("'", "")


def sup_text(rng, ids, style):
    """Suppression markers for one statement: pseudo comment, pragma, or both."""
    if not ids:
        return "", ""
    if style == "pseudo":
        return "", ' "#EC ' + " ".join(ids)
    if style == "pragma":
        return " " + " ".join("##" + i for i in ids), ""
    return " ##" + ids[0], ' "#EC ' + " ".join(ids)


def render_unit(u):
    k = u["k"]
    sp = u.get("sp", " ")
    if k == "auth":
        obj, act = u["obj"], u["actvt"]
        txt = f"AUTHORITY-CHECK{sp}OBJECT{sp}'{obj}'{sp}ID 'ACTVT'{sp}FIELD{sp}{act}{u['extra']}"
        if u.get("long"):
            txt += f"{sp}ID 'LONG' FIELD '{u['long']}'"
        if u.get("lower"):
            txt = txt.replace("AUTHORITY-CHECK", "authority-check").replace("OBJECT", "object")
        return [txt + "." + u.get("comment", "")]
    if k == "lock":
        q = u["q"]
        name = u["fm"]
        lit = {"s": f"'{name}'", "b": f"`{name}`", "d": "lv_fm", "n": f"'{name}"}[q]
        txt = f"CALL{sp}FUNCTION{sp}{lit}"
        if u.get("long"):
            txt += f"{sp}EXPORTING vbeln = '{u['long']}'"
        else:
            txt += f"{sp}EXPORTING mode_vbak = 'E' vbeln = lv"
        if u.get("exc"):
            txt += " EXCEPTIONS foreign_lock = 1 OTHERS = 2"
        return [txt + "." + u.get("comment", "")]
    if k == "commit":
        txt = u["text"]
        return [txt + u.get("comment", "")]
    if k == "loop":
        head = {"plain": "SELECT * FROM vbak INTO ls WHERE vbeln = lv.",
                "fields": "SELECT vbeln posnr FROM vbap INTO (lv1, lv2) WHERE matnr = lv.",
                "single": "SELECT SINGLE * FROM vbak INTO ls WHERE vbeln = lv.",
                "table": "SELECT * FROM vbak INTO TABLE lt_o WHERE vbeln = lv.",
                "pkg": "SELECT * FROM vbak INTO TABLE lt_o PACKAGE SIZE 100 WHERE vbeln = lv.",
                "count": "SELECT COUNT( * ) FROM vbak INTO lv_n.",
                "alt": "SELECT * FROM vbak WHERE vbeln = lv INTO ls."}[u["head"]]
        lines = [head]
        for inner in u["inner"]:
            lines += render_unit(inner)
        lines.append("ENDSELECT.")
        wrap = u.get("wrap")
        if wrap == "loop":
            lines = ["LOOP AT lt_o INTO ls."] + lines + ["ENDLOOP."]
        elif wrap == "if":
            lines = ["IF lv = 1."] + lines + ["ENDIF."]
        elif wrap == "do":
            lines = ["DO 3 TIMES."] + lines + ["ENDDO."]
        elif wrap == "select":
            lines = ["SELECT * FROM vbap INTO ls2 WHERE vbeln = lv."] + lines + ["ENDSELECT."]
        return lines
    if k == "sup":
        pr, cm = sup_text(None, u["ids"], u["style"])
        base = u["base"].replace("{pr}", pr if "{pr}" in u["base"] else "")
        if "{pr}" not in u["base"]:
            base = base[:-1] + pr + "." if pr else base
        return [base + cm]
    if k == "chain":
        pr, cm = sup_text(None, u["ids"], "pragma")
        return [f"DATA: a{u['n']} TYPE i{pr}, b{u['n']} TYPE i."]
    if k == "raw":
        return [u["text"]]
    raise ValueError(k)


def new_sup_base(rng):
    n = rng.randint(1, 4)
    base = rng.choice(SUP_BASE).format(n=n, pr="{pr}")
    if rng.random() < 0.15:
        base = base[:-1] + " " + filler(rng, 40) + "."   # long
        base = base.replace("= lv", "= '" + filler(rng) + "' +", 1) if rng.random() < 0.3 else base
    return base


def gen_unit(rng, kind=None):
    kind = kind or rng.choice(["auth", "auth", "lock", "lock", "commit", "loop", "loop", "loop", "sup", "sup",
                               "sup", "chain", "noise"])
    if kind == "auth":
        u = {"k": "auth", "obj": rng.choice(OBJS), "actvt": rng.choice(ACTVT), "extra": rng.choice(EXTRA),
             "sp": rng.choice([" ", " ", " ", "  ", "\n      ", "\t"])}
        if rng.random() < 0.12:
            u["lower"] = True
        if rng.random() < 0.2:
            u["long"] = filler(rng)
        if rng.random() < 0.15:
            u["comment"] = ' "#EC CI_NOORDER'
        return u
    if kind == "lock":
        u = {"k": "lock", "fm": rng.choice(FMS), "q": rng.choice(["s", "s", "s", "b", "d", "n"]),
             "sp": rng.choice([" ", " ", "  ", "\n    "]), "exc": rng.random() < 0.4}
        if rng.random() < 0.2:
            u["long"] = filler(rng)
        return u
    if kind == "commit":
        return {"k": "commit", "text": rng.choice(["COMMIT WORK.", "COMMIT WORK AND WAIT.", "commit work.",
                                                    "COMMIT WORK.", "COMMIT   WORK AND WAIT."])}
    if kind == "loop":
        inner = [gen_unit(rng, rng.choice(["commit", "commit", "commit", "noise", "auth", "lock", "loop"]))
                 if rng.random() < 0.9 else gen_unit(rng, "commit") for _ in range(rng.randint(0, 3))]
        inner = [i for i in inner if not (i["k"] == "loop" and rng.random() < 0.5)]
        head = rng.choice(["plain", "plain", "plain", "fields", "single", "table", "pkg", "count", "alt"])
        u = {"k": "loop", "head": head, "inner": inner}
        if rng.random() < 0.4:
            u["wrap"] = rng.choice(["loop", "if", "do", "select"])
        return u
    if kind == "sup":
        n = rng.randint(1, 3)
        ids = rng.sample(IDS_CAT + IDS_UNK, n if rng.random() < 0.3 else 1)
        return {"k": "sup", "base": new_sup_base(rng), "ids": ids,
                "style": rng.choice(["pseudo", "pseudo", "pragma", "both"])}
    if kind == "chain":
        return {"k": "chain", "n": rng.randint(1, 3), "ids": [rng.choice(IDS_CAT + IDS_UNK)]}
    return {"k": "raw", "text": rng.choice(NOISE)}


def mutate_unit(rng, u, log):
    u = json.loads(json.dumps(u))
    k = u["k"]
    if k == "auth":
        f = rng.choice(["actvt", "obj", "extra", "sp", "lower", "comment", "long"])
        if f == "actvt":
            u["actvt"] = rng.choice(ACTVT)
        elif f == "obj":
            u["obj"] = rng.choice(OBJS)
        elif f == "extra":
            u["extra"] = rng.choice(EXTRA)
        elif f == "sp":
            u["sp"] = rng.choice([" ", "  ", "\n  "])
        elif f == "lower":
            u["lower"] = not u.get("lower", False)
        elif f == "comment":
            u["comment"] = rng.choice(["", ' "#EC CI_NOORDER', ' "just a comment', ' "#EC CI_NOWHERE'])
        else:
            u["long"] = filler(rng)
        log.append("auth:" + f)
    elif k == "lock":
        f = rng.choice(["fm", "q", "exc", "sp", "long"])
        if f == "fm":
            u["fm"] = rng.choice(FMS)
        elif f == "q":
            u["q"] = rng.choice(["s", "b", "d", "n"])
        elif f == "exc":
            u["exc"] = not u.get("exc", False)
        elif f == "sp":
            u["sp"] = rng.choice([" ", "  ", "\n  "])
        else:
            u["long"] = filler(rng)
        log.append("lock:" + f)
    elif k == "commit":
        u["text"] = rng.choice(["COMMIT WORK.", "COMMIT WORK AND WAIT.", "commit work."])
        log.append("commit:text")
    elif k == "loop":
        f = rng.choice(["add", "remove", "head", "wrap", "swap"])
        if f == "add":
            u["inner"].insert(rng.randint(0, len(u["inner"])), gen_unit(rng, rng.choice(["commit", "noise"])))
        elif f == "remove" and u["inner"]:
            u["inner"].pop(rng.randrange(len(u["inner"])))
        elif f == "head":
            u["head"] = rng.choice(["plain", "single", "table", "pkg"])
        elif f == "wrap":
            u["wrap"] = rng.choice(["loop", "if", "do", "select", None])
        elif u["inner"]:
            u["inner"][rng.randrange(len(u["inner"]))] = gen_unit(rng, "commit")
        log.append("loop:" + f)
    elif k == "sup":
        f = rng.choice(["add", "remove", "change", "base", "style", "base_add"])
        if f == "add":
            u["ids"] = u["ids"] + [rng.choice(IDS_CAT + IDS_UNK)]
        elif f == "remove":
            u["ids"] = u["ids"][:-1]
        elif f == "change":
            u["ids"] = [rng.choice(IDS_CAT + IDS_UNK)]
        elif f == "base":
            u["base"] = new_sup_base(rng)
        elif f == "style":
            u["style"] = rng.choice(["pseudo", "pragma", "both"])
        else:
            u["base"] = new_sup_base(rng)
            u["ids"] = u["ids"] + [rng.choice(IDS_CAT + IDS_UNK)]
        log.append("sup:" + f)
    elif k == "chain":
        u["ids"] = [rng.choice(IDS_CAT + IDS_UNK)] if rng.random() < 0.5 else u["ids"] + [rng.choice(IDS_CAT)]
        log.append("chain")
    else:
        u["text"] = rng.choice(NOISE)
    return u


def fresh_old_bodies(rng, names):
    return {nm: [gen_unit(rng) for _ in range(rng.randint(0, 4))] for nm in names}


def build_case(rng):
    log = []
    nobj = rng.choice([1, 1, 2, 2, 3])
    objs = []
    for oi in range(nobj):
        is_clas = rng.random() < 0.6
        ncont = rng.randint(1, 3)
        names = [f"m{oi}_{k}" for k in range(ncont)]
        objs.append({"clas": is_clas, "name": (f"zcl_t{oi}" if is_clas else f"zt{oi}"), "names": names,
                     "old": fresh_old_bodies(rng, names), "loc": rng.random() < 0.3, "oldonly": False,
                     "newonly": False})
        objs[-1]["new"] = {nm: list(b) for nm, b in objs[-1]["old"].items()}
        objs[-1]["new_names"] = {nm: nm for nm in names}
        objs[-1]["loc_names"] = {nm: rng.random() < 0.3 for nm in names}
    # edits on the new side
    for _ in range(rng.choice([1, 2, 2, 3, 4])):
        op = rng.choice(["delete", "delete", "dup", "mutate", "mutate", "mutate", "move", "movecross",
                         "copycross", "add", "wrap_commit", "rename", "rm_container", "add_container",
                         "obj_gone", "obj_new"])
        o = rng.choice(objs)
        cands = [nm for nm in o["names"] if nm in o["new_names"] and o["new"][nm]]
        if op in ("delete", "dup", "mutate", "move", "movecross", "copycross", "wrap_commit") and not cands:
            continue
        if op == "delete":
            nm = rng.choice(cands)
            o["new"][nm].pop(rng.randrange(len(o["new"][nm])))
        elif op == "dup":
            nm = rng.choice(cands)
            i = rng.randrange(len(o["new"][nm]))
            o["new"][nm].insert(i, json.loads(json.dumps(o["new"][nm][i])))
        elif op == "mutate":
            nm = rng.choice(cands)
            i = rng.randrange(len(o["new"][nm]))
            o["new"][nm][i] = mutate_unit(rng, o["new"][nm][i], log)
        elif op == "move":
            nm = rng.choice(cands)
            tgt = [x for x in o["names"] if x in o["new_names"]]
            u = o["new"][nm].pop(rng.randrange(len(o["new"][nm])))
            o["new"][rng.choice(tgt)].append(u)
        elif op in ("movecross", "copycross"):
            nm = rng.choice(cands)
            p = rng.choice(objs)
            tgt = [x for x in p["names"] if x in p["new_names"]]
            if not tgt:
                continue
            i = rng.randrange(len(o["new"][nm]))
            u = o["new"][nm][i] if op == "copycross" else o["new"][nm].pop(i)
            p["new"][rng.choice(tgt)].append(json.loads(json.dumps(u)))
        elif op == "add":
            nm = rng.choice([x for x in o["names"] if x in o["new_names"]] or [None])
            if nm:
                o["new"][nm].insert(rng.randint(0, len(o["new"][nm])), gen_unit(rng))
        elif op == "wrap_commit":
            nm = rng.choice(cands)
            lp = {"k": "loop", "head": "plain", "inner": [{"k": "commit", "text": "COMMIT WORK."}]}
            o["new"][nm].insert(rng.randint(0, len(o["new"][nm])), lp)
        elif op == "rename":
            nm = rng.choice(o["names"])
            if nm in o["new_names"]:
                o["new_names"][nm] = nm + "_renamed"
        elif op == "rm_container":
            nm = rng.choice(o["names"])
            o["new_names"].pop(nm, None)
        elif op == "add_container":
            nm = f"extra{len(o['names'])}"
            o["names"].append(nm)
            o["old"][nm] = []
            o["new"][nm] = [gen_unit(rng) for _ in range(rng.randint(1, 3))]
            o["new_names"][nm] = nm
            o["loc_names"][nm] = False
            o["old_names_skip"] = o.get("old_names_skip", []) + [nm]
        elif op == "obj_gone" and nobj >= 2:
            o["newonly"] = False
            o["oldonly"] = True
        elif op == "obj_new" and nobj >= 2:
            o["oldonly"] = False
            o["newonly"] = True
        log.append(op)

    def render_obj(o, side):
        bodies = o["old"] if side == "old" else o["new"]
        nmap = {n: n for n in o["names"]} if side == "old" else o["new_names"]
        skip = set(o.get("old_names_skip", [])) if side == "old" else set()
        kw, end = ("METHOD", "ENDMETHOD.") if o["clas"] else ("FORM", "ENDFORM.")
        main, loc = [], []
        for nm in o["names"]:
            if nm not in nmap or nm in skip:
                continue
            lines = [f"  {kw} {nmap[nm]}."]
            for u in bodies[nm]:
                for ln in render_unit(u):
                    lines.append("    " + ln)
            lines.append(f"  {end}")
            (loc if (o["loc"] and o["loc_names"].get(nm)) else main).extend(lines)
        if o["clas"]:
            m = "\n".join([f"CLASS {o['name']} IMPLEMENTATION."] + main + ["ENDCLASS."])
            l = "\n".join(["CLASS lcl_h IMPLEMENTATION."] + loc + ["ENDCLASS."]) if o["loc"] else None
            return clas_files(o["name"], m, l)
        return prog_files(o["name"], "\n".join([f"REPORT {o['name']}."] + main + loc))

    def zipit(side):
        files = []
        for o in objs:
            if (side == "old" and o["newonly"]) or (side == "new" and o["oldonly"]):
                continue
            files.append(render_obj(o, side))
        return build_zip(files)

    return zipit("old"), zipit("new"), log


def main():
    out, count, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        for i in range(count):
            rng = random.Random(seed * 1_000_003 + i)
            o, n, log = build_case(rng)
            fb.write(struct.pack("<L", len(o)) + o + struct.pack("<L", len(n)) + n)
            fl.write(json.dumps({"seed": seed, "i": i, "log": log}) + "\n")


main()
