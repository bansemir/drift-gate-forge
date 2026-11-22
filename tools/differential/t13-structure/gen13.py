"""Differential-check generator for the six structure detectors (hyg_encoding, hyg_family, str_renamed,
side_deleted, met_changed, sig_fugr), scratch only.

Writes <out>.bin (per case: u32 length + old archive, u32 length + new archive) and <out>.jsonl (labels).

A case is a wave of 1-3 objects (CLAS, PROG, INTF, FUGR). Every object is a list of files built from
specs; the new side is the old side after random edits aimed at the rules:
  * encoding: BOM, CRLF, missing final newline, undecodable bytes, empty files, in every file role, on
    either side; files appearing and disappearing;
  * test classes: n lines -> m lines near half (exactly half, just below, just above), empty, whitespace
    only, every kind of line break of str.splitlines, with and without a trailing break; vanished;
  * containers: methods/forms renamed (body kept), split, merged, moved to another file;
  * deleted and new objects with and without security statements (AUTHORITY-CHECK, ENQUEUE_/DEQUEUE_
    calls, COMMIT WORK, EXEC SQL, pragmas and pseudo comments; upper and lower case; inside literals and
    comments);
  * metadata XML: whitespace, attribute order, element order, text, namespace prefix, comments, CDATA,
    children of asx:values added/removed/duplicated, FUNCTIONS, deep nesting, malformed on one side or both;
  * function groups: function modules gaining/losing/reordering/renaming parameters in all four
    directions, OPTIONAL/DEFAULT/TYP changes, exceptions, duplicated parameter and function names,
    lower-case names, malformed XML.
"""
import copy
import io
import json
import random
import struct
import sys
import zipfile

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from tests.fixture_builder import DOT_ABAPGIT  # noqa: E402

BOM = b"\xef\xbb\xbf"
BREAKS = ["\n", "\n", "\n", "\r\n", "\r", "\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x85", "\u2028", "\u2029"]
SECURITY = [
    "AUTHORITY-CHECK OBJECT 'Z_AUTH' ID 'ACTVT' FIELD '03'.",
    "authority-check object 'Z_AUTH' id 'ACTVT' field '02'.",
    "CALL FUNCTION 'ENQUEUE_EZORDER' EXPORTING mode_vbak = 'E' vbeln = lv.",
    "CALL FUNCTION 'dequeue_ezorder' EXPORTING vbeln = lv.",
    "CALL FUNCTION lv_fm.",
    "COMMIT WORK.",
    "commit work and wait.",
    "lv_x = zcl_lock=>enqueue_all( ).",
    "WRITE 'ENQUEUE_ in a literal'.",
    "lv = 1. \"dequeue_ in a comment",
    "EXEC SQL.\n  SELECT 1 FROM dual WHERE n = 'ENQUEUE_X'\nENDEXEC.",
    "EXEC SQL.\n  COMMIT\nENDEXEC.",
]
SUPP = [
    "lv = 1. \"#EC CI_NOORDER",
    "DATA lv_a TYPE i ##NEEDED.",
    "SELECT * FROM vbak INTO TABLE lt_o. \"#EC CI_NOWHERE",
    "DATA: a TYPE i ##NEEDED, b TYPE i ##NO_TEXT.",
    "lv = 2. \"#EC *",
    "DATA lv_b TYPE i ##needed.",
    "lv = 3. \"#EC CI_SUBRC CI_STDSEQ",
    "WRITE 'x'. \"#EC NEEDED",
]
PLAIN = ["lv = 1.", "CLEAR ls.", "WRITE / lv.", "APPEND ls TO lt_log.", "IF sy-subrc <> 0.\n  RETURN.\nENDIF.",
         "READ TABLE lt_o INTO ls INDEX 1.", "lv_done = abap_true.", "CALL METHOD zcl=>go EXPORTING iv = 1."]
ALL_UNITS = SECURITY + SUPP + PLAIN


