import glob, io, json, random, struct, zipfile, sys
rnd = random.Random(1616)
pairs = []
def main_files(zbytes):
    out = {}
    try:
        z = zipfile.ZipFile(io.BytesIO(zbytes))
    except Exception:
        return out
    for n in z.namelist():
        base = n.split("/")[-1]
        parts = base.split(".")
        if len(parts) == 3 and parts[2] == "abap" and parts[1] in ("prog", "clas", "intf"):
            nm = parts[0]
            if any(c in nm for c in "#%()"): continue
            try: out[(parts[1].upper(), nm.upper())] = z.read(n).decode("utf-8")
            except Exception: pass
    return out
for f in sorted(glob.glob("src_bins/*.bin")):
    d = open(f, "rb").read(); p = 0; k = 0
    while p < len(d):
        (l,) = struct.unpack_from("<L", d, p); p += 4; o = d[p:p+l]; p += l
        (l,) = struct.unpack_from("<L", d, p); p += 4; n = d[p:p+l]; p += l
        mo, mn = main_files(o), main_files(n)
        for key in sorted(set(mo) & set(mn)):
            pairs.append({"src": f"{f}#{k}", "type": key[0], "name": key[1], "old": mo[key], "new": mn[key]})
        k += 1
print("base pairs", len(pairs), file=sys.stderr)
out = []
for pr in pairs:
    out.append(dict(pr, variant="plain"))
    o, n = pr["old"], pr["new"]
    vs = [("old_bom", "\ufeff" + o, n), ("new_bom", o, "\ufeff" + n), ("new_crlf", o, n.replace("\n", "\r\n")),
          ("both_crlf", o.replace("\n", "\r\n"), n.replace("\n", "\r\n")), ("new_nonl", o, n.rstrip("\n")),
          ("old_empty", "", n), ("new_empty", o, ""), ("swap", n, o), ("same", n, n)]
    for v in rnd.sample(vs, 4):
        out.append(dict(pr, variant=v[0], old=v[1], new=v[2]))
with open("src_pairs.jsonl", "w") as fh:
    for r in out: fh.write(json.dumps(r) + "\n")
print("total", len(out), file=sys.stderr)
