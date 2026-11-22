"""Sweep generators for the differential check (scratch only): testclasses line counts around the shrink
threshold with every line break of str.splitlines; deeply nested metadata; non-ASCII file names.
usage: gen_sweeps.py <out> <kind>"""
import io, json, random, struct, sys, zipfile
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from tests.fixture_builder import DOT_ABAPGIT, clas_files, prog_files, BOM  # noqa: E402

BREAKS = ["\n", "\r\n", "\r", "\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x85", "\u2028", "\u2029"]


def z(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:
        zf.writestr(".abapgit.xml", DOT_ABAPGIT)
        for k, v in files.items():
            zf.writestr(f"src/{k}", v)
    return buf.getvalue()


def tc_text(n, br, trail, fill="* t"):
    ls = [f"{fill}{i}" for i in range(n)]
    return br.join(ls) + (br if trail and ls else "")


def main_tc(rng):
    for n in range(0, 17):
        for m in range(0, n + 3):
            for _ in range(3):
                bo, bn = rng.choice(BREAKS), rng.choice(BREAKS)
                old = clas_files("zcl_a", "CLASS zcl_a DEFINITION.\nENDCLASS.", testclasses=None)
                new = dict(old)
                old[f"zcl_a.clas.testclasses.abap"] = tc_text(n, bo, rng.random() < 0.7).encode()
                if rng.random() < 0.9:
                    new[f"zcl_a.clas.testclasses.abap"] = tc_text(m, bn, rng.random() < 0.7).encode()
                if rng.random() < 0.1:
                    old["zcl_a.clas.testclasses.abap"] = rng.choice([b"  \n \n", b"", b"\x0b", "\u2028 ".encode(), b"\xff", b"\n"])
                if rng.random() < 0.05:
                    new["zcl_a.clas.testclasses.abap"] = rng.choice([b"", b"\xff", b"  ", b"\n\n\n"])
                yield z(old), z(new), {"n": n, "m": m, "bo": repr(bo), "bn": repr(bn)}


XMLF = ('<?xml version="1.0" encoding="utf-8"?>\n<abapGit><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">'
        '<asx:values>{}</asx:values></asx:abap></abapGit>\n')


def deep(d, leaf, tag="A"):
    return f"<{tag}>" * d + leaf + f"</{tag}>" * d


def main_deep(rng):
    for d in list(range(1, 40)) + [100, 200, 300, 400, 450, 480, 495]:
        for variant in range(6):
            base = "<NAME>Z</NAME>" + f"<DEEP>{deep(d, 'x')}</DEEP>"
            if variant == 0:
                a, b = base, base
            elif variant == 1:
                a, b = base, base.replace(">x<", ">y<")
            elif variant == 2:  # differs at the root of the deep chain: attribute
                a, b = base, base.replace("<DEEP>", '<DEEP k="1">')
            elif variant == 3:  # differs only in whitespace at depth
                a, b = base, base.replace(">x<", "> x \n<")
            elif variant == 4:  # different nesting depth
                a, b = base, "<NAME>Z</NAME>" + f"<DEEP>{deep(d + 1, 'x')}</DEEP>"
            else:  # other child tag deep
                a, b = base, "<NAME>Z</NAME>" + f"<DEEP>{deep(d, 'x', 'B')}</DEEP>"
            yield (z({"zp.prog.abap": b"REPORT zp.\n", "zp.prog.xml": BOM + XMLF.format(a).encode()}),
                   z({"zp.prog.abap": b"REPORT zp.\n", "zp.prog.xml": BOM + XMLF.format(b).encode()}), {"d": d, "v": variant})


def main_names(rng):
    names = ["z_a", "z_\uffe0", "z_\U0001f600", "z_\U0001f600a", "z_\u00e4", "z_b", "z_", "z_\u2028"]
    for _ in range(300):
        fms = rng.sample(names, rng.randint(2, 5))
        old, new = {}, {}
        items = "".join(f"<item><FUNCNAME>{f}</FUNCNAME><IMPORT><RSIMP><PARAMETER>P</PARAMETER></RSIMP></IMPORT></item>" for f in fms)
        meta = BOM + XMLF.format(f"<AREAT>x</AREAT><FUNCTIONS>{items}</FUNCTIONS>").encode()
        for side in (old, new):
            side["zg.fugr.xml"] = meta if side is old else BOM + XMLF.format(
                "<AREAT>x</AREAT><FUNCTIONS>" + "".join(f"<item><FUNCNAME>{f}</FUNCNAME><IMPORT><RSIMP><PARAMETER>Q</PARAMETER></RSIMP></IMPORT><EXCEPTION><RSEXC><EXCEPTION>{e}</EXCEPTION></RSEXC></EXCEPTION></item>" for f, e in zip(fms, rng.sample(names, len(fms)))) + "</FUNCTIONS>").encode()
            side["zg.fugr.lzgtop.abap"] = b"FUNCTION-POOL ZG.\n"
            for f in fms:
                crlf = rng.random() < 0.6
                src = f"FUNCTION {f}.\n  COMMIT WORK.\nENDFUNCTION.\n"
                side[f"zg.fugr.{f}.abap"] = (src.replace("\n", "\r\n") if crlf else src).encode()
        order = rng.random() < 0.5
        if order:
            new = dict(reversed(list(new.items())))
        yield z(old), z(new), {"fms": fms}


def main_doctype(rng):
    docs = [
        ('<!DOCTYPE abapGit [<!ENTITY e "x">]>\n', "&e;"),
        ('<!DOCTYPE abapGit>\n', "x"),
    ]
    for dt, text in docs:
        for same in (True, False):
            def meta(t, dt=dt):
                return BOM + ('<?xml version="1.0" encoding="utf-8"?>\n' + dt + '<abapGit><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><NAME>' + t + '</NAME></asx:values></asx:abap></abapGit>\n').encode()
            yield (z({"zp.prog.abap": b"REPORT zp.\n", "zp.prog.xml": meta(text)}),
                   z({"zp.prog.abap": b"REPORT zp.\n", "zp.prog.xml": meta(text if same else "y")}), {"doctype": dt, "same": same})


def main():
    out, kind = sys.argv[1], sys.argv[2]
    rng = random.Random(99)
    gen = {"tc": main_tc, "deep": main_deep, "names": main_names, "doctype": main_doctype}[kind](rng)
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        for o, n, lab in gen:
            fb.write(struct.pack("<L", len(o)) + o + struct.pack("<L", len(n)) + n)
            fl.write(json.dumps(lab) + "\n")


main()
