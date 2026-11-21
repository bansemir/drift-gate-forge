"""Exports the reference's static rule catalogs as ASCII JSON for the TypeScript engine.

Run by `run.sh` with the reference's interpreter (PYTHONPATH carries this directory and the
reference). Usage: export_catalogs.py <output directory>

The catalogs come from `app.rules.registry.CATALOGS`, so what is exported is exactly what the
reference's own contract test sees. Values are encoded with `jsonable.to_jsonable` (enums as
their values, tuples as arrays); a dataclass becomes a plain object with its fields in
declaration order, without the `$type` tag the golden corpus uses.

Files (JSON, `ensure_ascii=True`, one-space indent, trailing newline, so that regenerating
changes nothing):
    drift_rules.json      {"catalog_version": "...", "rules": [...]}
    doc_references.json   [...]
    suppression_ids.json  [...]
    policy_profiles.json  [...]
    report_texts.json     [...]
"""
from __future__ import annotations

import dataclasses
import json
import sys
from pathlib import Path
from typing import Any

import jsonable
from app.rules.drift_rules import CATALOG_VERSION
from app.rules.registry import CATALOGS

# Bytes never occur in the catalogs; the directory is only the encoder's blob target.
_NO_BLOBS = Path("/nonexistent-golden-blobs")


def _row(entry: Any) -> dict[str, Any]:
    if not dataclasses.is_dataclass(entry) or isinstance(entry, type):
        raise TypeError(f"catalog entry is not a dataclass instance: {type(entry)!r}")
    return {f.name: jsonable.to_jsonable(getattr(entry, f.name), _NO_BLOBS)
            for f in dataclasses.fields(entry)}


def _write(path: Path, payload: Any) -> None:
    text = json.dumps(payload, ensure_ascii=True, allow_nan=False, indent=1) + "\n"
    path.write_text(text, encoding="ascii", newline="\n")


def main(out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    expected = {"drift_rules", "doc_references", "suppression_ids", "policy_profiles",
                "report_texts"}
    if set(CATALOGS) != expected:
        raise RuntimeError(f"catalog registry changed: {sorted(CATALOGS)}")
    for name in sorted(expected):
        rows = [_row(e) for e in CATALOGS[name]]
        _write(out_dir / f"{name}.json",
               {"catalog_version": CATALOG_VERSION, "rules": rows} if name == "drift_rules"
               else rows)
        print(f"export_catalogs: {name}: {len(rows)} entries")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: export_catalogs.py <output directory>")
    main(Path(sys.argv[1]))
