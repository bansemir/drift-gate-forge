"""Extra golden cases: hazard inputs, whole waves, the demo wave stage by stage, XML trees.

Run by `run.sh` with the reference's interpreter after the reference's own tests have run
under the recorder plugin. It installs the same wrappers (`golden_recorder.install`), so its
records land in the same files, de-duplicated against the test-run records, and are tagged
`extra:text:<n>`, `extra:archive:<name>`, `extra:wave:<name>`, `extra:stage:<name>[:...]`,
`extra:xml:<name>` and `extra:fugr:<name>`. At the end it completes `MANIFEST.json`.

The archive hazards come in two lists. `hazard_archives` (recorded early) is built with
`zipfile`. `zip_format_archives` (recorded last, so that adding it only appended records) is
written field by field by `_raw_zip`, with stored members and deflate streams spelled out as
bytes, so that its bytes do not depend on the machine's zlib build; each of those cases names
the outcome the reference must produce, and the run fails if it produces another.

`xml_tree` is the one recorded call that is not a reference function: `xml_tree(text)` below
returns what `xml.etree.ElementTree.fromstring(text)` -- the reference's only XML entry point,
always called with a `str` -- builds, as nested data (tag, attrib, text, tail, children), or
raises its `ParseError`. The port replaces ElementTree with its own reader, and these records
let the reference itself state the expected trees (documents in `xml_cases.py`).

One stage record kind is capped, deterministically, to keep the corpus committable:
`fail_capable` is recorded, per aligned container, only for the first pair of each distinct
match confidence (at most four pairs per container, in pair order). Each of its records
embeds the whole aligned container, and the function reads nothing but `container.match`
and `pair.confidence`, so the remaining pairs add bytes, not cases.
"""
from __future__ import annotations

import codecs
import dataclasses
import io
import json
import os
import struct
import subprocess
import warnings
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path
from typing import Any

import golden_recorder
import jsonable
import xml_cases

# Every character outside printable ASCII is written as an escape, so that no editor, copy
# step or tool can normalise it away (U+00A0 and U+2028 were once silently turned into
# spaces). `check_hazard_sources()` fails the run if a hazard is lost anyway.
EXTRA_SOURCES = [
    'DATA lv_\u00e4 TYPE string. " Kommentar mit Umlaut \u00e4\u00f6\u00fc\u00df\n',
    "WRITE 'Gr\u00f6\u00dfe: 5 \u00b5m'.\n",
    "DATA\u00a0lv_a TYPE i.\n",
    "DATA lv_a\tTYPE\ti.\n",
    "IF a = b.\r\n  WRITE 'x'.\r\nENDIF.\r\n",
    "WRITE 'a'.\rWRITE 'b'.\r",
    "WRITE |Total: { lv_sum } { 'a.b' } \\| done|.\n",
    "WRITE 'unterminated.\nWRITE 'ok'.\n",
    "* full line comment\n  * not a comment.\nSELECT * FROM t INTO TABLE @lt. \"#EC CI_NOWHERE\n",
    "DATA: a TYPE i ##NEEDED, b TYPE i.\n",
    "EXEC SQL.\n  SELECT 1 FROM dual WHERE x = 'a.b'\nENDEXEC.\nWRITE 'after'.\n",
    "WRITE 'x'.\u2028WRITE 'y'.\n",
    "",
    "write '\u01c5'. data \u00df type i.\n",
]

#: For each `EXTRA_SOURCES` index (the `<n>` of `extra:text:<n>`), exactly the characters
#: outside printable ASCII and `\n` it must contain; every other source contains none.
HAZARD_CHARACTERS = {
    0: "\N{LATIN SMALL LETTER A WITH DIAERESIS}\N{LATIN SMALL LETTER O WITH DIAERESIS}"
       "\N{LATIN SMALL LETTER U WITH DIAERESIS}\N{LATIN SMALL LETTER SHARP S}",
    1: "\N{LATIN SMALL LETTER O WITH DIAERESIS}\N{LATIN SMALL LETTER SHARP S}"
       "\N{MICRO SIGN}",
    2: "\N{NO-BREAK SPACE}",
    3: "\N{CHARACTER TABULATION}",
    4: "\N{CARRIAGE RETURN}",
    5: "\N{CARRIAGE RETURN}",
    11: "\N{LINE SEPARATOR}",
    13: "\N{LATIN CAPITAL LETTER D WITH SMALL LETTER Z WITH CARON}"
        "\N{LATIN SMALL LETTER SHARP S}",
}


