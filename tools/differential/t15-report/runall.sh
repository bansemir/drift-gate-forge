#!/bin/zsh
S=/private/tmp/claude-501/-Library-Vibes-toolkit/993645c6-e120-4ee2-8cae-88b7f9232a10/scratchpad
R=/Library/Vibes/toolkit/abap-drift-auditor/.venv/bin/python
cd $S/t15/diff
for b in $S/t14/diff/r11 $S/t14/diff/r12 $S/t14/diff/r13 $S/t14/diff/r14 $S/t14/diff/r15 $S/t14-review/diff/r11 $S/t14-review/diff/r12 $S/t14-review/diff/r13 $S/t14-review/diff/r14 $S/t15/diff/g16 $S/t15/diff/g17 $S/t15/diff/g18; do
  n=$(echo $b | sed 's#.*/\(t14-review\|t14\|t15\)/diff/#\1_#')
  $R -I -B ref15.py $b.bin $n.jsonl 2> $n.ref.log
  echo "== $n"; node cmp15.js $b.bin $n.jsonl
done