def units(rng, lo=0, hi=5, sec=0.4):
    out = []
    for _ in range(rng.randint(lo, hi)):
        r = rng.random()
        out.append(rng.choice(SECURITY) if r < sec else rng.choice(SUPP) if r < sec + 0.2 else rng.choice(PLAIN))
    return out


def body_lines(us, indent="    "):
    return [indent + ln for u in us for ln in u.split("\n")]


# --- file specs ------------------------------------------------------------------------------------
# a file is {"name": str, "text": str, "bom": bool, "crlf": bool, "nl": bool, "raw": bytes|None}
def mkfile(name, text, bom=None, crlf=False, nl=True, raw=None):
    return {"name": name, "text": text, "bom": name.endswith(".xml") if bom is None else bom,
            "crlf": crlf, "nl": nl, "raw": raw}


def file_bytes(f):
    if f["raw"] is not None:
        return f["raw"]
    t = f["text"]
    if f["nl"] and t and not t.endswith("\n"):
        t += "\n"
    if not f["nl"]:
        t = t.rstrip("\n")
    if f["crlf"]:
        t = t.replace("\r\n", "\n").replace("\n", "\r\n")
    b = t.encode("utf-8", "surrogatepass")
    return (BOM + b) if f["bom"] else b


def frame(inner, prefix="asx", doctype=""):
    return ('<?xml version="1.0" encoding="utf-8"?>\n' + doctype +
            f'<abapGit version="v1.0.0" serializer="LCL_OBJECT_X" serializer_version="v1.0.0">\n'
            f' <{prefix}:abap xmlns:{prefix}="http://www.sap.com/abapxml" version="1.0">\n'
            f'  <{prefix}:values>\n{inner}\n  </{prefix}:values>\n </{prefix}:abap>\n</abapGit>\n')


# --- generic metadata tree ---------------------------------------------------------------------------
TAGS = ["NAME", "SUBC", "DESCRIPT", "STATE", "UNICODE", "LANGU", "FIXPT", "RSTAT", "UCCHECK", "constructor", "__proto__"]
ATTRS = ["a", "b", "c", "id", "x"]


def gen_tree(rng, depth=0):
    n = {"tag": rng.choice(TAGS), "attrs": [], "text": rng.choice(["", "X", "1", "abc", " v ", "A B", "\u00e4\u00f6"]),
         "kids": []}
    for a in rng.sample(ATTRS, rng.choice([0, 0, 0, 1, 2, 3])):
        n["attrs"].append((a, rng.choice(["1", "2", "v", ""])))
    if depth < 3 and rng.random() < 0.35:
        n["kids"] = [gen_tree(rng, depth + 1) for _ in range(rng.randint(1, 3))]
        n["text"] = rng.choice(["", "", "t"])
    return n


def ser_tree(n, st, level=1):
    pad = st["indent"] * level
    attrs = n["attrs"]
    if st["attr_rev"]:
        attrs = attrs[::-1]
    a = "".join(f' {k}="{v}"' for k, v in attrs)
    txt = n["text"]
    if st["cdata"] and txt and "<" not in txt:
        txt = f"<![CDATA[{txt}]]>"
    pre = st["ws_text"] if txt.strip() else ""
    text = f"{pre}{txt}{pre}" if txt else ""
    comment = "<!-- c -->" if st["comments"] else ""
    if not n["kids"]:
        if not text and not comment:
            return f"{pad}<{n['tag']}{a}/>"
        return f"{pad}<{n['tag']}{a}>{text}{comment}</{n['tag']}>"
    inner = "\n".join(ser_tree(k, st, level + 1) for k in n["kids"])
    nl = "\n" if st["indent"] else ""
    return f"{pad}<{n['tag']}{a}>{text}{comment}{nl}{inner}{nl}{pad}</{n['tag']}>"


def style(rng):
    return {"indent": rng.choice(["   ", "", " ", "\t"]), "attr_rev": rng.random() < 0.2, "cdata": rng.random() < 0.1,
            "ws_text": rng.choice(["", "", "", " ", "\n  "]), "comments": rng.random() < 0.1,
            "prefix": rng.choice(["asx", "asx", "asx", "ns1", "x"])}


