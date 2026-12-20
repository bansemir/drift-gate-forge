"""Extra golden cases: hazard inputs, whole waves, the demo wave stage by stage, XML trees.

Run by `run.sh` with the reference's interpreter after the reference's own tests have run
under the recorder plugin. It installs the same wrappers (`golden_recorder.install`), so its
records land in the same files, de-duplicated against the test-run records, and are tagged
`extra:text:<n>`, `extra:archive:<name>`, `extra:wave:<name>`, `extra:stage:<name>[:...]`,
`extra:xml:<name>`, `extra:fugr:<name>`, `extra:align:<name>`, `extra:db:<name>`,
`extra:rules:<name>`, `extra:structure:<name>`, `extra:policy:<name>` and `extra:report:<name>`. At the end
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

`rule_cases` (recorded after `db_cases`, so that adding it only appended records) are small old/new
archive pairs aimed at the branches and the detail texts of `auth_lock_rules.py`, `txn_rules.py` and
`suppression_rules.py`, written by `_raw_zip` with stored members: the two counts and the three
texts of the AUTHORITY-CHECK and lock rules, the look-alike lock calls, a COMMIT WORK counted per
SELECT loop, the three container kinds, the cases of the suppression docstring and the quotation of a
statement around its limit of 120 code points (`_cut_statements`: a character outside the BMP, assorted
blanks, a statement over several lines). For each case the run builds the wave context and aligns
every object that is not unchanged exactly as `run_audit` does, and records only the four detector
calls (`detector__auth_count`, `detector__lock_count`, `detector__txn_commit_in_select`,
`detector__sup_new`). `RULE_OUTCOMES` names the findings the reference must produce for each case (rule,
severity, line, branch, and the length of a cut quotation), and the run fails if it produces others.

`structure_cases` (recorded after `rule_cases`, so that adding them only appended records) are small old/new
archive pairs aimed at the branches and the detail texts of `hygiene_rules.py` and `signature_rules.py`,
written by `_raw_zip` with stored members: every encoding deviation of an `.abap` and an `.xml` file (and the
files that are exempt), the line-count threshold of the test-class include (a half, just below, just above, an
odd count, empty, blank, every line break of `str.splitlines`, a trailing break, undecodable text), the three
container kinds a rename is reported for, every source role and every security category of a deleted object
(a statement text that merely contains a lock name, native SQL, a COMMIT in each spelling, a long and a
multi-line statement), the suppressions of a new object (first sighting, order of the identifiers, files in
name order), metadata that differs or only looks different (whitespace, attribute order, a namespace prefix,
comments, CDATA, a tail, padding with characters that are and are not blanks to Python, a duplicated child, a
missing `asx:values`, malformed or empty documents, two metadata files, a namespace URI at U+FFE0 and outside
the BMP, 300 levels of nesting) and function-module signatures (each direction, each branch and text, optional
versus default, duplicated names, lower-case and prototype-like names, missing names, malformed metadata).
`structure_forged_cases` add aligned objects built by hand for what no pair of archives can produce (a renamed
container with a side missing, a deleted or new object without its family, file keys that differ from the file
names, two metadata or test-class files in an order other than their names, old and new files with different
names). For each case the run builds the wave context and aligns every object that is not unchanged exactly as
`run_audit` does, and records only the six detector calls (`detector__hyg_encoding`, `detector__hyg_family`,
`detector__str_renamed`, `detector__side_deleted`, `detector__met_changed`, `detector__sig_fugr`).
`STRUCTURE_OUTCOMES` names the findings the reference must produce for each case (rule, severity, file, branch,
the facts the texts state), and the run fails if it produces others. The deepest nesting is 300 levels: the
reference's `_canon` raises `RecursionError` from about 498, which would end the run.

`pipeline_cases` (recorded after `structure_cases`, so that adding them only appended records) are small old/new
archive pairs with a WaveConfig, aimed at what only `run_audit` in `app/engines/pipeline.py` sees, written by
`_stored` and `_raw_files` with stored members: the order degradation, format-drift downgrade, policy (a FAIL in
a file the old export could not decode on an object whose serializer version changed); the downgrade and the
notes that do not downgrade (serializer and AFF switches) next to FAIL and REVIEW findings of several detectors in
one object, in catalog order; warnings from both sides and notes from two objects in the footer; findings the
default profile drops under an unknown and an empty profile name, with other wave names, producers, releases and
languages; both degradation reasons on one object, several missing files, a lost test-class include, an INFO
finding in a degraded file and an object whose only findings are INFO; every parity role lost, a renamed
function-module include, include names whose UTF-16 order is the reverse of their code-point order; undecodable
files on either side, on both, and in an unchanged object; removal-class findings (DR-LCK-001, DR-HYG-002) and
REVIEW findings in undelivered files (a method renamed from one file into another, two metadata files of one
object); unknown object types on one side, both sides, listed twice, in a sub-folder;
and waves without objects. Each `run_audit` call is recorded with every inner call the recorder wraps.
`policy_forged_cases` add `apply_policy` on findings with several tags (`extra:policy:<name>`). `PIPELINE_OUTCOMES`
and `POLICY_OUTCOMES` name what the reference must produce for each case (per object: change, verdict, the kind
of not-audited reason and its files, the format-drift notes, every finding as rule, severity, file and the note
appended to it; the dropped findings; the first word of each footer warning), and the run fails if it produces
other results.

`report_cases` (recorded after `pipeline_cases`, so that adding them only appended records) are `WaveAudit`s built from
dicts and validated through the model, as `/export/markdown` does, for what only `render_markdown` sees and no pipeline
run produces: findings of every severity and confidence, every file and line combination of the location line,
excerpts and texts with Markdown, HTML, pipes, backticks, line breaks and trailing blanks of every kind (and of the
look-alike code points `str.rstrip` leaves alone), every producer value and unknown ones, unknown anchors, notes with
and without downgrade, not-audited reasons in one language only, dropped entries, footers with empty fields and
warnings in one language only, hostile names, the full object-type, change and verdict matrix, and an empty wave. They are
rendered in both languages (`extra:report:<name>`); `_r_expect` names facts the reference must render for some of them
and the run fails if it renders others. `extra:report:lang_<value>` calls `render_markdown` with languages other than
`Language.EN`/`Language.DE`, which the reference renders as German.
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


#: The demo's "new" tree with the causes of its six FAIL objects corrected and its REVIEW
#: objects left as they are (the Forge app's second demo step, "corrected code"). A copy of
#: the reference's `fixtures/demo_wave/new`, byte for byte, except for the corrected sources.
DEMO_FIXED_DIR = Path(__file__).resolve().parent / "demo_fixed"


def waves() -> list[tuple[str, bytes, bytes, Any]]:
    from app.api.routes import DEMO_DIR, zip_dir
    from app.models.enums import Language
    from app.models.request import WaveConfig

    demo_old, demo_new = zip_dir(DEMO_DIR / "old"), zip_dir(DEMO_DIR / "new")
    archives = dict(hazard_archives())
    clean = _wave_zip({"clas_a": ("ZCL_ENC_BAD", _class_src("zcl_enc_bad"))})
    samples = Path(__file__).resolve().parents[2] / "docs" / "samples"
    return [
        ("demo", demo_old, demo_new, WaveConfig()),
        ("demo_swapped", demo_new, demo_old, WaveConfig()),
        ("demo_identical", demo_old, demo_old, WaveConfig()),
        ("demo_de", demo_old, demo_new, WaveConfig(language=Language.DE)),
        ("invalid_utf8_new", clean, archives["invalid_utf8"], WaveConfig()),
        ("second", _wave_zip(SECOND_OLD), _wave_zip(SECOND_NEW), WaveConfig()),
        # appended last, so that the records of the waves above keep their order
        ("demo_fixed", demo_old, zip_dir(DEMO_FIXED_DIR), WaveConfig()),
        ("real_code", (samples / "real-code-old.zip").read_bytes(),
         (samples / "real-code-new.zip").read_bytes(), WaveConfig()),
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


def _auth(value: str = "02", obj: str = "Z_OBJ") -> str:
    return f"AUTHORITY-CHECK OBJECT '{obj}' ID 'ACTVT' FIELD '{value}'."


def _lock(name: str = "ENQUEUE_EZ") -> str:
    return f"CALL FUNCTION '{name}' EXPORTING mode_vbak = 'E' vbeln = lv."


def _select_loop(*inner: str, head: str = "SELECT * FROM vbak INTO ls WHERE vbeln = lv.") -> list[str]:
    return [head, *inner, "ENDSELECT."]


def _collapsed(text: str) -> str:
    return " ".join(text.split())


def _sized(head: str, tail: str, total: int, spaces: tuple[int, ...] = (), *, emoji: tuple[int, ...] = (),
           sep: str = " ", seps: tuple[str, ...] = ()) -> str:
    """A statement `head` + payload + `tail` whose collapsed text (`" ".join(raw.split())`) is exactly
    `total` code points long. In the collapsed text the payload holds a space at each index of
    `spaces` and a character outside the BMP at each index of `emoji`; every other payload character
    is a letter. A position outside the payload is ignored. Each space is written as `sep` (or, in turn, one of `seps`) in the raw text."""
    skeleton = _collapsed(head + "x" + tail)
    start = skeleton.index("x")
    size = total - len(skeleton) + 1
    chars = ["q"] * size
    for index in spaces:
        if 0 <= index - start < size:          # a position inside the frame's own tail is left out
            chars[index - start] = " "
    for index in emoji:
        if 0 <= index - start < size:
            chars[index - start] = _ASTRAL
    out, used = [], 0
    for ch in chars:
        if ch == " ":
            out.append(seps[used % len(seps)] if seps else sep)
            used += 1
        else:
            out.append(ch)
    raw = head + "".join(out) + tail
    got = _collapsed(raw)
    if len(got) != total or got[: len(skeleton) - 1 - len(tail)] != skeleton[: len(skeleton) - 1 - len(tail)]:
        raise SystemExit(f"extra_cases: _sized built {len(got)} code points, expected {total}")
    return raw


def _cut_statements(head: str, tail: str) -> list[str]:
    """Statements around the quotation limit of 120 code points and the cut at a word boundary
    (the cut counts only past the middle, index 60), for one rule's statement frame."""
    nbsp, ideographic, em, nel, bom = chr(0xA0), chr(0x3000), chr(0x2003), chr(0x85), chr(0xFEFF)

    def s(total: int, spaces: tuple[int, ...] = (), **kw: Any) -> str:
        return _sized(head, tail, total, spaces, **kw)

    tail_len = len(_collapsed("x" + tail)) - 1       # collapsed length of the frame's tail
    # the last payload index of a statement of 120 code points, and of one of 120 + tail_len; a blank
    # there would run into a tail that starts with one
    last = 119 - tail_len - tail[:1].isspace()
    edge = 119 - tail[:1].isspace()

    return [
        s(119, (90,)),                       # shorter than the limit: no cut
        s(120, (70, last)),                  # exactly the limit: no cut
        s(120 + tail_len, (70, edge)),       # over the limit, a blank at the end of the kept part
        s(121 + tail_len, (70,)),            # over the limit, the only blank is past the middle
        s(121, (70,)),                       # exactly one over the limit
        s(120, (70,), emoji=(50,)),          # at the limit with a character outside the BMP: 121 UTF-16 units
        s(130, (60,), emoji=(10, 40)),       # head kept: 120 code points, not 120 units
        s(130, (60,)),                       # the blank at 60 is not past the middle: head kept
        s(130, (61,)),                       # the blank at 61 is: cut there
        s(130),                              # no blank but the frame's own: head kept
        s(125, (100,), emoji=(119,)),        # a character outside the BMP is the last one kept
        s(125, (100,), emoji=(120,)),        # ... the first one dropped
        s(125, (110,), emoji=(118, 119)),    # two of them at the end
        s(125, (100,), emoji=(80,)),         # one before the cut: the cut index counts code points
        s(125, (62, 100, 119), emoji=(30, 119)),
        s(130, (70, 80, 90, 100, 112), seps=(nbsp, ideographic, em, nel, "\t")),   # other blanks
        s(130, (70, 90, 110), sep="   "),    # runs collapse
        s(130, (70, 95, 112), emoji=(92,)).replace("q", "q" + bom, 1),             # U+FEFF is no blank
        s(100, (70, 90), sep="\n    "),      # a statement over several lines
        s(135, (70, 90, 125), sep="\r\n  "),
    ]


def rule_cases() -> list[tuple[str, bytes, bytes]]:
    """(name, old archive, new archive) for the branches and texts of `auth_lock_rules.py`,
    `txn_rules.py` and `suppression_rules.py`, see `RULE_OUTCOMES`."""
    from tests.fixture_builder import clas_files, prog_files

    st = _stored
    rep = _report
    nbsp = chr(0xA0)
    cases: list[tuple[str, bytes, bytes]] = []

    def add(name: str, old: bytes, new: bytes) -> None:
        cases.append((name, old, new))

    # --- AUTHORITY-CHECK and lock calls: the three texts and the two counts -------------
    # text vanished, count went up (1 -> 2): "has not decreased"; the lock has the same shape
    add("count_modified_more",
        st(rep("zr_mod", ("a", [_auth("02"), _lock("ENQUEUE_EZ")]))),
        st(rep("zr_mod", ("a", [_auth("03"), _auth("01"), _lock("ENQUEUE_EZ2"), _lock("DEQUEUE_EZ")]))))
    # one of 3 + 1 checks stays: a vanished text counted per surplus occurrence (3 findings, one
    # text), the count falls 4 -> 1
    add("count_multiset",
        st(rep("zr_mul", ("a", [_auth("02"), _auth("02"), _auth("03"), _lock("ENQUEUE_EZ")]),
               ("b", [_auth("02"), _lock("ENQUEUE_EZ")]))),
        st(rep("zr_mul", ("a", [_auth("03")]), ("b", ["lv = 1."]))))
    # texts that differ only beyond the BMP / above U+FFE0: code-point order, not UTF-16 order
    add("count_sort_order",
        st(rep("zr_ord", ("a", [_auth(chr(0x1F600)), _auth(chr(0xFFE0)), _auth("A")]))),
        st(rep("zr_ord", ("a", ["lv = 1."]))))
    # the statements that are lock calls and the look-alikes that are not
    add("lock_matching",
        st(rep("zr_lck", ("a", [
            _lock("ENQUEUE_EZ"), _lock("enqueue_low"), _lock("Dequeue_Stra" + chr(0xDF) + "e"), _lock("ENQUEUE_"),
            "CALL FUNCTION `ENQUEUE_BQ` EXPORTING x = 1.", "CALL FUNCTION lv_fm EXPORTING x = 1.",
            "CALL TRANSACTION 'ENQUEUE_TX'.", "WRITE FUNCTION 'ENQUEUE_X'.", "DATA FUNCTION 'DEQUEUE_X'.",
            _lock("ENQUEUEX"), _lock("X_ENQUEUE_Y"), "CALL FUNCTION '' EXPORTING x = 1.",
            "CALL FUNCTION 'DEQUEUE_ALL'.", "CALL FUNCTION.", "CALL METHOD zcl=>enqueue_ez.",
            "EXEC SQL.\n  CALL FUNCTION 'ENQUEUE_NATIVE'\nENDEXEC."]))),
        st(rep("zr_lck", ("a", ["lv = 1."]))))
    # the count is object-wide: a statement moved to another container (also an added one) leaves it
    # unchanged, a removed container and its lock leave a decrease; objects of the wave
    add("count_container_moves",
        st(rep("zr_mov", ("gone", ["CLEAR ls.", "CLEAR lt.", _auth("04"), _lock("ENQUEUE_GONE"), "ROLLBACK WORK.",
                                   "lv_x = lv_y + 1.", "READ TABLE lt INTO ls INDEX 1.", "APPEND ls TO lt_log.",
                                   "IF sy-subrc <> 0.", "RETURN.", "ENDIF."]),
               ("a", [_auth("02"), _lock("ENQUEUE_EZ"), "lv = 1."]), ("b", [_auth("03")]))),
        st(rep("zr_mov", ("new", [_lock("ENQUEUE_EZ"), "WRITE lv."]), ("a", ["lv = 1."]),
               ("b", [_auth("03"), _auth("02")]))))
    # moved to another object of the wave: REVIEW, found in the new wave; a text that is only
    # in a third object's OLD side stays a removal
    add("count_moved_object",
        st(rep("zr_a", ("a", [_auth("02"), _lock("ENQUEUE_EZ"), _auth("05")])),
           rep("zr_b", ("b", ["lv = 1."])),
           rep("zr_c", ("c", [_auth("05"), _lock("ENQUEUE_OLDONLY")]))),
        st(rep("zr_a", ("a", ["lv = 1."])),
           rep("zr_b", ("b", [_auth("02"), _lock("ENQUEUE_EZ")])),
           rep("zr_c", ("c", ["lv = 1."]))))
    # both families are needed: a new and a deleted object give nothing
    # the totals count every occurrence: three of one text on the new side (1 before, 3 after), and a
    # fall from 5 to 2 with the new side holding one text twice
    add("count_duplicates_new",
        st(rep("zr_dupa", ("a", [_auth("02"), _lock("ENQUEUE_EZ")])),
           rep("zr_dupb", ("a", [_auth("02")] * 5 + [_lock("ENQUEUE_EZ")] * 5))),
        st(rep("zr_dupa", ("a", [_auth("03")] * 3 + [_lock("ENQUEUE_EZ2")] * 3)),
           rep("zr_dupb", ("a", [_auth("03"), _auth("03"), _lock("ENQUEUE_EZ2"), _lock("ENQUEUE_EZ2")]))))
    add("count_object_sides",
        st(rep("zr_keep", ("a", [_auth("02")])), rep("zr_del", ("a", [_auth("02"), _lock("ENQUEUE_EZ")]))),
        st(rep("zr_keep", ("a", ["lv = 1."])), rep("zr_fresh", ("a", ["lv = 1."]))))

    # --- quotation: the same frame as every rule's detail text ---------------------------
    auth_head, auth_tail = "AUTHORITY-CHECK OBJECT 'Z' ID 'ACTVT' FIELD '", "'."
    lock_head, lock_tail = "CALL FUNCTION 'ENQUEUE_EZ' EXPORTING v = '", "'."
    add("quote_auth",
        st(rep("zr_qa", ("a", _cut_statements(auth_head, auth_tail)))),
        st(rep("zr_qa", ("a", ["lv = 1."]))))
    add("quote_lock",
        st(rep("zr_ql", ("a", _cut_statements(lock_head, lock_tail)))),
        st(rep("zr_ql", ("a", ["lv = 1."]))))

    # --- COMMIT WORK in SELECT loops -------------------------------------------------------
    commit, wait = "COMMIT WORK.", "COMMIT WORK AND WAIT."
    # a second loop holding the same text counts (new count 2, old count 1: the newest is reported);
    # three in one loop against one (the two newest)
    add("txn_multiset",
        st(rep("zr_t1", ("a", [*_select_loop(commit)]), ("b", [*_select_loop(commit), "lv = 1."]))),
        st(rep("zr_t1", ("a", [*_select_loop(commit), *_select_loop(commit)]),
               ("b", [*_select_loop(commit, commit, "lv = 2.", commit), "lv = 1."]))))
    # nested and overlapping loops count a statement once; the plain text and AND WAIT are two texts
    add("txn_nested_and_kinds",
        st(rep("zr_t2", ("a", [commit]), ("b", [*_select_loop(commit)]), ("c", ["lv = 1."]), ("d", ["lv = 1."]))),
        st(rep("zr_t2", ("a", [*_select_loop(*_select_loop(commit), head="SELECT * FROM vbap INTO ls2 WHERE vbeln = lv.")]),
               ("b", [*_select_loop(wait)]),
               ("c", ["LOOP AT lt INTO ls.", *_select_loop(commit), "ENDLOOP.", "commit work."]),
               ("d", ["IF lv = 1.", *_select_loop("COMMIT   WORK AND WAIT. \"#EC CI_NOORDER"), "ENDIF."]))))
    # what is not a SELECT loop: SINGLE, INTO TABLE, an aggregate, a loop never closed, a LOOP
    # AT, a COMMIT after the loop; PACKAGE SIZE is one
    add("txn_loop_shapes",
        st(rep("zr_t3", ("a", ["lv = 1."]))),
        st(rep("zr_t3", ("a", [
            "SELECT SINGLE * FROM vbak INTO ls WHERE vbeln = lv.", commit,
            "SELECT * FROM vbak INTO TABLE lt WHERE vbeln = lv.", commit,
            "SELECT COUNT( * ) FROM vbak INTO lv_n.", commit,
            "SELECT * FROM vbak INTO ls WHERE vbeln = lv.", commit,
            "LOOP AT lt INTO ls.", commit, "ENDLOOP.",
            *_select_loop("lv = 1."), commit,
            *_select_loop(wait, head="SELECT * FROM vbak INTO TABLE lt PACKAGE SIZE 100 WHERE vbeln = lv.")]))))
    # the loop is already there on the old side without a COMMIT, or the COMMIT sat outside; a
    # container removed with its loop; a new container; a renamed one
    # several texts in one loop are reported in code-point order of the statement text, not in the order
    # of the source or UTF-16 order; U+FFE0 and a character outside the BMP differ there
    add("txn_text_order",
        st(rep("zr_t8", ("a", ["lv = 1."]))),
        st(rep("zr_t8", ("a", [*_select_loop(wait, commit, f"COMMIT CONNECTION '{_ASTRAL}'.",
                                              f"COMMIT CONNECTION '{_BMP_HIGH}'.")]))))
    add("txn_container_kinds",
        st(rep("zr_t4", ("a", [*_select_loop("lv = 1.")]), ("b", [commit, *_select_loop("lv = 2.")]),
               ("gone", [*_select_loop(commit)]),
               ("ren", ["lv_1 = 1.", "lv_2 = 2.", "lv_3 = 3.", *_select_loop(commit), "WRITE lv."]))),
        st(rep("zr_t4", ("a", [*_select_loop(commit)]), ("b", [*_select_loop(commit)]),
               ("fresh", [*_select_loop(commit, commit)]),
               ("renamed", ["lv_1 = 1.", "lv_2 = 2.", "lv_3 = 3.", *_select_loop(commit, commit), "WRITE lv."]))))
    # a new and a deleted object
    add("txn_object_sides",
        st(rep("zr_t5", ("a", ["lv = 1."])), rep("zr_t6", ("a", [*_select_loop(commit)]))),
        st(rep("zr_t5", ("a", [*_select_loop(commit)])), rep("zr_t7", ("a", [*_select_loop(commit)]))))
    # quotation inside the COMMIT statement (a comment line carries the length)
    txn_head, txn_tail = 'COMMIT WORK\n    " ', "\n    AND WAIT."
    add("quote_txn",
        st(rep("zr_qt", ("a", ["lv = 1."]))),
        st(rep("zr_qt", ("a", [*_select_loop(*_cut_statements(txn_head, txn_tail))]))))

    # --- new suppressions ----------------------------------------------------------------
    def sup(stmt: str, pragma: str = "", pseudo: str = "") -> str:
        """`stmt` (without its period) with pragmas before the period and a pseudo comment after it."""
        pragmas = "".join(" ##" + name for name in pragma.split())
        return stmt + pragmas + "." + (' "#EC ' + pseudo if pseudo else "")

    pn = "CI_NOORDER"
    # no counterpart: cataloged id FAIL, unknown id REVIEW; the case of an id, the catalog's "*" and
    # names that are keys of a plain object; several ids on one statement; a chain
    add("sup_new_statement",
        st(rep("zr_s1", ("a", ["lv = 1."]))),
        st(rep("zr_s1", ("a", [
            "lv = 1.", sup("lv_a = 2", pseudo=pn), sup("lv_b = 3", pseudo="ci_stdseq"), sup("lv_c = 4", pseudo="*"),
            sup("lv_d = 5", pragma="NEEDED"), sup("lv_e = 6", pragma="no_text"), sup("lv_f = 7", pseudo="CI_NOWHERE"),
            sup("lv_g = 8", pseudo="CONSTRUCTOR"), sup("lv_h = 9", pragma="__PROTO__"),
            sup("lv_i = 10", pragma="FOO", pseudo="CI_SUBRC NEEDED"),
            "DATA: x1 TYPE i ##NEEDED, x2 TYPE i."]))))
    # the same statement gets a suppression: FAIL for a cataloged id, REVIEW for an unknown one; in a
    # renamed container the cataloged one is capped
    body = ["lv_1 = 1.", "lv_2 = 2.", "lv_3 = 3.", "WRITE lv."]
    add("sup_same_text",
        st(rep("zr_s2", ("a", ["lv_a = 1.", "lv_b = 2.", "lv_c = 3.", "lv_d = 4."]), ("ren", body))),
        st(rep("zr_s2", ("a", [sup("lv_a = 1", pseudo=pn), sup("lv_b = 2", pragma="FOO"),
                               sup("lv_c = 3", pseudo="NEEDED"), "lv_d = 4."]),
               ("renamed", [sup("lv_1 = 1", pseudo=pn), sup("lv_2 = 2", pragma="FOO"), "lv_3 = 3.", "WRITE lv."]))))
    # a rewritten statement: REVIEW whatever the id; the old statement carried the id: nothing; the
    # pair existed (same text, same id): nothing; the id of a neighbour
    add("sup_rewritten_and_silent",
        st(rep("zr_s3", ("a", [sup("lv_a = 1", pseudo=pn), sup("lv_b = 2", pseudo=pn), "lv_c = 3.",
                               sup("lv_d = 4", pragma="NEEDED"), "lv_e = 5."]),
               ("b", [sup("lv_f = 6", pseudo=pn)]))),
        st(rep("zr_s3", ("a", [sup("lv_a = 10", pseudo=pn), sup("lv_b = 2", pseudo=pn), sup("lv_c = 30", pragma="FOO"),
                               sup("lv_d = 40", pragma="FOO NEEDED"), sup("lv_e = 50", pseudo="CI_SUBRC")]),
               ("b", ["lv = 0.", sup("lv_f = 6", pseudo=pn)]))))
    # moved in from another object of the old wave: REVIEW, also when the id is unknown, also when the
    # aligner paired the statement with an unrelated old one; the same text in the object's own old
    # side is no move
    add("sup_moved_object",
        st(rep("zr_s4", ("a", [sup("lv_m = 1", pragma="FOO"), sup("lv_n = 2", pseudo="CI_SUBRC"), "lv_o = 3."])),
           rep("zr_s5", ("b", ["lv = 0.", "lv_q = 7.", "lv_p = 4."]))),
        st(rep("zr_s4", ("a", ["lv = 0."])),
           rep("zr_s5", ("b", ["lv = 0.", sup("lv_m = 1", pragma="FOO"), sup("lv_n = 2", pseudo="CI_SUBRC"),
                               sup("lv_o = 3", pseudo="NEEDED"), sup("lv_p = 4", pseudo="CI_SUBRC")]))))
    # the same suppressed statement in another container of the object: nothing (the pair existed);
    # the same text with another id: new (FAIL)
    add("sup_container_move",
        st(rep("zr_s12", ("a", [sup("lv_m = 1", pseudo=pn), sup("lv_n = 2", pragma="NEEDED"),
                                sup("lv_o = 3", pseudo="CI_SUBRC"), sup("lv_r = 4", pragma="NEEDED", pseudo=pn)]),
               ("b", ["lv = 0."]))),
        st(rep("zr_s12", ("a", ["lv = 1."]),
               ("b", ["lv = 0.", sup("lv_m = 1", pseudo=pn), sup("lv_n = 2", pragma="NEEDED"),
                      sup("lv_o = 3", pseudo=pn), sup("lv_r = 4", pragma="NEEDED", pseudo=pn)]))))
    # the same pair on several new statements: one finding, the least severe outcome wins (silence,
    # then REVIEW, then FAIL), whichever comes first
    add("sup_duplicate_outcomes",
        st(rep("zr_s6", ("a", []), ("b", ["k1 = 0."]), ("c", ["k2 = 0."]), ("d", []),
               ("e", [sup("k3 = 0", pseudo=pn)]), ("f", []), ("g", []), ("h", [sup("k4 = 0", pseudo=pn)]),
               ("i", []), ("j", []))),
        st(rep("zr_s6", ("a", [sup("k1 = 1", pseudo=pn)]), ("b", [sup("k1 = 1", pseudo=pn)]),
               ("c", [sup("k2 = 1", pseudo=pn)]), ("d", [sup("k2 = 1", pseudo=pn)]),
               ("e", [sup("k3 = 1", pseudo=pn)]), ("f", [sup("k3 = 1", pseudo=pn)]),
               ("g", [sup("k4 = 1", pseudo=pn)]), ("h", [sup("k4 = 1", pseudo=pn)]),
               ("i", [sup("k5 = 1", pseudo=pn)]), ("j", [sup("k5 = 1", pseudo=pn)]))))
    # the same pair twice with an outcome that is REVIEW each time: the first one stays (an unknown id,
    # authored first and rewritten second, and the other way round); a capped one in a renamed
    # container before a rewritten one
    ren_body = ["lv_1 = 1.", "lv_2 = 2.", "lv_3 = 3.", "WRITE lv."]
    add("sup_duplicate_reviews",
        st(rep("zr_s13", ("ren", [*ren_body[:3], "k8 = 1.", "WRITE lv."]), ("u1", []), ("u2", ["k6 = 0."]), ("v1", ["k7 = 0."]), ("v2", []),
               ("w", ["k8 = 0."]))),
        st(rep("zr_s13", ("renamed", [*ren_body[:3], sup("k8 = 1", pseudo=pn), "WRITE lv."]),
               ("u1", [sup("k6 = 1", pseudo="CI_NOWHERE")]), ("u2", [sup("k6 = 1", pseudo="CI_NOWHERE")]),
               ("v1", [sup("k7 = 1", pseudo="CI_NOWHERE")]), ("v2", [sup("k7 = 1", pseudo="CI_NOWHERE")]),
               ("w", [sup("k8 = 1", pseudo=pn)]))))
    # the findings are ordered by (statement text, id) as tuples: a text that is the start of another
    # sorts first although the next character of the other is a blank; ids of one text that arrive
    # in another order
    add("sup_order",
        st(rep("zr_s7", ("a", ["lv = 0."]))),
        st(rep("zr_s7", ("a", ["lv = 0.", sup("lv = 1 + 2", pseudo=pn), sup("lv = 1", pragma="NEEDED", pseudo="CI_SUBRC"),
                               sup("lv = 1 + 3", pseudo=pn), sup("lv = 1", pseudo=pn),
                               sup(f"lv = '{_ASTRAL}'", pseudo=pn), sup(f"lv = '{_BMP_HIGH}'", pseudo=pn)]))))
    # statements of a chain share its pragmas; a chain reordered keeps its pairs (nothing); a
    # new object and a deleted one
    add("sup_chain_and_objects",
        st(rep("zr_s8", ("a", ["DATA: a1 TYPE i ##NEEDED, b1 TYPE i.", "DATA: c1 TYPE i, d1 TYPE i."])),
           rep("zr_s9", ("a", [sup("lv = 1", pseudo=pn)]))),
        st(rep("zr_s8", ("a", ["DATA: b1 TYPE i, a1 TYPE i ##NEEDED.", "DATA: c1 TYPE i ##NO_TEXT, d1 TYPE i."])),
           rep("zr_s10", ("a", [sup("lv = 1", pseudo=pn)]))))
    # native SQL is skipped, a locals_imp file names itself in the evidence
    loc = ("CLASS lcl_h IMPLEMENTATION.\n  METHOD m.\n    lv = 1.\n    lv_x = 2. \"#EC CI_SUBRC\n"
           "  ENDMETHOD.\nENDCLASS.\n")
    main_old = "CLASS zcl_r_loc IMPLEMENTATION.\n  METHOD m.\n    lv = 1.\n  ENDMETHOD.\nENDCLASS."
    add("sup_files",
        st(clas_files("zcl_r_loc", main_old, locals_imp="CLASS lcl_h IMPLEMENTATION.\n  METHOD m.\n    lv = 1.\n"
                      "    lv_x = 2.\n  ENDMETHOD.\nENDCLASS.\n"),
           prog_files("zr_s11", "REPORT zr_s11.\nEXEC SQL.\n  UPDATE t SET x = 1 \"#EC CI_SUBRC\nENDEXEC.")),
        st(clas_files("zcl_r_loc", main_old.replace("lv = 1.", sup("lv = 1", pragma="NEEDED")), locals_imp=loc),
           prog_files("zr_s11", "REPORT zr_s11.\nEXEC SQL.\n  UPDATE t SET x = 1 \"#EC CI_SUBRC CI_NOWHERE\nENDEXEC.")))
    # quotation inside the suppression texts
    add("quote_sup",
        st(rep("zr_qs", ("a", ["lv = 1."]))),
        st(rep("zr_qs", ("a", _cut_statements("lv_t = '", "'. \"#EC CI_NOORDER")),
                         ("b", _cut_statements("DATA lv_t TYPE string ##NEEDED VALUE '", "'.")))))
    # (recorded last, so that adding them only appended records)
    # native SQL carries a trailing pseudo comment (`ENDEXEC. "#EC ...` is attached to the opaque
    # statement by the lexer): the new side only, both sides, the old side only - no finding, the
    # skip of an opaque statement is what keeps a harmless native-SQL block quiet; the same id on an
    # ordinary statement next to it is still reported
    def native(tail: str = "") -> str:
        return "EXEC SQL.\n  UPDATE t SET x = 1\nENDEXEC." + tail

    cataloged = ' "#EC CI_SUBRC'
    add("sup_opaque_new_only",
        st(rep("zr_s14", ("a", ["lv = 1.", native()]))),
        st(rep("zr_s14", ("a", ["lv = 1.", native(cataloged)]))))
    add("sup_opaque_both_sides",
        st(rep("zr_s15", ("a", ["lv = 1.", native(cataloged)]))),
        st(rep("zr_s15", ("a", ["lv = 2.", native(cataloged)]))))
    add("sup_opaque_old_only",
        st(rep("zr_s16", ("a", ["lv = 1.", native(cataloged)]))),
        st(rep("zr_s16", ("a", ["lv = 1.", native()]))))
    add("sup_opaque_and_ordinary",
        st(rep("zr_s17", ("a", ["lv = 1.", native(), "lv_y = 1."]))),
        st(rep("zr_s17", ("a", ["lv = 1.", native(cataloged), sup("lv_y = 1", pseudo="CI_SUBRC")]))))
    # the ids of one statement are ordered in code points too (U+FFE0 before a character outside the BMP)
    add("sup_id_order",
        st(rep("zr_s18", ("a", ["lv = 0."]))),
        st(rep("zr_s18", ("a", ["lv = 0.", sup("lv = 7", pragma=f"X{_ASTRAL} X{_BMP_HIGH} X{_ASTRAL}A")]))))
    _ = nbsp
    return cases


