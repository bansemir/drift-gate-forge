"""Differential-check generator for parse_zip (scratch only).

Writes <out>.bin: records of (u32 length, bytes) and <out>.jsonl: one label per record.
Base archives: corpus blobs that are archives, zipfile-written variants, and a raw writer that
controls every field (names with NUL, CP437 bytes, 0x7075 fields, data descriptors, overlaps...).
Mutations: byte flips, targeted field edits in end record / central directory / local headers,
inserts, deletes, truncation, edits inside compressed streams.
"""
import io, json, os, random, struct, sys, zipfile, zlib, bz2, lzma, warnings, binascii, glob

warnings.simplefilter("ignore")
BOM = b"\xef\xbb\xbf"

def xmlmeta(ser, ver, inner, bom=True):
    body = (f'<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="{ser}"'
            f' serializer_version="{ver}">\n <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n'
            f'  <asx:values>\n{inner}\n  </asx:values>\n </asx:abap>\n</abapGit>\n').encode()
    return (BOM if bom else b"") + body

def dotgit(start="/src/", logic="PREFIX"):
    return BOM + (f'<?xml version="1.0" encoding="utf-8"?>\n<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n'
                  f' <asx:values>\n  <DATA>\n   <MASTER_LANGUAGE>E</MASTER_LANGUAGE>\n   <STARTING_FOLDER>{start}</STARTING_FOLDER>\n'
                  f'   <FOLDER_LOGIC>{logic}</FOLDER_LOGIC>\n  </DATA>\n </asx:values>\n</asx:abap>\n').encode()

SOURCES = [b"REPORT zx.\nWRITE 'x'.\n", b"CLASS zcl_a DEFINITION.\nENDCLASS.\r\nCLASS zcl_a IMPLEMENTATION.\nENDCLASS.",
           BOM + b"REPORT zb.\n", b"\xff\xfe\x00bad", b"", "DATA lv_\u00e4 TYPE string.\n".encode(),
           b"WRITE 'a'." * 40 + b"\n", bytes(range(256)), BOM + BOM + b"x\n", b"\xed\xa0\x80"]

def object_files(rng):
    """A random abapGit-like file set: name -> bytes (names relative to the starting folder)."""
    files = {}
    for _ in range(rng.randint(1, 4)):
        kind = rng.choice(["clas", "prog", "intf", "fugr", "unknown", "aff", "i18n"])
        n = rng.choice(["zcl_a", "zrep", "zif_x", "zgrp", "#ns#cl_y", "z%3dx", "ZUPPER", "zx"])
        src = rng.choice(SOURCES)
        ver = rng.choice(["v1.0.0", "v1.1.0", ""])
        if kind == "clas":
            files[f"{n}.clas.abap"] = src
            files[f"{n}.clas.xml"] = xmlmeta(rng.choice(["LCL_OBJECT_CLAS", "", "LCL_X"]), ver, "<VSEOCLASS/>", rng.random() < .8)
            if rng.random() < .3: files[f"{n}.clas.testclasses.abap"] = rng.choice(SOURCES)
        elif kind == "prog":
            files[f"{n}.prog.abap"] = src
            files[f"{n}.prog.xml"] = rng.choice([xmlmeta("LCL_OBJECT_PROG", ver, "<PROGDIR/>"), b"<abapGit/>", b"<x/>", b"", b"<unclosed>"])
        elif kind == "intf":
            files[f"{n}.intf.abap"] = src
            files[f"{n}.intf.xml"] = xmlmeta("LCL_OBJECT_INTF", ver, "<VSEOINTERF/>")
        elif kind == "fugr":
            files[f"{n}.fugr.xml"] = xmlmeta("LCL_OBJECT_FUGR", ver, "<AREAT>x</AREAT>")
            files[f"{n}.fugr.l{n}top.abap"] = b"FUNCTION-POOL x.\n"
            files[f"{n}.fugr.z_fm.abap"] = src
        elif kind == "aff":
            files[f"{n}.intf.json"] = b'{"formatVersion": "1"}'
            files[f"{n}.intf.abap"] = src
        elif kind == "i18n":
            files[f"{n}.clas.i18n.de.po"] = b"# x\n"
        else:
            files[rng.choice(["readme.md", "package.devc.xml", "x.tabl.xml", "noext", ".hidden"])] = src
    return files

