"""Golden recorder: wraps the reference's public functions and records every call.

Loaded into the reference's own test run as a pytest plugin (`-p golden_recorder`) and,
through `install()`, by `extra_cases.py`. The reference itself is never modified: the
wrappers replace module attributes inside this process only.

What is recorded, and what deliberately is not:

* A wrapper replaces the module attribute, so it sees every caller that looks the name up
  at call time -- test modules (imported after `pytest_configure`), `verdict_mod.x(...)`
  style calls, the detector registry, module globals of the defining module. A caller that
  bound the name at import time (`from app.lang.lexer import lex` inside `app/`) keeps the
  original; `install()` imports every reference module first so this split is the same in
  every run. `extra_cases.py` covers those internal stages explicitly.
* Arguments are encoded *before* the call (a callee may mutate them), the result right
  after it returns (a caller may mutate it later).
* Records taken while a test uses the `monkeypatch` fixture are not kept: such a test runs
  the reference with replaced internals, so its outcomes are not the reference's.
* `zipfile` stamps the wall clock into archive members. Its clock is pinned to the ZIP
  epoch (1980-01-01 00:00:00) inside this process, so archive bytes, their SHA-256 and the
  record ids are identical in every run.
"""
from __future__ import annotations

import difflib
import functools
import importlib
import inspect
import json
import os
import pkgutil
import sys
import time
import zipfile
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import jsonable
import pytest

#: (module, attribute) pairs whose function is replaced by a recording wrapper; the
#: record name is the attribute name.
FUNCTIONS: tuple[tuple[str, str], ...] = (
    ("app.lang.normalizer", "normalize_tokens"),
    ("app.lang.lexer", "lex"),
    ("app.lang.lexer", "find_blocks"),
    ("app.lang.lexer", "has_bigram"),
    ("app.lang.containers", "split_containers"),
    ("app.lang.where_clause", "conjuncts"),
    ("app.lang.where_clause", "db_key"),
    ("app.parsers.filename_logic", "unescape_name"),
    ("app.parsers.filename_logic", "classify_filename"),
    ("app.parsers.fugr_xml", "parse_fugr_functions"),
    ("app.parsers.zip_reader", "parse_zip"),
    ("app.parsers.serializer_guard", "guard_families"),
    ("app.engines.object_matcher", "match_objects"),
    ("app.engines.align", "align_object"),
    ("app.engines.align", "fail_capable"),
    ("app.engines.policy", "apply_policy"),
    ("app.engines.verdict", "object_verdict"),
    ("app.engines.pipeline", "run_audit"),
    ("app.formatter.output", "render_markdown"),
)

#: The registry keys the pinned reference defines (one `detector__<key>` record file each).
DETECTOR_KEYS = frozenset({
    "db_order_by", "db_where_conjunct", "sig_fugr", "auth_count", "lock_count",
    "txn_commit_in_select", "sup_new", "hyg_encoding", "hyg_family", "str_renamed",
    "side_deleted", "met_changed",
    "db_unpaired", "side_new",          # catalog 2026-11-29.1
})


class _PinnedZipClock:
    """Stands in for the `time` module inside `zipfile` only.

    `zipfile` reads the clock in exactly two places -- `writestr()` with a name
    (`time.localtime(time.time())`) and `ZipInfo.from_file()` (`time.localtime(mtime)`) --
    and keeps only the first six fields. Both now yield the ZIP epoch; everything else is
    the real `time` module.
    """

    EPOCH = time.struct_time((1980, 1, 1, 0, 0, 0, 1, 1, -1))

    def time(self) -> float:
        return 315532800.0                               # 1980-01-01T00:00:00Z

    def localtime(self, secs: float | None = None) -> time.struct_time:
        return self.EPOCH

    def __getattr__(self, name: str) -> Any:
        return getattr(time, name)


def pin_zip_clock() -> None:
    if not isinstance(zipfile.time, _PinnedZipClock):   # type: ignore[attr-defined]
        zipfile.time = _PinnedZipClock()                # type: ignore[attr-defined]


def import_reference() -> None:
    """Import every module of the reference's `app` package, in a fixed (sorted) order."""
    app = importlib.import_module("app")
    for info in sorted(pkgutil.walk_packages(app.__path__, "app."), key=lambda m: m.name):
        importlib.import_module(info.name)