def _rule_label(finding: Any) -> str:
    """One finding as its rule, severity, line and branch (the branch from the detail text)."""
    detail = finding.detail_en
    rule = finding.rule_id
    if rule == "DR-TXN-001A":
        branch = "renamed" if "(renamed)" in detail else "added" if "new in this wave" in detail else "matched"
    elif rule == "DR-SUP-001":
        if detail.startswith("Suppression"):
            branch = "rewritten" if "possibly pre-existing" in detail else "moved"
        else:
            branch = "no-counterpart" if "no counterpart" in detail else "same-text"
            branch += (" uncataloged" if "not in the suppression catalog" in detail else
                       " similarity" if "paired by similarity only" in detail else " cataloged")
        branch += " " + finding.tags[0]
    else:
        branch = ("modified-equal" if "is unchanged" in detail else "modified-more" if "has not decreased" in detail
                  else "moved" if "found verbatim elsewhere" in detail else "removed")
        counts = re.findall(r"\b(\d+) (?:before|to)\b|\bfrom (\d+) to (\d+)|\b(\d+) after", detail)
        branch += " " + "/".join(g for group in counts for g in group if g)
    quoted = re.search(chr(0x201C) + "(.*?)" + chr(0x201D), detail)
    size = f" q{len(quoted.group(1))}" if quoted and chr(0x2026) in detail else ""
    label = f"{rule} {finding.severity.value} L{finding.evidence.line_start} {branch}{size}"
    return label.encode("ascii", "backslashreplace").decode("ascii")


RULE_OUTCOMES: dict[str, list[str]] = {
    'count_modified_more': [
        'PROG ZR_MOD changed: '
        'DR-AUTH-001 review L3 modified-more 1/2; '
        'DR-LCK-001 review L4 modified-more 1/2',
    ],
    'count_multiset': [
        'PROG ZR_MUL changed: '
        'DR-AUTH-001 fail L3 removed 4/1; '
        'DR-AUTH-001 fail L3 removed 4/1; '
        'DR-AUTH-001 fail L3 removed 4/1; '
        'DR-LCK-001 review L6 removed 2/0; '
        'DR-LCK-001 review L6 removed 2/0',
    ],
    'count_sort_order': [
        'PROG ZR_ORD changed: '
        'DR-AUTH-001 fail L5 removed 3/0; '
        'DR-AUTH-001 fail L4 removed 3/0; '
        'DR-AUTH-001 fail L3 removed 3/0',
    ],
    'lock_matching': [
        'PROG ZR_LCK changed: '
        'DR-LCK-001 review L15 removed 5/0; '
        'DR-LCK-001 review L5 removed 5/0; '
        'DR-LCK-001 review L6 removed 5/0; '
        'DR-LCK-001 review L3 removed 5/0; '
        'DR-LCK-001 review L4 removed 5/0',
    ],
    'count_container_moves': [
        'PROG ZR_MOV changed: '
        'DR-AUTH-001 fail L5 removed 3/2; '
        'DR-LCK-001 review L6 removed 2/1',
    ],
    'count_moved_object': [
        'PROG ZR_A changed: '
        'DR-AUTH-001 review L3 moved 2/0; '
        'DR-AUTH-001 fail L5 removed 2/0; '
        'DR-LCK-001 review L4 moved 1/0',
        'PROG ZR_B changed: ',
        'PROG ZR_C changed: '
        'DR-AUTH-001 fail L3 removed 1/0; '
        'DR-LCK-001 review L4 removed 1/0',
    ],
    'count_duplicates_new': [
        'PROG ZR_DUPA changed: '
        'DR-AUTH-001 review L3 modified-more 1/3; '
        'DR-LCK-001 review L4 modified-more 1/3',
        'PROG ZR_DUPB changed: '
        'DR-AUTH-001 fail L3 removed 5/2; '
        'DR-AUTH-001 fail L3 removed 5/2; '
        'DR-AUTH-001 fail L3 removed 5/2; '
        'DR-AUTH-001 fail L3 removed 5/2; '
        'DR-AUTH-001 fail L3 removed 5/2; '
        'DR-LCK-001 review L8 removed 5/2; '
        'DR-LCK-001 review L8 removed 5/2; '
        'DR-LCK-001 review L8 removed 5/2; '
        'DR-LCK-001 review L8 removed 5/2; '
        'DR-LCK-001 review L8 removed 5/2',
    ],
    'count_object_sides': [
        'PROG ZR_DEL deleted: ',
        'PROG ZR_FRESH new: ',
        'PROG ZR_KEEP changed: '
        'DR-AUTH-001 fail L3 removed 1/0',
    ],
    'quote_auth': [
        'PROG ZR_QA changed: '
        'DR-AUTH-001 fail L9 removed 19/0 q121; '
        'DR-AUTH-001 fail L9 removed 19/0 q121; '
        'DR-AUTH-001 fail L11 removed 19/0 q62; '
        'DR-AUTH-001 fail L17 removed 19/0 q101; '
        'DR-AUTH-001 fail L19 removed 19/0 q111; '
        'DR-AUTH-001 fail L21 removed 19/0 q117; '
        'DR-AUTH-001 fail L4 removed 19/0; '
        'DR-AUTH-001 fail L5 removed 19/0 q120; '
        'DR-AUTH-001 fail L7 removed 19/0 q71; '
        'DR-AUTH-001 fail L6 removed 19/0 q71; '
        'DR-AUTH-001 fail L3 removed 19/0; '
        'DR-AUTH-001 fail L14 removed 19/0 q101; '
        'DR-AUTH-001 fail L13 removed 19/0 q101; '
        'DR-AUTH-001 fail L15 removed 19/0 q111; '
        'DR-AUTH-001 fail L12 removed 19/0 q121; '
        'DR-AUTH-001 fail L16 removed 19/0 q101; '
        'DR-AUTH-001 fail L18 removed 19/0 q113; '
        'DR-AUTH-001 fail L8 removed 19/0; '
        'DR-AUTH-001 fail L20 removed 19/0 q114',
    ],
    'quote_lock': [
        'PROG ZR_QL changed: '
        'DR-LCK-001 review L9 removed 19/0 q121; '
        'DR-LCK-001 review L9 removed 19/0 q121; '
        'DR-LCK-001 review L11 removed 19/0 q62; '
        'DR-LCK-001 review L17 removed 19/0 q101; '
        'DR-LCK-001 review L19 removed 19/0 q111; '
        'DR-LCK-001 review L21 removed 19/0 q115; '
        'DR-LCK-001 review L4 removed 19/0; '
        'DR-LCK-001 review L5 removed 19/0 q120; '
        'DR-LCK-001 review L7 removed 19/0 q71; '
        'DR-LCK-001 review L6 removed 19/0 q71; '
        'DR-LCK-001 review L3 removed 19/0; '
        'DR-LCK-001 review L14 removed 19/0 q101; '
        'DR-LCK-001 review L13 removed 19/0 q101; '
        'DR-LCK-001 review L15 removed 19/0 q111; '
        'DR-LCK-001 review L12 removed 19/0 q121; '
        'DR-LCK-001 review L16 removed 19/0 q101; '
        'DR-LCK-001 review L18 removed 19/0 q113; '
        'DR-LCK-001 review L8 removed 19/0; '
        'DR-LCK-001 review L20 removed 19/0 q114',
    ],
    'txn_multiset': [
        'PROG ZR_T1 changed: '
        'DR-TXN-001A fail L7 matched; '
        'DR-TXN-001A fail L13 matched; '
        'DR-TXN-001A fail L15 matched',
    ],
    'txn_nested_and_kinds': [
        'PROG ZR_T2 changed: '
        'DR-TXN-001A fail L5 matched; '
        'DR-TXN-001A fail L11 matched; '
        'DR-TXN-001A fail L17 matched; '
        'DR-TXN-001A fail L25 matched; '
        'DR-SUP-001 fail L25 no-counterpart cataloged sup:CI_NOORDER',
    ],
    'txn_loop_shapes': [
        'PROG ZR_T3 changed: '
        'DR-TXN-001A fail L19 matched',
    ],
    'txn_text_order': [
        'PROG ZR_T8 changed: '
        'DR-TXN-001A fail L7 matched; '
        'DR-TXN-001A fail L6 matched; '
        'DR-TXN-001A fail L5 matched; '
        'DR-TXN-001A fail L4 matched',
    ],
    'txn_container_kinds': [
        'PROG ZR_T4 changed: '
        'DR-TXN-001A fail L4 matched; '
        'DR-TXN-001A fail L9 matched; '
        'DR-TXN-001A review L15 renamed; '
        'DR-TXN-001A review L24 renamed',
    ],
    'txn_object_sides': [
        'PROG ZR_T5 changed: '
        'DR-TXN-001A fail L4 matched',
        'PROG ZR_T6 deleted: ',
        'PROG ZR_T7 new: ',
    ],
    'quote_txn': [
        'PROG ZR_QT changed: '
        'DR-TXN-001A fail L4 matched; '
        'DR-TXN-001A fail L7 matched; '
        'DR-TXN-001A fail L10 matched q119; '
        'DR-TXN-001A fail L13 matched q71; '
        'DR-TXN-001A fail L16 matched q116; '
        'DR-TXN-001A fail L19 matched; '
        'DR-TXN-001A fail L22 matched q121; '
        'DR-TXN-001A fail L25 matched q121; '
        'DR-TXN-001A fail L28 matched q62; '
        'DR-TXN-001A fail L31 matched q121; '
        'DR-TXN-001A fail L34 matched q120; '
        'DR-TXN-001A fail L37 matched q120; '
        'DR-TXN-001A fail L40 matched q120; '
        'DR-TXN-001A fail L43 matched q120; '
        'DR-TXN-001A fail L46 matched q120; '
        'DR-TXN-001A fail L49 matched q113; '
        'DR-TXN-001A fail L52 matched q111; '
        'DR-TXN-001A fail L55 matched q114; '
        'DR-TXN-001A fail L58 matched; '
        'DR-TXN-001A fail L62 matched q91',
    ],
    'sup_new_statement': [
        'PROG ZR_S1 changed: '
        'DR-SUP-001 fail L13 no-counterpart cataloged sup:NEEDED; '
        'DR-SUP-001 fail L13 no-counterpart cataloged sup:NEEDED; '
        'DR-SUP-001 fail L4 no-counterpart cataloged sup:CI_NOORDER; '
        'DR-SUP-001 fail L5 no-counterpart cataloged sup:CI_STDSEQ; '
        'DR-SUP-001 fail L6 no-counterpart cataloged sup:*; '
        'DR-SUP-001 fail L7 no-counterpart cataloged sup:NEEDED; '
        'DR-SUP-001 fail L8 no-counterpart cataloged sup:NO_TEXT; '
        'DR-SUP-001 review L9 no-counterpart uncataloged sup:CI_NOWHERE; '
        'DR-SUP-001 review L10 no-counterpart uncataloged sup:CONSTRUCTOR; '
        'DR-SUP-001 review L11 no-counterpart uncataloged sup:__PROTO__; '
        'DR-SUP-001 fail L12 no-counterpart cataloged sup:CI_SUBRC; '
        'DR-SUP-001 review L12 no-counterpart uncataloged sup:FOO',
    ],
    'sup_same_text': [
        'PROG ZR_S2 changed: '
        'DR-SUP-001 review L9 same-text similarity sup:CI_NOORDER; '
        'DR-SUP-001 review L10 same-text uncataloged sup:FOO; '
        'DR-SUP-001 fail L3 same-text cataloged sup:CI_NOORDER; '
        'DR-SUP-001 review L4 same-text uncataloged sup:FOO; '
        'DR-SUP-001 fail L5 same-text cataloged sup:NEEDED',
    ],
    'sup_rewritten_and_silent': [
        'PROG ZR_S3 changed: '
        'DR-SUP-001 review L5 rewritten sup:FOO; '
        'DR-SUP-001 review L6 rewritten sup:FOO; '
        'DR-SUP-001 review L7 rewritten sup:CI_SUBRC',
    ],
    'sup_moved_object': [
        'PROG ZR_S4 changed: ',
        'PROG ZR_S5 changed: '
        'DR-SUP-001 review L4 moved sup:FOO; '
        'DR-SUP-001 review L5 moved sup:CI_SUBRC; '
        'DR-SUP-001 review L6 moved sup:NEEDED; '
        'DR-SUP-001 fail L7 same-text cataloged sup:CI_SUBRC',
    ],
    'sup_container_move': [
        'PROG ZR_S12 changed: '
        'DR-SUP-001 fail L9 no-counterpart cataloged sup:CI_NOORDER',
    ],
    'sup_duplicate_outcomes': [
        'PROG ZR_S6 changed: '
        'DR-SUP-001 review L6 rewritten sup:CI_NOORDER; '
        'DR-SUP-001 review L9 rewritten sup:CI_NOORDER; '
        'DR-SUP-001 fail L27 no-counterpart cataloged sup:CI_NOORDER',
    ],
    'sup_duplicate_reviews': [
        'PROG ZR_S13 changed: '
        'DR-SUP-001 review L10 no-counterpart uncataloged sup:CI_NOWHERE; '
        'DR-SUP-001 review L16 rewritten sup:CI_NOWHERE; '
        'DR-SUP-001 review L6 same-text similarity sup:CI_NOORDER',
    ],
    'sup_order': [
        'PROG ZR_S7 changed: '
        'DR-SUP-001 fail L9 no-counterpart cataloged sup:CI_NOORDER; '
        'DR-SUP-001 fail L8 no-counterpart cataloged sup:CI_NOORDER; '
        'DR-SUP-001 fail L7 no-counterpart cataloged sup:CI_NOORDER; '
        'DR-SUP-001 fail L5 no-counterpart cataloged sup:CI_SUBRC; '
        'DR-SUP-001 fail L5 no-counterpart cataloged sup:NEEDED; '
        'DR-SUP-001 fail L4 no-counterpart cataloged sup:CI_NOORDER; '
        'DR-SUP-001 fail L6 no-counterpart cataloged sup:CI_NOORDER',
    ],
    'sup_chain_and_objects': [
        'PROG ZR_S10 new: ',
        'PROG ZR_S8 changed: '
        'DR-SUP-001 fail L4 same-text cataloged sup:NO_TEXT; '
        'DR-SUP-001 fail L4 same-text cataloged sup:NO_TEXT',
        'PROG ZR_S9 deleted: ',
    ],
    'sup_files': [
        'CLAS ZCL_R_LOC changed: '
        'DR-SUP-001 fail L3 same-text cataloged sup:NEEDED; '
        'DR-SUP-001 fail L4 same-text cataloged sup:CI_SUBRC',
        'PROG ZR_S11 changed: ',
    ],
    'quote_sup': [
        'PROG ZR_QS changed: '
        'DR-SUP-001 fail L35 no-counterpart cataloged sup:NEEDED q121; '
        'DR-SUP-001 fail L36 no-counterpart cataloged sup:NEEDED q62; '
        'DR-SUP-001 fail L42 no-counterpart cataloged sup:NEEDED q101; '
        'DR-SUP-001 fail L44 no-counterpart cataloged sup:NEEDED q111; '
        'DR-SUP-001 fail L46 no-counterpart cataloged sup:NEEDED q116; '
        'DR-SUP-001 fail L29 no-counterpart cataloged sup:NEEDED; '
        'DR-SUP-001 fail L30 no-counterpart cataloged sup:NEEDED q120; '
        'DR-SUP-001 fail L32 no-counterpart cataloged sup:NEEDED q71; '
        'DR-SUP-001 fail L31 no-counterpart cataloged sup:NEEDED q71; '
        'DR-SUP-001 fail L28 no-counterpart cataloged sup:NEEDED; '
        'DR-SUP-001 fail L39 no-counterpart cataloged sup:NEEDED q101; '
        'DR-SUP-001 fail L38 no-counterpart cataloged sup:NEEDED q101; '
        'DR-SUP-001 fail L40 no-counterpart cataloged sup:NEEDED q111; '
        'DR-SUP-001 fail L37 no-counterpart cataloged sup:NEEDED q121; '
        'DR-SUP-001 fail L41 no-counterpart cataloged sup:NEEDED q101; '
        'DR-SUP-001 fail L43 no-counterpart cataloged sup:NEEDED q113; '
        'DR-SUP-001 fail L33 no-counterpart cataloged sup:NEEDED; '
        'DR-SUP-001 fail L34 no-counterpart cataloged sup:NEEDED q121; '
        'DR-SUP-001 fail L45 no-counterpart cataloged sup:NEEDED q114; '
        'DR-SUP-001 fail L10 no-counterpart cataloged sup:CI_NOORDER q120; '
        'DR-SUP-001 fail L11 no-counterpart cataloged sup:CI_NOORDER q120; '
        'DR-SUP-001 fail L19 no-counterpart cataloged sup:CI_NOORDER q120; '
        'DR-SUP-001 review L4 rewritten sup:CI_NOORDER; '
        'DR-SUP-001 fail L7 no-counterpart cataloged sup:CI_NOORDER q111; '
        'DR-SUP-001 fail L5 no-counterpart cataloged sup:CI_NOORDER q120; '
        'DR-SUP-001 fail L6 no-counterpart cataloged sup:CI_NOORDER q71; '
        'DR-SUP-001 review L3 rewritten sup:CI_NOORDER; '
        'DR-SUP-001 fail L13 no-counterpart cataloged sup:CI_NOORDER q115; '
        'DR-SUP-001 fail L15 no-counterpart cataloged sup:CI_NOORDER q115; '
        'DR-SUP-001 fail L12 no-counterpart cataloged sup:CI_NOORDER q120; '
        'DR-SUP-001 fail L16 no-counterpart cataloged sup:CI_NOORDER q115; '
        'DR-SUP-001 fail L18 no-counterpart cataloged sup:CI_NOORDER q120; '
        'DR-SUP-001 fail L8 no-counterpart cataloged sup:CI_NOORDER; '
        'DR-SUP-001 fail L17 no-counterpart cataloged sup:CI_NOORDER q115; '
        'DR-SUP-001 fail L9 no-counterpart cataloged sup:CI_NOORDER q120; '
        'DR-SUP-001 fail L20 no-counterpart cataloged sup:CI_NOORDER q116',
    ],
    'sup_opaque_new_only': [
        'PROG ZR_S14 changed: ',
    ],
    'sup_opaque_both_sides': [
        'PROG ZR_S15 changed: ',
    ],
    'sup_opaque_old_only': [
        'PROG ZR_S16 changed: ',
    ],
    'sup_opaque_and_ordinary': [
        'PROG ZR_S17 changed: '
        'DR-SUP-001 fail L7 same-text cataloged sup:CI_SUBRC',
    ],
    'sup_id_order': [
        'PROG ZR_S18 changed: '
        'DR-SUP-001 review L4 no-counterpart uncataloged sup:X\\uffe0; '
        'DR-SUP-001 review L4 no-counterpart uncataloged sup:X\\U0001f600; '
        'DR-SUP-001 review L4 no-counterpart uncataloged sup:X\\U0001f600A',
    ],
}