def layout(rng, files):
    """Place files into archive names: starting folder, wrapper, .abapgit.xml variants, dirs."""
    start = rng.choice(["/src/", "/src/", "/src/", "/abap/", "/", "", "/Src/", "/src/sub/"])
    wrapper = rng.choice(["", "", "export-main/", "src/", "w/"])
    entries = []
    dg = rng.random()
    folder = start.strip("/")
    if dg < .7:
        entries.append((wrapper + ".abapgit.xml", dotgit(start if start else "", rng.choice(["PREFIX", "FULL", "MIXED", "bogus"]))))
    elif dg < .8:
        entries.append((wrapper + ".abapgit.xml", rng.choice([b"", b"<x", b"\xff\xfe", b"<asx:abap/>"])))
    for name, data in files.items():
        where = rng.random()
        if where < .8:
            path = f"{wrapper}{folder}/{name}" if folder else f"{wrapper}{name}"
        elif where < .9:
            path = f"{wrapper}other/{name}"
        else:
            path = name
        entries.append((path, data))
    if rng.random() < .2:
        entries.insert(rng.randrange(len(entries) + 1), (wrapper + folder + "/" if folder else wrapper or "d/", b""))
    if rng.random() < .15 and entries:
        e = rng.choice(entries); entries.append((e[0], rng.choice(SOURCES)))
    rng.shuffle(entries) if rng.random() < .3 else None
    return entries

class Unseekable(io.RawIOBase):
    def __init__(self): self.buf = bytearray()
    def writable(self): return True
    def write(self, b): self.buf += b; return len(b)

def zipfile_archive(rng, entries):
    method = rng.choice([zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED, zipfile.ZIP_DEFLATED])
    level = rng.choice([None, 0, 1, 6, 9])
    streaming = rng.random() < .3
    target = Unseekable() if streaming else io.BytesIO()
    with zipfile.ZipFile(target, "w", method, compresslevel=level) as zf:
        for name, data in entries:
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = method
            if level is not None: info._compresslevel = level
            if rng.random() < .1: info.comment = b"member comment"
            if rng.random() < .1: info.extra = struct.pack("<HH", 0x5455, 5) + b"\x01\x00\x00\x00\x00"
            zf.writestr(info, data)
        if rng.random() < .15: zf.comment = rng.choice([b"archive comment", b"PK\x05\x06 in comment", b"x" * 300])
    return bytes(target.buf if streaming else target.getvalue())

def deflate(data, level=6):
    c = zlib.compressobj(level, zlib.DEFLATED, -15)
    return c.compress(data) + c.flush()