class Recorder:
    """Writes call records into `out_dir`; `tag` names the current test or extra case."""

    def __init__(self, out_dir: Path) -> None:
        self.out_dir = out_dir
        self.blob_dir = out_dir / "blobs"
        self.tag: str | None = None
        self.enabled = True
        self.written = 0
        self.wrappers: dict[str, Callable[..., Any]] = {}

    def active(self) -> bool:
        return self.enabled and self.tag is not None

    def encode(self, value: Any) -> Any:
        return jsonable.to_jsonable(value, self.blob_dir)

    def write(self, name: str, args_json: list[Any], result_json: Any,
              raises: str | None = None) -> None:
        assert self.tag is not None
        if jsonable.append_call(self.out_dir, name, self.tag, args_json, result_json, raises):
            self.written += 1

    def wrap(self, name: str, fn: Callable[..., Any]) -> Callable[..., Any]:
        """A transparent wrapper that records `name` calls, then behaves exactly like `fn`."""
        signature = inspect.signature(fn)
        recorder = self

        @functools.wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            if not recorder.active():
                return fn(*args, **kwargs)
            bound = signature.bind(*args, **kwargs)
            bound.apply_defaults()
            if bound.kwargs:
                raise TypeError(f"golden: {name} takes keyword-only arguments; "
                                "a record holds positional arguments only")
            args_json = recorder.encode(list(bound.args))
            try:
                result = fn(*args, **kwargs)
            except Exception as exc:
                recorder.write(name, args_json, None, type(exc).__name__)
                raise
            recorder.write(name, args_json, recorder.encode(result))
            return result

        self.wrappers[name] = wrapper
        return wrapper

    @contextmanager
    def internal(self, module: Any, attr: str, name: str) -> Iterator[None]:
        """Temporarily route a name bound at import time in `module` through the wrapper."""
        original = getattr(module, attr)
        setattr(module, attr, self.wrappers[name])
        try:
            yield
        finally:
            setattr(module, attr, original)


def _replace(module_name: str, attr: str, recorder: Recorder, name: str) -> None:
    module = sys.modules[module_name]
    fn = getattr(module, attr)
    if getattr(fn, "__wrapped__", None) is not None:
        raise RuntimeError(f"golden: {module_name}.{attr} is already wrapped")
    setattr(module, attr, recorder.wrap(name, fn))


def _install_sequence_matcher(recorder: Recorder) -> None:
    """`app.engines.align.SequenceMatcher` becomes a subclass that records its construction
    as `sequence_matcher`: args `[a, b]`, result the four values the port must reproduce."""
    align = sys.modules["app.engines.align"]
    if align.SequenceMatcher is not difflib.SequenceMatcher:
        raise RuntimeError("golden: app.engines.align.SequenceMatcher is not difflib's")

    class RecordingSequenceMatcher(difflib.SequenceMatcher):  # type: ignore[type-arg]
        def __init__(self, isjunk: Any = None, a: Any = "", b: Any = "",
                     autojunk: bool = True) -> None:
            super().__init__(isjunk, a, b, autojunk)
            if not recorder.active():
                return
            if isjunk is not None or autojunk:
                raise RuntimeError("golden: the port reproduces SequenceMatcher only with "
                                   "isjunk=None and autojunk=False")
            args_json = recorder.encode([a, b])
            result = {
                "ratio": self.ratio(),
                "quick_ratio": self.quick_ratio(),
                "real_quick_ratio": self.real_quick_ratio(),
                "opcodes": recorder.encode(self.get_opcodes()),
            }
            recorder.write("sequence_matcher", args_json, result)

    RecordingSequenceMatcher.__name__ = "SequenceMatcher"
    RecordingSequenceMatcher.__qualname__ = "SequenceMatcher"
    align.SequenceMatcher = RecordingSequenceMatcher