def record_rules(rec: golden_recorder.Recorder) -> None:
    """The four rule detectors on `rule_cases`, built and run as `run_audit` does; only the four
    detector calls are recorded. An outcome other than the one `RULE_OUTCOMES` names ends the run."""
    from app.engines import align, object_matcher
    from app.engines.detectors import DETECTOR_REGISTRY
    from app.engines.moved_index import MovedIndex
    from app.models.enums import ObjectChange
    from app.parsers import zip_reader

    cases = rule_cases()
    if sorted(name for name, _, _ in cases) != sorted(RULE_OUTCOMES):
        raise SystemExit("extra_cases: rule_cases and RULE_OUTCOMES name different cases")
    keys = ("auth_count", "lock_count", "txn_commit_in_select", "sup_new")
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
            rec.tag = f"extra:rules:{name}"
            findings = [f for key in keys for f in DETECTOR_REGISTRY[key](aligned, ctx)]
            rec.tag = None
            outcome.append(f"{obj_type.value} {obj_name} {change.value}: "
                           + "; ".join(_rule_label(f) for f in findings))
        if outcome != RULE_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: rule case {name} gave {outcome}, expected {RULE_OUTCOMES[name]}")


# --- structure_cases: encoding, test classes, restructuring, deleted/new objects, metadata, signatures -----

_BOM_BYTES = b"\xef\xbb\xbf"


def _meta_doc(inner: str, *, prefix: str = "asx", bom: bool = True, crlf: bool = False, head: str = "",
              serializer: str = "LCL_OBJECT_PROG") -> bytes:
    """An abapGit metadata document with `inner` between `<asx:values>` and `</asx:values>`."""
    body = (f'<?xml version="1.0" encoding="utf-8"?>\n{head}'
            f'<abapGit version="v1.0.0" serializer="{serializer}" serializer_version="v1.0.0">\n'
            f' <{prefix}:abap xmlns:{prefix}="http://www.sap.com/abapxml" version="1.0">\n'
            f'  <{prefix}:values>{inner}</{prefix}:values>\n </{prefix}:abap>\n</abapGit>\n')
    if crlf:
        body = body.replace("\n", "\r\n")
    return (_BOM_BYTES if bom else b"") + body.encode("utf-8")


def _prog_meta(name: str, doc: bytes, source: str = "WRITE 'x'.") -> dict[str, bytes]:
    """A program whose only variable part is its metadata document."""
    return {f"{name}.prog.abap": f"REPORT {name}.\n{source}\n".encode(), f"{name}.prog.xml": doc}


def _fm_row(tag: str, row: Any) -> str:
    """One parameter row: a string is a row spelled out, a tuple is (name, typ, optional, default)."""
    if isinstance(row, str):
        return row
    name, typ, optional, default = row
    parts = [f"<PARAMETER>{name}</PARAMETER>" if name is not None else ""]
    if default is not None:
        parts.append(f"<DEFAULT>{default}</DEFAULT>")
    if optional:
        parts.append(f"<OPTIONAL>{optional if isinstance(optional, str) else 'X'}</OPTIONAL>")
    if typ:
        parts.append(f"<TYP>{typ}</TYP>")
    return f"<{tag}>{''.join(parts)}</{tag}>"


def _fm_item(fm: str | None, imp: Any = (), cha: Any = (), exp: Any = (), tbl: Any = (), exc: Any = ()) -> str:
    """One `<item>` of the FUNCTIONS element: parameter rows per direction and the exception names."""
    blocks = "".join(f"<{tag}>{''.join(_fm_row(row_tag, r) for r in rows)}</{tag}>"
                     for tag, row_tag, rows in (("IMPORT", "RSIMP", imp), ("CHANGING", "RSCHA", cha),
                                                ("EXPORT", "RSEXP", exp), ("TABLES", "RSTBL", tbl)) if rows)
    excs = "".join(f"<RSEXC><EXCEPTION>{e}</EXCEPTION></RSEXC>" for e in exc)
    name = "" if fm is None else f"<FUNCNAME>{fm}</FUNCNAME>"
    return f"<item>{name}<SHORT_TEXT>demo</SHORT_TEXT>{blocks}<EXCEPTION>{excs}</EXCEPTION></item>"


def _fugr(group: str, *items: str, doc: bytes | None = None) -> dict[str, bytes]:
    """A function group: its metadata (the given items in FUNCTIONS, or `doc`), TOP and main include."""
    g = group.lower()
    if doc is None:
        doc = _meta_doc(f"<AREAT>Demo</AREAT><FUNCTIONS>{''.join(items)}</FUNCTIONS>", serializer="LCL_OBJECT_FUGR")
    return {f"{g}.fugr.xml": doc,
            f"{g}.fugr.l{g}top.abap": f"FUNCTION-POOL {group.upper()}.\n".encode(),
            f"{g}.fugr.sapl{g}.abap": f"INCLUDE L{group.upper()}TOP.\n".encode()}


def _lines(*lines: str) -> bytes:
    return ("\n".join(lines) + "\n").encode()