def zip64_archive(rng):
    """A small archive in ZIP64 form: an EOCD64 record and locator, and/or ZIP64 extra fields."""
    entries = layout(rng, object_files(rng))
    out = bytearray(); cd = bytearray()
    use_extra = rng.random() < .6; use_eocd64 = not use_extra or rng.random() < .5
    for name, data in entries:
        nb = name.encode(); payload = deflate(data); crc = binascii.crc32(data)
        off = len(out)
        out += struct.pack("<4s2B4HL2L2H", b"PK\x03\x04", 45, 0, 0, 8, 0, 0x21, crc, len(payload), len(data), len(nb), 0) + nb + payload
        if use_extra:
            extra = struct.pack("<HHQQ", 1, 16, len(data), len(payload))
            cd += struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 45, 3, 45, 0, 0, 8, 0, 0x21, crc, 0xFFFFFFFF, 0xFFFFFFFF,
                              len(nb), len(extra), 0, 0, 0, 0, off) + nb + extra
        else:
            cd += struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 20, 3, 20, 0, 0, 8, 0, 0x21, crc, len(payload), len(data),
                              len(nb), 0, 0, 0, 0, 0, off) + nb
    cd_off = len(out); out += cd; n = len(entries)
    if use_eocd64:
        rec = len(out)
        out += struct.pack("<4sQ2H2L4Q", b"PK\x06\x06", 44, 45, 45, 0, 0, n, n, len(cd), cd_off)
        out += struct.pack("<4sLQL", b"PK\x06\x07", 0, rec, 1)
        out += struct.pack("<4s4H2LH", b"PK\x05\x06", 0, 0, 0xFFFF, 0xFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0)
    else:
        out += struct.pack("<4s4H2LH", b"PK\x05\x06", 0, 0, n, n, len(cd), cd_off, 0)
    return bytes(out)

def raw_archive(members, comment=b"", cd_comment_len=None):
    """members: dicts with name(bytes), data(bytes), method, flags, and optional overrides."""
    out = bytearray(); cd = bytearray()
    for m in members:
        payload = m.get("payload")
        if payload is None:
            payload = deflate(m["data"], m.get("level", 6)) if m["method"] == 8 else (
                bz2.compress(m["data"]) if m["method"] == 12 else (lzma.compress(m["data"], format=lzma.FORMAT_RAW, filters=[{"id": lzma.FILTER_LZMA1}]) if m["method"] == 14 else m["data"]))
            if m["method"] == 14:
                props = lzma._encode_filter_properties({"id": lzma.FILTER_LZMA1})
                payload = struct.pack("<BBH", 9, 4, len(props)) + props + payload
        crc = m.get("crc", binascii.crc32(m["data"]))
        csize = m.get("csize", len(payload)); usize = m.get("usize", len(m["data"]))
        flags = m.get("flags", 0); dd = flags & 8
        lname = m.get("local_name", m["name"]); lflags = m.get("local_flags", flags)
        offset = len(out) + m.get("offset_delta", 0)
        lextra = m.get("local_extra", b"")
        out += struct.pack("<4s2B4HL2L2H", b"PK\x03\x04", 20, 0, lflags, m["method"], 0, 0x21,
                           0 if dd else crc, 0 if dd else csize, 0 if dd else usize, len(lname), len(lextra)) + lname + lextra
        out += payload
        if dd:
            out += (b"PK\x07\x08" if m.get("dd_sig", True) else b"") + struct.pack("<3L", crc, csize, usize)
        cextra = m.get("extra", b""); ccomment = m.get("comment", b"")
        cd += struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 20, 3, m.get("version", 20), 0, flags, m["method"], 0, 0x21,
                          crc, csize, usize, len(m["name"]), len(cextra), len(ccomment), 0, 0, 0, offset) + m["name"] + cextra + ccomment
    cd_off = len(out); out += cd
    n = len(members)
    out += struct.pack("<4s4H2LH", b"PK\x05\x06", 0, 0, n, n, len(cd), cd_off, len(comment) if cd_comment_len is None else cd_comment_len) + comment
    return bytes(out)

def raw_from_entries(rng, entries):
    members = []
    for name, data in entries:
        nb = name.encode("utf-8"); flags = 0x800 if any(ord(c) > 127 for c in name) else 0
        method = rng.choice([0, 8, 8, 8, 8, 12, 14]) if rng.random() < .1 else rng.choice([0, 8])
        m = {"name": nb, "data": data, "method": method, "flags": flags}
        r = rng.random()
        if r < .25: m["flags"] |= 8
        if r > .9: m["extra"] = struct.pack("<HH", 0x7075, 5 + len(nb)) + b"\x01" + struct.pack("<L", binascii.crc32(nb)) + nb.upper()
        if rng.random() < .1:
            m["name"] = nb + b"\x00junk"; m["local_name"] = m["name"]
        if rng.random() < .05:
            m["name"] = bytes(b | 0x80 if i == 0 else b for i, b in enumerate(nb)); m["local_name"] = m["name"]
        if rng.random() < .05:
            m["name"] = nb.replace(b"/", b"\\"); m["local_name"] = m["name"]
        members.append(m)
    comment = rng.choice([b"", b"", b"", b"a comment", b"PK\x05\x06"])
    return raw_archive(members, comment)