def render_meta(trees, st, extra=""):
    inner = "\n".join(ser_tree(t, st) for t in trees)
    return frame(inner + extra, st["prefix"])


def deep_tree(rng, depth):
    leaf = {"tag": "LEAF", "attrs": [], "text": rng.choice(["x", "y"]), "kids": []}
    n = leaf
    for _ in range(depth):
        n = {"tag": rng.choice(["A", "B"]), "attrs": [], "text": "", "kids": [n]}
    return {"tag": "DEEP", "attrs": [], "text": "", "kids": [n]}


def edit_trees(rng, trees):
    trees = copy.deepcopy(trees)
    op = rng.choice(["text", "attr", "reorder", "add", "remove", "dup", "nested", "none", "none", "swap_kids", "dupdiff"])
    if op == "text" and trees:
        t = rng.choice(trees)
        t["text"] = rng.choice(["Q", " Q ", "", "z"])
    elif op == "attr" and trees:
        t = rng.choice(trees)
        t["attrs"] = [(k, v + "2") for k, v in t["attrs"]] or [("a", "1")]
    elif op == "reorder" and len(trees) > 1:
        rng.shuffle(trees)
    elif op == "add":
        trees.insert(rng.randint(0, len(trees)), gen_tree(rng))
    elif op == "remove" and trees:
        trees.pop(rng.randrange(len(trees)))
    elif op == "dup" and trees:
        trees.append(copy.deepcopy(rng.choice(trees)))
    elif op == "dupdiff" and trees:
        t = copy.deepcopy(rng.choice(trees))
        t["text"] = "other"
        trees.append(t)
    elif op == "nested" and trees:
        t = rng.choice(trees)
        t["kids"].append(gen_tree(rng, 2))
    elif op == "swap_kids":
        for t in trees:
            if len(t["kids"]) > 1:
                t["kids"].reverse()
                break
    return trees, op