def structure_cases() -> list[tuple[str, bytes, bytes]]:
    """(name, old archive, new archive) for the branches and texts of `hygiene_rules.py` and
    `signature_rules.py`, see `STRUCTURE_OUTCOMES`."""
    from tests.fixture_builder import clas_files, prog_files

    st = _stored
    nbsp, ls_char, feff = chr(0xA0), chr(0x2028), chr(0xFEFF)
    cases: list[tuple[str, bytes, bytes]] = []

    def add(name: str, old: bytes, new: bytes) -> None:
        cases.append((name, old, new))

    # --- DR-HYG-001: encoding deviations, per file, in key order ------------------------------------
    src = "REPORT zr_enc.\nWRITE 'x'.\n"
    base = prog_files("zr_enc", src)
    xml_ok = base["zr_enc.prog.xml"]
    xml_no_bom = xml_ok[3:]
    xml_crlf = _BOM_BYTES + xml_ok[3:].replace(b"\n", b"\r\n")

    def prog_enc(abap: bytes | None = None, xml: bytes | None = None) -> bytes:
        return st({"zr_enc.prog.abap": src.encode() if abap is None else abap,
                   "zr_enc.prog.xml": xml_ok if xml is None else xml})

    clean = prog_enc()
    for case, abap in (
            ("bom", _BOM_BYTES + src.encode()),
            ("crlf", src.replace("\n", "\r\n").encode()),
            ("no_newline", src.rstrip("\n").encode()),
            ("all_three", _BOM_BYTES + src.replace("\n", "\r\n").rstrip("\r\n").encode()),
            ("crlf_no_newline", "REPORT zr_enc.\r\nWRITE 'x'.".encode()),
            ("double_bom", _BOM_BYTES + _BOM_BYTES + src.encode()),
            ("undecodable", b"REPORT zr_enc.\nWRITE '\xff'.\n"),
            ("undecodable_bom", _BOM_BYTES + b"\xff"),
            ("empty", b""),
            ("clean_other_change", b"REPORT zr_enc.\nWRITE 'y'.\n")):
        add(f"enc_abap_{case}", clean, prog_enc(abap))
    add("enc_xml_no_bom", clean, prog_enc(xml=xml_no_bom))
    add("enc_xml_crlf", clean, prog_enc(xml=xml_crlf))
    add("enc_xml_no_bom_crlf", clean, prog_enc(xml=xml_no_bom.replace(b"\n", b"\r\n")))
    add("enc_xml_empty", clean, prog_enc(xml=b""))
    add("enc_xml_bom_only", clean, prog_enc(xml=_BOM_BYTES))
    # the old side's deviations are not reported for a changed object, only the new side's
    add("enc_old_side_ignored", prog_enc(abap=src.replace("\n", "\r\n").encode(), xml=xml_no_bom), clean)
    # a deleted object is read on its old side, a new object on its new side
    add("enc_deleted_object", prog_enc(abap=_BOM_BYTES + src.encode(), xml=xml_crlf), st({}))
    add("enc_new_object", st({}), prog_enc(abap=src.rstrip("\n").encode(), xml=xml_no_bom))
    # other files: the check is by file name, whatever the role; json and translation files are exempt
    odd = {"zr_enc.prog.screen_0100.abap": b"PROCESS BEFORE OUTPUT.\r\n",
           "zr_enc.prog.i18n.de.properties": _BOM_BYTES + b"a=b\r\n",
           "zr_enc.prog.json": _BOM_BYTES + b"{}\r\n"}
    add("enc_other_files", clean, st({"zr_enc.prog.abap": src.encode(), "zr_enc.prog.xml": xml_ok}, odd))
    # the files of one object are reported in code-point order of their names, not in archive order
    clas_old = clas_files("zcl_enc", "CLASS zcl_enc DEFINITION PUBLIC.\nENDCLASS.", "CLASS lcl DEFINITION.\nENDCLASS.",
                          "CLASS ltc DEFINITION FOR TESTING.\nENDCLASS.")
    clas_new = {name: (data.replace(b"\n", b"\r\n") if name.endswith(".abap") else data.replace(b"\n", b"\r\n"))
                for name, data in clas_old.items()}
    add("enc_file_order", st(clas_old), st(dict(reversed(list(clas_new.items())))))
    # ... and in code points, not UTF-16 units, where the two orders differ
    fg_old = {"zg.fugr.xml": _meta_doc("<FUNCTIONS/>", serializer="LCL_OBJECT_FUGR"),
              f"zg.fugr.z_{_BMP_HIGH}.abap": b"FUNCTION z_a.\nENDFUNCTION.\n",
              f"zg.fugr.z_{_ASTRAL}.abap": b"FUNCTION z_b.\nENDFUNCTION.\n"}
    fg_new = {name: data.replace(b"\n", b"\r\n") for name, data in reversed(list(fg_old.items()))}
    add("enc_name_order", st(fg_old), st(fg_new))

    # --- DR-HYG-002: test classes vanished or shrunk -----------------------------------------------------
    def tc_class(name: str, text: str | bytes | None) -> dict[str, bytes]:
        files = clas_files(name, f"CLASS {name} DEFINITION PUBLIC.\nENDCLASS.")
        if text is not None:
            files[f"{name}.clas.testclasses.abap"] = text if isinstance(text, bytes) else text.encode()
        return files

    def n_lines(n: int, sep: str = "\n", trail: bool = True) -> str:
        return sep.join(f"* test line {i}" for i in range(1, n + 1)) + (sep if trail and n else "")

    # the threshold: new < old * 0.5, in lines
    pairs = [("ten_half", 10, 5), ("ten_below", 10, 4), ("ten_above", 10, 6), ("five_below", 5, 2), ("five_above", 5, 3),
             ("three_below", 3, 1), ("three_above", 3, 2), ("one_to_zero", 1, 0), ("two_to_one", 2, 1),
             ("four_to_two", 4, 2), ("four_to_one", 4, 1), ("same", 6, 6), ("grown", 3, 9),
             ("h100_49", 100, 49), ("h100_50", 100, 50), ("h99_49", 99, 49), ("h99_50", 99, 50)]
    add("tc_threshold",
        st(*[tc_class(f"zcl_{n}", n_lines(o)) for n, o, _ in pairs]),
        st(*[tc_class(f"zcl_{n}", n_lines(m)) for n, _, m in pairs]))
    # vanished / appeared / empty / blank lines
    add("tc_vanished_appeared",
        st(tc_class("zcl_gone", n_lines(4)), tc_class("zcl_born", None)),
        st(tc_class("zcl_gone", None), tc_class("zcl_born", n_lines(4))))
    add("tc_to_empty_file", st(tc_class("zcl_e", n_lines(4))), st(tc_class("zcl_e", "")))
    add("tc_to_blank_lines", st(tc_class("zcl_b", n_lines(8))), st(tc_class("zcl_b", "\n\n\n")))
    # the old file must have non-blank text: whitespace in Python's sense (str.strip), not JavaScript's
    blanks = [("spaces", "  \n\t\n"), ("nbsp", nbsp), ("line_sep", ls_char), ("fs_gs", "\x1c\x1d"), ("empty", ""),
              ("feff", _BOM_BYTES + feff.encode()), ("zero_width", chr(0x200B)), ("nel", chr(0x85))]
    add("tc_old_blank",
        st(*[tc_class(f"zcl_{n}", t) for n, t in blanks]),
        st(*[tc_class(f"zcl_{n}", "") for n, _ in blanks]))
    # line counting is str.splitlines: every kind of line break, a trailing break adds no line
    kinds = ["\n", "\r\n", "\r", "\x0b", "\x0c", "\x1c", "\x1d", "\x1e", chr(0x85), ls_char, chr(0x2029)]
    mixed = "".join(f"l{i}{k}" for i, k in enumerate(kinds)) + "last"
    add("tc_line_breaks",
        st(tc_class("zcl_mix", mixed), tc_class("zcl_mix2", mixed), tc_class("zcl_trail", "a\nb\n"),
           tc_class("zcl_trail2", "a\nb\n\n"), tc_class("zcl_crlf", "a\r\nb\r\n"), tc_class("zcl_cr", "a\rb\r")),
        st(tc_class("zcl_mix", n_lines(5)), tc_class("zcl_mix2", n_lines(6)), tc_class("zcl_trail", ""),
           tc_class("zcl_trail2", "x"), tc_class("zcl_crlf", "x"), tc_class("zcl_cr", "")))
    add("tc_undecodable",
        st(tc_class("zcl_new_bad", n_lines(4)), tc_class("zcl_old_bad", b"\xff\xfe junk")),
        st(tc_class("zcl_new_bad", b"\xff\xfe junk"), tc_class("zcl_old_bad", n_lines(4))))
    add("tc_new_and_deleted_object", st(tc_class("zcl_del", n_lines(4))), st(tc_class("zcl_new", n_lines(4))))

    # --- DR-STR-001: containers paired by similarity only -----------------------------------------------
    body = ["lv_a = 1.", "lv_b = lv_a + 2.", "WRITE: / lv_a, lv_b.", "CLEAR lv_a."]
    other = ["SELECT * FROM vbak INTO TABLE lt_o.", "LOOP AT lt_o INTO ls.", "WRITE ls-vbeln.", "ENDLOOP."]

    def cls(name: str, **methods: list[str]) -> str:
        parts = [f"CLASS {name} DEFINITION PUBLIC.\n  PUBLIC SECTION.\n"
                 + "".join(f"    METHODS {m}.\n" for m in methods) + "ENDCLASS.", f"CLASS {name} IMPLEMENTATION."]
        for m, stmts in methods.items():
            parts += [f"  METHOD {m}."] + [f"    {s}" for s in stmts] + ["  ENDMETHOD."]
        return "\n".join(parts + ["ENDCLASS."])

    add("str_form_renamed", st(_report("zr_form", ("calc_total", body))), st(_report("zr_form", ("calc_sum", body))))
    add("str_method_renamed",
        st(clas_files("zcl_str", cls("zcl_str", compute=body))), st(clas_files("zcl_str", cls("zcl_str", evaluate=body))))
    fugr_src_old = "FUNCTION z_str.\n" + "\n".join(f"  {s}" for s in body) + "\nENDFUNCTION.\n"
    fugr_src_new = fugr_src_old.replace("FUNCTION z_str.", "FUNCTION z_str2.")
    add("str_function_renamed",
        st(_fugr("zgs", _fm_item("Z_STR")), {"zgs.fugr.z_str.abap": fugr_src_old.encode()}),
        st(_fugr("zgs", _fm_item("Z_STR")), {"zgs.fugr.z_str.abap": fugr_src_new.encode()}))
    # two renames in two files of one object: reported in container order, each with its own file
    add("str_two_files",
        st(clas_files("zcl_two", cls("zcl_two", first=body), "CLASS lcl_h IMPLEMENTATION.\n  METHOD helper.\n    "
                      + "\n    ".join(other) + "\n  ENDMETHOD.\nENDCLASS.")),
        st(clas_files("zcl_two", cls("zcl_two", premier=body), "CLASS lcl_h IMPLEMENTATION.\n  METHOD assist.\n    "
                      + "\n    ".join(other) + "\n  ENDMETHOD.\nENDCLASS.")))
    add("str_not_similar",
        st(_report("zr_nsim", ("calc_total", body))), st(_report("zr_nsim", ("show_list", other))))
    add("str_matched_only",
        st(_report("zr_same", ("calc_total", body))), st(_report("zr_same", ("calc_total", body + ["WRITE 1."]))))

    # --- DR-OBJ-001: deleted objects and their security inventory -----------------------------------------
    def old_only(name: str, *forms: tuple[str, list[str]], **extra: bytes) -> tuple[bytes, bytes]:
        return st(_report(name, *forms), extra), st({})

    auth = "AUTHORITY-CHECK OBJECT 'Z_OBJ' ID 'ACTVT' FIELD '03'."
    enq = "CALL FUNCTION 'ENQUEUE_EZ' EXPORTING mode_vbak = 'E' vbeln = lv."
    deq = "call function 'dequeue_ez' exporting vbeln = lv."
    del_cases: list[tuple[str, tuple[bytes, bytes]]] = [
        ("del_none", old_only("zd_none", ("calc", body))),
        ("del_auth", old_only("zd_auth", ("calc", ["lv = 1.", auth, "lv = 2."]))),
        ("del_enqueue", old_only("zd_enq", ("calc", [enq]))),
        ("del_dequeue_lower", old_only("zd_deq", ("calc", ["lv = 1.", deq]))),
        ("del_commit", old_only("zd_com", ("calc", ["lv = 1.", "COMMIT WORK AND WAIT."]))),
        ("del_commit_lower", old_only("zd_coml", ("calc", ["commit work."]))),
        ("del_all_three", old_only("zd_all", ("a", ["lv = 1.", "COMMIT WORK."]), ("b", [deq, auth]))),
        ("del_two_categories", old_only("zd_two", ("a", ["COMMIT WORK.", enq]))),
        ("del_text_in_literal", old_only("zd_lit", ("calc", ["WRITE 'Enqueue_ is not a call'."]))),
        ("del_text_in_comment", old_only("zd_cmt", ("calc", ['lv = 1. "dequeue_x was here', "lv = 2."]))),
        ("del_auth_with_lock_text", old_only("zd_au2", ("calc", ["AUTHORITY-CHECK OBJECT 'ENQUEUE_X' ID 'ACTVT' FIELD '03'."]))),
        ("del_commit_with_lock_text", old_only("zd_co2", ("calc", ['COMMIT WORK. "ENQUEUE_X']))),
        ("del_native_sql", old_only("zd_sql", ("calc", ["EXEC SQL.\n    SELECT 1 FROM dual WHERE n = 'ENQUEUE_X'\n  ENDEXEC.",
                                                         "EXEC SQL.\n    COMMIT\n  ENDEXEC."]))),
        ("del_first_match_cited", old_only("zd_first", ("a", ["lv = 1.", "lv = 2.", auth, "COMMIT WORK."]),
                                           ("b", ["AUTHORITY-CHECK OBJECT 'Z_B' ID 'ACTVT' FIELD '01'."]))),
        ("del_long_statement", old_only("zd_long", ("calc", [
            "AUTHORITY-CHECK OBJECT 'Z_OBJ' ID 'ACTVT' FIELD '03' ID 'WERKS' FIELD 'aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd "
            "eeeeeeeeee ffffffffff gggggggggg hhhhhhhhhh iiiiiiiiii jjjjjjjjjj'."]))),
        ("del_multiline_statement", old_only("zd_ml", ("calc", ["CALL FUNCTION 'ENQUEUE_EZ'\n      EXPORTING\n        "
                                                                 "mode_vbak = 'E'\n        vbeln = lv."]))),
        ("del_other_roles", old_only("zd_roles", ("calc", body),
                                     **{"zd_roles.prog.screen_0100.abap": _lines(auth, "COMMIT WORK."),
                                        "zd_roles.prog.i18n.de.properties": b"a=ENQUEUE_X\n"})),
    ]
    for name, (o, n) in del_cases:
        add(name, o, n)
    # source files that are empty or not UTF-8 are skipped, not read as source
    xml_zd = prog_files("zd_bad1", "")["zd_bad1.prog.xml"]
    add("del_empty_and_undecodable",
        st({"zd_bad1.prog.abap": b"\xff\n", "zd_bad1.prog.xml": xml_zd},
           {"zd_bad2.prog.abap": b"", "zd_bad2.prog.xml": xml_zd.replace(b"ZD_BAD1", b"ZD_BAD2")}), st({}))
    # all source roles of a class, in file order: macros, locals, test classes, main
    add("del_class_roles",
        st(clas_files("zcl_del", "CLASS zcl_del DEFINITION PUBLIC.\nENDCLASS.\nCLASS zcl_del IMPLEMENTATION.\n  METHOD run.\n"
                      "    lv = 1.\n  ENDMETHOD.\nENDCLASS.", "CLASS lcl IMPLEMENTATION.\n  METHOD x.\n    COMMIT WORK.\n  ENDMETHOD.\nENDCLASS.",
                      "CLASS ltc IMPLEMENTATION.\n  METHOD t.\n    " + auth + "\n  ENDMETHOD.\nENDCLASS."),
           {"zcl_del.clas.locals_def.abap": _lines(enq), "zcl_del.clas.macros.abap": _lines(deq)}),
        st({}))
    # COMMIT in any spelling is the keyword; the statement text decides nothing for it
    add("del_commit_variants",
        st(_report("zd_cv1", ("calc", ["COMMIT ENTITIES."])), _report("zd_cv2", ("calc", ["COMMIT   WORK."])),
           _report("zd_cv3", ("calc", ["COMMIT\n    WORK AND WAIT."])), _report("zd_cv4", ("calc", ["COMMIT."]))), st({}))
    # metadata files are not source: statement-like text in them is not read
    xml_text = _meta_doc("<DESCRIPT>CALL FUNCTION 'ENQUEUE_X' ##NEEDED</DESCRIPT>")
    add("del_xml_not_scanned",
        st({"zd_xml.prog.abap": b"REPORT zd_xml.\n", "zd_xml.prog.xml": xml_text}), st({}))
    add("newsup_xml_not_scanned",
        st({}), st({"zn_xml.prog.abap": b"REPORT zn_xml.\n", "zn_xml.prog.xml": xml_text.replace(b"ENQUEUE_X", b"X")}))
    # every source role alone: removing one from the scanned roles silences exactly one of these objects
    cl = lambda n, **extra: {**clas_files(n, f"CLASS {n} DEFINITION PUBLIC.\nENDCLASS."), **extra}  # noqa: E731
    add("del_each_role",
        st(cl("zcl_r1", **{"zcl_r1.clas.macros.abap": _lines("COMMIT WORK.")}),
           cl("zcl_r2", **{"zcl_r2.clas.locals_def.abap": _lines(auth)}),
           cl("zcl_r3", **{"zcl_r3.clas.locals_imp.abap": _lines(enq)}),
           cl("zcl_r4", **{"zcl_r4.clas.testclasses.abap": _lines("COMMIT WORK.")}),
           {"zcl_r5.clas.abap": _lines("CLASS zcl_r5 DEFINITION PUBLIC.", "ENDCLASS.", auth),
            "zcl_r5.clas.xml": clas_files("zcl_r5", "")["zcl_r5.clas.xml"]},
           _fugr("zgr6"), {"zgr6.fugr.z_r6.abap": _lines("FUNCTION z_r6.", "  COMMIT WORK.", "ENDFUNCTION.")},
           _fugr("zgr7"), {"zgr7.fugr.lzgr7u01.abap": _lines(auth)}), st({}))
    add("del_function_group",
        st(_fugr("zgd", _fm_item("Z_DEL")), {"zgd.fugr.z_del.abap": _lines("FUNCTION z_del.", "  " + auth, "ENDFUNCTION."),
                                             "zgd.fugr.lzgdu01.abap": _lines("COMMIT WORK.")}), st({}))

    # --- DR-SUP-001 (new object): suppressions introduced by a new object -------------------------------
    def new_only(name: str, *forms: tuple[str, list[str]], **extra: bytes) -> tuple[bytes, bytes]:
        return st({}), st(_report(name, *forms), extra)

    new_cases: list[tuple[str, tuple[bytes, bytes]]] = [
        ("newsup_none", new_only("zn_none", ("calc", body))),
        ("newsup_pragma_and_pseudo", new_only("zn_both", ("calc", ["DATA lv_a TYPE i ##NEEDED.",
                                                                    'SELECT * FROM vbak INTO TABLE lt_o. "#EC CI_NOORDER']))),
        ("newsup_first_seen", new_only("zn_first", ("a", ["lv = 1. \"#EC CI_SUBRC", "lv = 2. \"#EC CI_SUBRC"]),
                                       ("b", ['lv = 3. "#EC CI_SUBRC']))),
        ("newsup_ids_sorted", new_only("zn_sort", ("a", ['lv = 1. "#EC NEEDED CI_SUBRC *', "DATA x TYPE i ##NO_TEXT ##ALPHA."]),
                                       ("b", ["DATA y TYPE i ##alpha.", 'lv = 4. "#EC ci_x', 'lv = 5. "#EC *']))),
        ("newsup_id_code_points", new_only("zn_cp", ("a", [f"DATA lv TYPE i ##X{_ASTRAL} ##X{_BMP_HIGH} ##X{_ASTRAL}A."]))),
        ("newsup_chain", new_only("zn_chain", ("a", ["DATA: a TYPE i ##NEEDED, b TYPE i ##NO_TEXT."]))),
        ("newsup_native_sql", new_only("zn_sql", ("a", ["EXEC SQL.\n    SELECT 1 FROM dual \"#EC CI_X\n  ENDEXEC.",
                                                         "lv = 1."]))),
        ("newsup_in_literal_and_comment", new_only("zn_lit", ("a", ["WRITE '##NEEDED #EC X'.", 'lv = 1. " ##NOT_AN_ID']))),
        ("newsup_other_roles", new_only("zn_roles", ("a", body), **{"zn_roles.prog.screen_0100.abap": _lines("lv = 1. \"#EC X")})),
    ]
    for name, (o, n) in new_cases:
        add(name, o, n)
    ns_files = (clas_files("zcl_ns", "CLASS zcl_ns DEFINITION PUBLIC.\nENDCLASS.\nCLASS zcl_ns IMPLEMENTATION.\n  METHOD m.\n"
                      "    lv = 1. \"#EC CI_SUBRC\n  ENDMETHOD.\nENDCLASS.",
                      "CLASS lcl IMPLEMENTATION.\n  METHOD x.\n    lv = 2. \"#EC CI_SUBRC\n    DATA a TYPE i ##NEEDED.\n  ENDMETHOD.\nENDCLASS.",
                      "CLASS ltc IMPLEMENTATION.\n  METHOD t.\n    DATA b TYPE i ##NEEDED.\n  ENDMETHOD.\nENDCLASS."))
    add("newsup_class_files", st({}), st(dict(reversed(list(ns_files.items())))))

    # --- DR-MET-001: metadata XML, children of asx:values -----------------------------------------------
    def met(name: str, old_inner: str, new_inner: str, **kw: Any) -> tuple[dict[str, bytes], dict[str, bytes]]:
        old_kw = {k[4:]: v for k, v in kw.items() if k.startswith("old_")}
        new_kw = {k[4:]: v for k, v in kw.items() if k.startswith("new_")}
        common = {k: v for k, v in kw.items() if not k.startswith(("old_", "new_"))}
        return (_prog_meta(name, _meta_doc(old_inner, **{**common, **old_kw})),
                _prog_meta(name, _meta_doc(new_inner, **{**common, **new_kw})))

    a_old = "<NAME>Z</NAME><SUBC>1</SUBC>"
    met_equal = [
        ("zm_ws", a_old, "\n   <NAME>  Z\n</NAME>\n   <SUBC> 1 </SUBC>\n  "),
        ("zm_attr_order", '<N a="1" b="2" c="3"/>', '<N c="3" b="2" a="1"/>'),
        ("zm_prefix", a_old, a_old),
        ("zm_comment", a_old, "<NAME>Z<!-- c --></NAME><!-- d --><SUBC>1</SUBC>"),
        ("zm_cdata", a_old, "<NAME><![CDATA[Z]]></NAME><SUBC>1</SUBC>"),
        ("zm_tail", "<P><C/>one</P><Q/>tail", "<P><C/>two</P><Q/>"),
        ("zm_top_order", a_old, "<SUBC>1</SUBC><NAME>Z</NAME>"),
        ("zm_nbsp_padding", "<NAME>Z</NAME>", f"<NAME>{nbsp}Z{nbsp}</NAME>"),
        ("zm_fs_padding", "<NAME>Z</NAME>", "<NAME>\x1cZ\x1d</NAME>"),
        ("zm_dup_last_wins", "<A>2</A>", "<A>1</A><A>2</A>"),
        ("zm_functions_only", "<NAME>Z</NAME><FUNCTIONS><item>a</item></FUNCTIONS>", "<NAME>Z</NAME><FUNCTIONS><item>b</item></FUNCTIONS>"),
        ("zm_empty_values", "", ""),
        ("zm_text_after_child", "<P>a<C/>b</P>", "<P>a<C/>c</P>"),
        ("zm_ns_element", '<p:X xmlns:p="urn:u">1</p:X>', '<q:X xmlns:q="urn:u">1</q:X>'),
    ]
    met_differ = [
        ("zm_text", a_old, "<NAME>Y</NAME><SUBC>1</SUBC>"),
        ("zm_text_feff", "<NAME>Z</NAME>", f"<NAME>{feff}Z</NAME>"),
        ("zm_text_zero_width", "<NAME>Z</NAME>", f"<NAME>{chr(0x200B)}Z</NAME>"),
        ("zm_attr_value", '<N a="1"/>', '<N a="2"/>'),
        ("zm_attr_value_space", '<N a="1"/>', '<N a="1 "/>'),
        ("zm_attr_added", '<N a="1"/>', '<N a="1" b="2"/>'),
        ("zm_attr_removed", '<N a="1" b="2"/>', '<N a="1"/>'),
        ("zm_nested_order", "<P><A/><B/></P>", "<P><B/><A/></P>"),
        ("zm_nested_child_added", "<P><A/></P>", "<P><A/><A/></P>"),
        ("zm_nested_child_removed", "<P><A/><B/></P>", "<P><A/></P>"),
        ("zm_child_added", a_old, a_old + "<EXTRA>1</EXTRA>"),
        ("zm_child_removed", a_old + "<EXTRA>1</EXTRA>", a_old),
        ("zm_mixed_sorted", "<D>1</D><A>1</A><B>1</B><C>1</C><E>1</E>", "<D>2</D><A>1</A><C>1</C><F>1</F><B>1</B>"),
        ("zm_dup_first_lost", "<A>1</A>", "<A>1</A><A>2</A>"),
        ("zm_text_only_before_child", "<P>a<C/></P>", "<P>b<C/></P>"),
        ("zm_text_empty_vs_missing", "<N/>", "<N></N>"),
        ("zm_functions_ns", '<f:FUNCTIONS xmlns:f="urn:f">1</f:FUNCTIONS>', '<f:FUNCTIONS xmlns:f="urn:f">2</f:FUNCTIONS>'),
        ("zm_ns_uri", '<p:X xmlns:p="urn:u">1</p:X>', '<p:X xmlns:p="urn:v">1</p:X>'),
        ("zm_proto_names", "<constructor>1</constructor><__proto__>1</__proto__>", "<constructor>2</constructor><__proto__>1</__proto__>"),
        ("zm_case", "<Name>Z</Name>", "<NAME>Z</NAME>"),
    ]
    old_files, new_files = [], []
    for name, o, n in met_equal + met_differ:
        kw: dict[str, Any] = {"new_prefix": "x"} if name in ("zm_prefix",) else {}
        pair = met(name, o, n, **kw)
        old_files.append(pair[0])
        new_files.append(pair[1])
    # split into three archives so that a case stays readable
    chunk = 12
    all_names = [n for n, _, _ in met_equal + met_differ]
    for i in range(0, len(old_files), chunk):
        add(f"met_set_{i // chunk + 1}", st(*old_files[i:i + chunk]), st(*new_files[i:i + chunk]))
    assert len(all_names) == len(old_files)
    # a metadata file on one side only: nothing to compare
    add("met_one_side_missing",
        st(_prog_meta("zm_os1", _meta_doc(a_old)), {"zm_os2.prog.abap": b"REPORT zm_os2.\n"}),
        st({"zm_os1.prog.abap": b"REPORT zm_os1.\n"}, _prog_meta("zm_os2", _meta_doc(a_old + "<X/>"))))
    # tags written {uri}name sort by code point: U+FFE0 before a character outside the BMP
    uri = lambda ch, t: f'<p:X xmlns:p="urn:{ch}">{t}</p:X>'  # noqa: E731
    add("met_uri_code_points",
        st(_prog_meta("zm_uri", _meta_doc(uri(_ASTRAL, "1") + uri(_BMP_HIGH, "1") + uri("a", "1")))),
        st(_prog_meta("zm_uri", _meta_doc(uri(_ASTRAL, "2") + uri(_BMP_HIGH, "2") + uri("a", "2")))))
    # no asx:values at all, and the first <asx:values> in document order
    no_values = _BOM_BYTES + b'<?xml version="1.0" encoding="utf-8"?>\n<abapGit><NAME>Z</NAME></abapGit>\n'
    nested_values = (_BOM_BYTES + b'<?xml version="1.0" encoding="utf-8"?>\n<abapGit xmlns:asx="http://www.sap.com/abapxml">'
                     b"<X><asx:values><INNER>1</INNER></asx:values></X><asx:abap><asx:values><OUTER>1</OUTER></asx:values>"
                     b"</asx:abap></abapGit>\n")
    nested_values2 = nested_values.replace(b"<INNER>1<", b"<INNER>2<")
    other_values = _meta_doc("<NAME>Z</NAME>")
    add("met_values_missing",
        st(_prog_meta("zm_nv1", no_values), _prog_meta("zm_nv2", no_values), _prog_meta("zm_nv3", other_values),
           _prog_meta("zm_nv4", no_values.replace(b"Z<", b"Y<"))),
        st(_prog_meta("zm_nv1", no_values.replace(b"Z<", b"Q<")), _prog_meta("zm_nv2", other_values),
           _prog_meta("zm_nv3", no_values), _prog_meta("zm_nv4", no_values)))
    add("met_values_first_in_document", st(_prog_meta("zm_fv", nested_values)), st(_prog_meta("zm_fv", nested_values2)))
    # deep nesting: below the depth where the reference's recursive _canon fails (see the build record)
    deep = "<DEEP>" + "<A>" * 300 + "x" + "</A>" * 300 + "</DEEP>"
    deep_other = deep.replace(">x<", ">y<")
    deep_ws = deep.replace(">x<", "> x \n<")
    deep_wide = "<DEEP>" + "<A>" * 300 + "x" + "</A>" * 300 + "</DEEP><SIDE>1</SIDE>"
    add("met_deep",
        st(*[_prog_meta(n, _meta_doc(deep)) for n in ("zm_d1", "zm_d2", "zm_d3", "zm_d4")]),
        st(_prog_meta("zm_d1", _meta_doc(deep + " ")),
           _prog_meta("zm_d2", _meta_doc(deep_other)), _prog_meta("zm_d3", _meta_doc(deep_ws)),
           _prog_meta("zm_d4", _meta_doc(deep_wide))))
    # malformed or empty documents: nothing is reported
    bad = _meta_doc("<NAME>Z</NAME>").replace(b"</asx:values>", b"")
    add("met_malformed",
        st(*[_prog_meta(n, _meta_doc(a_old)) for n in ("zm_b1", "zm_b2", "zm_b3", "zm_b4", "zm_b5")]),
        st(_prog_meta("zm_b1", bad), _prog_meta("zm_b2", _meta_doc(a_old + "<X>1</X>").replace(b"<X>", b"<X><")),
           _prog_meta("zm_b3", b""), _prog_meta("zm_b4", _BOM_BYTES), _prog_meta("zm_b5", _meta_doc("<NAME>Q</NAME>"))))
    add("met_malformed_old",
        st(_prog_meta("zm_bo1", bad), _prog_meta("zm_bo2", b""), _prog_meta("zm_bo3", bad)),
        st(_prog_meta("zm_bo1", _meta_doc(a_old)), _prog_meta("zm_bo2", _meta_doc(a_old)), _prog_meta("zm_bo3", bad + b" ")))
    # the entity references of a document type are not read (and a DOCTYPE is a parse error in the port)
    # two metadata files: the first by file name is read, and its name is the one reported
    add("met_two_files",
        st({"zm_two.prog.abap": b"REPORT zm_two.\n", "zm_two.prog.xml": _meta_doc("<NAME>Z</NAME>"),
            "zm_two.prog.aaa.xml": _meta_doc("<NAME>A</NAME>")}),
        st({"zm_two.prog.abap": b"REPORT zm_two.\n", "zm_two.prog.xml": _meta_doc("<NAME>Q</NAME>"),
            "zm_two.prog.aaa.xml": _meta_doc("<NAME>B</NAME>")}))
    add("met_two_files_first_equal",
        st({"zm_two2.prog.abap": b"REPORT zm_two2.\n", "zm_two2.prog.xml": _meta_doc("<NAME>Z</NAME>"),
            "zm_two2.prog.aaa.xml": _meta_doc("<NAME>A</NAME>")}),
        st({"zm_two2.prog.abap": b"REPORT zm_two2.\n", "zm_two2.prog.xml": _meta_doc("<NAME>Q</NAME>"),
            "zm_two2.prog.aaa.xml": _meta_doc("<NAME>A</NAME>", prefix="y")}))
    # class and interface metadata, new and deleted objects
    add("met_class",
        st(clas_files("zcl_met", "CLASS zcl_met DEFINITION PUBLIC.\nENDCLASS.", description="Old")),
        st(clas_files("zcl_met", "CLASS zcl_met DEFINITION PUBLIC.\nENDCLASS.", description="New")))
    add("met_new_and_deleted", st(_prog_meta("zm_gone", _meta_doc(a_old))), st(_prog_meta("zm_born", _meta_doc(a_old))))

    # --- DR-SIG-001: function module signatures --------------------------------------------------------
    def fg(group: str, *items: str) -> dict[str, bytes]:
        return _fugr(group, *items)

    p = lambda n, t="", o=False, d=None: (n, t, o, d)  # noqa: E731 -- one parameter row
    sig: list[tuple[str, tuple[dict[str, bytes], dict[str, bytes]]]] = [
        ("sig_fm_removed", (fg("zgs1", _fm_item("Z_A"), _fm_item("Z_B")), fg("zgs1", _fm_item("Z_B")))),
        ("sig_fm_added_and_same", (fg("zgs2", _fm_item("Z_A")), fg("zgs2", _fm_item("Z_A"), _fm_item("Z_NEW", imp=[p("IV_X")])))),
        ("sig_param_removed_each_direction", (
            fg("zgs3", _fm_item("Z_A", imp=[p("IV_A"), p("IV_K")], cha=[p("CV_A"), p("CV_K")], exp=[p("EV_A"), p("EV_K")],
                                tbl=[p("T_A"), p("T_K")])),
            fg("zgs3", _fm_item("Z_A", imp=[p("IV_K")], cha=[p("CV_K")], exp=[p("EV_K")], tbl=[p("T_K")])))),
        ("sig_optional_to_mandatory", (
            fg("zgs4", _fm_item("Z_A", imp=[p("A", "", True), p("B", "", True, "0"), p("C", "", True), p("D", "", False),
                                            p("E", "", True), p("F", "", False, "1"), p("G", "", "x")],
                                cha=[p("CA", "", True)], exp=[p("EA", "", True)], tbl=[p("TA", "", True)])),
            fg("zgs4", _fm_item("Z_A", imp=[p("A", "", False), p("B", "", False, "0"), p("C", "", True), p("D", "", True),
                                            p("E", "", False, ""), p("F", "", True), p("G", "", False)],
                                cha=[p("CA", "", False)], exp=[p("EA", "", False)], tbl=[p("TA", "", False)])))),
        ("sig_default_blank_is_truthy", (
            fg("zgs5", _fm_item("Z_A", imp=[p("A", "", True)])),
            fg("zgs5", _fm_item("Z_A", imp=[p("A", "", False, " ")])))),
        ("sig_type_changed", (
            fg("zgs6", _fm_item("Z_A", imp=[p("A", "I"), p("B", ""), p("C", "STRING"), p("D", "I")],
                                cha=[p("CA", "I")], exp=[p("EA", "I")], tbl=[p("TA", "I")])),
            fg("zgs6", _fm_item("Z_A", imp=[p("A", "STRING"), p("B", "I"), p("C", ""), p("D", "i")],
                                cha=[p("CA", "STRING")], exp=[p("EA", "STRING")], tbl=[p("TA", "STRING")])))),
        ("sig_new_params", (
            fg("zgs7", _fm_item("Z_A", imp=[p("A")])),
            fg("zgs7", _fm_item("Z_A", imp=[p("A"), p("N_OPT", "", True), p("N_DFT", "", False, "SY-DATUM"),
                                            p("N_BOTH", "", True, "1"), p("N_MAND")],
                                cha=[p("NC_OPT", "", True), p("NC_MAND")], exp=[p("NE_MAND"), p("NE_DFT", "", False, "''")],
                                tbl=[p("NT_MAND"), p("NT_OPT", "", True)])))),
        ("sig_exceptions", (
            fg("zgs8", _fm_item("Z_A", exc=["NOT_FOUND", "ex_b", "EX_C", "EX_C"]), _fm_item("Z_B", exc=["E_X"]),
               _fm_item("Z_C", exc=["DUP", "DUP", "KEEP"])),
            fg("zgs8", _fm_item("Z_A", exc=["EX_C", "NEW_ONE"]), _fm_item("Z_B", exc=["E_X", "E_Y"]),
               _fm_item("Z_C", exc=["KEEP"])))),
        ("sig_finding_order", (
            fg("zgs9", _fm_item("Z_B", imp=[p("I1"), p("I2", "", True)], cha=[p("C1")], exc=["X1"]),
               _fm_item("Z_A", imp=[p("I1")], exp=[p("E1"), p("E2")], tbl=[p("T1")], exc=["Y1", "Y2"])),
            fg("zgs9", _fm_item("Z_A", imp=[p("I0", "T"), p("I1", "T")], exp=[p("E2", "A")], tbl=[p("T0")]),
               _fm_item("Z_B", imp=[p("I2"), p("I1", "X"), p("I3", "", True)], cha=[p("C0"), p("C1", "Q")])))),
        ("sig_duplicate_param_names", (
            fg("zgs10", _fm_item("Z_A", imp=[p("A", "I"), p("B"), p("A", "STRING")]),
               _fm_item("Z_B", imp=[p("A"), p("A", "", True)])),
            fg("zgs10", _fm_item("Z_A", imp=[p("B"), p("A", "STRING")]),
               _fm_item("Z_B", imp=[p("A", "", True), p("A")])))),
        ("sig_duplicate_function_names", (
            fg("zgs11", _fm_item("Z_A", imp=[p("A")]), _fm_item("Z_B"), _fm_item("Z_A", imp=[p("B")])),
            fg("zgs11", _fm_item("Z_A", imp=[p("B")]), _fm_item("Z_B", imp=[p("N")])))),
        ("sig_lower_case_names", (
            fg("zgs12", _fm_item("z_low", imp=[p("iv_a"), p("IV_B")], exc=["ex_a"])),
            fg("zgs12", _fm_item("Z_LOW", imp=[p("IV_A"), p("iv_c")], exc=["EX_A"])))),
        ("sig_prototype_names", (
            fg("zgs13", _fm_item("constructor", imp=[p("__proto__"), p("constructor")], exc=["__proto__", "constructor"]),
               _fm_item("__proto__")),
            fg("zgs13", _fm_item("CONSTRUCTOR", imp=[p("CONSTRUCTOR")], exc=["constructor"])))),
        ("sig_missing_names", (
            fg("zgs14", _fm_item(None, imp=[p("A")]), _fm_item("", imp=[p("A")]),
               _fm_item("Z_A", imp=[p(None), p("", "I"), p("B")], exc=["", "X"])),
            fg("zgs14", _fm_item("Z_A", imp=[p("B"), p("", "J")], exc=["X"])))),
        ("sig_direction_moved", (
            fg("zgs15", _fm_item("Z_A", imp=[p("A", "I")])), fg("zgs15", _fm_item("Z_A", cha=[p("A", "I")])))),
        ("sig_optional_flag_spelling", (
            fg("zgs16", _fm_item("Z_A", imp=[p("A", "", "x"), p("B", "", "X")])),
            fg("zgs16", _fm_item("Z_A", imp=[p("A", "", False), p("B", "", "x")])))),
        ("sig_unchanged_signature", (
            {**fg("zgs17", _fm_item("Z_A", imp=[p("A", "I", True, "1")])), "zgs17.fugr.z_a.abap": b"FUNCTION z_a.\nENDFUNCTION.\n"},
            {**fg("zgs17", _fm_item("Z_A", imp=[p("A", "I", True, "1")])), "zgs17.fugr.z_a.abap": b"FUNCTION z_a.\n  lv = 1.\nENDFUNCTION.\n"})),
    ]
    for name, (o, n) in sig:
        add(name, st(o), st(n))
    # not a function group, malformed or empty metadata, a missing side
    funcs_old = "<FUNCTIONS>" + _fm_item("Z_A", imp=[p("A")]) + "</FUNCTIONS>"
    funcs_new = "<FUNCTIONS>" + _fm_item("Z_A") + "</FUNCTIONS>"
    add("sig_not_a_function_group",
        st(_prog_meta("zsp", _meta_doc(funcs_old))), st(_prog_meta("zsp", _meta_doc(funcs_new))))
    ok_doc = _meta_doc(funcs_old, serializer="LCL_OBJECT_FUGR")
    ok_doc2 = _meta_doc(funcs_new, serializer="LCL_OBJECT_FUGR")
    broken = ok_doc2.replace(b"</asx:values>", b"")
    add("sig_malformed",
        st(_fugr("zgm1", doc=ok_doc), _fugr("zgm2", doc=ok_doc), _fugr("zgm3", doc=ok_doc), _fugr("zgm4", doc=ok_doc),
           _fugr("zgm5", doc=broken), _fugr("zgm6", doc=ok_doc)),
        st(_fugr("zgm1", doc=broken), _fugr("zgm2", doc=b""), _fugr("zgm3", doc=_BOM_BYTES), _fugr("zgm4", doc=ok_doc2),
           _fugr("zgm5", doc=broken + b" "), _fugr("zgm6", doc=_meta_doc("<AREAT>x</AREAT>", serializer="LCL_OBJECT_FUGR"))))
    add("sig_new_and_deleted_group", st(_fugr("zgdel", _fm_item("Z_A"))), st(_fugr("zgnew", _fm_item("Z_A"))))
    # a group whose metadata file has no FUNCTIONS element on either side, and one function module among others
    add("sig_no_functions",
        st(_fugr("zgn", doc=_meta_doc("<AREAT>a</AREAT>", serializer="LCL_OBJECT_FUGR"))),
        st(_fugr("zgn", doc=_meta_doc("<AREAT>b</AREAT>", serializer="LCL_OBJECT_FUGR"))))
    return cases


