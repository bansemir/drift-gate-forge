"""Extra golden cases: hazard inputs, whole waves, the demo wave stage by stage, XML trees.

Run by `run.sh` with the reference's interpreter after the reference's own tests have run
under the recorder plugin. It installs the same wrappers (`golden_recorder.install`), so its
records land in the same files, de-duplicated against the test-run records, and are tagged
`extra:text:<n>`, `extra:archive:<name>`, `extra:wave:<name>`, `extra:stage:<name>[:...]`,
`extra:xml:<name>`, `extra:fugr:<name>`, `extra:align:<name>` and `extra:db:<name>`. At the end
it completes `MANIFEST.json`.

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
and `pair.confidence`, so the remaining pairs add bytes, not cases. The same cap applies to
the `extra:align` cases.

`align_cases` (recorded last of all, so that adding it only appended records) are small
old/new archive pairs aimed at the tie-breaks of `app/engines/align.py` and
`app/engines/object_matcher.py`: the 0.6 rename threshold and its two quick-ratio pre-checks,
the order of the rename candidates, duplicate container keys, the file order, the order of
the objects, the interleaving of new-only entries, and the three statement stages. Their
archives are written by `_raw_zip` with stored members. Each case names the outcome
(container matches and pair confidences) the reference must produce, and the run fails if
it produces another.

`db_cases` (recorded after `align_cases`, so that adding it only appended records) are small
old/new archive pairs aimed at the branches and the detail texts of
`app/engines/detectors/db_rules.py`, written by `_raw_zip` with stored members. For each case
the run builds the wave context and aligns every object that is not unchanged exactly as
`run_audit` does, and records only the two DB detector calls (`detector__db_order_by`,
`detector__db_where_conjunct`). `db_forged_cases` add five aligned objects built by hand for what
no pair of archives can produce (a UNIQUE pair across two different db_keys, or across a
non-database and a database statement), as the reference's own tests forge one. `DB_OUTCOMES`
names the findings the reference must produce for each, and the run fails if it produces others.
"""
from __future__ import annotations

import codecs
import dataclasses
import io
import json
import os
import re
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


def _stored(*file_sets: dict[str, bytes] | list[tuple[str, bytes]]) -> bytes:
    """`.abapgit.xml` and the files under `src/`, stored, in exactly this order; a name outside
    ASCII is written as UTF-8 with flag bit 11."""
    from tests.fixture_builder import DOT_ABAPGIT

    members: list[dict[str, Any]] = [{"name": b".abapgit.xml", "data": DOT_ABAPGIT}]
    for files in file_sets:
        for name, data in (files.items() if isinstance(files, dict) else files):
            member: dict[str, Any] = {"name": f"src/{name}".encode(), "data": data}
            if not name.isascii():
                member["flags"] = 0x800
            members.append(member)
    return _raw_zip(members)


def _forms(*forms: tuple[str, list[str]]) -> str:
    """FORMs with the given names and statement lines, one after the other."""
    lines: list[str] = []
    for name, body in forms:
        lines += [f"FORM {name}."] + [f"  {s}" for s in body] + ["ENDFORM."]
    return "\n".join(lines)


def _report(name: str, *forms: tuple[str, list[str]], top: tuple[str, ...] = ()) -> dict[str, bytes]:
    from tests.fixture_builder import prog_files

    return prog_files(name, "\n".join([*top, f"REPORT {name}.", _forms(*forms)]))


#: Characters whose UTF-16 order is the reverse of their code-point order (U+FFE0 < U+1F600).
_BMP_HIGH, _ASTRAL = chr(0xFFE0), chr(0x1F600)