def malformed(rng, text):
    kind = rng.choice(["trunc", "unclosed", "badchar", "empty_tag", "mismatch", "amp"])
    if kind == "trunc":
        return text[: rng.randint(len(text) // 2, len(text) - 5)]
    if kind == "unclosed":
        return text.replace("</asx:values>", "")
    if kind == "badchar":
        return text.replace("<asx:values>", "<asx:values>\x01")
    if kind == "empty_tag":
        return text.replace("<asx:values>", "<asx:values><>")
    if kind == "mismatch":
        return text.replace("</asx:abap>", "</asx:abab>")
    return text.replace("<asx:values>", "<asx:values><A>&bogus;</A>")


# --- FUGR XML ----------------------------------------------------------------------------------------
ROW = {"IMPORT": "RSIMP", "CHANGING": "RSCHA", "EXPORT": "RSEXP", "TABLES": "RSTBL"}
PNAMES = ["IV_A", "IV_B", "iv_c", "CV_X", "ET_T", "constructor", "__proto__", "IV_D", "Iv_E"]
TYPS = ["", "I", "STRING", "ZTYPE", "TABLE", "string"]


def gen_param(rng):
    return {"name": rng.choice(PNAMES), "typ": rng.choice(TYPS), "opt": rng.random() < 0.3,
            "dft": rng.choice(["", "", "''", "SY-DATUM", "0"]), "omit_name": rng.random() < 0.03,
            "order": rng.random() < 0.5}


def gen_fm(rng, name=None):
    fm = {"name": name or rng.choice(["Z_FM_A", "Z_FM_B", "z_fm_c", "constructor", "__proto__", "Z_FM_D"]),
          "dirs": {d: [gen_param(rng) for _ in range(rng.choice([0, 0, 1, 2, 3]))] for d in ROW},
          "exc": [rng.choice(["EX_A", "EX_B", "ex_c", "constructor", "NOT_FOUND", ""]) for _ in range(rng.choice([0, 0, 1, 2, 3]))],
          "omit_fn": rng.random() < 0.02}
    return fm


def render_param(tag, p):
    parts = []
    if not p["omit_name"]:
        parts.append(f"<PARAMETER>{p['name']}</PARAMETER>")
    d = f"<DEFAULT>{p['dft']}</DEFAULT>" if p["dft"] else ""
    o = "<OPTIONAL>X</OPTIONAL>" if p["opt"] else ""
    t = f"<TYP>{p['typ']}</TYP>" if p["typ"] else ""
    tail = [d, o, t] if p["order"] else [t, o, d]
    return f"<{tag}>{''.join(parts)}{''.join(tail)}</{tag}>"


def render_fm(fm):
    blocks = []
    for d in ("IMPORT", "CHANGING", "EXPORT", "TABLES"):
        ps = fm["dirs"][d]
        if ps or d == "IMPORT":
            blocks.append(f"<{d}>{''.join(render_param(ROW[d], p) for p in ps)}</{d}>")
    exc = "".join(f"<RSEXC><EXCEPTION>{e}</EXCEPTION></RSEXC>" for e in fm["exc"])
    if fm["exc"] or True:
        blocks.append(f"<EXCEPTION>{exc}</EXCEPTION>")
    fn = "" if fm["omit_fn"] else f"<FUNCNAME>{fm['name']}</FUNCNAME>"
    return f"<item>{fn}<SHORT_TEXT>demo</SHORT_TEXT>{''.join(blocks)}</item>"


def fugr_xml(fms, extra_trees, st):
    items = "".join(render_fm(f) for f in fms)
    inner = "\n".join(ser_tree(t, st) for t in extra_trees)
    return frame(f"   <AREAT>Demo</AREAT>\n{inner}\n   <FUNCTIONS>{items}</FUNCTIONS>", st["prefix"])


def edit_fms(rng, fms):
    fms = copy.deepcopy(fms)
    for _ in range(rng.choice([0, 1, 1, 2, 3])):
        op = rng.choice(["add_param", "rm_param", "opt", "dft", "typ", "rename_param", "reorder", "add_exc", "rm_exc",
                         "rm_fm", "add_fm", "rename_fm", "dup_param", "dup_fm", "swap_dir", "lower"])
        if op in ("add_fm",) or not fms:
            fms.append(gen_fm(rng))
            continue
        fm = rng.choice(fms)
        d = rng.choice(list(ROW))
        ps = fm["dirs"][d]
        if op == "add_param":
            ps.insert(rng.randint(0, len(ps)), gen_param(rng))
        elif op == "rm_param" and ps:
            ps.pop(rng.randrange(len(ps)))
        elif op in ("opt", "dft", "typ", "rename_param") and ps:
            p = rng.choice(ps)
            if op == "opt":
                p["opt"] = not p["opt"]
            elif op == "dft":
                p["dft"] = rng.choice(["", "SY-DATUM", "''"])
            elif op == "typ":
                p["typ"] = rng.choice(TYPS)
            else:
                p["name"] = rng.choice(PNAMES)
        elif op == "reorder" and len(ps) > 1:
            rng.shuffle(ps)
        elif op == "add_exc":
            fm["exc"].insert(rng.randint(0, len(fm["exc"])), rng.choice(["EX_A", "EX_B", "ex_c", "NEW_EX", "EX_a"]))
        elif op == "rm_exc" and fm["exc"]:
            fm["exc"].pop(rng.randrange(len(fm["exc"])))
        elif op == "rm_fm":
            fms.remove(fm)
        elif op == "rename_fm":
            fm["name"] = rng.choice(["Z_FM_A", "Z_FM_B", "z_fm_c", "Z_FM_NEW"])
        elif op == "dup_param" and ps:
            ps.append(copy.deepcopy(rng.choice(ps)))
            ps[-1]["opt"] = not ps[-1]["opt"]
        elif op == "dup_fm":
            fms.append(copy.deepcopy(fm))
            fms[-1]["dirs"][d] = [gen_param(rng)]
        elif op == "swap_dir":
            e = rng.choice(list(ROW))
            fm["dirs"][d], fm["dirs"][e] = fm["dirs"][e], fm["dirs"][d]
        elif op == "lower":
            fm["name"] = fm["name"].lower()
    return fms


# --- objects -----------------------------------------------------------------------------------------
def gen_object(rng, kind, idx):
    n = {"CLAS": f"zcl_t{idx}", "PROG": f"zt{idx}", "INTF": f"zif_t{idx}", "FUGR": f"zg{idx}"}[kind]
    o = {"kind": kind, "name": n, "files": []}
    F = o["files"]
    st = style(rng)
    trees = [gen_tree(rng) for _ in range(rng.randint(1, 4))]
    o["st"], o["trees"] = st, trees
    meths = [f"m{k}" for k in range(rng.randint(1, 3))]
    o["meths"] = meths
    o["bodies"] = {m: units(rng) for m in meths}
    if kind == "CLAS":
        F.append(mkfile(f"{n}.clas.abap", "", nl=rng.random() < 0.95, bom=rng.random() < 0.05, crlf=rng.random() < 0.05))
        F.append(mkfile(f"{n}.clas.xml", "", crlf=rng.random() < 0.05, bom=rng.random() > 0.05))
        if rng.random() < 0.4:
            F.append(mkfile(f"{n}.clas.locals_imp.abap", "", nl=rng.random() < 0.9, crlf=rng.random() < 0.05))
        if rng.random() < 0.2:
            F.append(mkfile(f"{n}.clas.locals_def.abap", "", nl=rng.random() < 0.9))
        if rng.random() < 0.15:
            F.append(mkfile(f"{n}.clas.macros.abap", "", nl=rng.random() < 0.9))
        if rng.random() < 0.55:
            tc = rng.randint(0, 12)
            F.append(mkfile(f"{n}.clas.testclasses.abap", "", nl=rng.random() < 0.9))
            o["tc"] = {"n": tc, "br": rng.choice(BREAKS), "trail": rng.random() < 0.8,
                       "kind": rng.choice(["lines", "lines", "lines", "blank", "ws", "sec"])}
    elif kind == "PROG":
        F.append(mkfile(f"{n}.prog.abap", "", nl=rng.random() < 0.95, bom=rng.random() < 0.05, crlf=rng.random() < 0.05))
        F.append(mkfile(f"{n}.prog.xml", "", crlf=rng.random() < 0.05, bom=rng.random() > 0.05))
        if rng.random() < 0.2:
            F.append(mkfile(f"{n}.prog.screen_0100.abap", "", nl=True))
        if rng.random() < 0.15:
            F.append(mkfile(f"{n}.prog.xyz.xml", "", nl=True))
    elif kind == "INTF":
        F.append(mkfile(f"{n}.intf.abap", "", nl=rng.random() < 0.95))
        F.append(mkfile(f"{n}.intf.xml", ""))
    else:
        o["fms"] = [gen_fm(rng) for _ in range(rng.randint(1, 3))]
        seen = set()
        o["fms"] = [fm for fm in o["fms"] if not (fm["name"].lower() in seen or seen.add(fm["name"].lower()))]
        F.append(mkfile(f"{n}.fugr.xml", "", crlf=rng.random() < 0.05, bom=rng.random() > 0.05))
        F.append(mkfile(f"{n}.fugr.l{n}top.abap", f"FUNCTION-POOL {n.upper()}."))
        F.append(mkfile(f"{n}.fugr.sapl{n}.abap", f"INCLUDE L{n.upper()}TOP."))
        for fm in o["fms"]:
            F.append(mkfile(f"{n}.fugr.{fm['name'].lower()}.abap", "", nl=rng.random() < 0.95))
        if rng.random() < 0.15:
            F.append(mkfile(f"{n}.fugr.z_fm_x.xml", ""))
    return o


def render_object(o, rng_text):
    """Fills the text of every file from the object's model; returns {name: bytes}."""
    kind, n = o["kind"], o["name"]
    out = {}
    for f in o["files"]:
        nm = f["name"]
        if f.get("fixed"):
            pass
        elif nm.endswith(".testclasses.abap"):
            tc = o.get("tc")
            if tc is not None:
                if tc["kind"] == "blank":
                    ls = [""] * tc["n"]
                elif tc["kind"] == "ws":
                    ls = ["  "] * tc["n"]
                elif tc["kind"] == "sec":
                    ls = [SECURITY[i % len(SECURITY)].replace("\n", " ") for i in range(tc["n"])]
                else:
                    ls = [f"* test line {i}" for i in range(tc["n"])]
                text = tc["br"].join(ls) + (tc["br"] if tc["trail"] and ls else "")
                f["text"] = text
        elif kind == "CLAS" and nm.endswith(".clas.abap"):
            main, loc = [], []
            for m in o["meths"]:
                lines = [f"  METHOD {o['mname'].get(m, m)}."] + body_lines(o["bodies"].get(m, [])) + ["  ENDMETHOD."]
                (loc if o["where"].get(m) == "loc" else main).extend(lines)
            f["text"] = "\n".join([f"CLASS {n} DEFINITION PUBLIC.", "ENDCLASS.", f"CLASS {n} IMPLEMENTATION."] + main + ["ENDCLASS."])
            o["_loc"] = loc
        elif nm.endswith(".clas.locals_imp.abap"):
            f["text"] = "\n".join(["CLASS lcl_h IMPLEMENTATION."] + o.get("_loc", []) + ["ENDCLASS."])
        elif nm.endswith((".clas.locals_def.abap", ".clas.macros.abap")):
            f["text"] = "\n".join(body_lines(o.get("extra_units", []), ""))
        elif kind == "PROG" and nm.endswith(".prog.abap"):
            f["text"] = "\n".join([f"REPORT {n}."] + [ln for m in o["meths"] for ln in
                                  [f"FORM {o['mname'].get(m, m)}."] + body_lines(o["bodies"].get(m, []), "  ") + ["ENDFORM."]])
        elif nm.endswith(".prog.screen_0100.abap"):
            f["text"] = "PROCESS BEFORE OUTPUT.\n  MODULE status.\n"
        elif kind == "INTF" and nm.endswith(".intf.abap"):
            f["text"] = "\n".join([f"INTERFACE {n} PUBLIC.", "  METHODS run.", "ENDINTERFACE."] + body_lines(o.get("extra_units", []), ""))
        elif kind == "FUGR" and nm.endswith(".fugr.xml"):
            f["text"] = fugr_xml(o["fms"], o["trees"], o["st"])
            if o.get("bad_meta"):
                f["text"] = malformed(o["rng"], f["text"])
        elif nm.endswith(".xml") and kind != "FUGR" and nm.count(".") == 2:
            f["text"] = render_meta(o["trees"], o["st"])
            if o.get("bad_meta"):
                f["text"] = malformed(o["rng"], f["text"])
        elif nm.endswith(".prog.xyz.xml") or nm.endswith(".fugr.z_fm_x.xml"):
            f["text"] = render_meta(o["trees"][:1], o["st"])
        elif kind == "FUGR" and ".fugr." in nm and nm.endswith(".abap") and not (f"l{n}top" in nm or f"sapl{n}" in nm):
            fmn = nm[len(n) + 6:-5].upper()
            f["text"] = "\n".join([f"FUNCTION {fmn}."] + body_lines(o["bodies"].get("f_" + fmn, []), "  ") + ["ENDFUNCTION."])
        out[nm] = file_bytes(f)
    return out


def zip_of(objs_files, rng, order_shuffle=False):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(".abapgit.xml", DOT_ABAPGIT)
        items = [(k, v) for files in objs_files for k, v in files.items()]
        if order_shuffle:
            rng.shuffle(items)
        for k, v in items:
            zf.writestr(f"src/{k}", v)
    return buf.getvalue()


def build_case(rng):
    log = []
    nobj = rng.choice([1, 1, 2, 2, 3])
    kinds = [rng.choice(["CLAS", "CLAS", "PROG", "FUGR", "FUGR", "INTF"]) for _ in range(nobj)]
    olds = []
    for i, k in enumerate(kinds):
        o = gen_object(rng, k, i)
        o["mname"], o["where"], o["rng"] = {}, {}, rng
        if k == "FUGR":
            o["bodies"] = {"f_" + fm["name"].upper(): units(rng) for fm in o["fms"]}
        o["extra_units"] = units(rng, 0, 3)
        o["bad_meta"] = rng.random() < 0.04
        if rng.random() < 0.15 and k != "FUGR":
            o["trees"] = [deep_tree(rng, rng.choice([5, 50, 200]))] + o["trees"]
        olds.append(o)
    news = copy.deepcopy(olds)
    for o in news:
        o["rng"] = rng
    oldonly, newonly = set(), set()
    for _ in range(rng.choice([1, 2, 2, 3, 4])):
        op = rng.choice(["flags", "flags", "flags", "tc", "tc", "tc", "tc", "tc", "tc_drop", "tc_add", "rename_m", "rename_m",
                         "split", "merge", "move", "bodies", "bodies", "meta", "meta", "meta", "meta", "meta_bad",
                         "fugr", "fugr", "fugr", "fugr", "obj_gone", "obj_new", "drop_file", "add_file", "raw",
                         "serialise"])
        pref = {"tc": lambda x: "tc" in x, "tc_drop": lambda x: "tc" in x, "tc_add": lambda x: x["kind"] == "CLAS" and "tc" not in x,
                "fugr": lambda x: x["kind"] == "FUGR", "meta": lambda x: x["kind"] != "FUGR",
                "rename_m": lambda x: x["kind"] in ("CLAS", "PROG"), "split": lambda x: x["kind"] in ("CLAS", "PROG"),
                "merge": lambda x: x["kind"] in ("CLAS", "PROG"), "move": lambda x: x["kind"] == "CLAS"}.get(op)
        o = rng.choice([x for x in news if pref(x)] or news) if pref else rng.choice(news)
        F = o["files"]
        if op == "flags":
            f = rng.choice(F)
            fld = rng.choice(["bom", "crlf", "nl", "bom", "crlf"])
            f[fld] = not f[fld]
            log.append(f"flag:{fld}:{f['name'].split('.', 2)[-1]}")
        elif op == "tc" and "tc" in o:
            tc = o["tc"]
            old_n = tc["n"]
            tc["n"] = rng.choice([max(0, old_n // 2), max(0, (old_n + 1) // 2), max(0, old_n // 2 - 1), old_n // 2 + 1,
                                  0, 1, old_n, old_n + 3, max(0, old_n - 1)])
            if rng.random() < 0.3:
                tc["br"] = rng.choice(BREAKS)
            if rng.random() < 0.2:
                tc["trail"] = not tc["trail"]
            if rng.random() < 0.15:
                tc["kind"] = rng.choice(["blank", "ws", "lines"])
            log.append("tc")
        elif op == "tc_drop" and "tc" in o:
            o["files"] = [f for f in F if not f["name"].endswith(".testclasses.abap")]
            del o["tc"]
            log.append("tc_drop")
        elif op == "tc_add" and o["kind"] == "CLAS" and "tc" not in o:
            o["tc"] = {"n": rng.randint(1, 8), "br": "\n", "trail": True, "kind": "lines"}
            F.append(mkfile(f"{o['name']}.clas.testclasses.abap", ""))
            log.append("tc_add")
        elif op == "rename_m" and o["kind"] in ("CLAS", "PROG"):
            m = rng.choice(o["meths"])
            o["mname"][m] = o["mname"].get(m, m) + "_renamed"
            log.append("rename_m")
        elif op == "split" and o["kind"] in ("CLAS", "PROG"):
            m = rng.choice(o["meths"])
            if len(o["bodies"][m]) > 1:
                new = m + "_part"
                o["meths"].append(new)
                half = len(o["bodies"][m]) // 2
                o["bodies"][new] = o["bodies"][m][half:]
                o["bodies"][m] = o["bodies"][m][:half]
                log.append("split")
        elif op == "merge" and o["kind"] in ("CLAS", "PROG") and len(o["meths"]) > 1:
            a, b = o["meths"][0], o["meths"][1]
            o["bodies"][a] += o["bodies"][b]
            o["meths"].remove(b)
            log.append("merge")
        elif op == "move" and o["kind"] == "CLAS":
            m = rng.choice(o["meths"])
            o["where"][m] = "loc" if o["where"].get(m) != "loc" else "main"
            if not any(f["name"].endswith("locals_imp.abap") for f in F):
                F.append(mkfile(f"{o['name']}.clas.locals_imp.abap", ""))
            log.append("move")
        elif op == "bodies":
            if o["kind"] == "FUGR":
                k = rng.choice(list(o["bodies"])) if o["bodies"] else None
                if k:
                    o["bodies"][k] = units(rng)
            else:
                m = rng.choice(o["meths"])
                o["bodies"][m] = units(rng) if rng.random() < 0.5 else o["bodies"][m] + units(rng, 1, 2)
            o["extra_units"] = units(rng, 0, 3) if rng.random() < 0.4 else o["extra_units"]
            log.append("bodies")
        elif op == "meta" and o["kind"] != "FUGR":
            o["trees"], what = edit_trees(rng, o["trees"])
            if rng.random() < 0.6:
                o["st"] = style(rng)
            log.append("meta:" + what)
        elif op == "serialise":
            o["st"] = style(rng)
            log.append("serialise")
        elif op == "meta_bad":
            o["bad_meta"] = not o["bad_meta"]
            log.append("meta_bad")
        elif op == "fugr" and o["kind"] == "FUGR":
            o["fms"] = edit_fms(rng, o["fms"])
            have = {f["name"] for f in F}
            for fm in o["fms"]:
                nm = f"{o['name']}.fugr.{fm['name'].lower()}.abap"
                if nm not in have:
                    F.append(mkfile(nm, ""))
                    have.add(nm)
                o["bodies"].setdefault("f_" + fm["name"].upper(), units(rng))
            if rng.random() < 0.3:
                o["trees"], _ = edit_trees(rng, o["trees"])
            log.append("fugr")
        elif op == "obj_gone" and nobj >= 2:
            oldonly.add(news.index(o))
            newonly.discard(news.index(o))
            log.append("obj_gone")
        elif op == "obj_new" and nobj >= 2:
            newonly.add(news.index(o))
            oldonly.discard(news.index(o))
            log.append("obj_new")
        elif op == "drop_file" and len(F) > 2:
            f = rng.choice(F)
            F.remove(f)
            log.append("drop_file")
        elif op == "add_file":
            kind = o["kind"]
            nm = {"CLAS": f"{o['name']}.clas.macros.abap", "PROG": f"{o['name']}.prog.screen_0200.abap",
                  "INTF": f"{o['name']}.intf.xyz.xml", "FUGR": f"{o['name']}.fugr.z_fm_y.xml"}[kind]
            if not any(f["name"] == nm for f in F):
                F.append(mkfile(nm, ""))
                o["extra_units"] = units(rng, 1, 3)
            log.append("add_file")
        elif op == "raw":
            f = rng.choice(F)
            f["raw"] = rng.choice([b"", b"\xff\xfe\x00bad", b"REPORT x.\n\xc3(", BOM, BOM + b"\xff", b"\n", b"   \n  "])
            f["fixed"] = True
            log.append("raw")
    # a deleted or new object has its security statements in the files regardless of edits
    old_files = [render_object(o, rng) for i, o in enumerate(olds) if i not in newonly]
    new_files = [render_object(o, rng) for i, o in enumerate(news) if i not in oldonly]
    shuffle = rng.random() < 0.3
    return zip_of(old_files, rng, shuffle), zip_of(new_files, rng, shuffle), log


def main():
    out, count, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        for i in range(count):
            rng = random.Random(seed * 1_000_003 + i)
            o, n, log = build_case(rng)
            fb.write(struct.pack("<L", len(o)) + o + struct.pack("<L", len(n)) + n)
            fl.write(json.dumps({"seed": seed, "i": i, "log": log}) + "\n")


main()