def check_hazard_sources() -> None:
    """Fail the run unless every hazard source carries exactly its unusual code points."""
    if len(EXTRA_SOURCES) != 14:
        raise SystemExit(f"extra_cases: {len(EXTRA_SOURCES)} hazard sources, expected 14")
    for n, source in enumerate(EXTRA_SOURCES):
        found = {ord(c) for c in source if c != "\n" and not " " <= c <= "~"}
        expected = {ord(c) for c in HAZARD_CHARACTERS.get(n, "")}
        if found != expected:
            raise SystemExit(
                f"extra_cases: hazard source {n} carries code points "
                f"{sorted(map(hex, found))}, expected {sorted(map(hex, expected))}")

SECOND_OLD = {
    "prog": ("ZSEC_REPORT", "REPORT zsec_report.\nSELECT * FROM zsec_orders INTO TABLE @DATA(lt_orders)\n  WHERE status = 'O' AND plant = '1000'\n  ORDER BY PRIMARY KEY.\nLOOP AT lt_orders INTO DATA(ls_order).\n  WRITE ls_order-id.\nENDLOOP.\n"),
    "clas_a": ("ZCL_SEC_CHECK", "CLASS zcl_sec_check DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    METHODS run.\nENDCLASS.\nCLASS zcl_sec_check IMPLEMENTATION.\n  METHOD run.\n    AUTHORITY-CHECK OBJECT 'Z_SEC' ID 'ACTVT' FIELD '02'.\n    IF sy-subrc <> 0.\n      RETURN.\n    ENDIF.\n    UPDATE zsec_orders SET status = 'C' WHERE id = '1'.\n  ENDMETHOD.\nENDCLASS.\n"),
    "clas_b": ("ZCL_SEC_SAME", "CLASS zcl_sec_same DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    METHODS noop.\nENDCLASS.\nCLASS zcl_sec_same IMPLEMENTATION.\n  METHOD noop.\n  ENDMETHOD.\nENDCLASS.\n"),
}
SECOND_NEW = {
    "prog": ("ZSEC_REPORT", "REPORT zsec_report.\nSELECT * FROM zsec_orders INTO TABLE @DATA(lt_orders)\n  WHERE status = 'O'. \"#EC CI_NOORDER\nLOOP AT lt_orders INTO DATA(ls_order).\n  WRITE ls_order-id.\nENDLOOP.\n"),
    "clas_a": ("ZCL_SEC_CHECK", "CLASS zcl_sec_check DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    METHODS run.\nENDCLASS.\nCLASS zcl_sec_check IMPLEMENTATION.\n  METHOD run.\n    UPDATE zsec_orders SET status = 'C' WHERE id = '1'.\n  ENDMETHOD.\nENDCLASS.\n"),
    "clas_b": SECOND_OLD["clas_b"],
}

#: Small sources for the hazard archives; every archive uses its own object names so that
#: no archive coincides byte for byte with one the reference's tests already parse.
_CLASS_SRC = ("CLASS {n} DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    METHODS run.\nENDCLASS.\n"
              "CLASS {n} IMPLEMENTATION.\n  METHOD run.\n    WRITE 'x'.\n  ENDMETHOD.\nENDCLASS.\n")
_PROG_SRC = "REPORT {n}.\nWRITE 'x'.\n"


def _class_src(name: str) -> str:
    return _CLASS_SRC.format(n=name.lower())


def _prog_src(name: str) -> str:
    return _PROG_SRC.format(n=name.lower())


def _zip(entries: list[tuple[str, bytes]]) -> bytes:
    """A deflated archive with exactly these members, in this order (duplicates allowed)."""
    buf = io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)          # zipfile's "Duplicate name"
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for name, data in entries:
                zf.writestr(name, data)
    return buf.getvalue()


