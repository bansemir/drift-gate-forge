"""Shared-local-header archives with Unicode Path Extra Field renames (scratch only)."""
import binascii, json, random, struct, sys, zlib
rng = random.Random(int(sys.argv[2]))
DOT = b'\xef\xbb\xbf<?xml version="1.0" encoding="utf-8"?>\n<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA><STARTING_FOLDER>/src/</STARTING_FOLDER><FOLDER_LOGIC>PREFIX</FOLDER_LOGIC></DATA></asx:values></asx:abap>\n'
def archive():
    stored_name = b"src/zshared.prog.abap"
    size = rng.choice([10, 50, 200, 1000, 4000])
    data = bytes(rng.choice(b"REPORT zx. WRITE 'a'.\n") for _ in range(size))
    method = rng.choice([0, 8])
    payload = data if method == 0 else (lambda c: c.compress(data) + c.flush())(zlib.compressobj(rng.choice([1, 6, 9]), 8, -15))
    crc = binascii.crc32(data)
    out = bytearray(struct.pack("<4s2B4HL2L2H", b"PK\x03\x04", 20, 0, 0, method, 0, 0x21, crc, len(payload), len(data), len(stored_name), 0) + stored_name + payload)
    cd = bytearray(); n = 0
    folder = rng.choice(["src", "src", "docs"])
    for i in range(rng.randint(2, 6)):
        new = f"{folder}/z{i}.prog.abap".encode()
        extra = struct.pack("<HHBL", 0x7075, 5 + len(new), 1, binascii.crc32(stored_name)) + new
        cd += struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 20, 0, 20, 0, 0, method, 0, 0x21, crc, len(payload), len(data), len(stored_name), len(extra), 0, 0, 0, 0, 0) + stored_name + extra
        n += 1
    for name, d in [(b".abapgit.xml", DOT)] + [(f"src/zo{j}.prog.abap".encode(), b"REPORT zo.\n" * rng.choice([1, 50, 400])) for j in range(rng.randint(0, 3))]:
        off = len(out); c = binascii.crc32(d)
        out += struct.pack("<4s2B4HL2L2H", b"PK\x03\x04", 20, 0, 0, 0, 0, 0x21, c, len(d), len(d), len(name), 0) + name + d
        cd += struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 20, 0, 20, 0, 0, 0, 0, 0x21, c, len(d), len(d), len(name), 0, 0, 0, 0, 0, off) + name
        n += 1
    cdo = len(out); out += cd
    out += struct.pack("<4s4H2LH", b"PK\x05\x06", 0, 0, n, n, len(cd), cdo, 0)
    return bytes(out), folder
with open(sys.argv[1] + ".bin", "wb") as fb, open(sys.argv[1] + ".jsonl", "w") as fl:
    for _ in range(400):
        b, folder = archive()
        fb.write(struct.pack("<L", len(b)) + b); fl.write(json.dumps({"base": "shared-" + folder, "mut": None}) + "\n")