def align_cases() -> list[tuple[str, bytes, bytes]]:
    """(name, old archive, new archive) for the tie-breaks of the alignment, see `ALIGN_OUTCOMES`."""
    from tests.fixture_builder import BOM, clas_files, fugr_files, prog_files

    s4 = ["lv_1 = 1.", "lv_2 = 2.", "lv_3 = 3.", "lv_4 = 4."]
    sel = "SELECT matnr FROM mara INTO ls WHERE matnr = lv."
    clas_main = ("CLASS zcl_al_files IMPLEMENTATION.\n  METHOD read.\n    lv = {}.\n  ENDMETHOD.\n"
                 "ENDCLASS.")
    clas_loc = ("CLASS lcl_h IMPLEMENTATION.\n  METHOD read.\n    lv = 99.\n  ENDMETHOD.\n"
                "  METHOD save.\n    lv = {}.\n  ENDMETHOD.\nENDCLASS.")

    def clas_reversed(main: str, loc: str) -> list[tuple[str, bytes]]:
        # locals_imp and testclasses stored before the main source: the dict order of the
        # family is not its name order
        files = clas_files("zcl_al_files", main, locals_imp=loc,
                           testclasses="CLASS ltc IMPLEMENTATION.\n  METHOD read.\n  ENDMETHOD.\nENDCLASS.")
        return sorted(files.items(), reverse=True)

    def fugr(top_form: str, a: str, b: str) -> list[tuple[str, bytes]]:
        fms = {f"Z{_BMP_HIGH}": f"FUNCTION z{_BMP_HIGH}.\n  lv = {a}.\nENDFUNCTION.",
               f"Z{_ASTRAL}": f"FUNCTION z{_ASTRAL}.\n  lv = {b}.\nENDFUNCTION."}
        files = fugr_files("zal_fg", {fm: {"import": [], "exceptions": []} for fm in fms}, fms)
        files["zal_fg.fugr.lzal_fgf01.abap"] = f"FORM log_it.\n  {top_form}\nENDFORM.\n".encode()
        return sorted(files.items(), reverse=True)

    def bom(files: dict[str, bytes], name: str) -> dict[str, bytes]:
        return {k: (BOM + v if k == name else v) for k, v in files.items()}

    parts = {"locals_def": "CLASS lcl_d DEFINITION.\n  PUBLIC SECTION.\n    DATA mv_{0} TYPE i.\nENDCLASS.",
             "macros": "DEFINE m_x.\n  lv = {0}.\nEND-OF-DEFINITION.",
             "locals_imp": "CLASS lcl_d IMPLEMENTATION.\n  METHOD run.\n    lv = {0}.\n  ENDMETHOD.\nENDCLASS.",
             "testclasses": "CLASS ltc IMPLEMENTATION.\n  METHOD t1.\n    lv = {0}.\n  ENDMETHOD.\nENDCLASS."}

    def class_parts(n: int) -> dict[str, bytes]:
        files = clas_files("zcl_al_parts", "CLASS zcl_al_parts IMPLEMENTATION.\n  METHOD run.\n    lv = 1.\n"
                           "  ENDMETHOD.\nENDCLASS.")
        for role, src in parts.items():
            files[f"zcl_al_parts.clas.{role}.abap"] = (src.format(n) + "\n").encode()
        return files

    return [
        # ratio exactly 0.6 = real_quick_ratio = quick_ratio (bodies of 21 and 49 characters, all 21
        # old characters matched): renamed
        ("rename_at_threshold",
         _stored(_report("zal_thr", ("a", ["lv = 1."]))),
         _stored(_report("zal_thr", ("a" + "q" * 19, ["lv = 1.", "WRITE lv."])))),
        # one character more: real_quick_ratio 0.5915 stops the scan, removed + added
        ("rename_past_threshold",
         _stored(_report("zal_thr2", ("a", ["lv = 1."]))),
         _stored(_report("zal_thr2", ("a" + "q" * 20, ["lv = 1.", "WRITE lv."])))),
        # both quick ratios 0.6269 pass, ratio() 0.5970 fails: removed + added
        ("rename_below_by_ratio",
         _stored(_report("zal_thr3", ("a", ["lv = 1."]))),
         _stored(_report("zal_thr3", ("a" + "q" * 16, ["vl = 1.", "WRITE lv."])))),
        # A~C 0.7333 (C first in the file), A~B 0.8991: the higher ratio wins, C stays added
        ("rename_best_ratio_wins",
         _stored(_report("zal_best", ("a", s4))),
         _stored(_report("zal_best", ("c", s4[:2] + ["WRITE x."]), ("b", [*s4, "lv_5 = 5."])))),
        # four equal ratios: the positions decide, P->R and Q->S
        ("rename_position_tiebreak",
         _stored(_report("zal_tie", ("p", ["lv = 1.", "lv = 2."]), ("q", ["lv = 1.", "lv = 2."]))),
         _stored(_report("zal_tie", ("r", ["lv = 1.", "lv = 2."]), ("s", ["lv = 1.", "lv = 2."])))),
        # an identical body under another kind is never a rename
        ("rename_kind_guard",
         _stored(_report("zal_kind", ("a", ["lv = 1.", "lv = 2."]))),
         _stored(prog_files("zal_kind", "REPORT zal_kind.\nMODULE b OUTPUT.\n  lv = 1.\n  lv = 2.\nENDMODULE."))),
        # three FORM dup in OLD, two in NEW: each takes the next counterpart in source order,
        # whatever the bodies; the third is left over and renamed to OTHER by similarity
        ("duplicate_container_key",
         _stored(_report("zal_dup", ("dup", ["lv = 1."]), ("dup", ["lv = 2.", "WRITE lv."]),
                         ("dup", ["CLEAR ls."]))),
         _stored(_report("zal_dup", ("dup", ["lv = 2.", "WRITE lv."]), ("dup", ["lv = 1."]),
                         ("other", ["CLEAR ls."])))),
        # FORM x and MODULE x in the same file: the kind is part of the key
        ("same_name_other_kind",
         _stored(_report("zal_kind2", ("x", ["lv = 1."]))),
         _stored(prog_files("zal_kind2", "REPORT zal_kind2.\nMODULE x OUTPUT.\n  lv = 1.\nENDMODULE."))),
        # METHOD read in the main source and in locals_imp, stored in reverse name order
        ("same_name_files_out_of_order",
         _stored(clas_reversed(clas_main.format(1), clas_loc.format(1))),
         _stored(clas_reversed(clas_main.format(2), clas_loc.format(2)))),
        # function-module includes named Z+U+FFE0 and Z+U+1F600 (code-point order differs from
        # UTF-16 order), stored in reverse name order, plus an include with a FORM
        ("fugr_file_order",
         _stored(fugr("lv = 1.", "1", "1")),
         _stored(fugr("lv = 2.", "2", "3"))),
        # object order: by (type, name) in code points
        ("object_order",
         _stored(prog_files(f"z{_ASTRAL}", f"REPORT z{_ASTRAL}.\nWRITE 1."),
                 prog_files(f"z{_BMP_HIGH}", f"REPORT z{_BMP_HIGH}.\nWRITE 1."),
                 prog_files("zaa", "REPORT zaa.\nWRITE 1."),
                 clas_files("zcl_al_b", "CLASS zcl_al_b IMPLEMENTATION.\nENDCLASS.")),
         _stored(prog_files("zaa", "REPORT zaa.\nWRITE 2."),
                 prog_files(f"z{_BMP_HIGH}", f"REPORT z{_BMP_HIGH}.\nWRITE 2."),
                 prog_files(f"z{_ASTRAL}", f"REPORT z{_ASTRAL}.\nWRITE 2."),
                 clas_files("zcl_al_b", "CLASS zcl_al_b IMPLEMENTATION.\nENDCLASS."))),
        # unchanged; a BOM only (raw bytes differ, text equal); one more file; deleted; new
        ("object_changes",
         _stored(clas_files("zcl_al_same", "CLASS zcl_al_same IMPLEMENTATION.\nENDCLASS."),
                 prog_files("zal_bom", "REPORT zal_bom.\nWRITE 1."),
                 clas_files("zcl_al_more", "CLASS zcl_al_more IMPLEMENTATION.\nENDCLASS."),
                 prog_files("zal_gone", "REPORT zal_gone.")),
         _stored(clas_files("zcl_al_same", "CLASS zcl_al_same IMPLEMENTATION.\nENDCLASS."),
                 bom(prog_files("zal_bom", "REPORT zal_bom.\nWRITE 1."), "zal_bom.prog.abap"),
                 clas_files("zcl_al_more", "CLASS zcl_al_more IMPLEMENTATION.\nENDCLASS.",
                            testclasses="CLASS ltc IMPLEMENTATION.\nENDCLASS."),
                 prog_files("zal_fresh", "REPORT zal_fresh."))),
        # containers and statements reordered, with a new one behind them: the anchor of a
        # new-only entry is the running maximum of the partners before it
        ("interleave_crossing",
         _stored(_report("zal_cross", ("a", ["lv = 1."]), ("b", ["lv = 2."]),
                         ("c", ["lv_1 = 1.", "lv_2 = 2.", "lv_3 = 3."]))),
         _stored(_report("zal_cross", ("c", ["lv_3 = 3.", "lv_1 = 1.", "lv_2 = 2.", "lv_4 = 4."]),
                         ("a", ["lv = 1."]), ("b", ["lv = 2."]), ("d", ["CLEAR ls."])))),
        # new-only entries ahead of every partner (anchor -1): a statement before REPORT and an
        # include whose name sorts first
        ("interleave_new_first",
         _stored(fugr_files("zal_nf", {"Z_AL_NF": {"import": [], "exceptions": []}},
                            {"Z_AL_NF": "FUNCTION z_al_nf.\n  lv = 1.\nENDFUNCTION."}),
                 _report("zal_nf2", ("a", ["lv = 1."]))),
         _stored({**fugr_files("zal_nf", {"Z_AL_NF": {"import": [], "exceptions": []}},
                               {"Z_AL_NF": "FUNCTION z_al_nf.\n  lv = 1.\nENDFUNCTION."}),
                  "zal_nf.fugr.lzal_nff01.abap": b"FORM first.\n  lv = 0.\nENDFORM.\n"},
                 _report("zal_nf2", ("a", ["lv = 1."]), top=("DATA gv TYPE i.",)))),
        # repeated statements: stage (a) pairs them greedily in source order
        ("statement_repeats",
         _stored(_report("zal_rep", ("a", ["lv = 1.", "lv = 1.", "lv = 2.", "lv = 1.", "lv = 2."]))),
         _stored(_report("zal_rep", ("a", ["lv = 2.", "lv = 1.", "lv = 1.", "lv = 1.", "lv = 1.", "lv = 3."])))),
        # DB groups in first-appearance order: K1 2:2 ambiguous, K2 2:1 ambiguous with an
        # ambiguous old surplus, K4 1:2 with an ambiguous new surplus, K3 1:1 unique (one WHERE
        # conjunct changed), and a FROM change
        ("db_groups",
         _stored(_report("zal_db", ("a", [
             "SELECT a FROM t1 INTO ls WHERE a = lv1.", "UPDATE zt2 SET s = 'C' WHERE id = '1'.",
             "SELECT a FROM t1 INTO ls WHERE a = lv2.", "UPDATE zt2 SET s = 'D' WHERE id = '1'.",
             "DELETE FROM zt4 WHERE id = lv.",
             "SELECT * FROM t3 INTO TABLE lt WHERE a = lv AND b = lv2.",
             "SELECT vbeln FROM vbak INTO TABLE lt_o ORDER BY vbeln."]))),
         _stored(_report("zal_db", ("a", [
             "SELECT a FROM t1 INTO ls WHERE a = lv3.", "SELECT a FROM t1 INTO ls WHERE a = lv4.",
             "UPDATE zt2 SET s = 'E' WHERE id = '1'.",
             "DELETE FROM zt4 WHERE id = lv1.", "DELETE FROM zt4 WHERE id = lv2.",
             "SELECT * FROM t3 INTO TABLE lt WHERE a = lv AND b = lv9.",
             "SELECT vbeln FROM vbap INTO TABLE lt_o."])))),
        # the other two parts of the DB key: a changed INTO target is another key (unmatched on
        # both sides); the tables are a set, so a join written the other way round is the same
        # key (unique)
        ("db_key_parts",
         _stored(_report("zal_dbk", ("a", [
             "SELECT a FROM t5 INTO ls WHERE a = lv.",
             "SELECT x FROM ta INNER JOIN tb ON ta~k = tb~k INTO TABLE lt WHERE ta~x = lv."]))),
         _stored(_report("zal_dbk", ("a", [
             "SELECT a FROM t5 INTO ls2 WHERE a = lv.",
             "SELECT x FROM tb INNER JOIN ta ON ta~k = tb~k INTO TABLE lt WHERE ta~x = lv2."])))),
        # stage (a) took old "lv = 1" (2nd) and new "lv = 2" (3rd) elsewhere, so inside the
        # matcher's equal block one old and one new statement are left at different offsets:
        # they stay unmatched instead of being compacted into a unique pair
        ("equal_block_no_compaction",
         _stored(_report("zal_eq", ("a", ["lv = 1.", "lv = 1.", "lv = 2."]))),
         _stored(_report("zal_eq", ("a", ["lv = 2.", "lv = 1.", "lv = 2."])))),
        # stage (c) around anchors: 1:1 unique, 2:1 ambiguous + unmatched, 2:3 ambiguous +
        # unmatched, a strict-mode rewrite that normalizes equal, and a non-DB MODIFY
        ("positional_blocks",
         _stored(_report("zal_pos", ("a", [
             "lv = 0.", "lv_x = 1.", "WRITE 'b'.", "lv_y = 1.", "lv_y = 2.", "WRITE 'c'.", "lv_z = 1.",
             "lv_z = 2.", "WRITE 'd'.", sel, "MODIFY SCREEN."]))),
         _stored(_report("zal_pos", ("a", [
             "lv = 0.", "lv_x = 9.", "WRITE 'b'.", "lv_y = 9.", "WRITE 'c'.", "lv_z = 9.", "lv_z = 8.",
             "lv_z = 7.", "WRITE 'd'.", "SELECT matnr FROM mara INTO @ls WHERE matnr = @lv.",
             "MODIFY SCREEN ##NEEDED."])))),
        # opaque blocks between plain statements: every one normalizes to "EXEC SQL ...", so a
        # changed block pairs exact with the old one; the surplus block stays unmatched, and the
        # rewrite next to it (lv = 5 -> WRITE 'x') stays a unique 1:1 pair
        ("opaque_between",
         _stored(_report("zal_opq", ("a", [
             "lv = 1.", "EXEC SQL.\n    SELECT 1 FROM t1\n  ENDEXEC.", "lv = 2.",
             "EXEC SQL.\n    UPDATE t1 SET a = 1\n  ENDEXEC.", "lv = 5.", "lv = 3."]))),
         _stored(_report("zal_opq", ("a", [
             "lv = 1.", "EXEC SQL.\n    SELECT 1 FROM t1\n  ENDEXEC.", "lv = 9.",
             "EXEC SQL.\n    UPDATE t1 SET a = 2\n  ENDEXEC.", "EXEC SQL.\n    DELETE FROM t1\n  ENDEXEC.",
             "WRITE 'x'.", "lv = 3."])))),
        # a statement moved to another FORM and one moved to another object
        ("statement_moved",
         _stored(_report("zal_mov", ("a", ["lv = 1.", "AUTHORITY-CHECK OBJECT 'Z_SEC' ID 'ACTVT' FIELD '02'."]),
                         ("b", ["lv = 2.", "COMMIT WORK."])),
                 _report("zal_mov2", ("c", ["lv = 3."]))),
         _stored(_report("zal_mov", ("a", ["lv = 1."]),
                         ("b", ["AUTHORITY-CHECK OBJECT 'Z_SEC' ID 'ACTVT' FIELD '02'.", "lv = 2."])),
                 _report("zal_mov2", ("c", ["lv = 3.", "COMMIT WORK."])))),
        # every lexable class part: locals_def, macros, locals_imp, testclasses
        ("all_class_parts",
         _stored(class_parts(1)),
         _stored(class_parts(2))),
    ]


