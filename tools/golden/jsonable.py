"""Golden value encoding, shared by the recorder, the extra cases and the exporters.

The encoding is defined in the engine-port plan ("Golden value encoding"):

    bytes               {"$bytes": "<sha256>"}, content in <out>/blobs/<sha256>.bin
    set, frozenset      {"$set": [...]}, elements sorted with Python's own ordering
    dict                {"$map": [[key, value], ...]} in insertion order (tuple key -> array)
    dataclass           {"$type": "ClassName", <field>: <value>, ...} in field order
    pydantic model      model_dump(mode="json")
    Enum                its value
    tuple, list         array
    None, bool, str     themselves
    int                 itself (only within the IEEE-754 safe range, so JS reads it exactly)
    float               itself (finite only; json writes the shortest round-trip repr)

Anything else raises `TypeError`. The encoder never falls back to `str()`: a value it does
not know is a value the TypeScript replay would not know either.

A call record is one JSON line:
    {"id": <sha1 of the encoded args>, "tag": ..., "args": [...], "result": ..., "raises": ...}
Record files are pure ASCII (`ensure_ascii=True`: every non-ASCII character is a `\\uXXXX`
escape), so no tool on the way can normalise a hazard character such as U+00A0 or U+2028,
and they are read back by splitting on `\\n` only, never with `str.splitlines()`. The id is
computed over the canonical UTF-8 form of the arguments (`call_id`), so it does not depend
on how the file escapes them.
Records are de-duplicated by `id` per call name. A repeated `id` must carry the same result:
the replay assumes every recorded function is a pure function of its recorded arguments, so
a repeat with a different result is reported loudly instead of being dropped silently.
"""
from __future__ import annotations

import dataclasses
import enum
import hashlib
import json
import math
from pathlib import Path
from typing import Any

import pydantic

#: Largest integer a JavaScript number represents exactly.
MAX_SAFE_INT = 2**53 - 1

#: Blob files already present, per blob directory (avoids a stat per encoded `bytes`).
_BLOBS_WRITTEN: dict[Path, set[str]] = {}

#: Per (out_dir, call name): id -> digest of (result, raises) of the record already written.
_SEEN: dict[tuple[Path, str], dict[str, str]] = {}


def _dumps(value: Any, *, sort_keys: bool = False) -> str:
    """Compact, ASCII-only JSON (non-ASCII characters become `\\uXXXX` escapes)."""
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=sort_keys,
                      separators=(",", ":"))


def read_lines(path: Path) -> list[str]:
    """The records of one JSONL file: ASCII text split on `\\n` only, one record per line."""
    text = path.read_text(encoding="ascii")
    if not text:
        return []
    lines = text.split("\n")
    if lines[-1] != "" or "" in lines[:-1]:
        raise ValueError(f"golden: {path} is not one record per newline-terminated line")
    return lines[:-1]


def _blob(data: bytes, blob_dir: Path) -> dict[str, str]:
    digest = hashlib.sha256(data).hexdigest()
    written = _BLOBS_WRITTEN.setdefault(blob_dir, set())
    if digest not in written:
        path = blob_dir / f"{digest}.bin"
        if not path.exists():
            blob_dir.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        written.add(digest)
    return {"$bytes": digest}


def to_jsonable(value: Any, blob_dir: Path) -> Any:
    """Encode one Python value of the reference into the golden JSON shape (see module doc)."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, enum.Enum):                    # before str/int: str- and int-Enums
        return to_jsonable(value.value, blob_dir)
    kind = type(value)
    if kind is str:
        return value
    if kind is int:
        if abs(value) > MAX_SAFE_INT:
            raise TypeError(f"golden encoding: int {value} is outside the exact JS range")
        return value
    if kind is float:
        if not math.isfinite(value):
            raise TypeError(f"golden encoding: non-finite float {value!r}")
        return value
    if kind is bytes:
        return _blob(value, blob_dir)
    if kind is list or kind is tuple:
        return [to_jsonable(v, blob_dir) for v in value]
    if kind is dict:
        return {"$map": [[to_jsonable(k, blob_dir), to_jsonable(v, blob_dir)]
                         for k, v in value.items()]}
    if kind is set or kind is frozenset:
        return {"$set": [to_jsonable(v, blob_dir) for v in sorted(value)]}
    if isinstance(value, pydantic.BaseModel):
        return value.model_dump(mode="json")
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        out: dict[str, Any] = {"$type": kind.__name__}
        for f in dataclasses.fields(value):
            out[f.name] = to_jsonable(getattr(value, f.name), blob_dir)
        return out
    raise TypeError(f"golden encoding: unsupported type {kind.__module__}.{kind.__qualname__}")


def call_id(args_json: Any) -> str:
    """sha1 over the encoded arguments, keys sorted, so equal inputs share one id.

    Defined over the canonical UTF-8 text (`ensure_ascii=False`), as the plan specifies, and
    therefore independent of the ASCII escaping used in the record files.
    """
    text = json.dumps(args_json, sort_keys=True, ensure_ascii=False, allow_nan=False)
    return hashlib.sha1(text.encode("utf-8")).hexdigest()


def _outcome_digest(result_json: Any, raises: str | None) -> str:
    return hashlib.sha1(_dumps([result_json, raises], sort_keys=True).encode("utf-8")).hexdigest()


def _seen(out_dir: Path, name: str) -> dict[str, str]:
    """Ids already in `calls/<name>.jsonl` -- loaded once per process, so a second process
    (the extra cases after the pytest run) de-duplicates against the first one's records."""
    key = (out_dir, name)
    seen = _SEEN.get(key)
    if seen is None:
        seen = {}
        path = out_dir / "calls" / f"{name}.jsonl"
        if path.exists():
            for line in read_lines(path):
                rec = json.loads(line)
                seen[rec["id"]] = _outcome_digest(rec["result"], rec["raises"])
        _SEEN[key] = seen
    return seen


def append_call(out_dir: Path, name: str, tag: str, args: list[Any], result: Any,
                raises: str | None) -> bool:
    """Append one record (already-encoded `args` and `result`) unless its id is known.

    Returns True when a line was written. A known id with a different outcome raises
    `RuntimeError`: the function is then not a pure function of its recorded arguments
    and no replay could be trusted.
    """
    if raises is not None and result is not None:
        raise ValueError("a record that raised carries no result")
    cid = call_id(args)
    digest = _outcome_digest(result, raises)
    seen = _seen(out_dir, name)
    known = seen.get(cid)
    if known is not None:
        if known != digest:
            raise RuntimeError(
                f"golden: {name} returned a different outcome for recorded arguments "
                f"{cid} (tag {tag}) -- the call is not a pure function of its arguments")
        return False
    record = {"id": cid, "tag": tag, "args": args, "result": result, "raises": raises}
    calls_dir = out_dir / "calls"
    calls_dir.mkdir(parents=True, exist_ok=True)
    with (calls_dir / f"{name}.jsonl").open("a", encoding="ascii", newline="\n") as fh:
        fh.write(_dumps(record) + "\n")
    seen[cid] = digest
    return True