def corpus_archives(golden):
    out = []
    for p in sorted(glob.glob(os.path.join(golden, "blobs", "*.bin"))):
        b = open(p, "rb").read()
        if b[:2] == b"PK" or b.endswith(b"\x00\x00") and b"PK\x05\x06" in b[-100:]:
            try:
                zipfile.ZipFile(io.BytesIO(b)); out.append(b)
            except Exception:
                pass
    return out

# --- mutations -------------------------------------------------------------------------------

def structure(b):
    """Offsets of signatures: (kind, offset)."""
    out = []
    for sig, kind in ((b"PK\x03\x04", "local"), (b"PK\x01\x02", "cd"), (b"PK\x05\x06", "end")):
        i = b.find(sig)
        while i >= 0:
            out.append((kind, i)); i = b.find(sig, i + 1)
    return out

FIELDS = {"local": [(4, 2), (6, 2), (8, 2), (14, 4), (18, 4), (22, 4), (26, 2), (28, 2)],
          "cd": [(6, 1), (8, 2), (10, 2), (16, 4), (20, 4), (24, 4), (28, 2), (30, 2), (32, 2), (42, 4)],
          "end": [(4, 2), (8, 2), (10, 2), (12, 4), (16, 4), (20, 2)]}

def edge_values(old, width, rng):
    top = (1 << (8 * width)) - 1
    return rng.choice([0, 1, top, top - 1, (old + 1) & top, (old - 1) & top, (old + rng.randint(2, 40)) & top,
                       (old - rng.randint(2, 40)) & top, old ^ (1 << rng.randrange(8 * width)), rng.randrange(top + 1)])

def mutate(rng, b):
    b = bytearray(b)
    op = rng.random()
    st = structure(bytes(b))
    if op < .35 and st:
        kind, at = rng.choice(st)
        off, width = rng.choice(FIELDS[kind])
        if at + off + width <= len(b):
            old = int.from_bytes(b[at + off: at + off + width], "little")
            b[at + off: at + off + width] = edge_values(old, width, rng).to_bytes(width, "little")
        return bytes(b), f"field:{kind}+{off}"
    if op < .55 and len(b):
        # inside compressed data: after a local header
        locs = [a for k, a in st if k == "local" and a + 30 <= len(b)]
        if locs:
            a = rng.choice(locs)
            nl, xl = struct.unpack("<HH", b[a + 26:a + 30]); s = a + 30 + nl + xl
            if s < len(b):
                for _ in range(rng.randint(1, 3)):
                    i = min(len(b) - 1, s + rng.randrange(max(1, min(200, len(b) - s))))
                    b[i] ^= 1 << rng.randrange(8)
                return bytes(b), "data-bitflip"
    if op < .65 and len(b):
        for _ in range(rng.randint(1, 4)):
            b[rng.randrange(len(b))] = rng.randrange(256)
        return bytes(b), "byte"
    if op < .75:
        i = rng.randrange(len(b) + 1); b[i:i] = bytes(rng.randrange(256) for _ in range(rng.randint(1, 8)))
        return bytes(b), "insert"
    if op < .85 and len(b):
        i = rng.randrange(len(b)); del b[i:i + rng.randint(1, 8)]
        return bytes(b), "delete"
    if op < .92:
        return bytes(b[:rng.randrange(len(b) + 1)]), "truncate"
    if op < .96:
        return rng.choice([b"JUNK" * rng.randint(1, 5), b"PK\x03\x04", b"\x00" * 30]) + bytes(b), "prepend"
    return bytes(b) + rng.choice([b"tail", b"\x00" * 30, b"PK\x05\x06" + b"\x00" * 18]), "append"