#: For each `align_cases` name, per matched object in `match_objects` order:
#: "TYPE NAME change: KIND NAME match pairs; ..." where pairs holds one letter per pair --
#: E exact, U unique, A ambiguous, - unmatched -- followed by `<` (old side only) or `>`
#: (new side only) when the pair is single-sided. Characters outside ASCII are written as
#: backslash escapes. Printed by the reference.
ALIGN_OUTCOMES: dict[str, list[str]] = {
    'rename_at_threshold': [
        'PROG ZAL_THR changed: TOPLEVEL  matched E; FORM AQQQQQQQQQQQQQQQQQQQ renamed UE->E',
    ],
    'rename_past_threshold': [
        'PROG ZAL_THR2 changed: TOPLEVEL  matched E; FORM AQQQQQQQQQQQQQQQQQQQQ added ->->->->; FORM A removed -<-<-<',
    ],
    'rename_below_by_ratio': [
        'PROG ZAL_THR3 changed: TOPLEVEL  matched E; FORM AQQQQQQQQQQQQQQQQ added ->->->->; FORM A removed -<-<-<',
    ],
    'rename_best_ratio_wins': [
        'PROG ZAL_BEST changed: TOPLEVEL  matched E; FORM C added ->->->->->; FORM B renamed UEEEE->E',
    ],
    'rename_position_tiebreak': [
        'PROG ZAL_TIE changed: TOPLEVEL  matched E; FORM R renamed UEEE; FORM S renamed UEEE',
    ],
    'rename_kind_guard': [
        'PROG ZAL_KIND changed: TOPLEVEL  matched E; MODULE B added ->->->->; FORM A removed -<-<-<-<',
    ],
    'duplicate_container_key': [
        'PROG ZAL_DUP changed: TOPLEVEL  matched E; FORM DUP matched EA->E; FORM DUP matched EA-<E; FORM OTHER renamed UEE',
    ],
    'same_name_other_kind': [
        'PROG ZAL_KIND2 changed: TOPLEVEL  matched E; MODULE X added ->->->; FORM X removed -<-<-<',
    ],
    'same_name_files_out_of_order': [
        'CLAS ZCL_AL_FILES changed: TOPLEVEL  matched EE; METHOD READ matched EUE; TOPLEVEL  matched EE; METHOD READ matched EEE; METHOD SAVE matched EUE; TOPLEVEL  matched EE; METHOD READ matched EE',
    ],
    'fugr_file_order': [
        'FUGR ZAL_FG changed: FORM LOG_IT matched EUE; TOPLEVEL  matched E; TOPLEVEL  matched EE; FUNCTION Z\\uffe0 matched EUE; FUNCTION Z\\U0001f600 matched EUE',
    ],
    'object_order': [
        'CLAS ZCL_AL_B unchanged: TOPLEVEL  matched EE',
        'PROG ZAA changed: TOPLEVEL  matched EU',
        'PROG Z\\uffe0 changed: TOPLEVEL  matched EU',
        'PROG Z\\U0001f600 changed: TOPLEVEL  matched EU',
    ],
    'object_changes': [
        'CLAS ZCL_AL_MORE changed: TOPLEVEL  matched EE; TOPLEVEL  added ->->',
        'CLAS ZCL_AL_SAME unchanged: TOPLEVEL  matched EE',
        'PROG ZAL_BOM changed: TOPLEVEL  matched EE',
        'PROG ZAL_FRESH new: TOPLEVEL  added ->',
        'PROG ZAL_GONE deleted: TOPLEVEL  removed -<',
    ],
    'interleave_crossing': [
        'PROG ZAL_CROSS changed: TOPLEVEL  matched E; FORM A matched EEE; FORM B matched EEE; FORM C matched EEEE->E; FORM D added ->->->',
    ],
    'interleave_new_first': [
        'FUGR ZAL_NF changed: FORM FIRST added ->->->; TOPLEVEL  matched E; TOPLEVEL  matched EE; FUNCTION Z_AL_NF matched EEE',
        'PROG ZAL_NF2 changed: TOPLEVEL  matched ->E; FORM A matched EEE',
    ],
    'statement_repeats': [
        'PROG ZAL_REP changed: TOPLEVEL  matched E; FORM A matched EEEEEA->E',
    ],
    'db_groups': [
        'PROG ZAL_DB changed: TOPLEVEL  matched E; FORM A matched EAAAA<AA>U->-<E',
    ],
    'db_key_parts': [
        'PROG ZAL_DBK changed: TOPLEVEL  matched E; FORM A matched E->-<UE',
    ],
    'equal_block_no_compaction': [
        'PROG ZAL_EQ changed: TOPLEVEL  matched E; FORM A matched EE-<E->E',
    ],
    'positional_blocks': [
        'PROG ZAL_POS changed: TOPLEVEL  matched E; FORM A matched EEUEA-<EAA->EEEE',
    ],
    'opaque_between': [
        'PROG ZAL_OPQ changed: TOPLEVEL  matched E; FORM A matched EEEUE->UEE',
    ],
    'statement_moved': [
        'PROG ZAL_MOV changed: TOPLEVEL  matched E; FORM A matched EE-<E; FORM B matched E->E-<E',
        'PROG ZAL_MOV2 changed: TOPLEVEL  matched E; FORM C matched EE->E',
    ],
    'all_class_parts': [
        'CLAS ZCL_AL_PARTS changed: TOPLEVEL  matched EE; METHOD RUN matched EEE; TOPLEVEL  matched EEUE; TOPLEVEL  matched EE; METHOD RUN matched EUE; TOPLEVEL  matched EUE; TOPLEVEL  matched EE; METHOD T1 matched EUE',
    ],
}


