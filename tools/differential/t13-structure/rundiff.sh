#!/bin/zsh
# usage: rundiff.sh <name> <count> <seed>
cd "$(dirname "$0")"
PY=/Library/Vibes/toolkit/abap-drift-auditor/.venv/bin/python
$PY -I -B gen13.py $1 $2 $3 && $PY -I -B ref13.py $1.bin $1.ref && node cmp13.js $1.bin $1.jsonl $1.ref 3 > $1.cmp.txt; tail -n +1 $1.cmp.txt | grep -E '"bad"|MISMATCH|port_detector|"cases' 
