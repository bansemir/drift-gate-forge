# Progress ledger

## 2026-11-21 — Task 1: repository scaffold

Toolchain scaffolded on branch `feat/engine-port`. Installed versions: Node v26.8.2, npm 11.19.1, typescript 5.9.3, vitest 5.1.1, eslint 10.15.0, typescript-eslint 8.73.0, @types/node 22.20.5, fflate 0.8.3, saxes 6.0.0. The package is CommonJS-format (no `"type"` field, extensionless relative imports).

Deviations from the brief, both toolchain-only:

- `typescript` is pinned to `^5.9` (installed 5.9.3), not the latest 6.0.3. TypeScript 6 no longer loads `@types/node` automatically (`types` defaults to `[]`), so `node:fs` imports in tests failed `tsc`; the brief fixes the `tsconfig.json` option list exactly, so the compiler was pinned instead of adding a `types` option.
- `vitest.config.ts` uses `module.exports` instead of `export default`: with no `"type"` field in `package.json`, an ESM-syntax config makes Vite print a native-config-loader warning on every run.

## 2026-11-21 — Task 1 amendment

`@types/node` pinned to `^22` (installed 22.20.5): the app runs on Forge's Node 22/24 runtimes and no feature newer than Node 22 may be used, so Node 26 typings are not allowed to mask such use. `typescript` `^5.9` and the CommonJS `vitest.config.ts` were accepted in review.

## 2026-11-21 — Task 2: golden recorder and corpus

`npm run golden` runs the reference's own 334 tests under a recording pytest plugin, then a script of extra cases, and writes `golden/` (1,786 call records under 33 call names, 587 blobs; 14.9 MB of file content). Every later task is accepted by replaying these records. The reference is untouched: the wrappers replace module attributes inside the recording process only, no bytecode is written (`PYTHONDONTWRITEBYTECODE=1`), pytest's cache is off, and `run.sh` checks the reference's `git status` before and after.

Decisions the plan left open:

- **Reproducible archives.** `zipfile` stamps the wall clock into every member, so archive bytes, their SHA-256, blob names and call ids changed on every run. The recorder replaces the `time` module seen by `zipfile` with one whose clock reads 1980-01-01 00:00:00 (the ZIP epoch), in its own process only. No test outcome changes.
- **Which calls are recorded.** A wrapper replaces the module attribute, so it sees every caller that looks the name up at call time: test modules, `verdict_mod.object_verdict(...)`, the detector registry, and globals of the defining module (`classify_filename` → `unescape_name`, `find_blocks` → `has_bigram`). Code inside the reference that bound a name at import time keeps the original. All reference modules are imported before wrapping, so this split is the same in every run.
- **Tags.** The plan asked for an autouse fixture; the recorder sets the tag in a `pytest_runtest_protocol` hook wrapper instead, so a module-scoped fixture (the demo-wave audit in `test_integration_demo_wave.py`) is attributed to the test that set it up rather than to the previous test.
- **Tests that monkeypatch are not recorded.** Three tests use `monkeypatch`; while one runs, no record is kept, because the reference then runs with replaced internals (`test_opaque_never_enters_db_pairing_even_if_db_key_regresses` replaces `align.db_key`). The other two patch only HTTP size limits and reject the upload before the engine runs; with recording enabled they produce no records at all, so the rule costs nothing there. The excluded test would have contributed seven records, one of them an `align_object` result computed with the replaced `db_key`.
- **Purity check.** A repeated call id must come with the same result, else the run fails. The replay assumes each recorded function is a pure function of its recorded arguments; this makes that assumption checked rather than hoped for.
- **Arguments and results.** Arguments are encoded before the call (a callee may mutate them), the result right after it returns. Keyword arguments are bound to positions with the function's signature. `sequence_matcher` records `[a, b]` and a plain object `{ratio, quick_ratio, real_quick_ratio, opcodes}` (not a `$map`), and refuses any matcher built with a junk function or with `autojunk` on.
- **`normalize_tokens`.** No test calls it directly, so the test run yields no records for it. During the 14 `extra:text` cases the lexer's own import-time binding is routed through the wrapper, recording the raw token lists the lexer really passes.
- **Stage records mirror the pipeline.** `extra:stage` walks the per-object body of `run_audit` for the demo pair and its swap, using the pipeline's own private helpers (`_degradation`, `_apply_degradation`, `_downgrade_fail`) so that `apply_policy` receives exactly what it receives inside `run_audit`; unchanged objects get only `object_verdict([])`, as in the pipeline.
- **One cap.** `fail_capable` is recorded per aligned container only for the first pair of each distinct match confidence (74 records instead of 318, 0.5 MB instead of 2.6 MB). The function reads nothing but `container.match` and `pair.confidence`, and every combination present in the demo is still covered. `has_bigram(tokens, "COMMIT", "WORK")` is called for all 281 aligned statements of each wave (113 distinct records after de-duplication); no cap was needed.
- **Hazard archives use their own object names**, so that none coincides byte for byte with an archive a test already parses; a coincidence would de-duplicate the `extra:archive` record away.
- **Hash seed.** The corpus was generated with a random seed and with `PYTHONHASHSEED` 0, 4242 and 987654321: all four are byte-identical, so no recorded value depends on set iteration order. The seed is deliberately not pinned in `run.sh`, so that a future dependence on it would show up as a changed corpus.