def align_outcome(old_zip: bytes, new_zip: bytes) -> list[str]:
    """The `ALIGN_OUTCOMES` lines the reference produces for one case."""
    from app.engines import align, object_matcher
    from app.parsers import zip_reader

    letters = {"exact": "E", "unique": "U", "ambiguous": "A", "unmatched": "-"}
    lines = []
    old_side, new_side = zip_reader.parse_zip(old_zip), zip_reader.parse_zip(new_zip)
    for obj_type, obj_name, change, fam_old, fam_new in object_matcher.match_objects(old_side, new_side):
        aligned = align.align_object(obj_type, obj_name, change, fam_old, fam_new)
        parts = []
        for c in aligned.containers:
            pairs = "".join(letters[p.confidence.value]
                            + ("" if p.old is not None and p.new is not None else "<" if p.new is None else ">")
                            for p in c.pairs)
            parts.append(f"{c.kind} {c.name} {c.match.value} {pairs}")
        line = f"{obj_type.value} {obj_name} {change.value}: " + "; ".join(parts)
        lines.append(line.encode("ascii", "backslashreplace").decode("ascii"))
    return lines


def record_align(rec: golden_recorder.Recorder) -> None:
    """match_objects, both moved-code indexes, align_object and (capped) fail_capable on
    `align_cases`; an outcome other than the one `ALIGN_OUTCOMES` names ends the run."""
    from app.engines import align, object_matcher
    from app.engines.moved_index import MovedIndex
    from app.parsers import zip_reader

    cases = align_cases()
    if sorted(name for name, _, _ in cases) != sorted(ALIGN_OUTCOMES):
        raise SystemExit("extra_cases: align_cases and ALIGN_OUTCOMES name different cases")
    for name, old_zip, new_zip in cases:
        rec.tag = f"extra:align:{name}"
        old_side, new_side = zip_reader.parse_zip(old_zip), zip_reader.parse_zip(new_zip)
        MovedIndex.build(new_side)
        MovedIndex.build(old_side)
        for obj_type, obj_name, change, fam_old, fam_new in object_matcher.match_objects(old_side, new_side):
            aligned = align.align_object(obj_type, obj_name, change, fam_old, fam_new)
            for container in aligned.containers:
                confidences = set()
                for pair in container.pairs:
                    if pair.confidence not in confidences:
                        confidences.add(pair.confidence)
                        align.fail_capable(container, pair)
        rec.tag = None
        outcome = align_outcome(old_zip, new_zip)
        if outcome != ALIGN_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: align case {name} gave {outcome}, expected {ALIGN_OUTCOMES[name]}")


def _db_select(target: str, where: str) -> str:
    return f"SELECT * FROM vbak INTO TABLE {target} WHERE {where}."


