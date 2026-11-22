"""Runs the reference's parse_zip and its readable-zip guard on every generated archive (scratch only).

zipfile is instrumented inside this process only, to label why the reference ACCEPTS an archive
that the port is allowed to reject: zip64 (locator or ZIP64 extra applied), a member read with
method 12/14, a member read whose bytes differ in length from its declared size (or a stored
member with compress_size != file_size).
"""
import hashlib, io, json, struct, sys, warnings, zipfile
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.parsers.zip_reader import parse_zip  # noqa: E402

warnings.simplefilter("ignore")
FLAGS = set()

_orig64 = zipfile._EndRecData64
def _end64(fpin, offset, endrec):
    before = list(endrec)
    res = _orig64(fpin, offset, endrec)
    if res is not None and list(res) != before[:len(res)] or (res is not None and len(res) != len(before)):
        FLAGS.add("zip64")
    # locator present at all?
    if offset - 20 >= 0:
        fpin.seek(offset - 20)
        if fpin.read(4) == b"PK\x06\x07":
            FLAGS.add("zip64")
    return res
zipfile._EndRecData64 = _end64

_orig_extra = zipfile.ZipInfo._decodeExtra
def _extra(self, crc):
    before = (self.file_size, self.compress_size, self.header_offset)
    _orig_extra(self, crc)
    if before != (self.file_size, self.compress_size, self.header_offset):
        FLAGS.add("zip64")
zipfile.ZipInfo._decodeExtra = _extra

_orig_read = zipfile.ZipFile.read
def _read(self, name, pwd=None):
    info = self.getinfo(name)
    data = _orig_read(self, name, pwd)
    if info.compress_type in (12, 14):
        FLAGS.add("bz2lzma")
    if len(data) != info.file_size or stream_len(self, info) != info.file_size:
        FLAGS.add("size")
    return data
zipfile.ZipFile.read = _read

def stream_len(zf, info):
    """How many bytes the member's data yields when inflated to its end (zipfile keeps only file_size)."""
    import zlib
    raw = zf.fp.getvalue(); p = info.header_offset
    nl, xl = struct.unpack("<HH", raw[p + 26:p + 30]); start = p + 30 + nl + xl
    payload = raw[start:start + info.compress_size]
    if info.compress_type in (12, 14):
        return info.file_size          # labelled bz2lzma instead
    if info.compress_type != 8:
        return len(payload)
    o = zlib.decompressobj(-15)
    try:
        return len(o.decompress(payload, 1 << 31) + o.flush())
    except zlib.error:
        return -1

def sha(b): return hashlib.sha256(b).hexdigest()

def enc(side):
    return {"families": [[k[0].value, k[1], {
        "obj_type": f.obj_type.value, "obj_name": f.obj_name,
        "files": [[n, {"name": b.name, "role": b.role.value, "raw": sha(b.raw), "text": b.text, "decode_failed": b.decode_failed,
                       "had_bom": b.had_bom, "had_crlf": b.had_crlf, "had_final_newline": b.had_final_newline}] for n, b in f.files.items()],
        "serializer": f.serializer, "serializer_version": f.serializer_version, "is_aff": f.is_aff}] for k, f in side.families.items()],
        "unknown_files": side.unknown_files, "starting_folder": side.starting_folder, "folder_logic": side.folder_logic,
        "warnings": side.warnings, "warnings_de": side.warnings_de}

def guard(data):
    """_ensure_readable_zip with _ensure_decompressed_size (100 MB)."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
        if sum(i.file_size for i in zf.infolist()) > 100 * 1024 * 1024:
            return "too_large"
        # testzip(), spelled out so that the members it reads can be labelled; same semantics:
        # each member opened by name, read in 1 MiB chunks, BadZipFile -> bad name, others propagate
        for zinfo in zf.filelist:
            info = zf.getinfo(zinfo.filename)
            try:
                total = 0
                with zf.open(zinfo.filename, "r") as f:
                    while chunk := f.read(2 ** 20):
                        total += len(chunk)
            except zipfile.BadZipFile:
                return "invalid:crc"
            if info.compress_type in (12, 14):
                FLAGS.add("bz2lzma")
            if total != info.file_size or stream_len(zf, info) != info.file_size:
                FLAGS.add("size")
        return "ok"
    except Exception as e:
        return "invalid:" + type(e).__name__

def main():
    src, out = sys.argv[1], sys.argv[2]
    blob = open(src, "rb").read()
    p = 0
    with open(out, "w") as fo:
        while p < len(blob):
            (n,) = struct.unpack("<L", blob[p:p + 4]); data = blob[p + 4:p + 4 + n]; p += 4 + n
            FLAGS.clear()
            try:
                rec = {"result": enc(parse_zip(data))}
            except Exception as e:
                rec = {"raises": type(e).__name__, "msg": str(e)[:120]}
            rec["flags"] = sorted(FLAGS)
            FLAGS.clear()
            rec["guard"] = guard(data)
            rec["guard_flags"] = sorted(FLAGS)
            fo.write(json.dumps(rec, ensure_ascii=True) + "\n")

main()
