# Differential harnesses

The build record (`docs/build-record/progress.md`) cites differential runs of the port against the
reference that were made outside the repository, in a scratch folder that a reboot clears. This folder
keeps the scripts of those runs: the generators, the scripts that run the reference, and the comparers.
**The scripts are kept as they were used.** They are not a polished tool: they hold absolute scratch
paths, expect a scratch build of the port in a fixed place next to them or as an argument, and read data
files (generated inputs, recorded reference outputs) that are not kept here. The only change on copying:
non-ASCII characters were written as escapes (`\uXXXX` in Python and JavaScript; the Python files were
checked to have the same syntax tree before and after, the JavaScript files to parse).

Nothing here is part of the engine, the tests or `npm run golden`; `eslint.config.mjs` ignores this
folder and `tsconfig.json` does not include it.

## What every harness needs

- **The reference's interpreter**, read-only: `PY="/Library/Vibes/toolkit/abap-drift-auditor/.venv/bin/python -I -B"`
  (`-I` isolates it, `-B` writes no bytecode). The Python scripts put the reference checkout on
  `sys.path` themselves and import its modules (`app.*`, some `tests.fixture_builder`).
- **A `tsc` build of the port** (CommonJS) in a scratch folder. The form used throughout
  (`t08-archive/build.sh`, `t14-pipeline/build.sh`, `t15-report/build.sh`, `t16-api/build.sh`), with
  `REPO=/Library/Vibes/toolkit/drift-gate-forge` and `B` the build folder:

  ```sh
  cd "$REPO" && npx tsc --outDir "$B" --rootDir src/engine --module commonjs --moduleResolution node10 \
    --target es2022 --strict --skipLibCheck --lib ES2022,DOM --resolveJsonModule --esModuleInterop \
    --types node src/engine/index.ts
  ```

  That puts the engine's folders (`lang/`, `parsers/`, `engines/`, ...) directly under `$B`. The
  comparers expect it in one of three places: as an argument, as `build/` next to the script, or (Task 5
  review) as `build/src/engine/` next to the script, which a build with `--rootDir "$REPO"` gives.
- Node (the runs were made with Node 26 on macOS).

The data files of a run are written next to the scripts or to the path given as an argument. Some
generators read the archives an earlier harness generated (named below); those files are not kept.

## Harnesses

### `t05-lexer/` (Task 5: lexer, 70,000 sources)

Compares `lex` and `findBlocks` with `lex` and `find_blocks` of `app/lang/lexer.py`. The generators run
the reference themselves and write the expected result into each record.

- `fuzzgen.py <out.jsonl> <seed> <count>`: sources of 0 to 60 random fragments (ABAP keywords, literal
  and template openers, comments, pragmas, colons, commas, periods, `EXEC SQL`/`ENDEXEC` spellings, the
  Unicode hazards: Python-only whitespace, U+FEFF, U+017F, U+0264, U+01C5, a character outside the BMP).
  Records `{src, lex, blocks}`. Used for `fuzz.jsonl` (30,000) and `fuzz2.jsonl` (20,000).
- `fuzzblocks.py <out.jsonl> <seed> <count>`: sequences of block statements (IF, LOOP, SELECT variants,
  ENDSELECT, chains, native SQL). Used for `fuzz3.jsonl` (20,000).
- `fuzzcmp.js <build> <file.jsonl>`: loads `<build>/lang/lexer.js` and prints `N sources, M mismatches`.
- `pylex.py`, `pylex2.py`: print the reference's statements for the hazard cases of the hand-written
  lexer tests.

```sh
$PY fuzzgen.py fuzz.jsonl <seed> 30000; node fuzzcmp.js "$B" fuzz.jsonl
```

### `t05-review-lexer/` (Task 5 review: lexer, 15,100 inputs)

An independent generator by the reviewer: character soup, line-structured sources, `EXEC SQL` variants,
block sequences, `normalize_tokens` and `has_bigram` calls.

- `gen.py <inputs.jsonl> [seed]` writes the inputs (`inputs.jsonl` 6,800, `inputs2.jsonl` 8,300);
  `ref.py <inputs.jsonl> <expected.jsonl>` runs the reference on them.
- `cmp.js <inputs.jsonl> <expected.jsonl>`: loads the build from `build/src/engine/` next to itself
  and prints `{total, mismatches, ...}` with coverage counters.