def db_cases() -> list[tuple[str, bytes, bytes]]:
    """(name, old archive, new archive) for the branches and texts of `db_rules.py`, see `DB_OUTCOMES`."""
    from tests.fixture_builder import clas_files

    s = _db_select
    # whitespace to Python's str.split() (TAB, U+001F, U+00A0) and a character that is not (U+FEFF)
    tab, unit_sep, zwnbsp, nbsp = chr(0x09), chr(0x1F), chr(0xFEFF), chr(0xA0)
    join = "SELECT a~vbeln FROM vbak AS a INNER JOIN vbap AS b ON a~vbeln = b~vbeln"

    def methods(*ms: tuple[str, list[str]]) -> str:
        parts = [f"  METHOD {n}.\n" + "".join(f"    {line}\n" for line in body) + "  ENDMETHOD.\n" for n, body in ms]
        return "CLASS zcl_db_nfc IMPLEMENTATION.\n" + "".join(parts) + "ENDCLASS."

    literals = (("t", tab), ("u", unit_sep), ("f", zwnbsp), ("n", nbsp))
    declarations = (
        ("a", ["STATICS lt_a TYPE SORTED TABLE OF vbak WITH NON-UNIQUE KEY vbeln."]),
        ("b", ["CLASS-DATA lt_b TYPE HASHED TABLE OF vbak WITH UNIQUE KEY vbeln."]),
        ("c", ["CONSTANTS lt_c TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln VALUE IS INITIAL."]),
        ("d", ["TYPES lt_d TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln."]),
        ("e", ["TYPES standard TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.",
               "DATA lt_e TYPE STANDARD TABLE OF vbak."]),
        ("f", ["DATA ty_f TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.", "DATA lt_f TYPE ty_f."]),
        ("g", ["DATA lt_g TYPE HASHED TABLE OF vbak WITH UNIQUE KEY vbeln.",
               "DATA lt_g TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln."]),
        ("h", ["TYPES ty_h TYPE HASHED TABLE OF vbak WITH UNIQUE KEY vbeln.", "DATA lt_h TYPE ty_h.",
               "DATA lt_h TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln."]),
        ("j", ["DATA lt_j TYPE REF TO data."]),
    )
    sorted_i = "DATA lt_i TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln."
    two_types = ["TYPES ty_s TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.",
                 "TYPES ty_h TYPE HASHED TABLE OF vbak WITH UNIQUE KEY vbeln.", "DATA lt_t TYPE ty_s VALUE TYPE ty_h."]
    # the ON-scan stop words of db_rules.py except WHERE (the WHERE clause is cut off before the scan)
    stop_words = ("INTO", "UP", "ORDER", "GROUP", "HAVING", "FOR", "APPENDING", "CLIENT", "%_HINTS", "JOIN",
                  "INNER", "LEFT", "RIGHT", "OUTER", "CROSS")

    return [
        # FAIL with two conjuncts removed; a duplicated conjunct counts once (set difference), and
        # dropping one of two copies is no removal at all; substitutions with one and three new
        # conjuncts (duplicates on the new side count once); a conjunct added only
        ("where_counts",
         _stored(_report("zdb_cnt",
                         ("a", [s("lt_a", "vkorg = lv AND vbeln = lv2 AND posnr = lv3")]),
                         ("b", [s("lt_b", "vkorg = lv AND vkorg = lv AND vbeln = lv2")]),
                         ("c", [s("lt_c", "vkorg = lv AND vkorg = lv AND vbeln = lv2")]),
                         ("d", [s("lt_d", "vkorg = lv AND vbeln = lv2")]),
                         ("e", [s("lt_e", "vbeln = lv2")]),
                         ("f", [s("lt_f", "vkorg = lv AND vbeln = lv2")]))),
         _stored(_report("zdb_cnt",
                         ("a", [s("lt_a", "posnr = lv3")]),
                         ("b", [s("lt_b", "vbeln = lv2")]),
                         ("c", [s("lt_c", "vkorg = lv AND vbeln = lv2")]),
                         ("d", [s("lt_d", "vbeln = lv2 AND posnr = lv3 AND posnr = lv3")]),
                         ("e", [s("lt_e", "vbeln = lv2 AND posnr = lv3")]),
                         ("f", [s("lt_f", "vbeln = lv2 AND a = 1 AND b = 2 AND c = 3")])))),
        # pure removals that may not FAIL: a renamed method (two conjuncts) and two SELECTs sharing
        # one db_key (ambiguous pairs)
        ("where_not_fail_capable",
         _stored(clas_files("zcl_db_nfc", methods(
             ("read", ["lv_a = 1.", "lv_b = 2.", s("lt_o", "vkorg = lv AND vbeln = lv2 AND posnr = lv3"),
                       "WRITE lv_a."]),
             ("amb", [s("lt_m", "vkorg = lv1 AND vbeln = lv2"), s("lt_m", "vkorg = lv3 AND vbeln = lv4")])))),
         _stored(clas_files("zcl_db_nfc", methods(
             ("read_orders", ["lv_a = 1.", "lv_b = 2.", s("lt_o", "posnr = lv3"), "WRITE lv_a."]),
             ("amb", [s("lt_m", "vbeln = lv2"), s("lt_m", "vbeln = lv4")]))))),
        # not the narrow form: a parenthesised conjunct dropped, an OR on the old side only, a
        # parenthesised rewrite with two new conjuncts, an unbalanced "(" and ")"; and a genuine loss
        # next to a parenthesised value list, which still FAILs
        ("narrow_form_shapes",
         _stored(_report("zdb_form",
                         ("a", [s("lt_a", "( auart = 'PM01' ) AND werks = lv")]),
                         ("b", [s("lt_b", "auart = 'A' OR auart = 'B' AND werks = lv")]),
                         ("c", [s("lt_c", "( a = 1 ) AND b = 2")]),
                         ("d", [s("lt_d", "b = 2 AND ( a = 1")]),
                         ("e", [s("lt_e", "a = 1 ) AND b = 2")]),
                         ("f", [s("lt_f", "matnr IN ( 'A', 'B' ) AND vkorg = lv")]))),
         _stored(_report("zdb_form",
                         ("a", [s("lt_a", "werks = lv")]),
                         ("b", [s("lt_b", "werks = lv")]),
                         ("c", [s("lt_c", "a = 1 AND b = 2 AND c = 3")]),
                         ("d", [s("lt_d", "b = 2")]),
                         ("e", [s("lt_e", "b = 2")]),
                         ("f", [s("lt_f", "matnr IN ( 'A', 'B' )")])))),
        # USING CLIENT added, USING ALL CLIENTS removed, CLIENT SPECIFIED on both sides (FAIL), and
        # CLIENT SPECIFIED removed together with two conjuncts
        ("client_clauses",
         _stored(_report("zdb_cli",
                         ("a", ["SELECT * FROM t000 INTO TABLE lt_a WHERE mandt = lv_client AND name = lv."]),
                         ("b", ["SELECT * FROM t000 USING ALL CLIENTS INTO TABLE lt_b "
                                "WHERE mandt IN lr_cl AND name = lv."]),
                         ("c", ["SELECT * FROM t000 CLIENT SPECIFIED INTO TABLE lt_c "
                                "WHERE mandt = lv_client AND name = lv."]),
                         ("d", ["SELECT * FROM t000 CLIENT SPECIFIED INTO TABLE lt_d "
                                "WHERE mandt = sy-mandt AND name = lv AND x = 1."]))),
         _stored(_report("zdb_cli",
                         ("a", ["SELECT * FROM t000 USING CLIENT lv_client INTO TABLE lt_a WHERE name = lv."]),
                         ("b", ["SELECT * FROM t000 INTO TABLE lt_b WHERE name = lv."]),
                         ("c", ["SELECT * FROM t000 CLIENT SPECIFIED INTO TABLE lt_c WHERE mandt = lv_client."]),
                         ("d", ["SELECT * FROM t000 INTO TABLE lt_d WHERE x = 1."])))),
        # the JOIN ... ON relocation: moved into the ON and filtered elsewhere as well (the ON wins),
        # one of two removed conjuncts moved, a join that lost the condition (FAIL), the condition
        # moved into a HAVING with no WHERE left (the ON scan stops at GROUP: FAIL), and the
        # condition inside a sub-query's ON behind the WHERE (cut off: FAIL)
        ("join_relocation",
         _stored(_report("zdb_join",
                         ("a", [f"{join} INTO TABLE lt_a WHERE a~vkorg = lv AND b~posnr = lv2."]),
                         ("b", [f"{join} INTO TABLE lt_b WHERE a~vkorg = lv AND b~posnr = lv2 AND a~erdat = lv3."]),
                         ("c", ["SELECT a~vbeln FROM vbak AS a LEFT OUTER JOIN vbap AS b ON a~vbeln = b~vbeln "
                                "INTO TABLE lt_c WHERE a~vkorg = lv AND a~erdat = lv3."]),
                         ("d", [f"{join} INTO TABLE lt_d WHERE a~vkorg = lv GROUP BY a~vbeln."]),
                         ("e", ["SELECT * FROM vbak INTO TABLE lt_e WHERE vkorg = lv AND vbeln IN ( SELECT vbeln "
                                "FROM vbap AS b INNER JOIN vbup AS c ON b~posnr = c~posnr AND vkorg = lv )."]))),
         _stored(_report("zdb_join",
                         ("a", [f"{join} AND b~posnr = lv2 INTO TABLE lt_a WHERE a~vkorg = lv.",
                                "DELETE lt_a WHERE NOT b~posnr = lv2."]),
                         ("b", [f"{join} AND b~posnr = lv2 INTO TABLE lt_b WHERE a~erdat = lv3."]),
                         ("c", ["SELECT a~vbeln FROM vbak AS a LEFT OUTER JOIN vbap AS b ON a~vbeln = b~vbeln "
                                "INTO TABLE lt_c WHERE a~erdat = lv3."]),
                         ("d", [f"{join} INTO TABLE lt_d GROUP BY a~vbeln HAVING a~vkorg = lv."]),
                         ("e", ["SELECT * FROM vbak INTO TABLE lt_e WHERE vbeln IN ( SELECT vbeln "
                                "FROM vbap AS b INNER JOIN vbup AS c ON b~posnr = c~posnr AND vkorg = lv )."])))),
        # filter shapes, one target per FORM: DELETE of another table (FAIL), IF and ELSEIF in a
        # loop over the target, CHECK inside SELECT ... ENDSELECT over the target's entries (not a
        # LOOP: FAIL), CHECK inside an IF on the target (FAIL), CHECK on another condition (FAIL),
        # LOOP over another table WHERE the condition (FAIL), one of two removed conjuncts filtered
        ("filter_shapes",
         _stored(_report("zdb_flt", *[(f, [s(f"lt_{f}", "vkorg = lv AND vbeln = lv2")]) for f in "abcdefh"],
                         ("g", [s("lt_g", "vkorg = lv AND posnr = lv3 AND vbeln = lv2")]))),
         _stored(_report("zdb_flt",
                         ("a", [s("lt_a", "vbeln = lv2"), "DELETE lt_other WHERE NOT vkorg = lv."]),
                         ("b", [s("lt_b", "vbeln = lv2"), "LOOP AT lt_b INTO ls.", "IF ls-vkorg = lv.", "CONTINUE.",
                                "ENDIF.", "ENDLOOP."]),
                         ("c", [s("lt_c", "vbeln = lv2"), "LOOP AT lt_c INTO ls.", "IF ls-x = 1.", "lv_y = 2.",
                                "ELSEIF ls-vkorg = lv.", "lv_y = 3.", "ENDIF.", "ENDLOOP."]),
                         ("d", [s("lt_d", "vbeln = lv2"), "SELECT * FROM vbap INTO ls FOR ALL ENTRIES IN lt_d "
                                "WHERE vbeln = lt_d-vbeln.", "CHECK ls-vkorg = lv.", "ENDSELECT."]),
                         ("e", [s("lt_e", "vbeln = lv2"), "IF lt_e IS NOT INITIAL.", "CHECK vkorg = lv.", "ENDIF."]),
                         ("f", [s("lt_f", "vbeln = lv2"), "LOOP AT lt_f INTO ls.", "CHECK ls-erdat = lv.",
                                "ENDLOOP."]),
                         ("h", [s("lt_h", "vbeln = lv2"), "LOOP AT lt_other INTO ls WHERE vkorg = lv.", "ENDLOOP."]),
                         ("g", [s("lt_g", "vbeln = lv2"), "DELETE lt_g WHERE NOT posnr = lv3."])))),
        # a removed FORM next to the rewritten SELECT, and the compensating filter in an added FORM
        ("added_and_removed_containers",
         _stored(_report("zdb_cont", ("gone", ["WRITE 'gone'.", "CLEAR lv_gone."]),
                         ("a", [s("lt_a", "vkorg = lv AND vbeln = lv2")]))),
         _stored(_report("zdb_cont", ("a", [s("lt_a", "vbeln = lv2")]),
                         ("fresh", ["DELETE lt_a WHERE NOT vkorg = lv."])))),
        # a removed conjunct whose literal holds whitespace (TAB, U+001F, U+00A0) splits apart under
        # str.split() and can never be matched by a filter; U+FEFF is not whitespace to Python
        ("literal_whitespace",
         _stored(_report("zdb_lit", *[(f, [s(f"lt_{f}", f"name = 'A{ch}B' AND vbeln = lv2")])
                                      for f, ch in literals])),
         _stored(_report("zdb_lit", *[(f, [s(f"lt_{f}", "vbeln = lv2"), f"DELETE lt_{f} WHERE NOT name = 'A{ch}B'."])
                                      for f, ch in literals]))),
        # DR-DB-001 declarations: STATICS, CLASS-DATA, CONSTANTS and TYPES naming the target; a
        # TYPES named like a keyword; an alias declared by DATA; the first direct declaration wins; a
        # direct table type beats an earlier alias; REF TO; SORTED together with a SORT
        ("order_by_declarations",
         _stored(_report("zdb_decl", *[(f, [*decl, f"SELECT vbeln FROM vbak INTO TABLE lt_{f} ORDER BY vbeln."])
                                       for f, decl in declarations],
                         ("i", [sorted_i, "SELECT vbeln FROM vbak INTO TABLE lt_i ORDER BY vbeln."]))),
         _stored(_report("zdb_decl", *[(f, [*decl, f"SELECT vbeln FROM vbak INTO TABLE lt_{f}."])
                                       for f, decl in declarations],
                         ("i", [sorted_i, "SELECT vbeln FROM vbak INTO TABLE lt_i.", "SORT lt_i BY vbeln."])))),
        # DR-DB-001 statement shapes: OPEN CURSOR (not a SELECT key: no finding), SELECT SINGLE, an
        # aggregate, ORDER BY only in a sub-query (removed; DR-DB-002 sees the WHERE end at that
        # ORDER), the sub-query's ORDER BY kept, UP TO n ROWS, a CLEAR of the target (no SORT), and
        # an inline declaration sorted afterwards
        ("order_by_shapes",
         _stored(_report("zdb_ord",
                         ("a", ["OPEN CURSOR WITH HOLD @lv_c FOR SELECT * FROM vbak WHERE vkorg = lv ORDER BY vbeln."]),
                         ("b", ["SELECT SINGLE * FROM vbak INTO ls_b WHERE vkorg = lv ORDER BY vbeln."]),
                         ("c", ["SELECT COUNT( * ) FROM vbak INTO lv_c WHERE vkorg = lv GROUP BY vkorg ORDER BY vkorg."]),
                         ("d", ["SELECT * FROM vbak INTO TABLE lt_d WHERE vbeln IN ( SELECT vbeln FROM vbap "
                                "ORDER BY vbeln )."]),
                         ("e", ["SELECT * FROM vbak INTO TABLE lt_e WHERE vbeln IN ( SELECT vbeln FROM vbap "
                                "ORDER BY vbeln ) ORDER BY vbeln."]),
                         ("f", ["SELECT * FROM vbak INTO TABLE lt_f UP TO 10 ROWS WHERE vkorg = lv ORDER BY PRIMARY KEY."]),
                         ("h", ["SELECT * FROM vbak INTO TABLE lt_h ORDER BY vbeln."]),
                         ("i", ["SELECT vbeln FROM vbak WHERE vkorg = @lv ORDER BY vbeln INTO TABLE @DATA(lt_i)."]))),
         _stored(_report("zdb_ord",
                         ("a", ["OPEN CURSOR WITH HOLD @lv_c FOR SELECT * FROM vbak WHERE vkorg = lv."]),
                         ("b", ["SELECT SINGLE * FROM vbak INTO ls_b WHERE vkorg = lv."]),
                         ("c", ["SELECT COUNT( * ) FROM vbak INTO lv_c WHERE vkorg = lv GROUP BY vkorg."]),
                         ("d", ["SELECT * FROM vbak INTO TABLE lt_d WHERE vbeln IN ( SELECT vbeln FROM vbap )."]),
                         ("e", ["SELECT * FROM vbak INTO TABLE lt_e WHERE vbeln IN ( SELECT vbeln FROM vbap "
                                "ORDER BY vbeln )."]),
                         ("f", ["SELECT * FROM vbak INTO TABLE lt_f UP TO 10 ROWS WHERE vkorg = lv."]),
                         ("h", ["SELECT * FROM vbak INTO TABLE lt_h.", "CLEAR lt_h."]),
                         ("i", ["SELECT vbeln FROM vbak WHERE vkorg = @lv INTO TABLE @DATA(lt_i).", "SORT lt_i."])))),
        # near misses of DR-DB-001's narrowing tests: ORDER and BY on the new side without an ORDER BY
        # clause (GROUP BY order), a SORT of another table BY a component named like the target,
        # secondary SORTED/HASHED keys of a STANDARD table, and a declaration with two TYPEs (the
        # first one names the type)
        ("order_by_near_misses",
         _stored(_report("zdb_near",
                         ("a", ["SELECT order, COUNT( * ) FROM zorders INTO TABLE lt_n GROUP BY order ORDER BY order."]),
                         ("b", ["SELECT vbeln FROM vbak INTO TABLE lt_s ORDER BY vbeln."]),
                         ("c", ["DATA lt_k TYPE STANDARD TABLE OF vbak WITH NON-UNIQUE SORTED KEY by_date "
                                "COMPONENTS erdat.", "SELECT vbeln FROM vbak INTO TABLE lt_k ORDER BY vbeln."]),
                         ("d", ["DATA lt_h TYPE STANDARD TABLE OF vbak WITH UNIQUE HASHED KEY by_id COMPONENTS vbeln.",
                                "SELECT vbeln FROM vbak INTO TABLE lt_h ORDER BY vbeln."]),
                         ("e", [*two_types, "SELECT vbeln FROM vbak INTO TABLE lt_t ORDER BY vbeln."]))),
         _stored(_report("zdb_near",
                         ("a", ["SELECT order, COUNT( * ) FROM zorders INTO TABLE lt_n GROUP BY order."]),
                         ("b", ["SELECT vbeln FROM vbak INTO TABLE lt_s.", "SORT lt_other BY lt_s."]),
                         ("c", ["DATA lt_k TYPE STANDARD TABLE OF vbak WITH NON-UNIQUE SORTED KEY by_date "
                                "COMPONENTS erdat.", "SELECT vbeln FROM vbak INTO TABLE lt_k."]),
                         ("d", ["DATA lt_h TYPE STANDARD TABLE OF vbak WITH UNIQUE HASHED KEY by_id COMPONENTS vbeln.",
                                "SELECT vbeln FROM vbak INTO TABLE lt_h."]),
                         ("e", [*two_types, "SELECT vbeln FROM vbak INTO TABLE lt_t."])))),
        # DR-DB-002: a changed client clause outranks a compensating filter, and a filter on a nested
        # component (`ls-header-vkorg`) matches by the text after the last `-`
        ("where_near_misses",
         _stored(_report("zdb_wnear",
                         ("a", ["SELECT * FROM t000 CLIENT SPECIFIED INTO TABLE lt_q WHERE mandt = lv_client "
                                "AND name = lv."]),
                         ("b", [s("lt_n", "vkorg = lv AND vbeln = lv2")]))),
         _stored(_report("zdb_wnear",
                         ("a", ["SELECT * FROM t000 INTO TABLE lt_q WHERE name = lv.",
                                "DELETE lt_q WHERE NOT mandt = lv_client."]),
                         ("b", [s("lt_n", "vbeln = lv2"), "LOOP AT lt_n INTO ls.", "CHECK ls-header-vkorg = lv.",
                                "ENDLOOP."])))),
        # every clause keyword that ends a JOIN ... ON scan, each followed by the removed condition:
        # the scan stops there, so nothing re-applies it (FAIL)
        ("on_clause_stop_words",
         _stored(_report("zdb_stop", *[(f"k{i}", [f"{join} {k} vkorg = lv INTO TABLE lt_{i} WHERE vkorg = lv AND x = 1."])
                                       for i, k in enumerate(stop_words)])),
         _stored(_report("zdb_stop", *[(f"k{i}", [f"{join} {k} vkorg = lv INTO TABLE lt_{i} WHERE x = 1."])
                                       for i, k in enumerate(stop_words)]))),
    ]


