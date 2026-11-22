"""Whole-pipeline differential generator (Task 14, scratch only).

Base waves are the archive pairs the detector tasks generated (t10 alignment, t11 database rules, t12
authorization/lock/transaction/suppression rules, t13 hygiene/signature rules); between them they reach
every rule. A case merges one to three base waves (objects whose stems collide are skipped) and then
applies zero to six pipeline-level edits that only `run_audit` sees:
  unchanged objects, new and deleted objects, a new side that lost a source file (each parity role, the
  test classes), undecodable files on the old side, the new side or both, serializer and serializer-version
  differences (attribute changed, emptied, removed), AFF metadata on one or both sides, unknown file types
  on one side, both sides (same or different bytes), listed twice, in a sub-folder, files outside the
  starting folder (object-like or not), a missing / unparseable / undecodable `.abapgit.xml` or one with
  another starting folder, a wrapper folder, suppressions that the default profile drops, the same archive
  on both sides, an empty wave, the sides swapped, the member order shuffled; and a random WaveConfig
  (every profile name the catalog has, an unknown one, an empty one; wave names; every producer, release
  and language).
Writes <out>.bin (per case: u32 length + old zip, u32 length + new zip, u32 length + config JSON) and
<out>.jsonl (labels). usage: gen14.py <out> <count> <seed>
"""
import io
import json
import random
import struct
import sys
import warnings
import zipfile

S = "/private/tmp/claude-501/-Library-Vibes-toolkit/993645c6-e120-4ee2-8cae-88b7f9232a10/scratchpad"
BASES = (
    [f"{S}/t10/{n}.bin" for n in ("d21", "d22", "d23", "d24", "g11", "g12", "g13", "g14", "g15", "g16", "g17", "g18", "m31", "s1")]
    + [f"{S}/t11/d{i}.bin" for i in range(1, 9)]
    + [f"{S}/t12/d{i}.bin" for i in range(1, 7)] + [f"{S}/t12/cut.bin"]
    + [f"{S}/t13/d{i}.bin" for i in range(1, 8)] + [f"{S}/t13/sw_names.bin", f"{S}/t13/sw_tc.bin"]
)
PARITY = ("main_abap", "locals_def", "locals_imp", "macros", "fm_abap", "include_abap")
PRODUCERS = ["sap_ccm_agent", "joule_abap_ai", "smartshift", "panaya", "copilot_generic", "other", "unknown"]
RELEASES = ["pce_2022", "pce_2023", "pce_2025", "cloud_latest", "btp", "pre_2022_or_ecc"]
PROFILES = ["default", "default", "default", "", "strict", "Default", "totally_bogus_profile_name", " default"]
WAVE_NAMES = ["wave", "", "demo", "W\u00e4ve \u2014 42", "x" * 300, "  spaced  ", "\U0001F600"]
SUPS = ['DATA lv_sup1 TYPE i ##NEEDED.', 'DATA lv_sup2 TYPE i ##NO_TEXT.', "lv_sup = 1. \"#EC NEEDED",
        'WRITE \'x\' ##NO_TEXT ##NEEDED.', "lv_sup = 2. \"#EC CI_NOORDER", 'DATA lv_sup3 TYPE string ##needed.',
        "SELECT * FROM vbak INTO TABLE @DATA(lt_sup) ##NEEDED. \"#EC CI_NOWHERE"]
UNKNOWN = ["package.devc.xml", "zt_tab.tabl.xml", "zdtel.dtel.xml", "readme", "zx.ddls.asddls", "zcl_t0.clas.xyz",
           "sub/zz.dtel.xml", "zfoo.msag.xml"]