- `cmp_review.js <build> <inputs.jsonl> <expected.jsonl>`: the same comparison, written in the final
  review of the branch, with the build folder (a `--rootDir src` build, so `<build>/engine/lang/`) as an
  argument.
- `re_ref.py` and `re_cmp.js <re_expected.json>`: every code point in 14 positions of the two lexer
  regular expressions, reference against port (the port's private RegExp objects are read from the
  compiled `lexer.js` in memory).
- `spot.py`: prints the reference's statements for the hand-written hazard cases.

```sh
$PY gen.py inputs.jsonl; $PY ref.py inputs.jsonl expected.jsonl
node cmp_review.js "$B" inputs.jsonl expected.jsonl
```

### `t07-xml-filenames/` (Task 7: XML reader, file names, function-group XML)

- XML: `gen.py <count> [seed]` and `ns_gen.py <count> <seed>` write `gen.jsonl` / `ns_gen.jsonl`
  (`{doc}`), `sweep.py` writes `sweep.jsonl` (every code point in 19 positions); `ref.py <in> <out>`
  runs `ET.fromstring`; `cmp.js <in> <out> [maxShown]` compares `parseXml` (tree or `XmlParseError`
  against `ParseError`), build in `build/` next to it.
- File names: `fn_gen.py <count> <seed>` writes `fn_gen.jsonl`; `fn_ref.py <in> <out>` runs
  `classify_filename` and `unescape_name`; `fn_cmp.js <in> <out>` compares (60,000 names).
- Function groups: `fugr_gen.py <count> <seed>` writes `fugr_gen.jsonl`; `fugr_ref.py`, `fugr_cmp.js`
  compare `parse_fugr_functions` (20,000 documents).

### `t08-archive/` (Task 8: archive reader, guard and inflater)

- `build.sh <dir>` builds the two reader modules into `<dir>/build`.
- `gen.py <out> <count> <seed>` writes `<out>.bin` (u32 length + archive, per case) and `<out>.jsonl`
  (labels); `shared_gen.py <out> <seed>` writes shared-local-header archives (fix round 1).
  `ref.py <out.bin> <ref.jsonl>` runs `parse_zip` and the route's readable-zip guard, with zipfile
  instrumented in its own process to label ZIP64, bzip2/LZMA and size-mismatch acceptances.
  `cmp.js <cases.bin> <cases.jsonl> <ref.jsonl> [maxShown]` compares `parseZip` and `validateArchive`.
- `inflate_gen.py <out> <count> <seed>` writes raw deflate streams and zlib's verdict;
  `inflate_cmp.js <out.bin> <out.jsonl> [maxShown]` compares the inflater (it writes a patched probe
  copy of the compiled `build/parsers/archiveGuard.js` next to it; the inflater has since moved to
  `inflate.ts`, so this comparer needs adapting before a re-run).

### `t10-align/` (Task 10: object matching, moved-code index, alignment; 10,000 pairs)

`gen.py <seed> <count> <out> [dense]` and `gen_micro.py <seed> <count> <out>` write archive pairs built
with the reference's `tests/fixture_builder.py`; `ref.py <out.bin> <ref.jsonl>` runs `parse_zip`,
`match_objects`, both `MovedIndex.build`s and `align_object`; `cmp.js <out.bin> <out.jsonl> <ref.jsonl>
[maxShown] [build]` compares the complete aligned objects.

### `t11-db-rules/`, `t12-rules/`, `t13-structure/` (Tasks 11 to 13: the detectors)

The same shape as Task 10, each up to its own detectors: `gen.py <out> <count> <seed>` (`gen13.py` in
Task 13), `ref.py <out.bin> <ref.jsonl>` (`ref13.py`), `cmp.js <out.bin> <out.jsonl> <ref.jsonl>
[maxShown] [build]` (`cmp13.js`), compared as complete finding lists. `t12-rules/cutgen.py` writes the
quotation-limit sweep, `t13-structure/gen_sweeps.py <out> <kind>` the test-class, nesting and
file-name sweeps, `t13-structure/rundiff.sh <name> <count> <seed>` runs generator, reference and
comparer in one go.

### `t14-pipeline/` (Task 14: whole pipeline, 5,000 waves)