def db_forged_cases() -> list[tuple[str, Any]]:
    """(name, aligned object) for what no alignment of two archives can produce: one MATCHED
    container whose single UNIQUE pair joins two statements the aligner would never pair, as the
    reference's own `test_belt_and_braces_db_key_guard_blocks_fail_on_a_synthetic_pair` does. The
    new side also holds the given further statements."""
    from app.engines.align import AlignedContainer, AlignedObject, StatementPair
    from app.lang.lexer import find_blocks, lex
    from app.models.enums import ContainerMatchKind, MatchConfidence, ObjectChange, ObjType
    from app.models.lexcore import Container

    def forged(old_src: str, new_src: str, *more: str) -> Any:
        old, new = lex(old_src), lex("\n".join([new_src, *more]))
        pair = StatementPair(old=old[0], new=new[0], confidence=MatchConfidence.UNIQUE)
        container = AlignedContainer(
            name="READ", kind="METHOD", match=ContainerMatchKind.MATCHED,
            old=Container(kind="METHOD", name="READ", statements=old, blocks=find_blocks(old)),
            new=Container(kind="METHOD", name="READ", statements=new, blocks=find_blocks(new)),
            file="zcl_db_forged.clas.abap", pairs=[pair])
        return AlignedObject(obj_type=ObjType.CLAS, obj_name="ZCL_DB_FORGED", change=ObjectChange.CHANGED,
                             family_old=None, family_new=None, containers=[container])

    return [
        # the db_key half of the FAIL gate, target and kind: never FAIL across different keys
        ("forged_key_target_differs",
         forged("SELECT vbeln FROM vbak INTO TABLE lt_a ORDER BY vbeln.", "SELECT vbeln FROM vbak INTO TABLE lt_b.")),
        ("forged_key_kind_differs",
         forged("SELECT vbeln FROM vbak INTO TABLE lt_o ORDER BY vbeln.", "DELETE FROM vbak WHERE x = 1 INTO lt_o.")),
        # the compensation scans follow the NEW statement's target: its declaration, its SORT, its filter
        ("forged_new_target_declared",
         forged("SELECT vbeln FROM vbak INTO TABLE lt_a ORDER BY vbeln.", "SELECT vbeln FROM vbak INTO TABLE lt_b.",
                "DATA lt_b TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.")),
        ("forged_new_target_compensates",
         forged("SELECT * FROM vbak INTO TABLE lt_a WHERE vkorg = lv AND vbeln = lv2 ORDER BY vbeln.",
                "SELECT * FROM vbak INTO TABLE lt_b WHERE vbeln = lv2.", "SORT lt_b.", "DELETE lt_b WHERE NOT vkorg = lv.")),
        # DR-DB-002 needs Open SQL on BOTH sides
        ("forged_old_side_not_open_sql",
         forged("DELETE lt_o WHERE vkorg = lv AND vbeln = lv2.", "DELETE FROM vbak WHERE vbeln = lv2.")),
    ]


