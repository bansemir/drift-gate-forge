"""Extra golden cases: hazard inputs, whole waves, the demo wave stage by stage, XML trees.

Run by `run.sh` with the reference's interpreter after the reference's own tests have run
under the recorder plugin. It installs the same wrappers (`golden_recorder.install`), so its
records land in the same files, de-duplicated against the test-run records, and are tagged
`extra:text:<n>`, `extra:archive:<name>`, `extra:wave:<name>`, `extra:stage:<name>[:...]`,
`extra:xml:<name>` and `extra:fugr:<name>`. At the end it completes `MANIFEST.json`.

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
import subprocess
import warnings
import xml.etree.ElementTree as ET
import zipfile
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
    rec.tag = None
    write_manifest(out_dir)
    print(f"golden: extra cases wrote {rec.written} records")


if __name__ == "__main__":
    main()
