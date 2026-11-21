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