- `build.sh <dir>` builds the engine into `<dir>/build`.
- `gen14.py <out> <count> <seed>`: merges one to three base waves and applies pipeline-level edits.
  **It reads the base waves of Tasks 10 to 13** (`t10/*.bin`, `t11/d*.bin`, `t12/d*.bin`,
  `t12/cut.bin`, `t13/d*.bin`, `t13/sw_*.bin` under the scratch path written in its `S`); without them
  it cannot run. Writes `<out>.bin` (old archive, new archive, config JSON per case) and `<out>.jsonl`.
- `ref14.py <out.bin> <ref.jsonl>` runs the route's archive validation and `run_audit`.
- `cmp14.js <out.bin> <out.jsonl> <ref.jsonl> [maxShown] [build]` runs `runAudit` and compares the
  complete `WaveAudit` (only `footer.app_version` may differ and must be `ENGINE_VERSION`).

```sh
$PY gen14.py r11 1000 11; $PY ref14.py r11.bin r11.ref; node cmp14.js r11.bin r11.jsonl r11.ref 3 "$B"
```

### `t15-report/` (Task 15: the Markdown report, 24,000 renders)

`build.sh <dir>`; `ref15.py <cases.bin> <out.jsonl>` runs `run_audit` and `render_markdown` in both
languages on the case files of `t14-pipeline` (and of the Task 14 review); `cmp15.js <cases.bin>
<out.jsonl> [build]` compares the port's renders as exact strings; `mut15.py <base.jsonl> <out.jsonl>
<count> <seed>` edits real audit dicts and renders them through the reference, `cmpmut15.js <out.jsonl>
[build]` compares; `runall.sh` is the loop that was run over the case files.

### `t16-api/` (Task 16: config validation and the single-object check)

`build.sh`; `cfg_gen.py` and `cfg_depth_gen.py` write `cfg_cases.json` / `cfg_depth_cases.json`
(JSON texts and pydantic's verdict, 6,308 in all); `cfg_cmp.js [cases.json]` compares
`validateWaveConfig`. `src_gen.py` reads source pairs out of the archives the generators of Tasks 11
to 13 wrote (copied to `src_bins/*.bin`, not kept) into `src_pairs.jsonl`; `src_cmp.js [fraction]`
compares `checkObjectPair` with `runAudit` on two one-file archives (no reference run: the single-object
check has no counterpart in the reference).

### `c1129-unpaired/` (catalog 2026-11-29.1: DR-DB-005, DR-OBJ-002, review-only ids)

- `gen.py <out.jsonl> <count> <seed>` (the reference's interpreter, the reference on `PYTHONPATH`):
  one class per case with one to four methods of database and other statements; the new side renames
  result targets, drops and adds conditions and ORDER BY, changes tables, adds joins, moves statements
  between methods, removes and renames methods, sometimes adds a second class. One case in a hundred
  is a method with 90 to 115 renamed SELECTs, around the reference's `UNPAIRED_LIMIT` of 100. Each line
  holds both archives and the reference's `WaveAudit`.
- `cmp.cjs <build> <out.jsonl>` runs `runAudit` on every case and compares the complete `WaveAudit`
  (only `footer.app_version` is left out). `<build>` is `npx tsc --outDir <build> --noEmit false`.

```sh
cd $REF && PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=$REF .venv/bin/python $REPO/tools/differential/c1129-unpaired/gen.py c.jsonl 3000 1129
NODE_PATH=$REPO/node_modules node $REPO/tools/differential/c1129-unpaired/cmp.cjs $B c.jsonl
```

Run on 2026-11-29 against reference `039ed42` with seeds 1129 (3,000 cases), 7 (5,000 cases) and 39
(4,000 cases): 0 different. The reference gave 15,866 DR-DB-005 and 1,398 DR-OBJ-002 findings on them;
52 cases had a doubtful twin, 71 reached the limit, 470 carried the "still present" sentence and 234 a
statement that only gained conditions. The plain statements include the forms `db_key` keys although
their head may be an internal table (`MODIFY lt FROM wa`, `DELETE lt FROM 11`, `INSERT LINES OF ...`).

**Extended on 2026-11-30 for the second and third review round** (reference `619541b`). `gen.py` now
also writes: WHERE clauses with a top-level OR and with reordered conditions; field lists; conditions
that hold a clause keyword inside a subquery or as an operand (`aufnr = @order`, `group = group`,
`cnt > up`); `OPEN CURSOR ... FOR SELECT` with and without ORDER BY; the statement forms
`sure_db_key` tells apart (host variables, client clauses, ABAP memory, `@` inside literals, string
templates with an escaped bar, comments and comment lines); and one case in ten that is nothing but
statements of one or two tables with conditions from a pool of two, renamed, shuffled and moved
between methods, with weaker and stricter extras, so that the partner of each is decided by the
rank alone. The tally printed by `gen.py` counts the branches of DR-DB-005. The seeds give other
cases than on 2026-11-29, because the generator draws more numbers per statement.

Same three seeds and counts: 0 different. The reference gave 16,383 DR-DB-005 findings (638 doubt,
368 with the top-level-OR sentence, 836 with a lost ORDER BY, 541 that only gained conditions, 384
with the "still present" sentence, 70 at the limit), 1,258 DR-OBJ-002 and 1,692 DR-DB-002 FAIL
findings. The comparison is sensitive: the port build of the second round alone differs from the
reference of the third on 602 of the 3,000 cases of seed 1129, and four builds of the second round
with one changed line each (container rank, shared-token score, OR flag, host variable) differed on
38, 138, 107 and 8 of that round's 3,000 cases. The 181 hand-written cases of the third reviewer
(`review3/` in the audit's evidence folder; CRLF, byte order marks, non-ASCII and astral
identifiers, invalid UTF-8, unterminated literals, two includes, FUGR and PROG) also give the same
audit in both engines.

Run again on 2026-11-30 against reference 743d421 (ruling C-23 withdrawn: DR-DB-005 reads a lost ORDER BY on SELECT only), same three seeds and counts: 0 different. Summed over the three seeds the reference gave 16,383 DR-DB-005 findings, 821 of them with a lost ORDER BY (`005 order lost`).

### `fixwave/` (final fix wave of the branch)

- `build.sh <outdir> <engine-src-dir>`: the build above, for any copy of `src/engine` (the wave built
  the code before its changes from `git archive a2b5d63 src` into scratch, with a `node_modules`
  symbolic link next to it, and the changed code from the repository).
- `spread_ref.py <n> <dir>` prints the reference's result for the four former spread sites (n FORMs;
  n pragmas in an empty chain element; n pragmas in a chain element; n `"#EC` lines in a chain
  element) and writes them to `<dir>`; `spread_cmp.js <build> <dir> <n>` compares the port's.
- `commas_ref.py [n ...]` prints the reference's statements for chain elements with trailing commas
  and for `DATA: x(` + n commas + `).`; `commas_time.js <build> n ...` times that shape in the port.

- `execline_ref.py n ...` and `execline_time.js <build> n ...`: one line of n times
  `EXEC SQL. ENDEXEC. `, the reference's statements and time, and the port's.
- `astral_ref.py` prints the reference's statements for the hand-written cases of the lexer test
  (characters outside the BMP and lone surrogates beside quotes, template escapes, comments, line ends
  and `EXEC SQL` remainders), as JavaScript literals.
- `gen_astral.py <out.jsonl> <seed> <count>`: the differential of the scanner's walk by code point.
  Sources of 1 to 8 lines built from fragments that put characters outside the BMP (and, rarely, lone
  surrogates) next to quotes, doubled quotes, template escapes and braces, comments, pragmas, colons,
  commas, periods and `*` in column 1, with several `EXEC SQL ... ENDEXEC.` per line; the reference's
  result is written into each record, in the format of `t05-lexer/fuzzcmp.js`, which compares.
  `astral_stats.js <file.jsonl> ...` counts what the inputs contain.

- `upper_new_vs_old.js` (written in the final review) and `lower_new_vs_old.js` compare `pyUpper` and
  `pyLower` of a build of the changed code (`build2/engine/`) with a build of the code before
  (`build/engine/`), both next to the script: every code point alone and in context, chunks of all
  code points in order, and random strings over the code points that matter.

```sh
$PY spread_ref.py 200000 ref; node spread_cmp.js "$B" ref 200000
for s in 1 2 3 4; do $PY gen_astral.py astral$s.jsonl $s 5000; node ../t05-lexer/fuzzcmp.js "$B" astral$s.jsonl; done
```

## Not kept

- Task 9 (sequence matcher, 42,000 pairs): the reference side was run by a command that was not saved,
  so the harness is incomplete and is left out.
- One-off probes, mutation scripts, cost measurements and the text-transfer scripts of Tasks 11 to 15.