def structure_forged_cases() -> list[tuple[str, Any]]:
    """(name, aligned object) for what no alignment of two archives can produce: a renamed container with
    a side missing, a deleted or new object without its family, and families whose file keys differ from
    the file names or whose files are in another order than their names."""
    from app.engines.align import AlignedContainer, AlignedObject
    from app.models.enums import ContainerMatchKind, FileRole, ObjectChange, ObjType
    from app.models.lexcore import Container
    from app.parsers.zip_reader import FileBlob, ObjectFamily

    def blob(name: str, role: FileRole, data: bytes, **flags: bool) -> FileBlob:
        had_bom = data.startswith(_BOM_BYTES)
        text = (data[3:] if had_bom else data).decode("utf-8")
        return FileBlob(name=name, role=role, raw=data, text=text, had_bom=had_bom,
                        had_crlf="\r\n" in text, had_final_newline=text.endswith("\n") if text else True)

    def fam(obj_type: ObjType, obj_name: str, files: list[tuple[str, FileBlob]]) -> ObjectFamily:
        return ObjectFamily(obj_type=obj_type, obj_name=obj_name, files=dict(files))

    def renamed(old: Container | None, new: Container | None) -> AlignedObject:
        return AlignedObject(
            obj_type=ObjType.CLAS, obj_name="ZCL_FORGED", change=ObjectChange.CHANGED, family_old=None, family_new=None,
            containers=[AlignedContainer(name="X", kind="METHOD", match=ContainerMatchKind.RENAMED, old=old, new=new,
                                         file="zcl_forged.clas.abap")])

    container = lambda n: Container(kind="METHOD", name=n, statements=[], blocks=[])  # noqa: E731
    xml = lambda inner: _meta_doc(inner)  # noqa: E731
    sig_doc = lambda item: _meta_doc(f"<FUNCTIONS>{item}</FUNCTIONS>", serializer="LCL_OBJECT_FUGR")  # noqa: E731
    two_meta = lambda a, b: [  # noqa: E731 -- two metadata blobs, the second key sorts first
        ("zz.fugr.xml", blob("zz.fugr.xml", FileRole.METADATA_XML, a)),
        ("aa.fugr.xml", blob("aa.fugr.xml", FileRole.METADATA_XML, b))]
    item_old, item_new = _fm_item("Z_A", imp=[("A", "", False, "")]), _fm_item("Z_A")
    return [
        ("forged_renamed_no_old", renamed(None, container("NEW_NAME"))),
        ("forged_renamed_no_new", renamed(container("OLD_NAME"), None)),
        ("forged_renamed_neither", renamed(None, None)),
        ("forged_deleted_without_family",
         AlignedObject(obj_type=ObjType.PROG, obj_name="ZP", change=ObjectChange.DELETED, family_old=None, family_new=None)),
        ("forged_new_without_family",
         AlignedObject(obj_type=ObjType.PROG, obj_name="ZP", change=ObjectChange.NEW, family_old=None, family_new=None)),
        # the key of a file and its name differ: the key orders and is reported, the name decides the check
        ("forged_key_is_not_name",
         AlignedObject(obj_type=ObjType.PROG, obj_name="ZP", change=ObjectChange.CHANGED, family_old=None,
                       family_new=fam(ObjType.PROG, "ZP", [
                           ("b.key", blob("x.prog.abap", FileRole.MAIN_ABAP, b"REPORT x.\r\n")),
                           ("a.key", blob("y.prog.xml", FileRole.METADATA_XML, b"<a/>\n")),
                           ("c.key", blob("z.txt", FileRole.OTHER, b"a\r\n"))]))),
        # two metadata blobs: DR-MET-001 reads the first key in sorted order, DR-SIG-001 the first in file order
        ("forged_met_first_sorted",
         AlignedObject(obj_type=ObjType.PROG, obj_name="ZP", change=ObjectChange.CHANGED,
                       family_old=fam(ObjType.PROG, "ZP", two_meta(xml("<N>1</N>"), xml("<N>2</N>"))),
                       family_new=fam(ObjType.PROG, "ZP", two_meta(xml("<N>1</N>"), xml("<N>3</N>"))))),
        ("forged_sig_first_inserted",
         AlignedObject(obj_type=ObjType.FUGR, obj_name="ZG", change=ObjectChange.CHANGED,
                       family_old=fam(ObjType.FUGR, "ZG", two_meta(sig_doc(item_old), sig_doc(item_new))),
                       family_new=fam(ObjType.FUGR, "ZG", two_meta(sig_doc(item_new), sig_doc(item_old))))),
        # the old and the new file of a rule have different names: the new one is named and reported
        ("forged_tc_names_differ",
         AlignedObject(obj_type=ObjType.CLAS, obj_name="ZCL_F", change=ObjectChange.CHANGED,
                       family_old=fam(ObjType.CLAS, "ZCL_F", [
                           ("old.testclasses.abap", blob("old.testclasses.abap", FileRole.TESTCLASSES, b"a\nb\nc\nd\n"))]),
                       family_new=fam(ObjType.CLAS, "ZCL_F", [
                           ("new.testclasses.abap", blob("new.testclasses.abap", FileRole.TESTCLASSES, b""))]))),
        ("forged_tc_vanished_names",
         AlignedObject(obj_type=ObjType.CLAS, obj_name="ZCL_F", change=ObjectChange.CHANGED,
                       family_old=fam(ObjType.CLAS, "ZCL_F", [
                           ("old.testclasses.abap", blob("old.testclasses.abap", FileRole.TESTCLASSES, b"a\nb\n"))]),
                       family_new=fam(ObjType.CLAS, "ZCL_F", []))),
        ("forged_met_names_differ",
         AlignedObject(obj_type=ObjType.PROG, obj_name="ZP", change=ObjectChange.CHANGED,
                       family_old=fam(ObjType.PROG, "ZP", [("old.xml", blob("old.xml", FileRole.METADATA_XML, xml("<N>1</N>")))]),
                       family_new=fam(ObjType.PROG, "ZP", [("new.xml", blob("new.xml", FileRole.METADATA_XML, xml("<N>2</N>")))]))),
        ("forged_sig_names_differ",
         AlignedObject(obj_type=ObjType.FUGR, obj_name="ZG", change=ObjectChange.CHANGED,
                       family_old=fam(ObjType.FUGR, "ZG", [("old.fugr.xml", blob("old.fugr.xml", FileRole.METADATA_XML, sig_doc(item_old)))]),
                       family_new=fam(ObjType.FUGR, "ZG", [("new.fugr.xml", blob("new.fugr.xml", FileRole.METADATA_XML, sig_doc(item_new)))]))),
        # two test-class blobs: the first key in sorted order is the one compared
        ("forged_tc_first_sorted",
         AlignedObject(obj_type=ObjType.CLAS, obj_name="ZCL_F", change=ObjectChange.CHANGED,
                       family_old=fam(ObjType.CLAS, "ZCL_F", [
                           ("z.testclasses.abap", blob("z.testclasses.abap", FileRole.TESTCLASSES, b"a\nb\nc\nd\n")),
                           ("a.testclasses.abap", blob("a.testclasses.abap", FileRole.TESTCLASSES, b"a\nb\n"))]),
                       family_new=fam(ObjType.CLAS, "ZCL_F", [
                           ("z.testclasses.abap", blob("z.testclasses.abap", FileRole.TESTCLASSES, b"a\nb\nc\nd\n")),
                           ("a.testclasses.abap", blob("a.testclasses.abap", FileRole.TESTCLASSES, b""))]))),
    ]


STRUCTURE_OUTCOMES: dict[str, list[str]] = {
    'enc_abap_bom': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.abap bom',
    ],
    'enc_abap_crlf': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.abap crlf',
    ],
    'enc_abap_no_newline': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.abap nonl',
    ],
    'enc_abap_all_three': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.abap bom+crlf+nonl',
    ],
    'enc_abap_crlf_no_newline': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.abap crlf+nonl',
    ],
    'enc_abap_double_bom': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.abap bom',
    ],
    'enc_abap_undecodable': [
        'PROG ZR_ENC changed: ',
    ],
    'enc_abap_undecodable_bom': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.abap bom',
    ],
    'enc_abap_empty': [
        'PROG ZR_ENC changed: ',
    ],
    'enc_abap_clean_other_change': [
        'PROG ZR_ENC changed: ',
    ],
    'enc_xml_no_bom': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.xml nobom',
    ],
    'enc_xml_crlf': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.xml crlf',
    ],
    'enc_xml_no_bom_crlf': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.xml crlf+nobom',
    ],
    'enc_xml_empty': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.xml nobom',
    ],
    'enc_xml_bom_only': [
        'PROG ZR_ENC changed: ',
    ],
    'enc_old_side_ignored': [
        'PROG ZR_ENC changed: ',
    ],
    'enc_deleted_object': [
        'PROG ZR_ENC deleted: DR-HYG-001 info zr_enc.prog.abap bom; '
        'DR-HYG-001 info zr_enc.prog.xml crlf; '
        'DR-OBJ-001 review none',
    ],
    'enc_new_object': [
        'PROG ZR_ENC new: DR-HYG-001 info zr_enc.prog.abap nonl; '
        'DR-HYG-001 info zr_enc.prog.xml nobom',
    ],
    'enc_other_files': [
        'PROG ZR_ENC changed: DR-HYG-001 info zr_enc.prog.screen_0100.abap crlf',
    ],
    'enc_file_order': [
        'CLAS ZCL_ENC changed: DR-HYG-001 info zcl_enc.clas.abap crlf; '
        'DR-HYG-001 info zcl_enc.clas.locals_imp.abap crlf; '
        'DR-HYG-001 info zcl_enc.clas.testclasses.abap crlf; '
        'DR-HYG-001 info zcl_enc.clas.xml crlf',
    ],
    'enc_name_order': [
        'FUGR ZG changed: DR-HYG-001 info zg.fugr.xml crlf; '
        'DR-HYG-001 info zg.fugr.z_\\uffe0.abap crlf; '
        'DR-HYG-001 info zg.fugr.z_\\U0001f600.abap crlf',
    ],
    'tc_threshold': [
        'CLAS ZCL_FIVE_ABOVE changed: ',
        'CLAS ZCL_FIVE_BELOW changed: DR-HYG-002 review zcl_five_below.clas.testclasses.abap 5>2',
        'CLAS ZCL_FOUR_TO_ONE changed: DR-HYG-002 review zcl_four_to_one.clas.testclasses.abap 4>1',
        'CLAS ZCL_FOUR_TO_TWO changed: ',
        'CLAS ZCL_GROWN changed: ',
        'CLAS ZCL_H100_49 changed: DR-HYG-002 review zcl_h100_49.clas.testclasses.abap 100>49',
        'CLAS ZCL_H100_50 changed: ',
        'CLAS ZCL_H99_49 changed: DR-HYG-002 review zcl_h99_49.clas.testclasses.abap 99>49',
        'CLAS ZCL_H99_50 changed: ',
        'CLAS ZCL_ONE_TO_ZERO changed: DR-HYG-002 review zcl_one_to_zero.clas.testclasses.abap 1>0',
        'CLAS ZCL_TEN_ABOVE changed: ',
        'CLAS ZCL_TEN_BELOW changed: DR-HYG-002 review zcl_ten_below.clas.testclasses.abap 10>4',
        'CLAS ZCL_TEN_HALF changed: ',
        'CLAS ZCL_THREE_ABOVE changed: ',
        'CLAS ZCL_THREE_BELOW changed: DR-HYG-002 review zcl_three_below.clas.testclasses.abap 3>1',
        'CLAS ZCL_TWO_TO_ONE changed: ',
    ],
    'tc_vanished_appeared': [
        'CLAS ZCL_BORN changed: ',
        'CLAS ZCL_GONE changed: DR-HYG-002 review zcl_gone.clas.testclasses.abap vanished',
    ],
    'tc_to_empty_file': [
        'CLAS ZCL_E changed: DR-HYG-002 review zcl_e.clas.testclasses.abap 4>0',
    ],
    'tc_to_blank_lines': [
        'CLAS ZCL_B changed: DR-HYG-002 review zcl_b.clas.testclasses.abap 8>3',
    ],
    'tc_old_blank': [
        'CLAS ZCL_FEFF changed: DR-HYG-002 review zcl_feff.clas.testclasses.abap 1>0',
        'CLAS ZCL_FS_GS changed: ',
        'CLAS ZCL_LINE_SEP changed: ',
        'CLAS ZCL_NBSP changed: ',
        'CLAS ZCL_NEL changed: ',
        'CLAS ZCL_SPACES changed: ',
        'CLAS ZCL_ZERO_WIDTH changed: DR-HYG-002 review zcl_zero_width.clas.testclasses.abap 1>0',
    ],
    'tc_line_breaks': [
        'CLAS ZCL_CR changed: DR-HYG-002 review zcl_cr.clas.testclasses.abap 2>0',
        'CLAS ZCL_CRLF changed: DR-HYG-001 info zcl_crlf.clas.testclasses.abap nonl',
        'CLAS ZCL_MIX changed: DR-HYG-002 review zcl_mix.clas.testclasses.abap 12>5',
        'CLAS ZCL_MIX2 changed: ',
        'CLAS ZCL_TRAIL changed: DR-HYG-002 review zcl_trail.clas.testclasses.abap 2>0',
        'CLAS ZCL_TRAIL2 changed: DR-HYG-001 info zcl_trail2.clas.testclasses.abap nonl; '
        'DR-HYG-002 review zcl_trail2.clas.testclasses.abap 3>1',
    ],
    'tc_undecodable': [
        'CLAS ZCL_NEW_BAD changed: DR-HYG-002 review zcl_new_bad.clas.testclasses.abap 4>0',
        'CLAS ZCL_OLD_BAD changed: ',
    ],
    'tc_new_and_deleted_object': [
        'CLAS ZCL_DEL deleted: DR-OBJ-001 review none',
        'CLAS ZCL_NEW new: ',
    ],
    'str_form_renamed': [
        'PROG ZR_FORM changed: DR-STR-001 review FORM CALC_TOTAL>CALC_SUM zr_form.prog.abap container:CALC_SUM',
    ],
    'str_method_renamed': [
        'CLAS ZCL_STR changed: DR-STR-001 review METHOD COMPUTE>EVALUATE zcl_str.clas.abap container:EVALUATE',
    ],
    'str_function_renamed': [
        'FUGR ZGS changed: DR-STR-001 review FUNCTION Z_STR>Z_STR2 zgs.fugr.z_str.abap container:Z_STR2',
    ],
    'str_two_files': [
        'CLAS ZCL_TWO changed: DR-STR-001 review METHOD FIRST>PREMIER zcl_two.clas.abap container:PREMIER; '
        'DR-STR-001 review METHOD HELPER>ASSIST zcl_two.clas.locals_imp.abap container:ASSIST',
    ],
    'str_not_similar': [
        'PROG ZR_NSIM changed: ',
    ],
    'str_matched_only': [
        'PROG ZR_SAME changed: ',
    ],
    'del_none': [
        'PROG ZD_NONE deleted: DR-OBJ-001 review none',
    ],
    'del_auth': [
        'PROG ZD_AUTH deleted: DR-OBJ-001 review [AUTHORITY-CHECK] zd_auth.prog.abap:L4',
    ],
    'del_enqueue': [
        'PROG ZD_ENQ deleted: DR-OBJ-001 review [ENQUEUE/DEQUEUE] zd_enq.prog.abap:L3',
    ],
    'del_dequeue_lower': [
        'PROG ZD_DEQ deleted: DR-OBJ-001 review [ENQUEUE/DEQUEUE] zd_deq.prog.abap:L4',
    ],
    'del_commit': [
        'PROG ZD_COM deleted: DR-OBJ-001 review [COMMIT WORK] zd_com.prog.abap:L4',
    ],
    'del_commit_lower': [
        'PROG ZD_COML deleted: DR-OBJ-001 review [COMMIT WORK] zd_coml.prog.abap:L3',
    ],
    'del_all_three': [
        'PROG ZD_ALL deleted: DR-OBJ-001 review [AUTHORITY-CHECK, COMMIT WORK, ENQUEUE/DEQUEUE] zd_all.prog.abap:L4',
    ],
    'del_two_categories': [
        'PROG ZD_TWO deleted: DR-OBJ-001 review [COMMIT WORK, ENQUEUE/DEQUEUE] zd_two.prog.abap:L3',
    ],
    'del_text_in_literal': [
        'PROG ZD_LIT deleted: DR-OBJ-001 review [ENQUEUE/DEQUEUE] zd_lit.prog.abap:L3',
    ],
    'del_text_in_comment': [
        'PROG ZD_CMT deleted: DR-OBJ-001 review [ENQUEUE/DEQUEUE] zd_cmt.prog.abap:L3',
    ],
    'del_auth_with_lock_text': [
        'PROG ZD_AU2 deleted: DR-OBJ-001 review [AUTHORITY-CHECK] zd_au2.prog.abap:L3',
    ],
    'del_commit_with_lock_text': [
        'PROG ZD_CO2 deleted: DR-OBJ-001 review [ENQUEUE/DEQUEUE] zd_co2.prog.abap:L3',
    ],
    'del_native_sql': [
        'PROG ZD_SQL deleted: DR-OBJ-001 review none',
    ],
    'del_first_match_cited': [
        'PROG ZD_FIRST deleted: DR-OBJ-001 review [AUTHORITY-CHECK, COMMIT WORK] zd_first.prog.abap:L5',
    ],
    'del_long_statement': [
        'PROG ZD_LONG deleted: DR-OBJ-001 review [AUTHORITY-CHECK] zd_long.prog.abap:L3',
    ],
    'del_multiline_statement': [
        'PROG ZD_ML deleted: DR-OBJ-001 review [ENQUEUE/DEQUEUE] zd_ml.prog.abap:L3',
    ],
    'del_other_roles': [
        'PROG ZD_ROLES deleted: DR-OBJ-001 review none',
    ],
    'del_empty_and_undecodable': [
        'PROG ZD_BAD1 deleted: DR-OBJ-001 review none',
        'PROG ZD_BAD2 deleted: DR-OBJ-001 review none',
    ],
    'del_class_roles': [
        'CLAS ZCL_DEL deleted: DR-OBJ-001 review [AUTHORITY-CHECK, COMMIT WORK, ENQUEUE/DEQUEUE] zcl_del.clas.locals_def.abap:L1',
    ],
    'del_commit_variants': [
        'PROG ZD_CV1 deleted: DR-OBJ-001 review [COMMIT WORK] zd_cv1.prog.abap:L3',
        'PROG ZD_CV2 deleted: DR-OBJ-001 review [COMMIT WORK] zd_cv2.prog.abap:L3',
        'PROG ZD_CV3 deleted: DR-OBJ-001 review [COMMIT WORK] zd_cv3.prog.abap:L3',
        'PROG ZD_CV4 deleted: DR-OBJ-001 review [COMMIT WORK] zd_cv4.prog.abap:L3',
    ],
    'del_xml_not_scanned': [
        'PROG ZD_XML deleted: DR-OBJ-001 review none',
    ],
    'newsup_xml_not_scanned': [
        'PROG ZN_XML new: ',
    ],
    'del_each_role': [
        'CLAS ZCL_R1 deleted: DR-OBJ-001 review [COMMIT WORK] zcl_r1.clas.macros.abap:L1',
        'CLAS ZCL_R2 deleted: DR-OBJ-001 review [AUTHORITY-CHECK] zcl_r2.clas.locals_def.abap:L1',
        'CLAS ZCL_R3 deleted: DR-OBJ-001 review [ENQUEUE/DEQUEUE] zcl_r3.clas.locals_imp.abap:L1',
        'CLAS ZCL_R4 deleted: DR-OBJ-001 review [COMMIT WORK] zcl_r4.clas.testclasses.abap:L1',
        'CLAS ZCL_R5 deleted: DR-OBJ-001 review [AUTHORITY-CHECK] zcl_r5.clas.abap:L3',
        'FUGR ZGR6 deleted: DR-OBJ-001 review [COMMIT WORK] zgr6.fugr.z_r6.abap:L2',
        'FUGR ZGR7 deleted: DR-OBJ-001 review [AUTHORITY-CHECK] zgr7.fugr.lzgr7u01.abap:L1',
    ],
    'del_function_group': [
        'FUGR ZGD deleted: DR-OBJ-001 review [AUTHORITY-CHECK, COMMIT WORK] zgd.fugr.lzgdu01.abap:L1',
    ],
    'newsup_none': [
        'PROG ZN_NONE new: ',
    ],
    'newsup_pragma_and_pseudo': [
        'PROG ZN_BOTH new: DR-SUP-001 review sup:CI_NOORDER zn_both.prog.abap:L4; '
        'DR-SUP-001 review sup:NEEDED zn_both.prog.abap:L3',
    ],
    'newsup_first_seen': [
        'PROG ZN_FIRST new: DR-SUP-001 review sup:CI_SUBRC zn_first.prog.abap:L3',
    ],
    'newsup_ids_sorted': [
        'PROG ZN_SORT new: DR-SUP-001 review sup:* zn_sort.prog.abap:L9; '
        'DR-SUP-001 review sup:ALPHA zn_sort.prog.abap:L4; '
        'DR-SUP-001 review sup:CI_X zn_sort.prog.abap:L8; '
        'DR-SUP-001 review sup:NEEDED zn_sort.prog.abap:L3; '
        'DR-SUP-001 review sup:NO_TEXT zn_sort.prog.abap:L4',
    ],
    'newsup_id_code_points': [
        'PROG ZN_CP new: DR-SUP-001 review sup:X\\uffe0 zn_cp.prog.abap:L3; '
        'DR-SUP-001 review sup:X\\U0001f600 zn_cp.prog.abap:L3; '
        'DR-SUP-001 review sup:X\\U0001f600A zn_cp.prog.abap:L3',
    ],
    'newsup_chain': [
        'PROG ZN_CHAIN new: DR-SUP-001 review sup:NEEDED zn_chain.prog.abap:L3; '
        'DR-SUP-001 review sup:NO_TEXT zn_chain.prog.abap:L3',
    ],
    'newsup_native_sql': [
        'PROG ZN_SQL new: ',
    ],
    'newsup_in_literal_and_comment': [
        'PROG ZN_LIT new: ',
    ],
    'newsup_other_roles': [
        'PROG ZN_ROLES new: ',
    ],
    'newsup_class_files': [
        'CLAS ZCL_NS new: DR-SUP-001 review sup:CI_SUBRC zcl_ns.clas.abap:L5; '
        'DR-SUP-001 review sup:NEEDED zcl_ns.clas.locals_imp.abap:L4',
    ],
    'met_set_1': [
        'PROG ZM_ATTR_ORDER changed: ',
        'PROG ZM_CDATA changed: ',
        'PROG ZM_COMMENT changed: ',
        'PROG ZM_DUP_LAST_WINS changed: ',
        'PROG ZM_FS_PADDING changed: ',
        'PROG ZM_FUNCTIONS_ONLY changed: ',
        'PROG ZM_NBSP_PADDING changed: ',
        'PROG ZM_PREFIX changed: ',
        'PROG ZM_TAIL changed: ',
        'PROG ZM_TOP_ORDER changed: ',
        'PROG ZM_WS changed: ',
    ],
    'met_set_2': [
        'PROG ZM_ATTR_ADDED changed: DR-MET-001 info [N] zm_attr_added.prog.xml',
        'PROG ZM_ATTR_REMOVED changed: DR-MET-001 info [N] zm_attr_removed.prog.xml',
        'PROG ZM_ATTR_VALUE changed: DR-MET-001 info [N] zm_attr_value.prog.xml',
        'PROG ZM_ATTR_VALUE_SPACE changed: DR-MET-001 info [N] zm_attr_value_space.prog.xml',
        'PROG ZM_NESTED_CHILD_ADDED changed: DR-MET-001 info [P] zm_nested_child_added.prog.xml',
        'PROG ZM_NESTED_CHILD_REMOVED changed: DR-MET-001 info [P] zm_nested_child_removed.prog.xml',
        'PROG ZM_NESTED_ORDER changed: DR-MET-001 info [P] zm_nested_order.prog.xml',
        'PROG ZM_NS_ELEMENT changed: ',
        'PROG ZM_TEXT changed: DR-MET-001 info [NAME] zm_text.prog.xml',
        'PROG ZM_TEXT_AFTER_CHILD changed: ',
        'PROG ZM_TEXT_FEFF changed: DR-MET-001 info [NAME] zm_text_feff.prog.xml',
        'PROG ZM_TEXT_ZERO_WIDTH changed: DR-MET-001 info [NAME] zm_text_zero_width.prog.xml',
    ],
    'met_set_3': [
        'PROG ZM_CASE changed: DR-MET-001 info [NAME, Name] zm_case.prog.xml',
        'PROG ZM_CHILD_ADDED changed: DR-MET-001 info [EXTRA] zm_child_added.prog.xml',
        'PROG ZM_CHILD_REMOVED changed: DR-MET-001 info [EXTRA] zm_child_removed.prog.xml',
        'PROG ZM_DUP_FIRST_LOST changed: DR-MET-001 info [A] zm_dup_first_lost.prog.xml',
        'PROG ZM_FUNCTIONS_NS changed: DR-MET-001 info [{urn:f}FUNCTIONS] zm_functions_ns.prog.xml',
        'PROG ZM_MIXED_SORTED changed: DR-MET-001 info [D, E, F] zm_mixed_sorted.prog.xml',
        'PROG ZM_NS_URI changed: DR-MET-001 info [{urn:u}X, {urn:v}X] zm_ns_uri.prog.xml',
        'PROG ZM_PROTO_NAMES changed: DR-MET-001 info [constructor] zm_proto_names.prog.xml',
        'PROG ZM_TEXT_EMPTY_VS_MISSING changed: ',
        'PROG ZM_TEXT_ONLY_BEFORE_CHILD changed: DR-MET-001 info [P] zm_text_only_before_child.prog.xml',
    ],
    'met_one_side_missing': [
        'PROG ZM_OS1 changed: ',
        'PROG ZM_OS2 changed: ',
    ],
    'met_uri_code_points': [
        'PROG ZM_URI changed: DR-MET-001 info [{urn:a}X, {urn:\\uffe0}X, {urn:\\U0001f600}X] zm_uri.prog.xml',
    ],
    'met_values_missing': [
        'PROG ZM_NV1 changed: ',
        'PROG ZM_NV2 changed: DR-MET-001 info [NAME] zm_nv2.prog.xml',
        'PROG ZM_NV3 changed: DR-MET-001 info [NAME] zm_nv3.prog.xml',
        'PROG ZM_NV4 changed: ',
    ],
    'met_values_first_in_document': [
        'PROG ZM_FV changed: DR-MET-001 info [INNER] zm_fv.prog.xml',
    ],
    'met_deep': [
        'PROG ZM_D1 changed: ',
        'PROG ZM_D2 changed: DR-MET-001 info [DEEP] zm_d2.prog.xml',
        'PROG ZM_D3 changed: ',
        'PROG ZM_D4 changed: DR-MET-001 info [SIDE] zm_d4.prog.xml',
    ],
    'met_malformed': [
        'PROG ZM_B1 changed: ',
        'PROG ZM_B2 changed: ',
        'PROG ZM_B3 changed: DR-HYG-001 info zm_b3.prog.xml nobom',
        'PROG ZM_B4 changed: ',
        'PROG ZM_B5 changed: DR-MET-001 info [NAME, SUBC] zm_b5.prog.xml',
    ],
    'met_malformed_old': [
        'PROG ZM_BO1 changed: ',
        'PROG ZM_BO2 changed: ',
        'PROG ZM_BO3 changed: ',
    ],
    'met_two_files': [
        'PROG ZM_TWO changed: DR-MET-001 info [NAME] zm_two.prog.aaa.xml',
    ],
    'met_two_files_first_equal': [
        'PROG ZM_TWO2 changed: ',
    ],
    'met_class': [
        'CLAS ZCL_MET changed: DR-MET-001 info [VSEOCLASS] zcl_met.clas.xml',
    ],
    'met_new_and_deleted': [
        'PROG ZM_BORN new: ',
        'PROG ZM_GONE deleted: DR-OBJ-001 review none',
    ],
    'sig_fm_removed': [
        'FUGR ZGS1 changed: DR-SIG-001 review removed-fm Z_A',
    ],
    'sig_fm_added_and_same': [
        'FUGR ZGS2 changed: ',
    ],
    'sig_param_removed_each_direction': [
        'FUGR ZGS3 changed: DR-SIG-001 fail removed-param Z_A IMPORTING IV_A; '
        'DR-SIG-001 fail removed-param Z_A CHANGING CV_A; '
        'DR-SIG-001 fail removed-param Z_A EXPORTING EV_A; '
        'DR-SIG-001 fail removed-param Z_A TABLES T_A',
    ],
    'sig_optional_to_mandatory': [
        'FUGR ZGS4 changed: DR-SIG-001 fail opt>mand Z_A IMPORTING A; '
        'DR-SIG-001 fail opt>mand Z_A IMPORTING E; '
        'DR-SIG-001 fail opt>mand Z_A CHANGING CA; '
        'DR-SIG-001 fail opt>mand Z_A EXPORTING EA; '
        'DR-SIG-001 fail opt>mand Z_A TABLES TA',
    ],
    'sig_default_blank_is_truthy': [
        'FUGR ZGS5 changed: ',
    ],
    'sig_type_changed': [
        'FUGR ZGS6 changed: DR-SIG-001 review type Z_A IMPORTING A I STRING; '
        'DR-SIG-001 review type Z_A IMPORTING B  I; '
        'DR-SIG-001 review type Z_A IMPORTING C STRING; '
        'DR-SIG-001 review type Z_A IMPORTING D I i; '
        'DR-SIG-001 review type Z_A CHANGING CA I STRING; '
        'DR-SIG-001 review type Z_A EXPORTING EA I STRING; '
        'DR-SIG-001 review type Z_A TABLES TA I STRING',
    ],
    'sig_new_params': [
        'FUGR ZGS7 changed: DR-SIG-001 review new-optional Z_A IMPORTING N_OPT; '
        'DR-SIG-001 review new-optional Z_A IMPORTING N_DFT; '
        'DR-SIG-001 review new-optional Z_A IMPORTING N_BOTH; '
        'DR-SIG-001 fail new-mandatory Z_A IMPORTING N_MAND; '
        'DR-SIG-001 review new-optional Z_A CHANGING NC_OPT; '
        'DR-SIG-001 fail new-mandatory Z_A CHANGING NC_MAND; '
        'DR-SIG-001 review new-exporting Z_A EXPORTING NE_MAND; '
        'DR-SIG-001 review new-exporting Z_A EXPORTING NE_DFT; '
        'DR-SIG-001 fail new-mandatory Z_A TABLES NT_MAND; '
        'DR-SIG-001 review new-optional Z_A TABLES NT_OPT',
    ],
    'sig_exceptions': [
        'FUGR ZGS8 changed: DR-SIG-001 fail removed-exc Z_A EX_B; '
        'DR-SIG-001 fail removed-exc Z_A NOT_FOUND; '
        'DR-SIG-001 fail removed-exc Z_C DUP',
    ],
    'sig_finding_order': [
        'FUGR ZGS9 changed: DR-SIG-001 review type Z_B IMPORTING I1  X; '
        'DR-SIG-001 fail opt>mand Z_B IMPORTING I2; '
        'DR-SIG-001 review new-optional Z_B IMPORTING I3; '
        'DR-SIG-001 review type Z_B CHANGING C1  Q; '
        'DR-SIG-001 fail new-mandatory Z_B CHANGING C0; '
        'DR-SIG-001 fail removed-exc Z_B X1; '
        'DR-SIG-001 review type Z_A IMPORTING I1  T; '
        'DR-SIG-001 fail new-mandatory Z_A IMPORTING I0; '
        'DR-SIG-001 fail removed-param Z_A EXPORTING E1; '
        'DR-SIG-001 review type Z_A EXPORTING E2  A; '
        'DR-SIG-001 fail removed-param Z_A TABLES T1; '
        'DR-SIG-001 fail new-mandatory Z_A TABLES T0; '
        'DR-SIG-001 fail removed-exc Z_A Y1; '
        'DR-SIG-001 fail removed-exc Z_A Y2',
    ],
    'sig_duplicate_param_names': [
        'FUGR ZGS10 changed: DR-SIG-001 fail opt>mand Z_B IMPORTING A',
    ],
    'sig_duplicate_function_names': [
        'FUGR ZGS11 changed: DR-SIG-001 fail new-mandatory Z_B IMPORTING N',
    ],
    'sig_lower_case_names': [
        'FUGR ZGS12 changed: DR-SIG-001 fail removed-param Z_LOW IMPORTING IV_B; '
        'DR-SIG-001 fail new-mandatory Z_LOW IMPORTING IV_C',
    ],
    'sig_prototype_names': [
        'FUGR ZGS13 changed: DR-SIG-001 fail removed-param CONSTRUCTOR IMPORTING __PROTO__; '
        'DR-SIG-001 fail removed-exc CONSTRUCTOR __PROTO__; '
        'DR-SIG-001 review removed-fm __PROTO__',
    ],
    'sig_missing_names': [
        'FUGR ZGS14 changed: DR-SIG-001 review type Z_A  I J; '
        'DR-SIG-001 fail removed-exc Z_A',
    ],
    'sig_direction_moved': [
        'FUGR ZGS15 changed: DR-SIG-001 fail removed-param Z_A IMPORTING A; '
        'DR-SIG-001 fail new-mandatory Z_A CHANGING A',
    ],
    'sig_optional_flag_spelling': [
        'FUGR ZGS16 changed: DR-SIG-001 fail opt>mand Z_A IMPORTING B',
    ],
    'sig_unchanged_signature': [
        'FUGR ZGS17 changed: ',
    ],
    'sig_not_a_function_group': [
        'PROG ZSP changed: ',
    ],
    'sig_malformed': [
        'FUGR ZGM1 changed: ',
        'FUGR ZGM2 changed: DR-HYG-001 info zgm2.fugr.xml nobom',
        'FUGR ZGM3 changed: ',
        'FUGR ZGM4 changed: DR-SIG-001 fail removed-param Z_A IMPORTING A',
        'FUGR ZGM5 changed: ',
        'FUGR ZGM6 changed: DR-MET-001 info [AREAT] zgm6.fugr.xml; '
        'DR-SIG-001 review removed-fm Z_A',
    ],
    'sig_new_and_deleted_group': [
        'FUGR ZGDEL deleted: DR-OBJ-001 review none',
        'FUGR ZGNEW new: ',
    ],
    'sig_no_functions': [
        'FUGR ZGN changed: DR-MET-001 info [AREAT] zgn.fugr.xml',
    ],
    'forged_renamed_no_old': [
        'CLAS ZCL_FORGED changed: DR-STR-001 review METHOD ?>NEW_NAME zcl_forged.clas.abap container:NEW_NAME',
    ],
    'forged_renamed_no_new': [
        'CLAS ZCL_FORGED changed: DR-STR-001 review METHOD OLD_NAME>? zcl_forged.clas.abap container:?',
    ],
    'forged_renamed_neither': [
        'CLAS ZCL_FORGED changed: DR-STR-001 review METHOD ?>? zcl_forged.clas.abap container:?',
    ],
    'forged_deleted_without_family': [
        'PROG ZP deleted: ',
    ],
    'forged_new_without_family': [
        'PROG ZP new: ',
    ],
    'forged_key_is_not_name': [
        'PROG ZP changed: DR-HYG-001 info a.key nobom; '
        'DR-HYG-001 info b.key crlf',
    ],
    'forged_met_first_sorted': [
        'PROG ZP changed: DR-MET-001 info [N] aa.fugr.xml',
    ],
    'forged_sig_first_inserted': [
        'FUGR ZG changed: DR-SIG-001 fail removed-param Z_A IMPORTING A',
    ],
    'forged_tc_names_differ': [
        'CLAS ZCL_F changed: DR-HYG-002 review new.testclasses.abap 4>0',
    ],
    'forged_tc_vanished_names': [
        'CLAS ZCL_F changed: DR-HYG-002 review old.testclasses.abap vanished',
    ],
    'forged_met_names_differ': [
        'PROG ZP changed: DR-MET-001 info [N] new.xml',
    ],
    'forged_sig_names_differ': [
        'FUGR ZG changed: DR-SIG-001 fail removed-param Z_A IMPORTING A',
    ],
    'forged_tc_first_sorted': [
        'CLAS ZCL_F changed: DR-HYG-002 review a.testclasses.abap 2>0',
    ],
}