Observations about the reference:

- The reference's `footer.app_version` is `0.1.0` (installed package metadata), the same string as `ENGINE_VERSION`.
- `run_audit` leaves `footer.timestamp_utc` empty; only the HTTP route sets it, after the call, so no timestamp reaches the corpus.
- The archive bytes depend on the zlib build that CPython links against; on this machine the corpus is reproducible, a machine with another zlib may produce different blob hashes for the same archives.

## 2026-11-21 — Task 2 review fix: Unicode hazard inputs restored, corpus written as ASCII

Review verdict: one Important finding. Two of the 14 `extra:text` hazard sources had lost their point. Source 2 was meant to be `DATA` + U+00A0 (no-break space) + `lv_a TYPE i.`, and source 11 `WRITE 'x'.` + U+2028 (line separator) + `WRITE 'y'.`. Both arrived as plain ASCII spaces. The task brief carried the two characters raw and invisible, and somewhere between brief and source file they were normalised to spaces. Nothing noticed, because the manifest test only counts tags. These were the only hazards about Unicode whitespace and line separators, which is where Python's `str.isspace()`, `strip()` and `split()` and their JavaScript counterparts diverge.

The same thing nearly happened again during the fix. The editing tool decoded the `\uXXXX` escapes typed into it back into raw characters. The values were right but the file was not ASCII; it was caught by a byte scan and rewritten by a script.

What changed:

- **Hazard sources are ASCII-only.** Every character of `EXTRA_SOURCES` outside printable ASCII is written as a Python escape (`\u00a0`, `\u2028`, `\u01c5`, the umlauts, `\u00df`, `\u00b5`), and all files under `tools/golden/` are ASCII. The list was checked to be equal, string for string, to the brief's.
- **A guard fails the run if a hazard is lost.** `check_hazard_sources()` runs first in `extra_cases.py`. For each source it compares the exact set of code points outside printable ASCII against a table written with `\N{...}` names: the umlauts, `\N{MICRO SIGN}`, `\N{NO-BREAK SPACE}`, tab, CR, `\N{LINE SEPARATOR}` and U+01C5. Every other source must have none.
- **The corpus files are pure ASCII.** Records and `MANIFEST.json` are written with `ensure_ascii=True`, so a non-ASCII character becomes a `\uXXXX` escape that no tool can normalise. The readers (`jsonable.read_lines`) read ASCII and split on `\n` only, never with `splitlines()`.
- **Call ids are unchanged.** An id is still sha1 over the canonical UTF-8 form of the arguments (`ensure_ascii=False`, as the plan specifies), so it does not depend on how the file escapes them. Every record whose input did not change kept its id and its value. Only the four records built from the two restored sources are new: `lex` for sources 2 and 11, and `find_blocks` and `split_containers` for source 2.
- **New test.** `golden-manifest.test.ts` checks that the `extra:text` lex records contain U+00A0, U+2028 and U+01C5, and that every file in `golden/calls` and `MANIFEST.json` is ASCII.

What the restored hazards record about the reference:

- The lexer treats U+00A0 as a token separator: `DATA\u00a0lv_a TYPE i.` gives the tokens `DATA LV_A TYPE I`.
- It treats U+2028 as whitespace but not as a line break. Its two statements both report line 1.

## 2026-11-21 — Task 3: data model, Python-compatibility helpers, replay helper

The engine's data model (`src/engine/models/`) mirrors the reference's dataclasses field for field, with the reference's snake_case names and enum string values, as plain objects, `Map`, `Set` and `Uint8Array`. `src/engine/util/pycompat.ts` holds the places where Python and JavaScript text handling differ (`str.isspace()`, `strip()`, `split()` without arguments, code-point comparison). `test/engine/helpers/golden.ts` replays the corpus: `replay(name, fn)` calls `fn` with each recorded argument list and compares the result strictly.

Decisions the plan left open:

- **Sets and tuple-keyed maps in the corpus.** A recorded Python `set` arrives sorted by code point and is compared as a set. A `dict` keyed by a tuple arrives with its key parts joined by U+0000, which no ABAP name can contain.
- **Comparison is strict.** `Map` order is compared, `undefined` and `null` differ, a number never equals a numeric string.
- **Factories.** `newWaveStats`, `newPolicyResult` and `newAuditFooter` build the default-bearing records; the other types are written out where they are built.

Review verdict: one Important finding. `replay` registered one test per record, so an empty or missing record file registered none and the suite passed without testing anything. `replay` now fails when a record file is empty or when its record count differs from `golden/MANIFEST.json`. The fix was checked separately: an error thrown while a test file is being collected makes the run fail with exit code 1.

## 2026-11-21 — Task 4: rule catalogs as generated data

`tools/golden/export_catalogs.py` runs as part of `npm run golden` and writes the reference's five catalogs to `src/engine/rules/data/` as ASCII JSON: 25 drift rules (12 of them with a detector), 17 documentation references, 7 suppression ids, 1 policy profile and 86 report texts, catalog version `2026-08-17.1`. `src/engine/rules/catalogs.ts` wraps them in typed read-only maps. No English or German rule text is typed by hand anywhere in the port.

- The exporter walks `dataclasses.fields()`, so a field added to the reference later is exported without a change here, and it fails if the reference's catalog registry gains or loses a catalog.
- An earlier draft of the plan said 27 drift rules; the reference has 25.
- The JSON is imported at build time (`resolveJsonModule`); the engine reads no file at run time.

Review verdict: approved without findings above Minor. The reviewer re-derived all five catalogs from the reference in a read-only run and found the exported files equal to them.

What later tasks must reproduce, because the wrappers are plain maps and a miss returns `undefined`: the reference raises for an unknown rule id and for an unknown report-text key, renders an "unknown anchor" line for an unknown documentation reference, and falls back to the default profile for an unknown policy profile.

## 2026-11-21 — Task 5: normalizer and lexer

`src/engine/lang/lexer.ts` and `normalizer.ts` port the reference's ABAP statement lexer one-to-one: the same functions in the same order, every branch in the same order with the same condition, so the two files can be compared side by side. All 330 recorded calls replay (`normalize_tokens` 19, `lex` 107, `find_blocks` 19, `has_bigram` 185).

Deviation from the plan, accepted: the plan said the lexer's two regular expressions "port unchanged". Copied as text they would not do what the Python ones do, in three ways.

- `_PSEUDO_RE` is used with `.match()`, which is anchored at position 0. The JavaScript expression needs a leading `^`.
- JavaScript's `\s` is not CPython's `\s`: it contains U+FEFF and lacks U+001C-U+001F and U+0085. `ENDEXEC` followed by U+0085 and a period closes an `EXEC SQL` block in the reference and would not have closed it in the port.
- Under `re.IGNORECASE`, CPython's `[A-Za-z]` also matches U+0130, U+0131, U+017F and U+212A; JavaScript's `i` flag without `u` does not. U+017F directly before `ENDEXEC.` keeps the block open in the reference.

The plan's own rule decides this: where the plan and the Python code disagree, the Python code is right. The plan text was corrected, and a rule was added for all later tasks: a construct is ported to what it does in CPython, not copied character for character.

Additions outside the task's three files, accepted, in `src/engine/util/pycompat.ts`:

- `pyUpper` — `str.upper()` as CPython 3.12 (Unicode 15.0) computes it. `toUpperCase()` follows the Unicode version of the Node runtime: Node 26 on the build machine carries Unicode 17.0 and upper-cases 55 code points that CPython 3.12 leaves unchanged; the Forge runtime is Node 24. Without the pin the engine's output would depend on the Node version it runs on. `pyUpper` leaves those 55 code points unchanged. Unicode never breaks or re-targets an existing case pair, so the same list is right for every Unicode version from 15.0 to 17.0. A test compares the result over every code point with a hash of CPython's table; on a future runtime that adds case pairs it fails, and the list is then extended.
- `PY_SPACE_CLASS` — CPython's `\s` as a character-class body for regular expressions, tested against every code point.

What the corpus cannot see: the recorded calls do not contain the characters above, so the corpus passes with the literal regular expressions as well as with the corrected ones (the implementer checked this by swapping them in). Four hand-written tests pin the behaviour; their expected values were printed by the reference interpreter. Moving these inputs into the recorder's extra cases is noted for the end of the plan.

Evidence beyond the corpus, not kept in the repository:

- The implementer compared port and reference on 70,000 random sources built from ABAP fragments and Unicode hazards: no mismatch.
- The reviewer wrote an independent generator (character soup, line-structured sources, `EXEC SQL` variants, block sequences; 15,100 inputs): no mismatch, and every reachable branch of the compiled lexer ran. The reviewer also probed both regular expressions with every one of the 1,114,112 code points in 14 positions against the reference: identical match sets.

Review verdict: approved. One Important finding, about the plan rather than the code: the plan still prescribed the divergent regular expressions and the deviation was not recorded here. Both are now done. Minor findings are kept for the final review: the `pyUpper` table test reports only a hash mismatch when it fails; the scanner state is typed as `string` rather than a union of its four states.

Notes for the tasks that follow: the reference calls `.upper()` or `.lower()` in seven more modules and `.splitlines()` in one; `filename_logic._SCREEN_RE` (`^screen_\d+$`, IGNORECASE) carries three Python-only behaviours at once (`\d` matches every Unicode decimal digit, `$` also matches before a trailing newline, `s` also matches U+017F).

## 2026-11-21 — Task 6: containers and WHERE-clause analysis

`src/engine/lang/containers.ts` and `whereClause.ts` port `app/lang/containers.py` and `app/lang/where_clause.py` one-to-one: the same functions in the same order, every branch with the same condition. All 58 recorded calls replay (`split_containers` 19, `conjuncts` 11, `db_key` 28). No deviation from the brief; nothing was added outside the three files named there.

Decisions the brief left open:

- Python tuples are returned as real arrays (`[string[], boolean]`, `[string, Set<string>, string] | null`); `db_key` builds a fresh `Set` from the table set, as the reference builds a fresh `frozenset`. `splitContainers` takes a `readonly Statement[]` (accepts everything the brief's `Statement[]` does) and never mutates it; the statement objects themselves are shared with the result, as in the reference.
- Lookup tables are `Set`/`Map`, so a keyword or table named `CONSTRUCTOR`, `__PROTO__` or `TOSTRING` behaves as in Python.
- The container name uses `pyStrip(name, "'`")` and `pyUpper`; `rsplit("~", 1)[1]` is "everything after the last tilde" (`lastIndexOf`). Neither file calls `.lower()`, so no `pyLower` was needed.
- Index accesses written `tokens[i]!` are the places where Python's index cannot raise because a length or bound check precedes it; there is no place where Python raises and the port does not.

What the corpus cannot see: the recorded calls contain no container name with a code point that CPython 3.12 does not upper-case (U+019B, U+10D70) and no prototype-key token, so the replay also passes with `toUpperCase()` or object-literal tables (the implementer swapped `toUpperCase()` in and the new test fails). Three hand-written tests in `test/engine/lang.test.ts` pin these; expected values were printed by the reference interpreter. Exported for later tasks, imported by the reference: `splitContainers` (by `engines/align.py`), `conjuncts` and `dbKey` (by `engines/detectors/db_rules.py`, `dbKey` also by `align.py`).
