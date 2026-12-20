#!/usr/bin/env bash
# Regenerates the golden corpus under golden/ from the read-only Python reference.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"
REF="${DRIFT_GATE_REFERENCE:-/Library/Vibes/toolkit/abap-drift-auditor}"
if [[ "$REF" != /* ]]; then REF="$PWD/$REF"; fi
# The reference is read-only: no bytecode is written anywhere, and pytest's cache is off.
export PYTHONDONTWRITEBYTECODE=1
test -z "$(git -C "$REF" status --short)" || { echo "reference working tree is not clean" >&2; exit 1; }
rm -rf "$REPO/golden"; mkdir -p "$REPO/golden/calls" "$REPO/golden/blobs"
cd "$REF"
GOLDEN_OUT="$REPO/golden" PYTHONPATH="$HERE:$REF" .venv/bin/python -m pytest -p golden_recorder -p no:cacheprovider -q
GOLDEN_OUT="$REPO/golden" PYTHONPATH="$HERE:$REF" .venv/bin/python "$HERE/extra_cases.py"
PYTHONPATH="$HERE:$REF" .venv/bin/python "$HERE/export_catalogs.py" "$REPO/src/engine/rules/data"
.venv/bin/python "$HERE/inflate_vectors.py" "$REPO/test/engine/data/inflate-vectors.json"
test -z "$(git -C "$REF" status --short)" || { echo "reference working tree changed" >&2; exit 1; }