def _structure_label(finding: Any) -> str:
    """One finding as its rule, severity and the facts its text states (printable ASCII)."""
    return _structure_label_text(finding).encode("ascii", "backslashreplace").decode("ascii")


def _structure_label_text(finding: Any) -> str:
    d, rule, ev = finding.detail_en, finding.rule_id, finding.evidence
    sev = finding.severity.value
    if rule == "DR-HYG-001":
        codes = [code for phrase, code in (("carries a byte-order mark", "bom"), ("uses CRLF", "crlf"),
                                           ("missing the final newline", "nonl"),
                                           ("missing the required UTF-8 BOM", "nobom")) if phrase in d]
        return f"{rule} {sev} {ev.file} {'+'.join(codes)}"
    if rule == "DR-HYG-002":
        m = re.search(r"from (\d+) to (\d+) lines", d)
        return f"{rule} {sev} {ev.file} " + (f"{m.group(1)}>{m.group(2)}" if m else "vanished")
    if rule == "DR-STR-001":
        m = re.match(r"(\w+) (\S+) in \S+ was paired with old \w+ (\S+) by", d)
        return f"{rule} {sev} {m.group(1)} {m.group(3)}>{m.group(2)} {ev.file} {finding.tags[0]}"
    if rule == "DR-OBJ-001":
        m = re.search(r"contained (.*?) statement\(s\)", d)
        return f"{rule} {sev} " + (f"[{m.group(1)}] {ev.file}:L{ev.line_start}" if m else "none")
    if rule == "DR-SUP-001":
        return f"{rule} {sev} {finding.tags[0]} {ev.file}:L{ev.line_start}"
    if rule == "DR-MET-001":
        return f"{rule} {sev} [{re.search(r'differs in: (.*)[.]$', d).group(1)}] {ev.file}"
    fm = re.match(r"Function module (\S+?)(?::| removed)", d).group(1)
    label = "removed-fm" if "removed from function group" in d else (
        "removed-param" if "was removed" in d and "parameter" in d else
        "opt>mand" if "optional to mandatory" in d else "type" if "changed type" in d else
        "new-optional" if "new optional" in d else "new-mandatory" if "new mandatory" in d else
        "new-exporting" if "new EXPORTING parameter" in d else "removed-exc")
    detail = (re.search(r"(IMPORTING|CHANGING|EXPORTING|TABLES) parameter (\S+)", d) or re.search(r"exception (\S*) was", d))
    what = " ".join(g for g in (detail.groups() if detail else ()) if g is not None)
    if label == "type":
        what += " " + " ".join(re.findall(r"'([^']*)'", d))
    return f"{rule} {sev} {label} {fm} {what}".rstrip()


STRUCTURE_KEYS = ("hyg_encoding", "hyg_family", "str_renamed", "side_deleted", "met_changed", "sig_fugr")


def structure_outcome(name: str, old_zip: bytes, new_zip: bytes, rec: golden_recorder.Recorder | None) -> list[str]:
    """Builds the wave context, aligns every object that is not unchanged as `run_audit` does, runs the six
    detectors on it (recorded when `rec` is given) and names each object's findings."""
    from app.engines import align, object_matcher
    from app.engines.detectors import DETECTOR_REGISTRY
    from app.engines.moved_index import MovedIndex
    from app.models.enums import ObjectChange
    from app.parsers import zip_reader

    old_side, new_side = zip_reader.parse_zip(old_zip), zip_reader.parse_zip(new_zip)
    ctx = align.WaveContext(moved_index=MovedIndex.build(new_side), moved_index_old=MovedIndex.build(old_side))
    outcome = []
    for obj_type, obj_name, change, fam_old, fam_new in object_matcher.match_objects(old_side, new_side):
        if change is ObjectChange.UNCHANGED:
            continue
        aligned = align.align_object(obj_type, obj_name, change, fam_old, fam_new)
        if rec is not None:
            rec.tag = f"extra:structure:{name}"
        findings = [f for key in STRUCTURE_KEYS for f in DETECTOR_REGISTRY[key](aligned, ctx)]
        if rec is not None:
            rec.tag = None
        outcome.append(f"{obj_type.value} {obj_name} {change.value}: " + "; ".join(_structure_label(f) for f in findings))
    return outcome


def record_structure(rec: golden_recorder.Recorder) -> None:
    """The six structure detectors on `structure_cases` and `structure_forged_cases`; only the six detector
    calls are recorded. An outcome other than the one `STRUCTURE_OUTCOMES` names ends the run."""
    from app.engines import align
    from app.engines.detectors import DETECTOR_REGISTRY

    cases, forged = structure_cases(), structure_forged_cases()
    if sorted([name for name, _, _ in cases] + [name for name, _ in forged]) != sorted(STRUCTURE_OUTCOMES):
        raise SystemExit("extra_cases: structure_cases, structure_forged_cases and STRUCTURE_OUTCOMES name different cases")
    rec.tag = None
    for name, old_zip, new_zip in cases:
        outcome = structure_outcome(name, old_zip, new_zip, rec)
        if outcome != STRUCTURE_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: structure case {name} gave {outcome}, expected {STRUCTURE_OUTCOMES[name]}")
    for name, aligned in forged:
        rec.tag = f"extra:structure:{name}"
        findings = [f for key in STRUCTURE_KEYS for f in DETECTOR_REGISTRY[key](aligned, align.WaveContext())]
        rec.tag = None
        outcome = [f"{aligned.obj_type.value} {aligned.obj_name} {aligned.change.value}: "
                   + "; ".join(_structure_label(f) for f in findings)]
        if outcome != STRUCTURE_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: structure case {name} gave {outcome}, expected {STRUCTURE_OUTCOMES[name]}")


#: Characters outside the BMP and just below it, for file names whose UTF-16 order is the reverse of their code-point order.
_PL_HIGH, _PL_ASTRAL = "\uffe0", "\U0001f600"
_PL_AUTH = "    AUTHORITY-CHECK OBJECT 'Z_AUTH' ID 'ACTVT' FIELD '03'.\n"


def _raw_files(dot: bytes | None, files: list[tuple[str, bytes]]) -> bytes:
    """`.abapgit.xml` (when given) and the files under the exact paths given, stored, in this order; a path
    outside ASCII is written as UTF-8 with flag bit 11."""
    members: list[dict[str, Any]] = [] if dot is None else [{"name": b".abapgit.xml", "data": dot}]
    for path, data in files:
        member: dict[str, Any] = {"name": path.encode(), "data": data}
        if not path.isascii():
            member["flags"] = 0x800
        members.append(member)
    return _raw_zip(members)