def hazard_archives() -> list[tuple[str, bytes]]:
    from tests.fixture_builder import (
        BOM,
        DOT_ABAPGIT,
        build_zip,
        clas_files,
        prog_files,
    )

    def under(folder: str, files: dict[str, bytes]) -> list[tuple[str, bytes]]:
        return [(f"{folder}/{name}", data) for name, data in files.items()]

    enc_src = _class_src("zcl_enc_bad").encode("utf-8")
    utf16_src = _prog_src("zutf16")
    return [
        ("empty", _zip([])),
        ("src_only", _zip(under("src", clas_files("zcl_src_only", _class_src("zcl_src_only"))))),
        ("wrapper", build_zip(clas_files("zcl_wrapped", _class_src("zcl_wrapped")),
                              wrapper="export-main")),
        ("other_start", _zip(
            [(".abapgit.xml", DOT_ABAPGIT.replace(b"/src/", b"/abap/"))]
            + under("abap", prog_files("zinside", _prog_src("zinside")))
            + [("src/zoutside.prog.abap", _prog_src("zoutside").encode("utf-8"))])),
        ("bad_dotgit", _zip(
            [(".abapgit.xml", b"<asx:abap><unclosed>")]
            + under("src", prog_files("zbad_dotgit", _prog_src("zbad_dotgit"))))),
        ("invalid_utf8", build_zip({**clas_files("zcl_enc_bad", _class_src("zcl_enc_bad")),
                                    "zcl_enc_bad.clas.abap": b"\xff\xfe\x00" + enc_src})),
        ("utf16", build_zip({**prog_files("zutf16", utf16_src),
                             "zutf16.prog.abap": codecs.BOM_UTF16_LE
                             + utf16_src.encode("utf-16-le")})),
        ("crlf", build_zip({
            **prog_files("zcrlf", _prog_src("zcrlf")),
            "zcrlf.prog.abap": b"REPORT zcrlf.\r\nWRITE 'x'.\r\nWRITE 'y'.",
            **prog_files("zbom", _prog_src("zbom")),
            "zbom.prog.abap": BOM + _prog_src("zbom").encode("utf-8"),
        })),
        ("unknown_types", build_zip({
            "package.devc.xml": BOM + b'<?xml version="1.0" encoding="utf-8"?>\n<abapGit/>\n',
            "ztab.tabl.xml": BOM + b'<?xml version="1.0" encoding="utf-8"?>\n<abapGit/>\n',
            "readme.md": b"# Read me\n",
        })),
        ("upper_names", build_zip({name.upper(): data for name, data in
                                   clas_files("zcl_x", _class_src("zcl_x")).items()})),
        ("duplicate_names", _zip(
            [(".abapgit.xml", DOT_ABAPGIT)]
            + under("src", prog_files("zdup", _prog_src("zdup")))
            + [("src/zdup.prog.abap", b"REPORT zdup.\nWRITE 'second copy'.\n")])),
        ("namespaced", build_zip({
            **{name.replace("zns_x", "#ns#cl_x"): data for name, data in
               clas_files("zns_x", _class_src("zns_x")).items()},
            "%23ns%23cl_y.clas.abap": _class_src("zns_y").encode("utf-8"),
        })),
        ("not_a_zip", b"hello"),
    ]


def _raw_zip(members: list[dict[str, Any]], *, comment: bytes = b"", cd_offset_delta: int = 0) -> bytes:
    """An archive written field by field, so that each hazard is exactly the bytes it names.

    A member is a dict with `name` (bytes) and `data` (its uncompressed bytes) and optional
    overrides: `payload` (the bytes after the local header, default `data`), `method` (0),
    `flags` (0), `crc`, `csize` (compressed size in the central directory, default the payload's
    length), `local_name`, `local_flags` (default `flags`), `extra` (central-directory extra
    field), `comment` (central-directory comment), `version` (needed to extract, 20), `descriptor` (sizes and CRC zero in the local header and written in a data
    descriptor after the payload; set flag bit 3 with it) and `share` (no local header of its
    own: the index of the member whose local header it points at). Time and date are the ZIP
    epoch; `zlib.crc32` is the CRC-32 function itself, the same in every zlib build.
    """
    body, directory, offsets = bytearray(), bytearray(), []
    for m in members:
        name, data = m["name"], m["data"]
        payload, flags, method = m.get("payload", data), m.get("flags", 0), m.get("method", 0)
        crc = m.get("crc", zlib.crc32(data))
        if "share" in m:
            offsets.append(offsets[m["share"]])
        else:
            offsets.append(len(body))
            local_name = m.get("local_name", name)
            sizes = (0, 0, 0) if m.get("descriptor") else (crc, len(payload), len(data))
            body += struct.pack("<4s2B4HL2L2H", b"PK\x03\x04", 20, 0, m.get("local_flags", flags), method, 0, 0x21,
                                *sizes,
                                len(local_name), 0) + local_name + payload
            if m.get("descriptor"):
                body += struct.pack("<4s3L", b"PK\x07\x08", crc, len(payload), len(data))
        extra, member_comment = m.get("extra", b""), m.get("comment", b"")
        directory += struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 20, 0, m.get("version", 20), 0, flags,
                                 method, 0, 0x21, crc, m.get("csize", len(payload)), len(data), len(name),
                                 len(extra), len(member_comment), 0, 0, 0, offsets[-1]) + name + extra + member_comment
    count = len(members)
    return bytes(body + directory + struct.pack("<4s4H2LH", b"PK\x05\x06", 0, 0, count, count, len(directory),
                                                len(body) + cd_offset_delta, len(comment)) + comment)