def stream_archives(rng):
    """One abapGit member whose deflate payload is mutated or cut, with CRC and size fixed to zlib's
    output so that the reference accepts it whenever zlib does."""
    data = rng.choice(SOURCES) * rng.randint(1, 30)
    level = rng.choice([0, 1, 6, 9]); strat = rng.choice([zlib.Z_DEFAULT_STRATEGY, zlib.Z_FIXED, zlib.Z_HUFFMAN_ONLY])
    c = zlib.compressobj(level, zlib.DEFLATED, -15, 8, strat)
    payload = bytearray(c.compress(data) + c.flush())
    r = rng.random()
    if r < .35:
        payload = payload[:max(0, len(payload) - rng.randint(1, 4))]
    elif r < .7 and payload:
        for _ in range(rng.randint(1, 2)):
            i = rng.randrange(len(payload)); payload[i] ^= 1 << rng.randrange(8)
    elif r < .85:
        payload += bytes(rng.randrange(256) for _ in range(rng.randint(1, 8)))
    o = zlib.decompressobj(-15)
    try:
        out = o.decompress(bytes(payload), 1 << 30) + o.flush()
    except zlib.error:
        out = data
    usize = len(out) + rng.choice([0, 0, 0, 0, 1, -1]) if out else len(out)
    m = {"name": b"src/zx.prog.abap", "data": out, "method": 8, "payload": bytes(payload), "usize": max(0, usize),
         "flags": rng.choice([0, 8])}
    return raw_archive([{"name": b".abapgit.xml", "data": dotgit(), "method": 0}, m,
                        {"name": b"src/zx.prog.xml", "data": xmlmeta("LCL_OBJECT_PROG", "v1.0.0", "<PROGDIR/>"), "method": 8}])

def main():
    out, n, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    rng = random.Random(seed)
    golden = "/Library/Vibes/toolkit/drift-gate-forge/golden"
    bases = [("corpus", b) for b in corpus_archives(golden)]
    for _ in range(400):
        entries = layout(rng, object_files(rng))
        bases.append(("zipfile", zipfile_archive(rng, entries)))
        bases.append(("raw", raw_from_entries(rng, entries)))
    bases.append(("empty", b"PK\x05\x06" + b"\x00" * 18))
    for _ in range(60):
        bases.append(("zip64", zip64_archive(rng)))
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        count = 0
        for kind, b in bases:
            fb.write(struct.pack("<L", len(b)) + b); fl.write(json.dumps({"base": kind, "mut": None}) + "\n"); count += 1
            if b[:4] != b"PK\x05\x06" and rng.random() < .3:
                for pre in (b"JUNK" * 7, b"MZ" + b"\x00" * 100):
                    c = pre + b
                    fb.write(struct.pack("<L", len(c)) + c); fl.write(json.dumps({"base": kind, "mut": "prepend-valid"}) + "\n"); count += 1
        for _ in range(n // 10):
            b = stream_archives(rng)
            fb.write(struct.pack("<L", len(b)) + b); fl.write(json.dumps({"base": "stream", "mut": None}) + "\n"); count += 1
        while count < n:
            kind, b = rng.choice(bases)
            m = b
            labels = []
            for _ in range(rng.choice([1, 1, 1, 2, 3])):
                m, lab = mutate(rng, m); labels.append(lab)
            fb.write(struct.pack("<L", len(m)) + m); fl.write(json.dumps({"base": kind, "mut": labels}) + "\n"); count += 1
    print("wrote", count, "bases", len(bases))

main()