def pipeline_cases() -> list[tuple[str, bytes, bytes, Any]]:
    """(name, old archive, new archive, config) for what only `run_audit` sees, see `PIPELINE_OUTCOMES`."""
    from app.models.enums import Language, Producer, TargetRelease
    from app.models.request import WaveConfig
    from tests.fixture_builder import BOM, DOT_ABAPGIT, clas_files, fugr_files, intf_files, prog_files

    bad = b"\xff\xfe\x00"                                     # not UTF-8
    cases: list[tuple[str, bytes, bytes, Any]] = []

    # A FAIL anchored in a file the old export could not decode, on an object whose serializer version
    # changed: degradation runs first (capped with its own note), the format-drift downgrade only reaches
    # the FAIL in the intact main source. The new side lists its files out of name order.
    main = "CLASS zcl_pd IMPLEMENTATION.\n  METHOD check.\n" + _PL_AUTH + "    rv = 1.\n  ENDMETHOD.\nENDCLASS."
    imp = "CLASS lcl_h IMPLEMENTATION.\n  METHOD help.\n    rv = 2.\n  ENDMETHOD.\nENDCLASS."
    old = clas_files("zcl_pd", main, locals_imp=imp)
    old["zcl_pd.clas.locals_imp.abap"] = bad + old["zcl_pd.clas.locals_imp.abap"]
    new = clas_files("zcl_pd", main.replace(_PL_AUTH, ""), locals_imp=imp.replace("    rv = 2.", '    rv = 2. "#EC CI_NOORDER'),
                     serializer_version="v1.0.1")
    cases.append(("pipe_downgrade_after_degradation", _stored(old), _stored(new), WaveConfig()))

    # Format drift: a class whose serializer and serializer version both changed (two notes, one of them
    # downgrading) holding a database FAIL, two AUTHORITY-CHECK FAILs and a renamed method (REVIEW); a program
    # that switched to AFF metadata (a note that does not downgrade) holding an AUTHORITY-CHECK FAIL.
    sel_old = "    SELECT matnr FROM mara INTO @ls WHERE matnr = @lv AND werks = @lw.\n"
    sel_new = "    SELECT matnr FROM mara INTO @ls WHERE matnr = @lv.\n"
    auth2 = "    AUTHORITY-CHECK OBJECT 'Z_AUTH2' ID 'ACTVT' FIELD '02'.\n"
    renamed = "  METHOD {}.\n    lv_a = 1.\n    lv_b = 2.\n    lv_c = 3.\n    lv_d = 4.\n  ENDMETHOD.\n"
    fd_old = ("CLASS zcl_fd IMPLEMENTATION.\n  METHOD check.\n" + _PL_AUTH + auth2 + sel_old + "  ENDMETHOD.\n"
              + renamed.format("old_name") + "ENDCLASS.")
    fd_new = ("CLASS zcl_fd IMPLEMENTATION.\n  METHOD check.\n" + sel_new + "  ENDMETHOD.\n"
              + renamed.format("new_name") + "ENDCLASS.")
    fd_new_files = clas_files("zcl_fd", fd_new, serializer_version="v2.0.0")
    fd_new_files["zcl_fd.clas.xml"] = fd_new_files["zcl_fd.clas.xml"].replace(b'serializer="LCL_OBJECT_CLAS"',
                                                                              b'serializer="LCL_OBJECT_CLAS_V2"')
    aff_src = "REPORT zfd_aff.\nSTART-OF-SELECTION.\n" + _PL_AUTH + "  WRITE 'x'."
    aff_new = dict(prog_files("zfd_aff", aff_src.replace(_PL_AUTH, "")))
    aff_new["zfd_aff.prog.json"] = b'{\n  "formatVersion": "1"\n}\n'
    cases.append(("pipe_format_drift",
                  _stored(clas_files("zcl_fd", fd_old), prog_files("zfd_aff", aff_src)),
                  _stored(fd_new_files, aff_new), WaveConfig()))

    # Warnings from both sides and format-drift notes from two objects, in the footer's order: the old side
    # has no .abapgit.xml and an object file outside the starting folder; the new side has one outside the
    # folder, an undecodable file, a serializer-version change and an AFF switch.
    sw_a_old, sw_a_new = prog_files("zsw_a", "REPORT zsw_a.\nWRITE 1."), prog_files("zsw_a", "REPORT zsw_a.\nWRITE 2.", "v1.0.1")
    sw_b = prog_files("zsw_b", "REPORT zsw_b.\nWRITE 1.")
    sw_c_old = clas_files("zcl_sw_c", "CLASS zcl_sw_c IMPLEMENTATION.\nENDCLASS.")
    sw_c_new = dict(sw_c_old)
    sw_c_new["zcl_sw_c.clas.json"] = b'{"formatVersion": "1"}\n'
    old_files = [(f"src/{n}", d) for n, d in [*sw_a_old.items(), *sw_b.items(), *sw_c_old.items()]]
    new_files = [(f"src/{n}", d) for n, d in [*sw_a_new.items(), *sw_b.items(), *sw_c_new.items()]]
    new_files[2] = (new_files[2][0], bad + new_files[2][1])     # zsw_b.prog.abap
    cases.append(("pipe_side_warnings",
                  _raw_files(None, old_files + [("docs/zcl_doc.clas.abap", b"CLASS zcl_doc IMPLEMENTATION.\nENDCLASS.\n")]),
                  _raw_files(DOT_ABAPGIT, [("other/zif_out.intf.abap", b"INTERFACE zif_out.\nENDINTERFACE.\n")] + new_files),
                  WaveConfig()))

    # Policy: suppressions the default profile allows (dropped, tagged with the object) next to one it does
    # not, in a changed program and a new class; under an unknown and under an empty profile name, with
    # other wave names, producers, releases and languages.
    pol_old = prog_files("zpol_a", "REPORT zpol_a.\nDATA lv TYPE i.\nlv = 1.\nWRITE lv.")
    pol_new = prog_files("zpol_a", "REPORT zpol_a.\nDATA lv TYPE i.\nDATA lv_n TYPE i ##NEEDED.\nlv = 1.\n"
                                   "WRITE 'x' ##NO_TEXT.\nlv = 2. \"#EC CI_NOORDER\nWRITE lv.")
    pol_cls = clas_files("zcl_pol_b", "CLASS zcl_pol_b IMPLEMENTATION.\n  METHOD run.\n    DATA lv TYPE i ##NEEDED.\n"
                                      "  ENDMETHOD.\nENDCLASS.")
    pol_old_zip, pol_new_zip = _stored(pol_old), _stored(pol_new, pol_cls)
    cases.append(("pipe_policy_unknown_profile", pol_old_zip, pol_new_zip,
                  WaveConfig(wave_name="W\u00e4ve \u2014 7", producer=Producer.JOULE_ABAP_AI,
                             target_release=TargetRelease.BTP, policy_profile="totally_unknown",
                             language=Language.DE)))
    cases.append(("pipe_policy_empty_profile", pol_old_zip, pol_new_zip,
                  WaveConfig(wave_name="", producer=Producer.PANAYA, target_release=TargetRelease.PRE_2022_OR_ECC,
                             policy_profile="")))

    # Both degradation reasons on one object, several missing files (stored out of name order) and a lost
    # test-class include that is not a reason; an undecodable main source that starts with a BOM (an INFO
    # anchored in it); a program whose only findings are INFO, degraded by an undecodable metadata file.
    dg_main = "CLASS zcl_dg IMPLEMENTATION.\n  METHOD check.\n" + _PL_AUTH + "  ENDMETHOD.\nENDCLASS."
    dg_old = clas_files("zcl_dg", dg_main)
    dg_old_list = [("zcl_dg.clas.abap", dg_old["zcl_dg.clas.abap"]), ("zcl_dg.clas.xml", dg_old["zcl_dg.clas.xml"]),
                   ("zcl_dg.clas.locals_imp.abap", b"CLASS lcl_i IMPLEMENTATION.\nENDCLASS.\n"),
                   ("zcl_dg.clas.macros.abap", b"DEFINE m1.\n  WRITE 1.\nEND-OF-DEFINITION.\n"),
                   ("zcl_dg.clas.locals_def.abap", b"CLASS lcl_i DEFINITION.\nENDCLASS.\n"),
                   ("zcl_dg.clas.testclasses.abap", b"CLASS ltc DEFINITION FOR TESTING.\nENDCLASS.\n")]
    dg_new_list = [("zcl_dg.clas.abap", BOM + bad + dg_old["zcl_dg.clas.abap"]), ("zcl_dg.clas.xml", dg_old["zcl_dg.clas.xml"])]
    info_old = prog_files("zdg_info", "REPORT zdg_info.\nWRITE 1.")
    info_new = {"zdg_info.prog.abap": b"REPORT zdg_info.\r\nWRITE 1.\r\n", "zdg_info.prog.xml": bad}
    cases.append(("pipe_degraded_reasons", _stored(dg_old_list, info_old), _stored(dg_new_list, info_new), WaveConfig()))

    # A new side that lost every file of one parity role, one role per object; a function group whose function
    # module include was renamed (the role is still there); two function-module includes named Z+U+FFE0 and
    # Z+U+1F600 (stored in UTF-16 order) lost together; a lost test-class include alone; an unchanged interface.
    def_old = dict(clas_files("zcl_le_def", "CLASS zcl_le_def IMPLEMENTATION.\nENDCLASS."))
    def_old["zcl_le_def.clas.locals_def.abap"] = b"CLASS lcl_d DEFINITION.\nENDCLASS.\n"
    mac_old = dict(clas_files("zcl_le_mac", "CLASS zcl_le_mac IMPLEMENTATION.\nENDCLASS."))
    mac_old["zcl_le_mac.clas.macros.abap"] = b"DEFINE m2.\n  WRITE 2.\nEND-OF-DEFINITION.\n"
    tc_old = clas_files("zcl_le_tc", "CLASS zcl_le_tc IMPLEMENTATION.\nENDCLASS.",
                        testclasses="CLASS ltc DEFINITION FOR TESTING.\nENDCLASS.\nCLASS ltc IMPLEMENTATION.\nENDCLASS.")
    fm_old = fugr_files("zle_fm", {"Z_LE_A": {}}, {"Z_LE_A": "FUNCTION z_le_a.\n  WRITE 1.\nENDFUNCTION."})
    inc_old = fugr_files("zle_inc", {"Z_LE_B": {}}, {"Z_LE_B": "FUNCTION z_le_b.\n  WRITE 1.\nENDFUNCTION."})
    ren_old = fugr_files("zle_ren", {"Z_LE_X": {}}, {"Z_LE_X": "FUNCTION z_le_x.\n  WRITE 1.\nENDFUNCTION."})
    ren_new = fugr_files("zle_ren", {"Z_LE_X": {}}, {"Z_LE_Y": "FUNCTION z_le_y.\n  WRITE 1.\nENDFUNCTION."})
    uni_old = fugr_files("zle_uni", {}, {"Z" + _PL_ASTRAL: "FUNCTION z1.\nENDFUNCTION.", "Z" + _PL_HIGH: "FUNCTION z2.\nENDFUNCTION."})
    main_old = prog_files("zle_main", "REPORT zle_main.\nWRITE 1.")
    intf = intf_files("zif_le", "INTERFACE zif_le PUBLIC.\nENDINTERFACE.")

    def without(files: dict[str, bytes], *drop: str) -> dict[str, bytes]:
        return {n: d for n, d in files.items() if n not in drop}

    cases.append(("pipe_lost_roles",
                  _stored(def_old, mac_old, tc_old, fm_old, inc_old, ren_old, uni_old, main_old, intf),
                  _stored(without(def_old, "zcl_le_def.clas.locals_def.abap"), without(mac_old, "zcl_le_mac.clas.macros.abap"),
                          without(tc_old, "zcl_le_tc.clas.testclasses.abap"), without(fm_old, "zle_fm.fugr.z_le_a.abap"),
                          without(inc_old, "zle_inc.fugr.lzle_inctop.abap", "zle_inc.fugr.saplzle_inc.abap"), ren_new,
                          {n: d for n, d in uni_old.items() if n.isascii()}, without(main_old, "zle_main.prog.abap"), intf),
                  WaveConfig()))

    # Undecodable files: one on each side of one program (two names), the same name on both sides of another
    # (one name), and an unchanged class with an undecodable file (unchanged objects are not degraded).
    two_old = dict(prog_files("zud_two", "REPORT zud_two.\nWRITE 1."))
    two_new = dict(prog_files("zud_two", "REPORT zud_two.\nWRITE 2."))
    two_old["zud_two.prog.abap"] = bad + two_old["zud_two.prog.abap"]
    two_new["zud_two.prog.xml"] = bad
    both_old = dict(prog_files("zud_both", "REPORT zud_both.\nWRITE 1."))
    both_old["zud_both.prog.abap"] = bad + b"one"
    both_new = dict(both_old)
    both_new["zud_both.prog.xml"] = both_old["zud_both.prog.xml"].replace(b"<SUBC>1</SUBC>", b"<SUBC>M</SUBC>")
    same = dict(clas_files("zcl_ud_same", "CLASS zcl_ud_same IMPLEMENTATION.\nENDCLASS."))
    same["zcl_ud_same.clas.abap"] = bad + same["zcl_ud_same.clas.abap"]
    cases.append(("pipe_undecodable", _stored(two_old, both_old, same), _stored(two_new, both_new, same), WaveConfig()))

    # Removal-class findings anchored in undelivered files are dropped: a lock call in a lost locals_imp
    # (DR-LCK-001), a test-class include that the new export could not decode (DR-HYG-002); and a REVIEW
    # finding that is not removal-class in a degraded file (a COMMIT WORK in a SELECT loop in a program
    # whose old source could not be decoded).
    lck_old = clas_files("zcl_rc_lck", "CLASS zcl_rc_lck IMPLEMENTATION.\n  METHOD run.\n    rv = 1.\n  ENDMETHOD.\nENDCLASS.",
                         locals_imp="CLASS lcl_l IMPLEMENTATION.\n  METHOD lock.\n"
                                    "    CALL FUNCTION 'ENQUEUE_EZ_RC' EXPORTING mode_x = 'E'.\n  ENDMETHOD.\nENDCLASS.")
    tc_lines = "\n".join(["CLASS ltc DEFINITION FOR TESTING.", "  PRIVATE SECTION.", "    METHODS t1 FOR TESTING.",
                          "ENDCLASS.", "CLASS ltc IMPLEMENTATION.", "  METHOD t1.", "  ENDMETHOD.", "ENDCLASS."])
    rtc_old = clas_files("zcl_rc_tc", "CLASS zcl_rc_tc IMPLEMENTATION.\nENDCLASS.", testclasses=tc_lines)
    rtc_new = dict(rtc_old)
    rtc_new["zcl_rc_tc.clas.testclasses.abap"] = bad + rtc_new["zcl_rc_tc.clas.testclasses.abap"]
    rev_src = "REPORT zrc_rev.\nFORM run.\n  SELECT * FROM vbak INTO ls WHERE vbeln = lv.\n    WRITE ls.\n  ENDSELECT.\nENDFORM."
    rev_old = dict(prog_files("zrc_rev", rev_src))
    rev_old["zrc_rev.prog.abap"] = bad + rev_old["zrc_rev.prog.abap"]
    rev_new = prog_files("zrc_rev", rev_src.replace("    WRITE ls.", "    WRITE ls.\n    COMMIT WORK."))
    cases.append(("pipe_removal_class", _stored(lck_old, rtc_old, rev_old),
                  _stored(clas_files("zcl_rc_lck", "CLASS zcl_rc_lck IMPLEMENTATION.\n  METHOD run.\n    rv = 1.\n"
                                                   "  ENDMETHOD.\nENDCLASS."), rtc_new, rev_new), WaveConfig()))

    # A method of the old locals_imp renamed into the main source, which the old export could not decode: the
    # rename pass pairs containers across files, so findings that are not removal-class (database rules and
    # the rename itself, REVIEW in a renamed container) are anchored in the undelivered file and kept.
    xr_body = "    lv_a = 1.\n    lv_b = 2.\n    lv_c = 3.\n"
    xr_old = dict(clas_files("zcl_xr", "CLASS zcl_xr IMPLEMENTATION.\n  METHOD keep.\n    rv = 0.\n  ENDMETHOD.\nENDCLASS.",
                             locals_imp="CLASS lcl_x IMPLEMENTATION.\n  METHOD read_old.\n    SELECT matnr FROM mara INTO "
                                        "TABLE @lt WHERE matnr = @lv AND werks = @lw ORDER BY matnr.\n" + xr_body
                                        + "  ENDMETHOD.\nENDCLASS."))
    xr_old["zcl_xr.clas.abap"] = bad + xr_old["zcl_xr.clas.abap"]
    xr_new = clas_files("zcl_xr", "CLASS zcl_xr IMPLEMENTATION.\n  METHOD read_new.\n    SELECT matnr FROM mara INTO TABLE "
                                  "@lt WHERE matnr = @lv.\n" + xr_body + "  ENDMETHOD.\nENDCLASS.",
                        locals_imp="CLASS lcl_x IMPLEMENTATION.\nENDCLASS.")
    cases.append(("pipe_renamed_into_undelivered_file", _stored(xr_old), _stored(xr_new), WaveConfig()))

    # Two metadata files of one object (`#ns#` and `(ns)` name the same /NS/ object), the `(ns)` one undecodable on
    # the old side only: the function-group signatures are read from the old side's first metadata file and the
    # new side's, so a DR-SIG-001 FAIL is anchored in the undelivered file (dropped, removal-class); the program's
    # DR-MET-001 INFO likewise (kept).
    fg_old = fugr_files("zfg", {"Z_FM": {"import": [("P1", "I", False, ""), ("P2", "I", False, "")]}}, {})["zfg.fugr.xml"]
    fg_new = fugr_files("zfg", {"Z_FM": {"import": [("P2", "I", False, "")]}}, {})["zfg.fugr.xml"]
    pm_old = prog_files("zp", "REPORT zp.")["zp.prog.xml"]
    cases.append(("pipe_two_metadata_names",
                  _stored([("#ns#zfg.fugr.xml", fg_old), ("(ns)zfg.fugr.xml", bad + fg_old),
                           ("#ns#zp.prog.xml", pm_old), ("(ns)zp.prog.xml", bad)]),
                  _stored([("(ns)zfg.fugr.xml", fg_new), ("(ns)zp.prog.xml", pm_old.replace(b"<SUBC>1</SUBC>", b"<SUBC>M</SUBC>"))]),
                  WaveConfig()))

    # Unknown object types: a path listed twice on one side, on one side only (each side), on both sides with
    # other bytes, in a sub-folder, without a type, and two names whose UTF-16 order is the reverse of their
    # code-point order; none is stored in name order. One unchanged program beside them.
    prog = prog_files("zuk_p", "REPORT zuk_p.\nWRITE 1.")
    unk_old = [("src/zz.dtel.xml", b"<A/>"), ("src/package.devc.xml", b"<DEVC/>"), ("src/z" + _PL_ASTRAL + ".tabl.xml", b"<T/>"),
               ("src/zz.dtel.xml", b"<B/>"), ("src/sub/zsub.dtel.xml", b"<S/>"), ("src/z" + _PL_HIGH + ".tabl.xml", b"<T/>"),
               ("src/zonly_old.ddls.asddls", b"define view")]
    unk_new = [("src/zonly_new.msag.xml", b"<M/>"), ("src/package.devc.xml", b"<DEVC2/>"), ("src/zz.dtel.xml", b"<A/>"),
               ("src/z" + _PL_HIGH + ".tabl.xml", b"<T/>"), ("src/readme", b"text")]
    progs = [(f"src/{n}", d) for n, d in prog.items()]
    cases.append(("pipe_unknown_files", _raw_files(DOT_ABAPGIT, unk_old + progs), _raw_files(DOT_ABAPGIT, progs + unk_new),
                  WaveConfig()))

    # Waves without objects: two archives that hold only .abapgit.xml, and one archive without any member
    # given as both sides.
    cases.append(("pipe_empty_wave", _stored(), _stored(), WaveConfig(policy_profile="default", producer=Producer.OTHER)))
    empty = _raw_zip([])
    cases.append(("pipe_no_members", empty, empty, WaveConfig(wave_name="no members", language=Language.DE)))
    return cases


def _pipeline_label(finding: Any) -> str:
    marks = [m for phrase, m in (("[downgraded: this finding's source file", "capped"),
                                 ("[downgraded: serializer format drift", "drift")) if phrase in finding.detail_en]
    return " ".join([finding.rule_id, finding.severity.value, finding.evidence.file, *marks])


def pipeline_outcome(audit: Any) -> list[str]:
    """The facts of one WaveAudit that the cases are aimed at, as printable ASCII lines."""
    s = audit.stats
    out = [f"wave {audit.wave_name!a} {audit.producer_declared} {audit.policy_result.profile_name!a} "
           f"{audit.wave_verdict.value} total={s.objects_total} changed={s.objects_changed} new={s.objects_new} "
           f"deleted={s.objects_deleted} unchanged={s.objects_unchanged} not_audited={s.objects_not_audited} "
           f"fail={s.findings_fail} review={s.findings_review} info={s.findings_info}"]
    for o in audit.objects:
        reason = o.not_audited_reason_en
        kind = ("unknown" if o.obj_type.value == "UNKNOWN" else
                "+".join(k for phrase, k in (("does not contain source file", "missing"),
                                             ("could not be decoded", "undecodable")) if phrase in reason) or "-")
        files = re.findall(r"(?:had|UTF-8) \((.*?)\) \u2014", reason)
        drift = ",".join(("down" if n.downgrade else "note") for n in o.format_drift)
        line = (f"{o.obj_type.value} {o.obj_name} {o.change.value} {o.verdict.value} reason={kind}"
                + (f" [{' | '.join(files)}]" if files else "") + (f" drift={drift}" if drift else "")
                + ": " + "; ".join(_pipeline_label(f) for f in o.findings))
        out.append(line.encode("ascii", "backslashreplace").decode("ascii"))
    out.append("dropped: " + "; ".join(f"{d.obj_name} {d.rule_id} {d.tag}" for d in audit.policy_result.dropped))
    warnings = [w.split(" ")[0] for w in audit.footer.serializer_warnings_en]
    out.append(("warnings: " + " | ".join(warnings)).encode("ascii", "backslashreplace").decode("ascii"))
    return out


def policy_forged_cases() -> list[tuple[str, Any, str]]:
    """(name, findings, profile) for `apply_policy` on findings no detector builds: several tags on one finding
    (the first allowed one is the drop tag), and a tag that differs from an allowed one only in case."""
    from app.models.audit import Finding
    from app.models.enums import FindingSeverity

    def finding(rule_id: str, severity: Any, tags: list[str]) -> Any:
        return Finding(rule_id=rule_id, severity=severity, title_en="t", title_de="t", tags=tags)

    return [
        ("several_tags", [finding("DR-SUP-001", FindingSeverity.REVIEW, ["container:X", "sup:NO_TEXT", "sup:NEEDED"]),
                          finding("DR-SUP-001", FindingSeverity.FAIL, ["sup:CI_NOORDER", "sup:NEEDED", "sup:NO_TEXT"]),
                          finding("DR-SUP-001", FindingSeverity.REVIEW, ["sup:needed"]),
                          finding("DR-STR-001", FindingSeverity.REVIEW, ["container:Y"])], "default"),
    ]


PIPELINE_OUTCOMES: dict[str, list[str]] = {
    'pipe_downgrade_after_degradation': [
        "wave 'wave' unknown 'default' review total=1 changed=1 new=0 deleted=0 unchanged=0 not_audited=1 fail=0 review=2 info=0",
        'CLAS ZCL_PD changed review reason=undecodable [zcl_pd.clas.locals_imp.abap] drift=down: DR-AUTH-001 review zcl_pd.clas.abap drift; DR-SUP-001 review zcl_pd.clas.locals_imp.abap capped',
        'dropped: ',
        'warnings: Could | Serializer',
    ],
    'pipe_format_drift': [
        "wave 'wave' unknown 'default' fail total=2 changed=2 new=0 deleted=0 unchanged=0 not_audited=0 fail=1 review=4 info=0",
        'CLAS ZCL_FD changed review reason=- drift=down,note: DR-DB-002 review zcl_fd.clas.abap drift; DR-AUTH-001 review zcl_fd.clas.abap drift; DR-AUTH-001 review zcl_fd.clas.abap drift; DR-STR-001 review zcl_fd.clas.abap',
        'PROG ZFD_AFF changed fail reason=- drift=note: DR-AUTH-001 fail zfd_aff.prog.abap',
        'dropped: ',
        'warnings: Serializer | Serializer | Serialization',
    ],
    'pipe_side_warnings': [
        "wave 'wave' unknown 'default' review total=3 changed=3 new=0 deleted=0 unchanged=0 not_audited=1 fail=0 review=0 info=0",
        'CLAS ZCL_SW_C changed pass reason=- drift=note: ',
        'PROG ZSW_A changed pass reason=- drift=down: ',
        'PROG ZSW_B changed review reason=undecodable [zsw_b.prog.abap]: ',
        'dropped: ',
        'warnings: No | docs/zcl_doc.clas.abap | other/zif_out.intf.abap | Could | Serialization | Serializer',
    ],
    'pipe_policy_unknown_profile': [
        "wave 'W\\xe4ve \\u2014 7' joule_abap_ai 'totally_unknown' fail total=2 changed=1 new=1 deleted=0 unchanged=0 not_audited=0 fail=1 review=1 info=0",
        'CLAS ZCL_POL_B new review reason=-: DR-OBJ-002 review ',
        'PROG ZPOL_A changed fail reason=-: DR-SUP-001 fail zpol_a.prog.abap',
        'dropped: ZCL_POL_B DR-SUP-001 sup:NEEDED; ZPOL_A DR-SUP-001 sup:NEEDED; ZPOL_A DR-SUP-001 sup:NO_TEXT',
        'warnings: ',
    ],
    'pipe_policy_empty_profile': [
        "wave '' panaya '' fail total=2 changed=1 new=1 deleted=0 unchanged=0 not_audited=0 fail=1 review=1 info=0",
        'CLAS ZCL_POL_B new review reason=-: DR-OBJ-002 review ',
        'PROG ZPOL_A changed fail reason=-: DR-SUP-001 fail zpol_a.prog.abap',
        'dropped: ZCL_POL_B DR-SUP-001 sup:NEEDED; ZPOL_A DR-SUP-001 sup:NEEDED; ZPOL_A DR-SUP-001 sup:NO_TEXT',
        'warnings: ',
    ],
    'pipe_degraded_reasons': [
        "wave 'wave' unknown 'default' review total=2 changed=2 new=0 deleted=0 unchanged=0 not_audited=2 fail=0 review=1 info=3",
        'CLAS ZCL_DG changed review reason=missing+undecodable [zcl_dg.clas.locals_def.abap, zcl_dg.clas.locals_imp.abap, zcl_dg.clas.macros.abap | zcl_dg.clas.abap]: DR-HYG-001 info zcl_dg.clas.abap; DR-HYG-002 review zcl_dg.clas.testclasses.abap',
        'PROG ZDG_INFO changed review reason=undecodable [zdg_info.prog.xml] drift=down: DR-HYG-001 info zdg_info.prog.abap; DR-HYG-001 info zdg_info.prog.xml',
        'dropped: ',
        'warnings: Could | Could | Serializer',
    ],
    'pipe_lost_roles': [
        "wave 'wave' unknown 'default' review total=9 changed=8 new=0 deleted=0 unchanged=1 not_audited=6 fail=0 review=2 info=0",
        'CLAS ZCL_LE_DEF changed review reason=missing [zcl_le_def.clas.locals_def.abap]: ',
        'CLAS ZCL_LE_MAC changed review reason=missing [zcl_le_mac.clas.macros.abap]: ',
        'CLAS ZCL_LE_TC changed review reason=-: DR-HYG-002 review zcl_le_tc.clas.testclasses.abap',
        'FUGR ZLE_FM changed review reason=missing [zle_fm.fugr.z_le_a.abap]: ',
        'FUGR ZLE_INC changed review reason=missing [zle_inc.fugr.lzle_inctop.abap, zle_inc.fugr.saplzle_inc.abap]: ',
        'FUGR ZLE_REN changed review reason=-: DR-STR-001 review zle_ren.fugr.z_le_y.abap',
        'FUGR ZLE_UNI changed review reason=missing [zle_uni.fugr.z\\uffe0.abap, zle_uni.fugr.z\\U0001f600.abap]: ',
        'INTF ZIF_LE unchanged pass reason=-: ',
        'PROG ZLE_MAIN changed review reason=missing [zle_main.prog.abap]: ',
        'dropped: ',
        'warnings: ',
    ],
    'pipe_undecodable': [
        "wave 'wave' unknown 'default' review total=3 changed=2 new=0 deleted=0 unchanged=1 not_audited=2 fail=0 review=0 info=2",
        'CLAS ZCL_UD_SAME unchanged pass reason=-: ',
        'PROG ZUD_BOTH changed review reason=undecodable [zud_both.prog.abap]: DR-MET-001 info zud_both.prog.xml',
        'PROG ZUD_TWO changed review reason=undecodable [zud_two.prog.abap, zud_two.prog.xml] drift=down: DR-HYG-001 info zud_two.prog.xml',
        'dropped: ',
        'warnings: Could | Could | Could | Could | Could | Could | Serializer',
    ],
    'pipe_removal_class': [
        "wave 'wave' unknown 'default' review total=3 changed=3 new=0 deleted=0 unchanged=0 not_audited=3 fail=0 review=1 info=0",
        'CLAS ZCL_RC_LCK changed review reason=missing [zcl_rc_lck.clas.locals_imp.abap]: ',
        'CLAS ZCL_RC_TC changed review reason=undecodable [zcl_rc_tc.clas.testclasses.abap]: ',
        'PROG ZRC_REV changed review reason=undecodable [zrc_rev.prog.abap]: DR-TXN-001A review zrc_rev.prog.abap',
        'dropped: ',
        'warnings: Could | Could',
    ],
    'pipe_renamed_into_undelivered_file': [
        "wave 'wave' unknown 'default' review total=1 changed=1 new=0 deleted=0 unchanged=0 not_audited=1 fail=0 review=3 info=0",
        'CLAS ZCL_XR changed review reason=undecodable [zcl_xr.clas.abap]: DR-DB-001 review zcl_xr.clas.abap; DR-DB-002 review zcl_xr.clas.abap; DR-STR-001 review zcl_xr.clas.abap',
        'dropped: ',
        'warnings: Could',
    ],
    'pipe_two_metadata_names': [
        "wave 'wave' unknown 'default' review total=2 changed=2 new=0 deleted=0 unchanged=0 not_audited=2 fail=0 review=0 info=1",
        'FUGR /NS/ZFG changed review reason=undecodable [(ns)zfg.fugr.xml]: ',
        'PROG /NS/ZP changed review reason=undecodable [(ns)zp.prog.xml]: DR-MET-001 info (ns)zp.prog.xml',
        'dropped: ',
        'warnings: Could | Could',
    ],
    'pipe_unknown_files': [
        "wave 'wave' unknown 'default' pass total=9 changed=0 new=2 deleted=3 unchanged=4 not_audited=8 fail=0 review=0 info=0",
        'PROG ZUK_P unchanged pass reason=-: ',
        'UNKNOWN src/package.devc.xml unchanged pass reason=unknown: ',
        'UNKNOWN src/readme new pass reason=unknown: ',
        'UNKNOWN src/sub/zsub.dtel.xml deleted pass reason=unknown: ',
        'UNKNOWN src/zonly_new.msag.xml new pass reason=unknown: ',
        'UNKNOWN src/zonly_old.ddls.asddls deleted pass reason=unknown: ',
        'UNKNOWN src/zz.dtel.xml unchanged pass reason=unknown: ',
        'UNKNOWN src/z\\uffe0.tabl.xml unchanged pass reason=unknown: ',
        'UNKNOWN src/z\\U0001f600.tabl.xml deleted pass reason=unknown: ',
        'dropped: ',
        'warnings: ',
    ],
    'pipe_empty_wave': [
        "wave 'wave' other 'default' pass total=0 changed=0 new=0 deleted=0 unchanged=0 not_audited=0 fail=0 review=0 info=0",
        'dropped: ',
        'warnings: ',
    ],
    'pipe_no_members': [
        "wave 'no members' unknown 'default' pass total=0 changed=0 new=0 deleted=0 unchanged=0 not_audited=0 fail=0 review=0 info=0",
        'dropped: ',
        'warnings: No | No',
    ],
}