def _install_moved_index(recorder: Recorder) -> None:
    """`MovedIndex.build(side)` records `moved_index_build`: args `[side]`, result the
    index's statement set (`{"$set": [...]}`)."""
    from app.engines.moved_index import MovedIndex

    build = MovedIndex.__dict__["build"].__func__

    @functools.wraps(build)
    def recording_build(cls: type, side: Any) -> Any:
        if not recorder.active():
            return build(cls, side)
        args_json = recorder.encode([side])
        try:
            index = build(cls, side)
        except Exception as exc:
            recorder.write("moved_index_build", args_json, None, type(exc).__name__)
            raise
        recorder.write("moved_index_build", args_json, recorder.encode(index._hashes))
        return index

    MovedIndex.build = classmethod(recording_build)  # type: ignore[method-assign,assignment]


def _install_detectors(recorder: Recorder) -> None:
    """Wrap every registry entry and the module attribute of the same function with one
    and the same wrapper object, so registry and module stay identical."""
    from app.engines.detectors import DETECTOR_REGISTRY, load_all

    load_all()
    if set(DETECTOR_REGISTRY) != DETECTOR_KEYS:
        raise RuntimeError(f"golden: unexpected detector keys {sorted(DETECTOR_REGISTRY)}")
    for key, fn in list(DETECTOR_REGISTRY.items()):
        module = sys.modules[fn.__module__]
        if getattr(module, fn.__name__) is not fn:
            raise RuntimeError(f"golden: {fn.__module__}.{fn.__name__} is not the "
                               f"registered detector {key}")
        wrapper = recorder.wrap(f"detector__{key}", fn)
        DETECTOR_REGISTRY[key] = wrapper
        setattr(module, fn.__name__, wrapper)


def install(out_dir: Path) -> Recorder:
    """Pin the ZIP clock, import the reference and install every recording wrapper."""
    pin_zip_clock()
    import_reference()
    recorder = Recorder(out_dir)
    for module_name, attr in FUNCTIONS:
        _replace(module_name, attr, recorder, attr)
    _install_detectors(recorder)
    _install_sequence_matcher(recorder)
    _install_moved_index(recorder)
    return recorder


# --- pytest plugin ---------------------------------------------------------------------

_STATE: dict[str, Any] = {"recorder": None, "passed": 0, "unrecorded": []}


def _recorder() -> Recorder:
    recorder = _STATE["recorder"]
    assert isinstance(recorder, Recorder)
    return recorder


def pytest_configure(config: pytest.Config) -> None:
    out = os.environ.get("GOLDEN_OUT")
    if not out:
        raise pytest.UsageError("golden_recorder: set GOLDEN_OUT to the corpus directory")
    _STATE["recorder"] = install(Path(out))


@pytest.hookimpl(wrapper=True)
def pytest_make_collect_report(collector: pytest.Collector) -> Any:
    """Calls made while a test module is imported are tagged with the module."""
    recorder = _recorder()
    recorder.tag, recorder.enabled = f"collect:{collector.nodeid}", True
    try:
        return (yield)
    finally:
        recorder.tag = None


@pytest.hookimpl(wrapper=True)
def pytest_runtest_protocol(item: pytest.Item, nextitem: pytest.Item | None) -> Any:
    """The tag is the test's node id for its setup, call and teardown (so a module-scoped
    fixture set up for this test is attributed to it, too)."""
    recorder = _recorder()
    recorder.tag = item.nodeid
    recorder.enabled = "monkeypatch" not in getattr(item, "fixturenames", ())
    if not recorder.enabled:
        _STATE["unrecorded"].append(item.nodeid)
    try:
        return (yield)
    finally:
        recorder.tag, recorder.enabled = None, True


def pytest_runtest_logreport(report: pytest.TestReport) -> None:
    if report.when == "call" and report.passed:
        _STATE["passed"] += 1


def pytest_terminal_summary(terminalreporter: Any) -> None:
    recorder = _recorder()
    terminalreporter.write_line(f"golden: {recorder.written} records written")
    for nodeid in _STATE["unrecorded"]:
        terminalreporter.write_line(f"golden: not recorded (uses monkeypatch): {nodeid}")


def pytest_sessionfinish(session: pytest.Session, exitstatus: int) -> None:
    """Leave the passed count for `extra_cases.py`, which completes the manifest."""
    if exitstatus != 0:
        return
    manifest = _recorder().out_dir / "MANIFEST.json"
    with manifest.open("w", encoding="ascii", newline="\n") as fh:
        fh.write(json.dumps({"reference_tests_passed": _STATE["passed"]}, ensure_ascii=True)
                 + "\n")