#: Deflate streams written out as bytes (any correct inflater yields the same data from them).
#: Fixed Huffman for "REPORT zcut.\nWRITE .\n": the last byte holds nothing but the end-of-block
#: code, so without it zlib still yields every byte but never sees the end of the stream.
_CUT_STREAM = bytes.fromhex("0b720df00f0a51a84a2e2dd1e30a0ff20c7155d0e30200")
_CUT_TEXT = b"REPORT zcut.\nWRITE .\n"
#: Dynamic Huffman for `_DYN_TEXT`.
_DYN_STREAM = bytes.fromhex(
    "85d2bb0ac2401085e1dea7d82e8de8ceecdd3e8595b2042c83600a614997803ebdede2c099faaf3ecea9e3fd5627f37d"
    "7dd6d3e151afd378316733b4f7ba183b1c4ddbe7fdd9b665b622539f4964ee338becfaec44f67df622873e0791639fa3"
    "c809c33286150c238b654498468c6de4308ebc325bc03c8a8a2f29beacf80af6b1c53e26ec63567ee9b08f3df671c03e"
    "8e8a2f29beacf8ca9fef07")
_DYN_TEXT = b"REPORT zdyn.\n" + b"".join(b"WRITE: / 'line %d', lv_value_%d.\n" % (i, i % 7) for i in range(30))
#: Fixed Huffman for "REPORT ztrail.\nWRITE 1.\n".
_TRAIL_STREAM = bytes.fromhex("0b720df00f0a51a82a294accccd1e30a0ff20c715530d4e30200")
_TRAIL_TEXT = b"REPORT ztrail.\nWRITE 1.\n"


def _past_the_end_archive(dot_abapgit: bytes) -> bytes:
    """A deflated member whose local header is the archive comment, so its data would start
    exactly at the end of the file. A directory entry with the same offset exempts it from
    zipfile's overlap check, and reading it raises EOFError."""
    name = b"src/zeof.prog.abap"
    body = struct.pack("<4s2B4HL2L2H", b"PK\x03\x04", 20, 0, 0, 0, 0, 0x21, zlib.crc32(dot_abapgit),
                       len(dot_abapgit), len(dot_abapgit), 12, 0) + b".abapgit.xml" + dot_abapgit
    directory = struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 20, 0, 20, 0, 0, 0, 0, 0x21, zlib.crc32(dot_abapgit),
                            len(dot_abapgit), len(dot_abapgit), 12, 0, 0, 0, 0, 0, 0) + b".abapgit.xml"
    entries = ((name, 8, 5), (b"d/", 0, 0))
    size = len(body) + len(directory) + sum(46 + len(n) for n, _, _ in entries) + 22   # the comment starts here
    for entry, method, csize in entries:
        directory += struct.pack("<4s4B4HL2L5H2L", b"PK\x01\x02", 20, 0, 20, 0, 0, method, 0, 0x21, 0, csize, 0,
                                 len(entry), 0, 0, 0, 0, 0, size) + entry
    local = struct.pack("<4s2B4HL2L2H", b"PK\x03\x04", 20, 0, 0, 8, 0, 0x21, 0, 5, 0, len(name), 0) + name
    return bytes(body + directory + struct.pack("<4s4H2LH", b"PK\x05\x06", 0, 0, 3, 3, len(directory), len(body),
                                                len(local)) + local)