POLICY_OUTCOMES: dict[str, list[str]] = {
    "several_tags": ["kept: DR-SUP-001 ['sup:needed']; DR-STR-001 ['container:Y']",
                     "dropped: DR-SUP-001 sup:NO_TEXT; DR-SUP-001 sup:NEEDED"],
}


def record_pipeline(rec: golden_recorder.Recorder) -> None:
    """`run_audit` on `pipeline_cases` (with every inner call the recorder wraps) and `apply_policy` on
    `policy_forged_cases`. An outcome other than the one `PIPELINE_OUTCOMES` or `POLICY_OUTCOMES` names ends
    the run."""
    from app.engines import pipeline, policy

    cases, forged = pipeline_cases(), policy_forged_cases()
    if sorted(name for name, _, _, _ in cases) != sorted(PIPELINE_OUTCOMES):
        raise SystemExit("extra_cases: pipeline_cases and PIPELINE_OUTCOMES name different cases")
    if sorted(name for name, _, _ in forged) != sorted(POLICY_OUTCOMES):
        raise SystemExit("extra_cases: policy_forged_cases and POLICY_OUTCOMES name different cases")
    for name, old_zip, new_zip, config in cases:
        rec.tag = f"extra:wave:{name}"
        audit = pipeline.run_audit(old_zip, new_zip, config)
        rec.tag = None
        outcome = pipeline_outcome(audit)
        if outcome != PIPELINE_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: pipeline case {name} gave {outcome}, expected {PIPELINE_OUTCOMES[name]}")
    for name, findings, profile in forged:
        rec.tag = f"extra:policy:{name}"
        kept, dropped = policy.apply_policy(findings, profile)
        rec.tag = None
        outcome = ["kept: " + "; ".join(f"{f.rule_id} {f.tags}" for f in kept),
                   "dropped: " + "; ".join(f"{d.rule_id} {d.tag}" for d in dropped)]
        if outcome != POLICY_OUTCOMES[name]:
            raise SystemExit(f"extra_cases: policy case {name} gave {outcome}, expected {POLICY_OUTCOMES[name]}")


# ---------------------------------------------------------------------------------------------------------------
# report cases (appended after the pipeline cases, so that adding them only appended records)

REPORT_BLANKS = tuple(chr(c) for c in (0x20, 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x1C, 0x1D, 0x1E, 0x1F, 0x85, 0xA0, 0x1680,
                                       0x2000, 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000))
#: Code points that look like blanks and that `str.rstrip()` leaves alone (not `str.isspace`).
REPORT_NOT_BLANKS = tuple(chr(c) for c in (0xFEFF, 0x200B, 0x180E, 0x00AD, 0x200C, 0x2060))
_R_EM, _R_EN = chr(0x2014), chr(0x2013)


def _r_audit(**kw: Any) -> dict[str, Any]:
    """A WaveAudit as the export route receives it (`model_dump(mode="json")` of the defaults, then edited)."""
    from app.models.audit import WaveAudit

    audit = WaveAudit().model_dump(mode="json")
    for key, value in kw.items():
        audit[key] = value
    return audit


def _r_obj(name: str = "ZCL_A", obj_type: str = "CLAS", change: str = "changed", verdict: str = "pass",
           findings: Any = (), drift: Any = (), en: str = "", de: str = "") -> dict[str, Any]:
    return {"obj_type": obj_type, "obj_name": name, "change": change, "verdict": verdict,
            "findings": list(findings), "format_drift": list(drift), "containers": [], "files_old": [], "files_new": [],
            "not_audited_reason_en": en, "not_audited_reason_de": de}


def _r_find(rule: str = "DR-DB-001", severity: str = "fail", title: tuple[str, str] = ("Title", "Titel"),
            detail: tuple[str, str] = ("", ""), confidence: str | None = None, derived: bool = False,
            anchors: Any = (), old: str = "", new: str = "", file: str = "", line: tuple[int, int] = (0, 0)) -> dict[str, Any]:
    return {"rule_id": rule, "severity": severity, "title_en": title[0], "title_de": title[1],
            "detail_en": detail[0], "detail_de": detail[1], "match_confidence": confidence, "derived_rule": derived,
            "anchors": list(anchors), "tags": [],
            "evidence": {"old_excerpt": old, "new_excerpt": new, "file": file, "line_start": line[0], "line_end": line[1]}}


def _r_note(file: str, en: str, de: str, downgrade: bool = False) -> dict[str, Any]:
    return {"file": file, "note_en": en, "note_de": de, "downgrade": downgrade}


def report_cases() -> list[tuple[str, dict[str, Any]]]:
    """(name, WaveAudit as a dict): audits that only the renderer can tell apart from pipeline audits (the model
    is validated from the dict, as `/export/markdown` does with `MarkdownExportRequest`)."""
    from app.rules.doc_references import DOC_REFERENCES

    cases: list[tuple[str, dict[str, Any]]] = []

    def add(name: str, **kw: Any) -> None:
        cases.append((name, _r_audit(**kw)))

    add("empty")
    add("empty_named", wave_name="Wave 1", producer_declared="smartshift", wave_verdict="review")
    add("verdict_fail", wave_name=" ", wave_verdict="fail",
        stats={"objects_total": 3, "objects_changed": 1, "objects_new": 2, "objects_deleted": 4, "objects_unchanged": 5,
               "objects_not_audited": 6, "findings_fail": 7, "findings_review": 8, "findings_info": 9})
    add("stats_extremes", stats={"objects_total": 0, "objects_changed": -1, "objects_new": 10 ** 12, "objects_deleted": 1,
                                 "objects_unchanged": 22, "objects_not_audited": 333, "findings_fail": 4444,
                                 "findings_review": 55555, "findings_info": 666666})
    for i, producer in enumerate(["sap_ccm_agent", "joule_abap_ai", "smartshift", "panaya", "copilot_generic", "other",
                                  "unknown", "", "SMARTSHIFT", "constructor", " unknown", "a|b _x_ `c`", "__proto__"]):
        add(f"producer_{i}", wave_name="P", producer_declared=producer)
    add("severities", wave_name="all", wave_verdict="fail", objects=[
        _r_obj("ZCL_A", "CLAS", "changed", "fail", [
            _r_find("DR-A", "fail", confidence="exact", file="a.clas.abap", line=(1, 1), detail=("d en", "d de")),
            _r_find("DR-B", "review", confidence="unique", file="b.clas.abap", line=(2, 5)),
            _r_find("DR-C", "info", confidence="ambiguous", line=(7, 0)),
            _r_find("DR-D", "fail", confidence="unmatched", file="d.clas.abap"),
            _r_find("DR-E", "review", derived=True),
            _r_find("DR-F", "info", derived=True, confidence="exact")]),
        _r_obj("ZIF_B", "INTF", "new", "review", [_r_find("DR-G", "review", confidence="exact")]),
        _r_obj("ZREP_C", "PROG", "deleted", "pass", []),
        _r_obj("ZFG_D", "FUGR", "unchanged", "pass", [_r_find("DR-H", "info")]),
        _r_obj("x.devc.xml", "UNKNOWN", "new", "pass", [_r_find("DR-I", "fail")], en="inventoried", de="inventarisiert")])
    add("counts", objects=[_r_obj("ZCL_COUNTS", findings=[_r_find(f"R{i}", sev) for i, sev in enumerate(
        ["fail"] * 3 + ["review"] * 2 + ["info"] * 7 + ["review", "fail"])])])
    for i, (ls, le) in enumerate([(0, 0), (10, 0), (10, 10), (10, 12), (10, 9), (0, 5), (-1, 0), (-1, -1), (3, -2),
                                  (1, 1000000)]):
        for j, file in enumerate(["", "zcl_a.clas.abap", "a b`c|d.abap"]):
            add(f"location_{i}_{j}", objects=[_r_obj(findings=[_r_find(file=file, line=(ls, le))])])
    detail_texts = ["", "x", " ", "line1\nline2", "a | b", "# h", "```", "<b>x</b>", "t" + chr(0x85), "multi\r\nline\r\n"]
    for i, text in enumerate(detail_texts):
        add(f"detail_{i}", objects=[_r_obj(findings=[_r_find(detail=(text, ""), title=("T " + text, "")),
                                                     _r_find(detail=("", text), title=("", "T " + text))])])
    excerpts = ["", "x", "SELECT * FROM t.\n  ORDER BY x.", "```\ncode\n```", "a | b", "# not a heading", "<script>x</script>",
                "line\r\nline2\r\n", "tail   ", "tail\n\n", "\n", " ", "`tick`", "ab" * 4000]
    for i, ex in enumerate(excerpts):
        for j, (old, new) in enumerate([(ex, ""), ("", ex), (ex, "n"), ("o", ex)]):
            add(f"excerpt_{i}_{j}", objects=[_r_obj(findings=[_r_find(old=old, new=new, anchors=["note_1785057"])])])
    add("anchors", objects=[_r_obj(findings=[
        _r_find("A1", anchors=list(DOC_REFERENCES)),
        _r_find("A2", anchors=["no_such_key"]),
        _r_find("A3", anchors=["", "note_1785057", "note_1785057"]),
        _r_find("A4", anchors=["constructor", "__proto__", "toString", "NOTE_1785057", " note_1785057"]),
        _r_find("A5", anchors=[]),
        _r_find("A6", anchors=["a|b `c`"])])])
    add("findings_none", objects=[_r_obj("ZCL_A"), _r_obj("ZCL_B", "INTF", "unchanged", "pass")])
    for kind, chars in (("blank", REPORT_BLANKS), ("keep", REPORT_NOT_BLANKS)):
        for ch in chars:
            h = f"{ord(ch):04x}"
            add(f"findings_tail_{kind}_{h}", objects=[_r_obj(findings=[_r_find(detail=("end" + ch * 2, "ende" + ch))])])
            add(f"findings_tail_anchor_{kind}_{h}", objects=[_r_obj(findings=[
                _r_find(detail=("a", "b"), new="x" + ch, anchors=["note_1785057"])])])
            add(f"drift_tail_{kind}_{h}", objects=[_r_obj(drift=[_r_note("f.xml", "note" + ch, "notiz" + ch * 3)])])
            add(f"drift_tail_marker_{kind}_{h}", objects=[_r_obj(drift=[_r_note("f" + ch, "note" + ch, "n" + ch, True)])])
            add(f"unstripped_{kind}_{h}", objects=[_r_obj(en="why" + ch, de="warum" + ch)], policy_result={
                "profile_name": "p" + ch, "dropped": [{"rule_id": "R", "tag": "t", "obj_name": "n" + ch}]},
                footer={"app_version": "1" + ch, "rule_catalog_version": "c" + ch, "input_sha256_old": "",
                        "input_sha256_new": "", "timestamp_utc": "", "serializer_warnings_en": ["w" + ch],
                        "serializer_warnings_de": ["x" + ch]})
    for ch in (chr(0x20), chr(0x0A), chr(0x85)):
        add(f"findings_all_blank_{ord(ch):04x}", objects=[_r_obj(findings=[_r_find(title=(ch, ch), detail=(ch, ch))])])
    add("drift", objects=[
        _r_obj("ZCL_A", drift=[_r_note("zcl_a.clas.xml", "serializer_version mismatch", "Abweichung", True),
                               _r_note("zcl_a.clas.json", "AFF switch", "AFF-Wechsel", False)]),
        _r_obj("ZCL_B"),
        _r_obj("ZIF_C", "INTF", "new", "review", findings=[_r_find()], drift=[_r_note("a|b", "# x", "`y`", True)]),
        _r_obj("x.tabl.xml", "UNKNOWN", drift=[_r_note("", "", "", False)])])
    add("drift_only_one", objects=[_r_obj("ZCL_A", drift=[_r_note("f.xml", "only", "nur")])])
    for i, (en, de) in enumerate([("", ""), ("only en", ""), ("", "nur de"), ("both", "beide"), (" ", " "), ("a|b", "# c"),
                                  ("x" * 5000, "y")]):
        add(f"not_audited_{i}", objects=[_r_obj("ZCL_A", en=en, de=de), _r_obj("x.devc.xml", "UNKNOWN", "unchanged", "pass",
                                                                              en=en, de=de)])
    add("policy_empty", policy_result={"profile_name": "", "dropped": []})
    add("policy_dropped", policy_result={"profile_name": "default", "dropped": [
        {"rule_id": "DR-SUP-001", "tag": "sup:CI_NOORDER", "obj_name": "ZCL_A"},
        {"rule_id": "", "tag": "", "obj_name": ""},
        {"rule_id": "R|1", "tag": "a b", "obj_name": "# x\n`y`"},
        {"rule_id": "DR-SUP-001", "tag": "sup:CI_NOORDER", "obj_name": "ZCL_A"}]})
    add("footer_empty", footer={"app_version": "", "rule_catalog_version": "", "input_sha256_old": "",
                                "input_sha256_new": "", "timestamp_utc": "", "serializer_warnings_en": [],
                                "serializer_warnings_de": []})
    add("footer_full", footer={"app_version": "9.9.9", "rule_catalog_version": "2026-08-17.1", "input_sha256_old": "a" * 64,
                               "input_sha256_new": "b" * 64, "timestamp_utc": "2026-11-22T10:00:00Z",
                               "serializer_warnings_en": ["w1", "w2 | x", ""], "serializer_warnings_de": ["x1", "", "x3 `c`"]})
    add("footer_warnings_en_only", footer={"app_version": "v", "rule_catalog_version": "", "input_sha256_old": "x",
                                           "input_sha256_new": "", "timestamp_utc": "t", "serializer_warnings_en": ["only en"],
                                           "serializer_warnings_de": []})
    add("footer_warnings_de_only", footer={"app_version": "v", "rule_catalog_version": "c", "input_sha256_old": "",
                                           "input_sha256_new": "y", "timestamp_utc": "", "serializer_warnings_en": [],
                                           "serializer_warnings_de": ["nur de"]})
    nasty = ["", "a|b", "# head", "`code`", "```", "<b>x</b>", "a\nb", "a\r\nb", "x\n", "  x  ", "\U0001F600", "W" + chr(0xE4) + "ve " + _R_EM + " 1",
             "x" * 3000, "constructor", "[l](http://x)", "| a | b |"]
    for i, n in enumerate(nasty):
        add(f"names_{i}", wave_name=n, producer_declared=n,
            objects=[_r_obj(n, "CLAS", "changed", "review", [_r_find(rule=n, title=(n, n), file=n, line=(1, 1), detail=(n, n))],
                            drift=[_r_note(n, n, n, True)], en=n, de=n)],
            policy_result={"profile_name": n, "dropped": [{"rule_id": n, "tag": n, "obj_name": n}]},
            footer={"app_version": n, "rule_catalog_version": n, "input_sha256_old": n, "input_sha256_new": n, "timestamp_utc": n,
                    "serializer_warnings_en": [n], "serializer_warnings_de": [n]})
    objs = []
    for t in ("CLAS", "INTF", "PROG", "FUGR", "UNKNOWN"):
        for c in ("changed", "new", "deleted", "unchanged"):
            for v in ("pass", "review", "fail"):
                objs.append(_r_obj(f"Z_{t}_{c}_{v}", t, c, v, [_r_find(severity="info")] if v == "fail" else []))
    for wv in ("pass", "review", "fail"):
        add(f"matrix_{wv}", wave_verdict=wv, objects=objs)
    add("order", objects=[_r_obj("ZZZ", findings=[_r_find("DR-9", "info"), _r_find("DR-1", "fail")]), _r_obj("AAA", "INTF"),
                          _r_obj("ZZZ", findings=[_r_find("DR-5", "review")]), _r_obj("mmm", "PROG", findings=[_r_find("DR-0")])])
    return cases


def _r_expect() -> dict[str, list[tuple[str, str]]]:
    """Facts the reference must render for some cases: (language, text that must occur). `report_cases` names the
    cases; a case that is not here is checked for nothing but being rendered in both languages."""
    em, en = _R_EM, _R_EN
    return {
        "empty": [("en", f"- Wave: {em}\n"), ("en", f"- Producer (declared): {em} ("), ("en", "## Verdict Overview\n\nNo objects in this wave."),
                  ("en", f"| Timestamp (UTC) | {em} |\n\nSerializer warnings:\n- None."), ("de", "Keine Objekte in dieser Welle.")],
        "empty_named": [("en", "- Wave: Wave 1\n"), ("en", "- Producer (declared): SmartShift ("), ("en", "**REVIEW** (_rule-based")],
        "verdict_fail": [("en", "- Wave:  \n"), ("en", f"| Findings {em} FAIL | 7 |"), ("en", f"| Findings {em} INFO | 9 |"),
                         ("de", f"| Befunde {em} FEHLGESCHLAGEN | 7 |")],
        "stats_extremes": [("en", "| Objects new | 1000000000000 |"), ("en", "| Objects changed | -1 |")],
        "producer_0": [("en", "Producer (declared): SAP CCM agent (")],
        "producer_6": [("en", "Producer (declared): Not declared (")],
        "producer_7": [("en", f"Producer (declared): {em} (")],
        "producer_8": [("en", "Producer (declared): SMARTSHIFT (")],
        "producer_9": [("en", "Producer (declared): constructor (")],
        "producer_10": [("en", "Producer (declared):  unknown (")],
        "severities": [("en", f"#### DR-A {em} Title"), ("en", "- Location: `a.clas.abap`, line 1\n"),
                       ("en", f"- Location: `b.clas.abap`, lines 2{en}5\n"), ("en", "- Location: line 7\n"),
                       ("en", "- Location: `d.clas.abap`\n"), ("en", "### Unknown x.devc.xml"), ("de", "### Unbekannt x.devc.xml"),
                       ("en", "- _derived rule_"), ("de", "- Match-Konfidenz: nicht zugeordnet")],
        "counts": [("en", "| ZCL_COUNTS | CLAS | Changed | PASS | 4/3/7 |")],
        "location_3_1": [("en", f"- Location: `zcl_a.clas.abap`, lines 10{en}12\n")],
        "location_4_1": [("en", f"- Location: `zcl_a.clas.abap`, lines 10{en}9\n")],
        "location_2_1": [("en", "- Location: `zcl_a.clas.abap`, line 10\n")],
        "location_5_1": [("en", "- Location: `zcl_a.clas.abap`\n")],
        "location_6_0": [("en", "- Location: line -1\n")],
        "location_8_0": [("en", f"- Location: lines 3{en}-2\n")],
        "location_0_0": [("en", "- Severity: **FAIL**\n\n##")],
        "anchors": [("en", "- Documentation anchors:\n  - SAP Note 1785057"), ("en", "  - unknown reference (no_such_key)"),
                    ("en", "  - unknown reference ()"), ("en", "  - unknown reference (constructor)"),
                    ("en", "  - unknown reference (NOTE_1785057)"), ("de", "  - unbekannte Referenz (no_such_key)")],
        "findings_none": [("en", "## Findings\n\nNo findings in this wave.\n\n## Format Drift Notes")],
        "drift": [("en", f"### CLAS ZCL_A\n- `zcl_a.clas.xml`: serializer_version mismatch (downgraded FAIL{chr(0x2192)}REVIEW)\n- `zcl_a.clas.json`: AFF switch\n\n###"),
                  ("en", "### Unknown x.tabl.xml\n- ``:\n\n## Inventoried, not audited"), ("de", "- `zcl_a.clas.json`: AFF-Wechsel\n")],
        "not_audited_0": [("en", "## Inventoried, not audited\n\nNo inventoried-but-not-audited objects.")],
        "not_audited_4": [("en", "- **CLAS ZCL_A**:  \n")],
        "policy_dropped": [("en", "| DR-SUP-001 | sup:CI_NOORDER | ZCL_A |\n|  |  |  |"), ("en", "| R|1 | a b | # x\n`y` |")],
        "footer_empty": [("en", f"| App version |  |"), ("en", f"| Rule catalog version | {em} |")],
        "footer_warnings_en_only": [("en", "\n- only en\n"), ("de", "\n- Keine.\n")],
        "footer_warnings_de_only": [("en", "\n- None.\n"), ("de", "\n- nur de\n")],
        "order": [("en", "| ZZZ | CLAS | Changed | PASS | 1/0/1 |\n| AAA | INTF"), ("en", "### CLAS ZZZ\n\n#### DR-9")],
    }


def record_report(rec: golden_recorder.Recorder) -> None:
    """`render_markdown` on `report_cases` in both languages, then on one audit with languages that are neither
    `Language.EN` nor `Language.DE`. A text that does not carry what `_r_expect` names ends the run."""
    from app.formatter import output
    from app.models.audit import WaveAudit
    from app.models.enums import Language

    cases, expect = report_cases(), _r_expect()
    names = [name for name, _ in cases]
    if len(set(names)) != len(names) or not set(expect) <= set(names):
        raise SystemExit("extra_cases: report_cases has duplicate names, or _r_expect names a case it does not have")
    for name, audit in cases:
        model = WaveAudit.model_validate(audit)
        rec.tag = f"extra:report:{name}"
        texts = {"en": output.render_markdown(model, Language.EN), "de": output.render_markdown(model, Language.DE)}
        rec.tag = None
        for lang, snippet in expect.get(name, []):
            if snippet not in texts[lang]:
                raise SystemExit(f"extra_cases: report case {name} ({lang}) does not render {snippet!r}")
    # `lang is Language.EN` is false for every other value, `"en"` and `"de"` as plain strings included (a plain `"en"`
    # renders German in the reference, and is left out here: the corpus cannot tell it from `Language.EN`).
    model = WaveAudit.model_validate(dict(cases)["severities"])
    german = output.render_markdown(model, Language.DE)
    for other in ("fr", "", "EN", "DE", "de-DE", "de"):
        rec.tag = f"extra:report:lang_{other or 'empty'}"
        if output.render_markdown(model, other) != german:  # type: ignore[arg-type]
            raise SystemExit(f"extra_cases: render_markdown with language {other!r} did not render the German report")
    rec.tag = None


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
    record_rules(rec)
    record_structure(rec)
    record_pipeline(rec)
    record_report(rec)
    rec.tag = None
    write_manifest(out_dir)
    print(f"golden: extra cases wrote {rec.written} records")


if __name__ == "__main__":
    main()