#: Phrases of the detail texts of `db_rules.py` and the tags `db_outcome` names them by.
_DB_PHRASES = (
    ("narrow conjunct form", "form"), ("was rewritten", "subst"), ("client clause changed", "client"),
    ("own JOIN", "join"), ("Another statement", "statement"), ("wider data set", "widening"),
    ("No compensating filter", "uncompensated"), ("not exact/unique", "capped"),
    ("SORTED table", "sorted"), ("sorts the read target explicitly", "sort"), ("no longer guaranteed", "unordered"),
)

#: For each `db_cases` name, per object that is not unchanged, in `match_objects` order (for a
#: `db_forged_cases` name, its one object):
#: "TYPE NAME change: " and its findings, DR-DB-001's before DR-DB-002's, each as rule, severity,
#: confidence, line, the `_DB_PHRASES` tags of its English detail and the counts it names.
#: Printed by the reference.
DB_OUTCOMES: dict[str, list[str]] = {
    'where_counts': [
        'PROG ZDB_CNT changed: DR-DB-002 fail unique L3 widening+uncompensated 2; '
        'DR-DB-002 fail unique L6 widening+uncompensated One; DR-DB-002 review unique L12 subst 1/1; '
        'DR-DB-002 review unique L18 subst 1/3',
    ],
    'where_not_fail_capable': [
        'CLAS ZCL_DB_NFC changed: DR-DB-002 review unique L5 uncompensated+capped 2/none; '
        'DR-DB-002 review ambiguous L9 uncompensated+capped one/none; '
        'DR-DB-002 review ambiguous L10 uncompensated+capped one/none',
    ],
    'narrow_form_shapes': [
        'PROG ZDB_FORM changed: DR-DB-002 review unique L3 form one/none; '
        'DR-DB-002 review unique L6 form one/none; DR-DB-002 review unique L9 form one/2; '
        'DR-DB-002 review unique L12 form one/none; DR-DB-002 review unique L15 form one/none; '
        'DR-DB-002 fail unique L18 widening+uncompensated One',
    ],
    'client_clauses': [
        'PROG ZDB_CLI changed: DR-DB-002 review unique L3 client one/none; '
        'DR-DB-002 review unique L6 client one/none; '
        'DR-DB-002 fail unique L9 widening+uncompensated One; DR-DB-002 review unique L12 client 2/none',
    ],
    'join_relocation': [
        'PROG ZDB_JOIN changed: DR-DB-002 review unique L3 join one/none; '
        'DR-DB-002 review unique L7 join 2/none; DR-DB-002 fail unique L10 widening+uncompensated One; '
        'DR-DB-002 fail unique L13 widening+uncompensated One; '
        'DR-DB-002 fail unique L16 widening+uncompensated One',
    ],
    'filter_shapes': [
        'PROG ZDB_FLT changed: DR-DB-002 fail unique L3 widening+uncompensated One; '
        'DR-DB-002 review unique L7 statement one/none; DR-DB-002 review unique L15 statement one/none; '
        'DR-DB-002 fail unique L25 widening+uncompensated One; '
        'DR-DB-002 fail unique L31 widening+uncompensated One; '
        'DR-DB-002 fail unique L37 widening+uncompensated One; '
        'DR-DB-002 fail unique L43 widening+uncompensated One; '
        'DR-DB-002 review unique L48 statement 2/none',
    ],
    'added_and_removed_containers': [
        'PROG ZDB_CONT changed: DR-DB-002 review unique L3 statement one/none',
    ],
    'literal_whitespace': [
        'PROG ZDB_LIT changed: DR-DB-002 fail unique L3 widening+uncompensated One; '
        'DR-DB-002 fail unique L7 widening+uncompensated One; '
        'DR-DB-002 review unique L11 statement one/none; '
        'DR-DB-002 fail unique L15 widening+uncompensated One',
    ],
    'order_by_declarations': [
        'PROG ZDB_DECL changed: DR-DB-001 info unique L4 sorted; DR-DB-001 info unique L12 sorted; '
        'DR-DB-001 info unique L16 sorted; DR-DB-001 fail unique L21 unordered; '
        'DR-DB-001 fail unique L26 unordered; DR-DB-001 info unique L37 sorted; '
        'DR-DB-001 fail unique L41 unordered; DR-DB-001 info unique L45 sorted',
    ],
    'order_by_shapes': [
        'PROG ZDB_ORD changed: DR-DB-001 fail unique L6 unordered; DR-DB-001 fail unique L9 unordered; '
        'DR-DB-001 fail unique L12 unordered; DR-DB-001 fail unique L18 unordered; '
        'DR-DB-001 fail unique L21 unordered; DR-DB-001 info unique L25 sort; '
        'DR-DB-002 review unique L12 form one/one',
    ],
    'order_by_near_misses': [
        'PROG ZDB_NEAR changed: DR-DB-001 fail unique L3 unordered; DR-DB-001 fail unique L6 unordered; '
        'DR-DB-001 fail unique L11 unordered; DR-DB-001 fail unique L15 unordered; '
        'DR-DB-001 info unique L21 sorted',
    ],
    'where_near_misses': [
        'PROG ZDB_WNEAR changed: DR-DB-002 review unique L3 client one/none; '
        'DR-DB-002 review unique L7 statement one/none',
    ],
    'on_clause_stop_words': [
        'PROG ZDB_STOP changed: DR-DB-002 fail unique L3 widening+uncompensated One; '
        'DR-DB-002 fail unique L6 widening+uncompensated One; '
        'DR-DB-002 fail unique L9 widening+uncompensated One; '
        'DR-DB-002 fail unique L12 widening+uncompensated One; '
        'DR-DB-002 fail unique L15 widening+uncompensated One; '
        'DR-DB-002 fail unique L18 widening+uncompensated One; '
        'DR-DB-002 fail unique L21 widening+uncompensated One; '
        'DR-DB-002 fail unique L24 widening+uncompensated One; '
        'DR-DB-002 fail unique L27 widening+uncompensated One; '
        'DR-DB-002 fail unique L30 widening+uncompensated One; '
        'DR-DB-002 fail unique L33 widening+uncompensated One; '
        'DR-DB-002 fail unique L36 widening+uncompensated One; '
        'DR-DB-002 fail unique L39 widening+uncompensated One; '
        'DR-DB-002 fail unique L42 widening+uncompensated One; '
        'DR-DB-002 fail unique L45 widening+uncompensated One',
    ],
    'forged_key_target_differs': [
        'CLAS ZCL_DB_FORGED changed: DR-DB-001 review unique L1 capped+unordered',
    ],
    'forged_key_kind_differs': [
        'CLAS ZCL_DB_FORGED changed: DR-DB-001 review unique L1 capped+unordered',
    ],
    'forged_new_target_declared': [
        'CLAS ZCL_DB_FORGED changed: DR-DB-001 info unique L1 sorted',
    ],
    'forged_new_target_compensates': [
        'CLAS ZCL_DB_FORGED changed: DR-DB-001 info unique L1 sort; '
        'DR-DB-002 review unique L1 statement one/none',
    ],
    'forged_old_side_not_open_sql': [
        'CLAS ZCL_DB_FORGED changed: ',
    ],
}