def zip_format_archives() -> list[tuple[str, bytes, str | None]]:
    """(name, archive, the exception `parse_zip` raises or None): what `zipfile` does with
    the ZIP format's corners -- end-record search, prepended data, name decoding, the local
    header checks, data descriptors, duplicates, and zlib's verdict on deflate streams."""
    from tests.fixture_builder import DOT_ABAPGIT, prog_files

    def prog(obj: str, **abap: Any) -> list[dict[str, Any]]:
        """.abapgit.xml, the program's source (with `abap` overrides) and its metadata."""
        files = prog_files(obj, _prog_src(obj))
        n = obj.lower()
        return [{"name": b".abapgit.xml", "data": DOT_ABAPGIT},
                {"name": f"src/{n}.prog.abap".encode(), "data": files[f"{n}.prog.abap"], **abap},
                {"name": f"src/{n}.prog.xml".encode(), "data": files[f"{n}.prog.xml"]}]

    def deflated(obj: str, stream: bytes, text: bytes, **more: Any) -> list[dict[str, Any]]:
        return prog(obj, data=text, payload=stream, method=8, **more)

    dup = prog("zdup2")
    shared = prog("zshare")
    old_name = b"src/zold.prog.abap"
    renamed = prog("zold")
    renamed[1]["extra"] = (struct.pack("<HHBL", 0x7075, 5 + len(b"src/znew.prog.abap"), 1, zlib.crc32(old_name))
                           + b"src/znew.prog.abap")
    truncated = _raw_zip(prog("ztrunc"))
    full = DOT_ABAPGIT.replace(b"PREFIX", b"FULL")
    sub = prog_files("zsub", _prog_src("zsub"))
    grp = {"name": b"src/zgrp.fugr.xml",
           "data": b'<abapGit version="v1.0.0" serializer="LCL_OBJECT_FUGR" serializer_version="v1.0.0"/>\n'}
    unicode_folder = "/\u1c89/".encode()
    second_end = struct.pack("<4s4H2LH", b"PK\x05\x06", 0, 0, 0, 0, 0, 0, 0)
    return [
        ("data_descriptor", _raw_zip([dict(m, flags=8, descriptor=True) for m in prog("zdesc")]), None),
        ("duplicate_first_corrupt", _raw_zip([dup[0], dict(dup[1], crc=0x12345678), dup[2],
                                              dict(dup[1], data=b"REPORT zdup2.\nWRITE 'last'.\n")]), None),
        ("nul_in_name", _raw_zip(prog("znul", name=b"src/znul.prog.abap\x00.exe")), None),
        ("archive_comment", _raw_zip(prog("zcomment"), comment=b"exported by abapGit"), None),
        ("prepended_bytes", b"#!/bin/sh\nexit 0\n" + _raw_zip(prog("zprepend")), None),
        ("appended_bytes", _raw_zip(prog("zappend")) + b"\r\n-- trailing bytes --\r\n", None),
        ("end_record_in_comment", _raw_zip(prog("zhidden"), comment=second_end), None),
        ("end_signature_in_comment", _raw_zip(prog("zsigcomment"), comment=b"PK\x05\x06"), "BadZipFile"),
        ("empty_with_comment", second_end[:-2] + struct.pack("<H", 4) + b"note", None),
        ("truncated_archive", truncated[:len(truncated) * 3 // 5], "BadZipFile"),
        ("crc_mismatch", _raw_zip(prog("zcrc", crc=0x0BADC0DE)), "BadZipFile"),
        ("encrypted_member", _raw_zip(prog("zcrypt", flags=1)), "RuntimeError"),
        ("encrypted_unread", _raw_zip(prog("zcrypt2") + [{"name": b"docs/secret.txt", "data": b"x", "flags": 1}]),
         None),
        ("deflate_cut_at_end_of_block", _raw_zip(deflated("zcut", _CUT_STREAM[:-1], _CUT_TEXT)), None),
        ("deflate_dynamic", _raw_zip(deflated("zdyn", _DYN_STREAM, _DYN_TEXT)), None),
        ("deflate_trailing_bytes", _raw_zip(deflated("ztrail", _TRAIL_STREAM + b"JUNK", _TRAIL_TEXT)), None),
        ("deflate_bad_stored_lengths", _raw_zip(deflated("zstl", bytes.fromhex("0105000000") + b"hello", b"hello")),
         "error"),
        ("deflate_distance_too_far", _raw_zip(deflated("zfar", bytes.fromhex("030200"), b"xxx")), "error"),
        ("cp437_name", _raw_zip(prog("zcp", name=b"src/zcp\x81.prog.abap")), None),
        ("utf8_name", _raw_zip(prog("zutf", name="src/zutf\u00e4.prog.abap".encode(), flags=0x800)), None),
        ("utf8_flag_invalid_name", _raw_zip(prog("zbad", name=b"src/zbad\xff.prog.abap", flags=0x800)),
         "UnicodeDecodeError"),
        ("unicode_path_field", _raw_zip(renamed), None),
        ("local_name_mismatch", _raw_zip(prog("zlocal", local_name=b"src/zother.prog.abap")), "BadZipFile"),
        ("overlapping_entries", _raw_zip(prog("zover", csize=len(prog("zover")[1]["data"]) + 40)), "BadZipFile"),
        ("shared_local_header", _raw_zip(shared[:2] + [dict(shared[1], share=1)] + shared[2:]), None),
        ("negative_local_offset", _raw_zip(prog("zneg"), cd_offset_delta=5), "ValueError"),
        ("unsupported_method", _raw_zip(prog("zmeth", method=99)), "NotImplementedError"),
        ("unsupported_method_unread", _raw_zip(prog("zmeth2") + [{"name": b"docs/x.bin", "data": b"x", "method": 99}]),
         None),
        ("needs_newer_version", _raw_zip(prog("zver", version=64)), "NotImplementedError"),
        ("patched_data_flag", _raw_zip(prog("zpatch", flags=0x20)), "NotImplementedError"),
        ("directories_and_empty_member", _raw_zip(prog("zdirs")[:1] + [{"name": b"src/", "data": b""},
                                                                      {"name": b"src/sub/", "data": b""}]
                                                  + prog("zdirs")[1:]
                                                  + [{"name": b"src/sub/zempty.prog.abap", "data": b""}]), None),
        ("backslash_name", _raw_zip(prog("zback")[:1] + [dict(prog("zback")[1], name=b"src\\zback.prog.abap")]), None),
        ("subfolders", _raw_zip([{"name": b".abapgit.xml", "data": full},
                                 {"name": b"src/pkg/zsub.prog.abap", "data": sub["zsub.prog.abap"]},
                                 {"name": b"src/pkg/zsub.prog.xml", "data": sub["zsub.prog.xml"]},
                                 {"name": b"src/pkg/deep/zsub2.prog.abap", "data": b"REPORT zsub2.\n"},
                                 {"name": b"lib/pkg/zout.prog.abap", "data": b"REPORT zout.\n"}]), None),
        ("unicode_file_name", _raw_zip(prog("zuni")[:1] + [{"name": "src/z\u1c89.prog.abap".encode(),
                                                           "data": b"REPORT z.\n", "flags": 0x800}]), None),
        ("unicode_starting_folder", _raw_zip([
            {"name": unicode_folder[1:] + b".abapgit.xml", "data": DOT_ABAPGIT.replace(b"/src/", unicode_folder),
             "flags": 0x800},
            {"name": unicode_folder[1:] + b"zuni2.prog.abap", "data": b"REPORT zuni2.\n", "flags": 0x800}]), None),
        ("empty_starting_folder", _raw_zip([dict(prog("zesf")[0], data=DOT_ABAPGIT.replace(b"/src/", b""))]
                                           + prog("zesf")[1:]), None),
        ("root_starting_folder", _raw_zip([{"name": b".abapgit.xml", "data": DOT_ABAPGIT.replace(b"/src/", b"/")},
                                           {"name": b"zroot.prog.abap", "data": b"REPORT zroot.\n"},
                                           {"name": b"sub/zsub3.prog.abap", "data": b"REPORT zsub3.\n"}]), None),
        ("unknown_folder_logic", _raw_zip([dict(prog("zfl")[0], data=DOT_ABAPGIT.replace(b"PREFIX", b"BY_PACKAGE"))]
                                          + prog("zfl")[1:]), None),
        ("corrupt_unknown_file", _raw_zip(prog("zunk") + [{"name": b"src/readme.md", "data": b"# x\n", "crc": 7}]),
         "BadZipFile"),
        ("empty_serializer_attribute", _raw_zip(prog("zgrp")[:1] + [
            grp, {"name": b"src/zgrp.fugr.lzgrptop.xml",
                  "data": b'<abapGit version="v1.0.0" serializer="" serializer_version=""/>\n'},
            {"name": b"src/zgrp.fugr.lzgrptop.abap", "data": b"FUNCTION-POOL zgrp.\n"}]), None),
        ("local_flag_differs", _raw_zip(prog("zfla", name="src/zfla\u00e4.prog.abap".encode(), flags=0x800,
                                             local_flags=0)), "BadZipFile"),
        ("local_flag_invalid_utf8", _raw_zip(prog("zflb", name=b"src/zflb\x81.prog.abap", local_flags=0x800)),
         "UnicodeDecodeError"),
        ("deflate_data_past_the_end", _past_the_end_archive(DOT_ABAPGIT), "EOFError"),
        ("overlapping_deflate", _raw_zip(deflated("zovd", _TRAIL_STREAM, _TRAIL_TEXT, csize=len(_TRAIL_STREAM) + 40)),
         "BadZipFile"),
        # a non-final stored block of 10 bytes of which 6 are present: zlib yields those 6
        ("deflate_stored_block_cut", _raw_zip(deflated("zstc", bytes.fromhex("000a00f5ff") + b"REPORT", b"REPORT")),
         None),
        # the last directory comment is 20 bytes that read as a ZIP64 locator (pointing at offset 0)
        ("zip64_locator_lookalike", _raw_zip(prog("zl64")[:-1] + [dict(prog("zl64")[-1], comment=struct.pack(
            "<4sLQL", b"PK\x06\x07", 0, 0, 1))]), "BadZipFile"),
    ]


def _wave_zip(objects: dict[str, tuple[str, str]]) -> bytes:
    from tests.fixture_builder import build_zip, clas_files, prog_files

    builders = {"prog": prog_files, "clas_a": clas_files, "clas_b": clas_files}
    return build_zip([builders[key](name, src) for key, (name, src) in objects.items()])


def waves() -> list[tuple[str, bytes, bytes, Any]]:
    from app.api.routes import DEMO_DIR, zip_dir
    from app.models.enums import Language
    from app.models.request import WaveConfig

    demo_old, demo_new = zip_dir(DEMO_DIR / "old"), zip_dir(DEMO_DIR / "new")
    archives = dict(hazard_archives())
    clean = _wave_zip({"clas_a": ("ZCL_ENC_BAD", _class_src("zcl_enc_bad"))})
    return [
        ("demo", demo_old, demo_new, WaveConfig()),
        ("demo_swapped", demo_new, demo_old, WaveConfig()),
        ("demo_identical", demo_old, demo_old, WaveConfig()),
        ("demo_de", demo_old, demo_new, WaveConfig(language=Language.DE)),
        ("invalid_utf8_new", clean, archives["invalid_utf8"], WaveConfig()),
        ("second", _wave_zip(SECOND_OLD), _wave_zip(SECOND_NEW), WaveConfig()),
    ]


def record_texts(rec: golden_recorder.Recorder) -> None:
    from app.lang import containers, lexer

    for n, source in enumerate(EXTRA_SOURCES):
        rec.tag = f"extra:text:{n}"
        # The lexer calls `normalize_tokens` through a name bound at import time; routing
        # that one name through the wrapper records the raw token lists it really sees.
        with rec.internal(lexer, "normalize_tokens", "normalize_tokens"):
            statements = lexer.lex(source)
        lexer.find_blocks(statements)
        containers.split_containers(statements)


def record_archives(rec: golden_recorder.Recorder) -> None:
    from app.parsers import zip_reader

    for name, data in hazard_archives():
        rec.tag = f"extra:archive:{name}"
        try:
            zip_reader.parse_zip(data)
        except zipfile.BadZipFile:
            if name != "not_a_zip":
                raise


def record_zip_format(rec: golden_recorder.Recorder) -> None:
    """`parse_zip` on `zip_format_archives`; an outcome other than the expected one ends the run."""
    from app.parsers import zip_reader

    for name, data, expected in zip_format_archives():
        rec.tag = f"extra:archive:{name}"
        try:
            zip_reader.parse_zip(data)
            outcome = None
        except Exception as exc:  # noqa: BLE001 -- every exception type is a recorded outcome here
            outcome = type(exc).__name__
        if outcome != expected:
            raise SystemExit(f"extra_cases: archive {name} gave {outcome}, expected {expected}")


def record_waves(rec: golden_recorder.Recorder) -> None:
    from app.engines import pipeline
    from app.formatter import output
    from app.models.enums import Language

    for name, old, new, config in waves():
        rec.tag = f"extra:wave:{name}"
        audit = pipeline.run_audit(old, new, config)
        for lang in (Language.EN, Language.DE):
            output.render_markdown(audit, lang)


def record_stages(rec: golden_recorder.Recorder) -> None:
    """The per-object body of `run_audit`, one recorded stage at a time (demo waves)."""
    from app.engines import align, object_matcher, pipeline, policy, verdict
    from app.engines.detectors import DETECTOR_REGISTRY
    from app.engines.moved_index import MovedIndex
    from app.lang import lexer
    from app.models.enums import ObjectChange
    from app.parsers import serializer_guard, zip_reader
    from app.rules.drift_rules import DRIFT_RULES

    for name, old_zip, new_zip, config in waves()[:2]:          # demo, demo_swapped
        rec.tag = f"extra:stage:{name}"
        old_side, new_side = zip_reader.parse_zip(old_zip), zip_reader.parse_zip(new_zip)
        matches = object_matcher.match_objects(old_side, new_side)
        ctx = align.WaveContext(moved_index=MovedIndex.build(new_side),
                                moved_index_old=MovedIndex.build(old_side))
        statements = []
        for obj_type, obj_name, change, fam_old, fam_new in matches:
            rec.tag = f"extra:stage:{name}:{obj_type.value}:{obj_name}"
            if change is ObjectChange.UNCHANGED:
                verdict.object_verdict([])
                continue
            aligned = align.align_object(obj_type, obj_name, change, fam_old, fam_new)
            format_drift = serializer_guard.guard_families(fam_old, fam_new)
            for container in aligned.containers:
                confidences = set()
                for pair in container.pairs:
                    if pair.confidence not in confidences:
                        confidences.add(pair.confidence)
                        align.fail_capable(container, pair)
                    statements.extend(st for st in (pair.old, pair.new) if st is not None)
            findings = []
            for rule in DRIFT_RULES:
                if rule.detector_key and rule.detector_key in DETECTOR_REGISTRY:
                    findings.extend(DETECTOR_REGISTRY[rule.detector_key](aligned, ctx))
            degraded = pipeline._degradation(fam_old, fam_new)
            if degraded is not None:
                findings = pipeline._apply_degradation(findings, degraded)
            if any(note.downgrade for note in format_drift):
                findings = [pipeline._downgrade_fail(f) for f in findings]
            kept, _dropped = policy.apply_policy(findings, config.policy_profile)
            verdict.object_verdict(kept)
        rec.tag = f"extra:stage:{name}"
        for statement in statements:
            lexer.has_bigram(statement.tokens, "COMMIT", "WORK")


@dataclasses.dataclass
class XmlTree:
    """One `ET.Element` as the `xml_tree` records hold it (the port's `XmlElement` shape)."""

    tag: str
    attrib: dict[str, str]
    text: str | None
    tail: str | None
    children: list[XmlTree]


def _xml_tree_of(elem: ET.Element) -> XmlTree:
    return XmlTree(elem.tag, dict(elem.attrib), elem.text, elem.tail,
                   [_xml_tree_of(child) for child in elem])


def xml_tree(text: str) -> XmlTree:
    """`ET.fromstring(text)`, exactly as the reference calls it, as nested data."""
    return _xml_tree_of(ET.fromstring(text))


def check_xml_docs() -> None:
    """Fail the run unless the XML documents are many, uniquely named and DOCTYPE-free."""
    for family, minimum in ((xml_cases.XML_DOCS, 150), (xml_cases.FUGR_DOCS, 12)):
        names = [name for name, _ in family]
        if len(names) < minimum or len(set(names)) != len(names):
            raise SystemExit(f"extra_cases: {len(names)} XML documents ({len(set(names))} names), "
                             f"expected at least {minimum} uniquely named ones")
        for name, doc in family:
            if "DOCTYPE" in doc.upper():
                raise SystemExit(f"extra_cases: XML document {name} has a DOCTYPE")


def record_xml_trees(rec: golden_recorder.Recorder) -> None:
    """`xml_tree` for every document; any exception other than ParseError ends the run."""
    record = rec.wrap("xml_tree", xml_tree)
    for name, doc in xml_cases.XML_DOCS:
        rec.tag = f"extra:xml:{name}"
        try:
            record(doc)
        except ET.ParseError:
            pass


def record_fugr(rec: golden_recorder.Recorder) -> None:
    from app.parsers import fugr_xml

    for name, doc in xml_cases.FUGR_DOCS:
        rec.tag = f"extra:fugr:{name}"
        try:
            fugr_xml.parse_fugr_functions(doc)
        except ET.ParseError:
            pass


def write_manifest(out_dir: Path) -> None:
    import app
    from app.rules.drift_rules import CATALOG_VERSION

    manifest_path = out_dir / "MANIFEST.json"
    passed = json.loads(manifest_path.read_text(encoding="ascii"))["reference_tests_passed"]
    reference_root = Path(app.__file__).resolve().parents[1]
    commit = subprocess.run(["git", "-C", str(reference_root), "rev-parse", "HEAD"],
                            check=True, capture_output=True, text=True).stdout.strip()
    counts = {path.stem: len(jsonable.read_lines(path))
              for path in sorted((out_dir / "calls").glob("*.jsonl"))}
    manifest = {"reference_commit": commit, "catalog_version": CATALOG_VERSION,
                "reference_tests_passed": passed, "calls": counts}
    with manifest_path.open("w", encoding="ascii", newline="\n") as fh:
        fh.write(json.dumps(manifest, indent=2, ensure_ascii=True) + "\n")


def main() -> None:
    check_hazard_sources()
    check_xml_docs()
    out_dir = Path(os.environ["GOLDEN_OUT"])
    if not (out_dir / "MANIFEST.json").exists():
        raise SystemExit("extra_cases: run the reference's tests under the recorder first")
    rec = golden_recorder.install(out_dir)
    record_texts(rec)
    record_archives(rec)
    record_waves(rec)
    record_stages(rec)
    record_xml_trees(rec)
    record_fugr(rec)
    record_zip_format(rec)
    rec.tag = None
    write_manifest(out_dir)
    print(f"golden: extra cases wrote {rec.written} records")


if __name__ == "__main__":
    main()