DOT_ABAPGIT_FOLDER = ('\ufeff<?xml version="1.0" encoding="utf-8"?>\n<asx:abap xmlns:asx="http://www.sap.com/abapxml" '
                      'version="1.0">\n <asx:values>\n  <DATA>\n   <MASTER_LANGUAGE>E</MASTER_LANGUAGE>\n'
                      '   <STARTING_FOLDER>{sf}</STARTING_FOLDER>\n   <FOLDER_LOGIC>{fl}</FOLDER_LOGIC>\n  </DATA>\n'
                      ' </asx:values>\n</asx:abap>\n')

_base_cache = {}


def load(path):
    if path not in _base_cache:
        b = open(path, "rb").read()
        p, pairs = 0, []
        while p < len(b):
            zs = []
            for _ in range(2):
                (n,) = struct.unpack("<L", b[p:p + 4]); zs.append(b[p + 4:p + 4 + n]); p += 4 + n
            pairs.append(tuple(zs))
        _base_cache[path] = pairs
    return _base_cache[path]


def members(zdata):
    zf = zipfile.ZipFile(io.BytesIO(zdata))
    return [(i.filename, zf.read(i)) for i in zf.infolist() if not i.filename.endswith("/")]


def stem(name):
    base = name.rsplit("/", 1)[-1].lower()
    parts = base.split(".")
    return ".".join(parts[:2])


def zip_of(entries, rng):
    buf = io.BytesIO()
    method = rng.choice([zipfile.ZIP_DEFLATED, zipfile.ZIP_DEFLATED, zipfile.ZIP_STORED])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")                       # duplicate names are intended
        with zipfile.ZipFile(buf, "w", method) as zf:
            for name, data in entries:
                zf.writestr(zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0)), data, compress_type=method)
    return buf.getvalue()


def objects_of(side):
    out = {}
    for name, data in side:
        if name.startswith("src/"):
            out.setdefault(stem(name), []).append(name)
    return out


def role(name):
    base = name.rsplit("/", 1)[-1].lower()
    parts = base.split(".")
    if len(parts) < 3:
        return "other"
    typ, extras = parts[1], parts[2:]
    ext, body = extras[-1], extras[:-1]
    if ext == "json":
        return "aff"
    if ext == "xml":
        return "include_xml" if typ == "fugr" and body else "metadata_xml"
    if ext != "abap":
        return "other"
    if not body:
        return "main_abap"
    if typ == "clas":
        return {"locals_def": "locals_def", "locals_imp": "locals_imp", "macros": "macros",
                "testclasses": "testclasses"}.get(body[0], "other")
    if typ == "fugr":
        g = parts[0]
        return "include_abap" if body[0].startswith(("l" + g, "sapl" + g)) else "fm_abap"
    return "other"