def _db_label(finding: Any) -> str:
    detail = finding.detail_en
    tags = "+".join(tag for phrase, tag in _DB_PHRASES if phrase in detail)
    counts = "/".join(re.findall(r"\b(?:\d+|one|One|none)\b", detail))
    return (f"{finding.rule_id} {finding.severity.value} {finding.match_confidence.value} "
            f"L{finding.evidence.line_start} {tags}" + (f" {counts}" if counts else ""))


def record_db(rec: golden_recorder.Recorder) -> None:
    """Both DB detectors on `db_cases`, built and run as `run_audit` does; only the two detector
    calls are recorded. An outcome other than the one `DB_OUTCOMES` names ends the run."""
    from app.engines import align, object_matcher
    from app.engines.detectors import DETECTOR_REGISTRY
    from app.engines.moved_index import MovedIndex
    from app.models.enums import ObjectChange
    from app.parsers import zip_reader

    cases = db_cases()
    forged = db_forged_cases()
    if sorted([name for name, _, _ in cases] + [name for name, _ in forged]) != sorted(DB_OUTCOMES):
        raise SystemExit("extra_cases: db_cases, db_forged_cases and DB_OUTCOMES name different cases")
    for name, old_zip, new_zip in cases:
        rec.tag = None
        old_side, new_side = zip_reader.parse_zip(old_zip), zip_reader.parse_zip(new_zip)
        ctx = align.WaveContext(moved_index=MovedIndex.build(new_side),
                                moved_index_old=MovedIndex.build(old_side))
        outcome = []
        for obj_type, obj_name, change, fam_old, fam_new in object_matcher.match_objects(old_side, new_side):
            if change is ObjectChange.UNCHANGED:
                continue
            aligned = align.align_object(obj_type, obj_name, change, fam_old, fam_new)
            rec.tag = f"extra:db:{name}"
            findings = (DETECTOR_REGISTRY["db_order_by"](aligned, ctx)
                        + DETECTOR_REGISTRY["db_where_conjunct"](aligned, ctx))
            rec.tag = None
            outcome.append(f"{obj_type.value} {obj_name} {change.value}: "
                           + "; ".join(_db_label(f) for f in findings))
        if outcome != DB_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: db case {name} gave {outcome}, expected {DB_OUTCOMES[name]}")
    for name, aligned in forged:
        rec.tag = f"extra:db:{name}"
        ctx = align.WaveContext()
        findings = (DETECTOR_REGISTRY["db_order_by"](aligned, ctx)
                    + DETECTOR_REGISTRY["db_where_conjunct"](aligned, ctx))
        rec.tag = None
        outcome = [f"{aligned.obj_type.value} {aligned.obj_name} {aligned.change.value}: "
                   + "; ".join(_db_label(f) for f in findings)]
        if outcome != DB_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: db case {name} gave {outcome}, expected {DB_OUTCOMES[name]}")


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
    record_align(rec)
    record_db(rec)
    rec.tag = None
    write_manifest(out_dir)
    print(f"golden: extra cases wrote {rec.written} records")


if __name__ == "__main__":
    main()