def build_case(rng):
    log = []
    nbase = rng.choice([1, 1, 2, 2, 3])
    old, new, stems = [], [], set()
    dot_old = dot_new = None
    for _ in range(nbase):
        src = rng.choice(BASES)
        pair = rng.choice(load(src))
        mo, mn = members(pair[0]), members(pair[1])
        st = set(objects_of(mo)) | set(objects_of(mn))
        if st & stems:
            continue
        stems |= st
        log.append(src.rsplit("/", 2)[-2] + "/" + src.rsplit("/", 1)[-1])
        for n, d in mo:
            if n == ".abapgit.xml":
                dot_old = dot_old or d
            else:
                old.append((n, d))
        for n, d in mn:
            if n == ".abapgit.xml":
                dot_new = dot_new or d
            else:
                new.append((n, d))
    dot_old = dot_old or DOT_ABAPGIT_FOLDER.format(sf="/src/", fl="PREFIX").encode()
    dot_new = dot_new or dot_old
    cfg = {"wave_name": rng.choice(WAVE_NAMES), "producer": rng.choice(PRODUCERS),
           "target_release": rng.choice(RELEASES), "policy_profile": rng.choice(PROFILES),
           "language": rng.choice(["en", "de"])}
    sides = {"old": old, "new": new}
    dots = {"old": dot_old, "new": dot_new}
    special = rng.random()
    same_bytes = False
    if special < 0.03:
        log.append("same_archive")
        same_bytes = True
    elif special < 0.05:
        log.append("empty_wave")
        kind = rng.choice(["dot_only", "nothing", "unknown_only"])
        log.append(kind)
        old[:] = []; new[:] = []
        if kind == "unknown_only":
            old.append(("src/package.devc.xml", b"<DEVC/>")); new.append(("src/package.devc.xml", b"<DEVC/>"))
        if kind == "nothing":
            dots["old"] = dots["new"] = None
    edits = 0 if same_bytes else rng.choice([0, 1, 2, 2, 3, 3, 4, 5, 6])
    for _ in range(edits):
        e = rng.choice(["unchanged", "delete_obj", "new_obj", "lose_source", "lose_source", "undecodable",
                        "undecodable", "ser_version", "ser_version", "serializer", "aff", "unknown", "unknown",
                        "outside", "dotabapgit", "wrapper", "sup", "sup", "swap", "shuffle"])
        side_name = rng.choice(["old", "new"])
        side = sides[side_name]
        if e == "unchanged":
            src = rng.choice(BASES)
            mo = members(rng.choice(load(src))[0])
            objs = objects_of(mo)
            free = [s for s in objs if s not in stems]
            if free:
                s = rng.choice(free); stems.add(s)
                files = [(n, d) for n, d in mo if n.startswith("src/") and stem(n) == s]
                old.extend(files); new.extend(files)
                log.append(f"unchanged:{s}")
        elif e in ("delete_obj", "new_obj"):
            target = new if e == "delete_obj" else old
            objs = objects_of(target)
            if objs:
                s = rng.choice(sorted(objs))
                target[:] = [(n, d) for n, d in target if not (n.startswith("src/") and stem(n) == s)]
                log.append(f"{e}:{s}")
        elif e == "lose_source":
            cands = [(n, d) for n, d in new if role(n) in PARITY + ("testclasses",)]
            if cands:
                n0, _ = rng.choice(cands)
                # sometimes every file of that role in the object, sometimes just this one
                new[:] = [(n, d) for n, d in new if n != n0]
                log.append(f"lose:{role(n0)}:{n0}")
        elif e == "undecodable":
            which = rng.choice(["old", "new", "both"])
            cands = [n for n, _ in sides["old" if which != "new" else "new"] if n.startswith("src/")]
            if cands:
                n0 = rng.choice(cands)
                bad = rng.choice([b"\xff\xfe\x00", b"\xc3\x28", b"\xed\xa0\x80", b"\xef\xbb\xbf\xff"])
                for sn in (["old", "new"] if which == "both" else [which]):
                    sides[sn][:] = [(n, (bad + d if rng.random() < 0.7 else bad) if n == n0 else d) for n, d in sides[sn]]
                log.append(f"undecodable:{which}:{n0}")
        elif e in ("ser_version", "serializer"):
            cands = [i for i, (n, d) in enumerate(side) if n.endswith(".xml") and b"<abapGit" in d]
            if cands:
                i = rng.choice(cands); n, d = side[i]
                attr = b"serializer_version" if e == "ser_version" else b"serializer"
                new_val = rng.choice([b"v1.0.1", b"v2.0.0", b"", None, b"LCL_OBJECT_OTHER", b"v1.0.0"])
                import re
                pat = re.compile(rb'\s' + attr + rb'="[^"]*"')
                if new_val is None:
                    d2 = pat.sub(b"", d, count=1)
                else:
                    d2 = pat.sub(b" " + attr + b'="' + new_val + b'"', d, count=1)
                side[i] = (n, d2)
                log.append(f"{e}:{side_name}:{n}:{new_val}")
        elif e == "aff":
            objs = objects_of(side)
            if objs:
                s = rng.choice(sorted(objs))
                both = rng.random() < 0.3
                content = b'{"formatVersion": "1"}'
                for sn in (["old", "new"] if both else [side_name]):
                    sides[sn].append((f"src/{s}.json", content))
                log.append(f"aff:{'both' if both else side_name}:{s}")
        elif e == "unknown":
            f = rng.choice(UNKNOWN)
            where = rng.choice(["old", "new", "both", "both_diff", "twice"])
            if where in ("old", "new"):
                sides[where].append((f"src/{f}", b"<X/>"))
            elif where == "both":
                old.append((f"src/{f}", b"<X/>")); new.append((f"src/{f}", b"<X/>"))
            elif where == "both_diff":
                old.append((f"src/{f}", b"<X/>")); new.append((f"src/{f}", b"<Y/>"))
            else:
                side.append((f"src/{f}", b"<X/>")); side.append((f"src/{f}", b"<Z/>"))
            log.append(f"unknown:{where}:{side_name}:{f}")
        elif e == "outside":
            f = rng.choice(["other/zcl_out.clas.abap", "docs/readme.md", "zprog_root.prog.abap", "x/y/zif_o.intf.xml"])
            side.append((f, b"CLASS zcl_out IMPLEMENTATION.\nENDCLASS.\n"))
            log.append(f"outside:{side_name}:{f}")
        elif e == "dotabapgit":
            k = rng.choice(["missing", "garbage", "undecodable", "empty", "root_folder", "full_logic", "bad_folder"])
            dots[side_name] = {"missing": None, "garbage": b"<asx:abap><unclosed>", "undecodable": b"\xff\xfe<x/>",
                               "empty": b"",
                               "root_folder": DOT_ABAPGIT_FOLDER.format(sf="/", fl="PREFIX").encode(),
                               "full_logic": DOT_ABAPGIT_FOLDER.format(sf="/src/", fl="FULL").encode(),
                               "bad_folder": DOT_ABAPGIT_FOLDER.format(sf="/source/", fl="MIXED").encode()}[k]
            log.append(f"dotabapgit:{side_name}:{k}")
        elif e == "wrapper":
            log.append(f"wrapper:{side_name}")
            dots[side_name + "_wrap"] = "proj/"
        elif e == "sup":
            cands = [i for i, (n, d) in enumerate(new) if n.endswith(".abap")]
            if cands:
                i = rng.choice(cands); n, d = new[i]
                lines = d.split(b"\n")
                pos = rng.randrange(1, max(2, len(lines)))
                lines.insert(pos, rng.choice(SUPS).encode())
                new[i] = (n, b"\n".join(lines))
                log.append(f"sup:{n}")
        elif e == "swap":
            sides["old"], sides["new"] = sides["new"], sides["old"]
            old, new = sides["old"], sides["new"]
            dots["old"], dots["new"] = dots["new"], dots["old"]
            log.append("swap")
        elif e == "shuffle":
            rng.shuffle(side)
            log.append(f"shuffle:{side_name}")
    zips = []
    for sn in ("old", "new"):
        entries = list(sides[sn])
        if dots[sn] is not None:
            entries.insert(0 if rng.random() < 0.8 else len(entries), (".abapgit.xml", dots[sn]))
        wrap = dots.get(sn + "_wrap")
        if wrap:
            entries = [(wrap + n, d) for n, d in entries]
        zips.append(zip_of(entries, rng))
    if same_bytes:
        zips[1] = zips[0]
    return zips[0], zips[1], cfg, log


def main():
    out, count, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        for i in range(count):
            rng = random.Random(seed * 1_000_003 + i)
            o, n, cfg, log = build_case(rng)
            c = json.dumps(cfg, ensure_ascii=True).encode()
            fb.write(struct.pack("<L", len(o)) + o + struct.pack("<L", len(n)) + n + struct.pack("<L", len(c)) + c)
            fl.write(json.dumps({"seed": seed, "i": i, "log": log}, ensure_ascii=True) + "\n")


main()
