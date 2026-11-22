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

## 2026-11-21 — Task 7: XML reader, filename logic and function-group signatures

`src/engine/parsers/xml.ts` replaces the reference's XML parser. The reference calls `xml.etree.ElementTree.fromstring(text)` with a `str`, which CPython 3.12 runs on expat 2.7.4; the port runs `saxes` and reproduces, on top of it, everything expat and ElementTree do differently. `filenameLogic.ts` and `fugrXml.ts` port `app/parsers/filename_logic.py` and `app/parsers/fugr_xml.py` one-to-one. Replayed records: `xml_tree` 293, `unescape_name` 51, `classify_filename` 11, `parse_fugr_functions` 21.

This is the one place in the port where a different engine is substituted for the reference's, so its parity is recorded, not asserted:

- **New corpus family `xml_tree`.** `tools/golden/extra_cases.py` defines `xml_tree(text)`, which returns what `ET.fromstring(text)` builds as nested data (tag, attributes in document order, text, tail, children) or raises its `ParseError`, and records it like any reference function. The 293 documents are in `tools/golden/xml_cases.py`, written as ASCII with escapes: 27 real abapGit shapes (class, interface, program with dynpro, function group, table, package, `.abapgit.xml` variants, the `asx:abap`/`asx:values` envelope, with and without byte order mark and CR LF) and 266 documents for single behaviours. The reference rejects 149 of the 293. No document has a DOCTYPE (see the deviations).
- **18 more `parse_fugr_functions` records** (`extra:fugr:<name>`): nested `item` elements, a root named `item`, missing and empty blocks, empty fields, lower-case and duplicate function names, rows with foreign tags, namespaced items, malformed documents. They are appended to the existing record file; its first three records are unchanged byte for byte. No other record file and no blob changed, and a second `npm run golden` reproduces every file.

What expat does that saxes does not, and what `xml.ts` does about it (each observed in the reference interpreter):

- One leading U+FEFF is a byte order mark (pyexpat encodes the `str` as UTF-8); a second one, or one after white space, is an error. The `encoding` of the XML declaration is checked for syntax only and otherwise ignored. `version` may be any run of `[A-Za-z0-9._-]`, so `"1.1"`, `"2.0"` and `""` are accepted and parsed with XML 1.0 rules; saxes would reject `"2.0"` and switch to XML 1.1 rules for `"1.1"`. `xml.ts` parses the declaration itself with expat's rules and hands saxes only the rest, behind an empty comment so that saxes never accepts a second declaration and never skips a second U+FEFF.
- Names: expat accepts the XML 1.0 4th-edition name characters (Appendix B) and no supplementary-plane character; saxes accepts the much larger 5th-edition set. The two tables were printed by the reference interpreter for every code point and are pinned in `xml.ts`. Namespace mode adds that element and attribute names are `NCName (":" NCName)?` and processing-instruction targets contain no colon.
- A processing-instruction target must be followed by white space or by `?>`; saxes also reads `<?t?x ...?>`. This was the only disagreement the differential check found; `xml.ts` checks the character after the target in the raw text, and both documents that showed it are in the corpus.
- Namespaces are resolved by `xml.ts`, not by saxes (which would trim the namespace name): `xml` is predeclared; `xmlns` declarations are not attributes; an unbound prefix, `xmlns:p=""`, a declaration of the `xmlns` prefix, a rebinding of `xml`, either reserved namespace name on another prefix or as the default, and a namespace name containing `}` are errors (the last is expat's hardening against its own separator character, which ElementTree sets to `}`); names become `{uri}local`; two attributes that expand to the same name are duplicates.
- `text` and `tail` follow ElementTree's TreeBuilder: the character data before the first child and after the end tag, `None` when there is none (an empty CDATA section adds none); comments and processing instructions are dropped and the data around them joined; the root never has a tail.

Deviations from the reference:

- **Every DOCTYPE is a parse error** (`XmlParseError`), the one deliberate deviation of the plan. The reference parses `<!DOCTYPE a><a/>`, expands internal entities (`<!DOCTYPE a [<!ENTITY x "yyyy">]><a>&x;</a>` has the text `yyyy`) and adds attribute defaults from an `ATTLIST`; a reference to an external entity is a `ParseError` in the reference too. abapGit never writes a DOCTYPE, and refusing it removes entity expansion from the attack surface. Hand-written tests cover it.
- **A lone surrogate is a parse error.** `ET.fromstring` raises `UnicodeEncodeError` there, which none of the reference's callers catch, so the reference would fail the whole audit. The port cannot return a tree for such input either; it raises `XmlParseError`. The reference's zip reader decodes members strictly as UTF-8, so a lone surrogate cannot reach the parser from an archive. No other exception type than `ParseError` was found for a `str` argument.

Decisions the brief left open:

- `find` and `findText` support exactly the path forms the reference passes: a plain tag (first direct child, as ElementTree's C fast path does) and `.//TAG` (first element below, the element itself excluded, as ElementPath does, including its `{}tag` rule). Any other path throws a plain `Error`, a programming error rather than input. `iter` returns an array in document order, the element itself first.
- saxes's first well-formedness error ends the parse as an `XmlParseError`; internal errors of saxes or of `xml.ts` are not converted, so a bug cannot pass as malformed input.
- `src/engine/util/pycompat.ts` gained, outside the brief's files: `pyLower` (`str.lower()` with CPython 3.12's tables: 55 code points newer than Unicode 15.0 left unchanged, U+0130 to `i` + U+0307, and capital sigma by CPython's final-sigma rule with pinned Unicode 15.0 "case-ignorable" and "cased" tables, because JavaScript's `\p{Case_Ignorable}` and `\p{Cased}` follow the runtime's Unicode version and differ from them on 89 and 107 code points under Node 26); `PY_DIGIT_CLASS` (CPython's `\d`: 680 code points; Node 26's `\p{Nd}` has 90 more); and `codePointSet`, the range-table helper behind the sigma tables and the name tables of `xml.ts`. Whole-table tests over every code point compare `pyLower` and `PY_DIGIT_CLASS` with hashes the reference interpreter printed.
- `filename_logic.py`: `_SCREEN_RE` (`^screen_\d+$`, IGNORECASE, called with `match` on the lower-cased name part) becomes `^[sS` U+017F `][cC][rR][eE][eE][nN]_[<Python digits>]+\n?$` with the `u` flag: IGNORECASE lets `s` match U+017F (which `lower()` keeps), `\d` is every Unicode 15.0 digit, and `$` also matches before a final newline. The lookup tables are a `Set` and a `Map`. Thirty-seven file names and twenty-one object names with expected values printed by the reference pin what the 62 recorded calls do not contain.

Observations about the reference:

- `classify_filename` lower-cases with `str.lower()`, whose final-sigma rule depends on the neighbouring letters, so `zgrpΣ.fugr.lzgrpΣ.abap` is an include and `zgrpΣ.fugr.lzgrpΣtop.abap` a function module. `screen_1` followed by a newline is a screen; `screen_` followed by a Garay digit (Unicode 16.0) is not.
- `parse_fugr_functions` also finds the root if it is called `item` and every nested `item`; an empty `FUNCNAME` is skipped but one holding a space is kept under the name `" "`; a block's rows are all its child elements, whatever their tag; a second item with the same upper-cased name replaces the first one's signature in place.

Evidence beyond the corpus, not kept in the repository:

- Differential check against the reference: 90,000 generated documents (random abapGit-like trees with namespaces, attributes, text, CDATA, comments, processing instructions, entities and declarations, mutated by inserting hazard characters, deleting, duplicating and moving spans, plus random concatenations of markup fragments; about a quarter parse), a sweep of every code point through 19 syntactic positions (4,052,510 documents: all of the BMP, every seventh supplementary code point), and the 484 hand-written documents: no disagreement on tree or on raise/no-raise after the processing-instruction fix. The two small parsers: 60,000 generated file names and 20,000 generated function-group documents, no disagreement.
- Mutation check: 17 single changes to the three ports (dropping the expat name tables, the processing-instruction check, the declaration parser, the byte-order-mark strip, the `}` check or the empty-comment prefix; trimming namespace names; keeping empty data chunks; `toLowerCase()` for `pyLower`; JavaScript `\d` or `\p{Nd}`, no final newline or no U+017F in `_SCREEN_RE`; an object-literal role table; three `fugr_xml` misreadings) each make at least one test fail.

## 2026-11-22 — Task 7 review fix: namespace bindings in linear time

What was wrong: `xml.ts` gave every element that declares a namespace its own copy of all the bindings in force, and kept each copy until the element closed. Time and memory therefore grew with the square of the number of declarations. A document of 230 KB, with 10,000 nested elements that each declare one prefix, made Node abort with "JavaScript heap out of memory". A root with 10,000 prefixes and 100,000 children that each declare one prefix took 53 s, where the reference takes about 0.1 s.

Why it mattered: uploads are untrusted and allowed up to 100 MB. An out-of-memory abort happens inside V8, so no caller can catch it, and it would end the whole Forge invocation.

What changed: the bindings are now kept as expat keeps them. There is one stack of namespace names per prefix and one stack for the default namespace. An element pushes its own declarations and pops them at its end tag, so each declaration, lookup and pop costs O(1). Behaviour is unchanged:

- all of a start tag's declarations still bind before its attributes and its name are resolved;
- a prefix declared twice on one start tag is a duplicate attribute in expat as in saxes, raised before any binding happens;
- an error part-way through a start tag ends the parse, so the bindings it leaves pushed are never read.

All recorded calls replay unchanged and the corpus was not touched. The differential check was re-run on the earlier sets (90,000 generated documents, the 4,052,510-document sweep, 484 hand-written documents, 20,000 function-group documents) plus 6,000 new namespace-heavy ones, with no disagreement: the new shapes are deep redeclaration chains, many siblings redeclaring, the default namespace undeclared and redeclared, prefixes used before their declaration, and declarations mixed with errors.

Timings after the fix, against the reference: 100,000 nested declarations (2.3 MB) take 480 ms (reference 112 ms); 10,000 root prefixes with 100,000 declaring children take 280 ms (reference 103 ms). Two regression tests in `test/engine/xml.test.ts` build documents of this shape: 20,000 nested levels, and 2,000 root prefixes with 20,000 declaring children. They check every resolved name and the unwinding after each scope ends. Each finishes in under 0.5 s. On the old code the first one aborts the test worker.

## 2026-11-22 — Task 8: archive guard, ZIP reader and serializer guard

`src/engine/parsers/zipReader.ts` and `serializerGuard.ts` port `app/parsers/zip_reader.py` and `app/parsers/serializer_guard.py` one-to-one. `src/engine/parsers/archiveGuard.ts` ports the input guards of `app/api/routes.py` (`_ensure_decompressed_size`, `_ensure_readable_zip`) with the spec's limits. It also replaces what the reference takes from the standard library: CPython 3.12's `zipfile` module and, under it, zlib. `test/engine/helpers/fixtureBuilder.ts` ports `tests/fixture_builder.py` (`DOT_ABAPGIT`, `clasFiles`, `progFiles`, `buildZip`; written with fflate's `zipSync` at level 6, modification time pinned to the ZIP epoch). Replayed records: `parse_zip` 290, `guard_families` 27, and `unescape_name` 85 (previously 51; see the corpus paragraph).

This is the engine's entry point for untrusted bytes. The reference's behaviour on an archive is exactly what `zipfile.ZipFile(io.BytesIO(data))`, `namelist()`, `read(name)` and `testzip()` do with it, so the port reproduces that module, not the ZIP specification. What it does, each point observed in the reference interpreter (CPython 3.12.13; zlib is macOS's `/usr/lib/libz.1.dylib`, version 1.2.12):

- **End record.** First, the last 22 bytes are taken if they hold the signature and a comment length of zero. Otherwise zipfile takes the *last* signature within the final 65,557 bytes (`rfind`) and never compares the stated comment length with what follows. Bytes appended to an archive are therefore read as its comment. A comment that holds `PK\x05\x06` makes a valid archive unreadable: the later signature has fewer than 22 bytes after it, and that is `BadZipFile`. A comment that holds a complete second end record replaces the real one, and the archive reads as empty. The entry counts and disk numbers of the end record are never read.
- **Prepended data.** `concat = end-record offset − directory size − directory offset` is added to every offset, so bytes before the first local header are tolerated. When `concat` makes an offset negative, `BytesIO.seek` raises `ValueError`.
- **Names.** Flag bit 11 means UTF-8 (strict: an invalid name is `UnicodeDecodeError` in the constructor); otherwise CP437, which is ASCII for 0x00–0x7F. The name is cut at its first NUL. A backslash is kept on POSIX (an archive written on Windows puts `src\x.prog.abap` at the root, where parse_zip warns that it lies outside the starting folder). A Unicode Path Extra Field (0x7075) of version 1 whose CRC matches the raw name replaces the name; the local header is still compared with the original name.
- **The name list.** `namelist()` is the central directory in order, duplicates included. `read(name)` returns the *last* member with that name. parse_zip iterates the list, so a duplicate is processed twice but reads the same bytes both times; an earlier, corrupt copy is never read.
- **Opening a member.** zipfile checks the local header: signature, then the local name decoded by the *local* header's flag bit 11 against the directory's name. It refuses flag bits 5 and 6 (`NotImplementedError`). It refuses an "overlap": the data must end before the next local header by offset, or before the central directory. Members that share an offset are exempt from that check, all but the last of them in directory order. An encrypted member is `RuntimeError`. A method other than 0, 8, 12 and 14 is `NotImplementedError`. An extract version above 63 already fails in the constructor. All of these happen only when a member is read: an encrypted member, or one with method 99, outside the starting folder does not stop parse_zip.
- **Sizes and CRC.** The local header's sizes and CRC are never used, and neither is a data descriptor (flag bit 3, as written by macOS Finder, `zip -` and zipfile's own streaming writer). The central directory's values are used, so these archives read normally.
- **How much is inflated.** `read()` hands all compressed bytes to `zlib.decompressobj(-15).decompress(data, 1 << 30)`, then calls `flush()`. zlib raises on the first malformed construct. When the input ends early, nothing is raised: zlib yields every literal and match it completed, plus the bytes present of a stored block. Data after the final block is ignored. zipfile then keeps the first `file_size` bytes and checks the CRC-32 of what it kept. A member with compressed bytes but none present at the end of the file is `EOFError`.
- **Corners.** An archive consisting only of an end record is an empty archive. A directory entry is a name ending in `/`; zipfile still reads it in `testzip()`. A member of size zero reads as empty when its CRC is zero.

Decisions the brief left open, and where the port departs from the brief's wording:

- **No fflate for reading members.** The brief says `readMember` inflates with `inflateSync`. What was observed with fflate 0.8.3 rules that out for parity and for the bound. It accepts a stored block whose NLEN is not the complement of LEN (`010b00f4ff` with one byte flipped still yields `hello world`; zlib says "invalid stored block lengths"). It rejects a truncated stream with "unexpected EOF", where zlib yields `hello hello hello worl`. Without an output buffer it allocates whatever the stream yields: 52,428,800 bytes from a 50,970-byte stream. With a preallocated 1,000-byte buffer it returns exactly 1,000 bytes and silently drops the rest, while decoding the whole 50 MiB (213 ms), so the result cannot tell that output was dropped. A stored block that does not fit throws `RangeError`. The port therefore has its own raw inflater, which follows zlib 1.2.12's `inflate.c`/`inftrees.c` check by check (in `archiveGuard.ts` at first, in `inflate.ts` since the pre-review changes below). The engine no longer imports fflate; the test helper uses its `zipSync`. fflate became a development dependency in the pre-review changes below.
- **The bound.** The output buffer starts at min(declared size, 64 KiB), grows by doubling, and never exceeds the declared size. A symbol that would write past the declared size throws at once, so nothing is produced beyond it. `validateArchive` checks the upload size, the member count and the sum of declared sizes from the central directory before anything is inflated. A 1 GiB bomb that declares 1 MiB is refused after 1 MiB of output, in 5 ms. `parseZip` applies no limits, because the reference's `parse_zip` applies none; callers run `validateArchive` first, as the reference's route runs `_ensure_readable_zip` first.
- **`validateArchive` is `testzip()`**, so it opens members by name. Of several members with one name only the last is read, and there is no separate "any encrypted member" step. An encrypted earlier duplicate is accepted, as by the reference's guard. An encrypted member that parse_zip never reads (for example `docs/secret.txt`) is refused, as by the reference's guard. Every read failure has the code `invalid_zip`, so the order of the brief's steps does not change any outcome. One consequence differs from the reference: testzip reads in 1 MiB chunks and stops at the declared size, while `read()` inflates everything at once. A member whose stream is corrupt only after its declared size therefore passes the reference's guard. Where `parse_zip` reads that member, it raises `zlib.error`, which the route does not catch (HTTP 500). Where `parse_zip` does not read it (a member outside the starting folder), the reference accepts the archive. The port refuses both in `validateArchive`, so "after `validateArchive` passed, `parseZip` does not throw" holds; the second case is refusal class 4 of the fix-round section below.
- **Duplicate names cost one read.** The reference reads, decodes and parses a member once per entry that names it. A 330 KB archive of 5,000 same-named entries, the last a 20 MiB member, then means 5,000 inflations: 201 entries already took 22 s per function, 5,000 would take about 9 minutes. The port reads, decodes and parses each member once; the warnings are still added once per entry. Measured afterwards: 103 ms (`validateArchive`) and 127 ms (`parseZip`). A regression test with 2,000 entries exceeds Vitest's 5 s timeout on the old code.
- `ZipMember` has three fields beyond the brief's: `orig_name` (zipfile's `orig_filename`, compared with the local header), `flags` and `end_offset` (zipfile's `_end_offset`). Low-level failures carry the part-less texts of the route's `BadZipFile` answer, which are `parseZip`'s texts; `validateArchive` replaces them with the part-specific ones. `{mb}` is the limit divided by 1,048,576, rounded down, as in the route. `DEFAULT_LIMITS` is frozen.
- `replay("parse_zip", …)` maps the recorded `RuntimeError`, `error` (zlib's), `NotImplementedError`, `ValueError`, `UnicodeDecodeError` and `EOFError` to `EngineInputError`. The helper itself is unchanged. The lower bound on `extra:archive` records in `test/engine/golden-manifest.test.ts` went from 13 to 59. It is a lower bound, not a pinned count.

Deviations, all of them refusals of archives the reference reads (the complete list, five classes, is in the fix-round section below). Rulings (b) and (c) of the dispatch fix them; each has a hand-written test in `test/engine/archive.test.ts`, whose bytes were run through the reference:

- **ZIP64.** An end record with a ZIP64 locator in front of it (the reference reads it from the ZIP64 record, whether or not the classic fields hold `0xFFFFFFFF`), and a directory entry whose ZIP64 extra field zipfile would apply (a size or the offset is `0xFFFFFFFF`). Example: `.abapgit.xml` and `src/zx.prog.abap`, stored, with a ZIP64 end record. The reference returns the family PROG ZX; the port says `invalid_zip`. A locator look-alike that the reference cannot read is `BadZipFile` there too (a corpus record).
- **bzip2 (12) and LZMA (14) members**, when read. Example: `src/zx.prog.abap` written by zipfile with `ZIP_BZIP2`, which the reference reads.
- **Data longer or shorter than declared** (ruling (c)). zipfile keeps the first `file_size` bytes of longer data. Shorter data passes whenever the CRC-32 of what is there matches. Examples: a stored member with three bytes beyond its declared 22, and a deflate stream that yields 23 bytes where 22 are declared, both returning the 22 bytes in the reference; a stored member of 20 bytes, and a stream that yields 20, where 22 are declared, both returning 20 bytes in the reference. The differential check found this class arising naturally: a bit flip near the end of a stream lost its end-of-block code and added one byte, and the first 289 bytes still matched the CRC.
- Inherited from Task 7: a DOCTYPE in `.abapgit.xml` or in a metadata file is unparsable in the port, so parse_zip's results differ for such files (warning, or no serializer).

The corpus gained 46 `extra:archive` records, built by `zip_format_archives()` in `tools/golden/extra_cases.py`. `_raw_zip` writes them field by field, with stored members and deflate streams written out as bytes, so they do not depend on any zlib build. Each case names the outcome the reference must produce, and the run stops if it produces another. They are recorded after everything else, so the other record files are untouched and `parse_zip.jsonl` and `unescape_name.jsonl` keep their earlier content as a byte-identical prefix (`classify_filename` looks `unescape_name` up at call time, so parsing new names records 34 new `unescape_name` calls). They cover: data descriptor, a corrupt first duplicate, NUL in a name, archive comment, prepended and appended bytes, an end record in the comment, an end signature in the comment, an empty archive with a comment, truncation, CRC mismatch, encrypted members read and unread, a stream cut before its end-of-block code (accepted), a dynamic block, trailing bytes after the final block, a bad stored length, a distance before the start, a stored block cut short (accepted), CP437, UTF-8 and invalid UTF-8 names, local and central flag bit 11 disagreeing (both ways), a Unicode Path Extra Field, a local name mismatch, overlaps (stored and deflated), a shared local header, a negative offset, unsupported methods read and unread, extract version 64, flag bit 5, directories and an empty member, a backslash name, subfolders with `FULL`, an unknown folder logic, empty and `/` starting folders, a starting folder and a file name with U+1C89 (unchanged by CPython 3.12's `lower()`, lower-cased by Node 26), a corrupt unknown file (read before it is classified), an empty serializer attribute, data starting past the end of the file (`EOFError`), and a ZIP64 locator look-alike. `npm run golden` still ends with `334 passed`, and a second run reproduces every file.

Evidence beyond the corpus, not kept in the repository:

- **Differential check of `parseZip`** against `parse_zip` on 111,000 archives. The bases: the corpus archives; 4,000 abapGit-like file sets (400 per seed, ten seeds) written by zipfile (stored and deflated at levels 0–9, streamed with data descriptors, member and archive comments, extra fields) and by a raw writer (NUL, CP437 and backslash names, 0x7075 fields, bzip2/LZMA members, data descriptors); 60 ZIP64 archives; and single-member archives whose deflate stream was cut, bit-flipped or extended, with CRC and size fixed to zlib's output. The mutations: field edits in the end record, central directory and local headers (edge values), bit flips in member data, random bytes, inserts, deletes, truncation, prepended and appended data. Outcome: 48,680 both accept with identical results; 59,189 both reject (BadZipFile 48,624, ValueError 4,377, zlib.error 4,189, NotImplementedError 1,733, RuntimeError 184, LZMAError 30, OSError 35, UnicodeDecodeError 16, EOFError 1); 3,131 the reference accepts and the port refuses, every one labelled by instrumentation of the reference's zipfile as ZIP64 (501), bzip2/LZMA (680) or size mismatch (1,950); none the other way round, and no different result.
- **`validateArchive`** against `_ensure_readable_zip` on the same archives: the port never accepts what the reference's guard refuses. The 3,624 archives the reference's guard passes and the port refuses are the same three classes. Another 32 ZIP64 archives, which the reference's guard refuses for their declared size, the port refuses earlier, as `invalid_zip`. `validateArchive` passing was never followed by `parseZip` throwing.
- **Differential check of the inflater** against zlib on 320,000 raw streams: random bytes, random fixed-Huffman blocks, crafted dynamic headers (valid and invalid), and zlib streams of several strategies with flushes, then bit-flipped, cut, shortened, extended or left alone. All eleven of zlib's inflate error messages occurred, and also "invalid literal/length/distance code", which macOS's libz reports from its fast path. Results: 179,548 both refuse; 140,452 both yield, 83,891 of them ended and 56,561 cut short, with identical bytes; and in every case the exact size accepted while one byte more or fewer refused.
- **Mutation check:** 51 single changes to `zipReader.ts` and `archiveGuard.ts` (Python-semantics traps, each zipfile check, each zlib check, the ZIP64 and size refusals) and 12 to `serializerGuard.ts`. Each makes a test fail, except three equivalent ones. An ElementTree tag holds at most one `}`. An empty text fails to parse anyway. A negative offset fails the signature test anyway (the check stays, because it mirrors the reference's `ValueError`). Two guard branches were not reached by the 27 records: the "(none)" fallback for the OLD version and the "Serializer changed" note. They have hand-written tests with expected values printed by the reference.
- **Cost:** 20 MiB of maximal dynamic blocks (124,553 headers with 316 code lengths each) inflate in 1.3 s; a 100 MiB text member validates in 0.7 s; a 20 MiB central directory of 249,660 entries reads in 84 ms. Sorting the members by offset is O(n log n) in their number, as in zipfile; everything else is linear in the archive.

## 2026-11-22 — Task 8 pre-review changes: the inflater on its own, its test vectors, fflate for tests only

The controller decided the concerns of the Task 8 report: the engine's own inflater replaces fflate's `inflateSync`; ruling (c) stays; the DOCTYPE deviation of Task 7 is the one inherited exception to "parseZip returns what parse_zip returns". Three changes followed, none of them changing behaviour.

- **The inflater moved to `src/engine/parsers/inflate.ts`**, which exports only `inflateRaw(input, size)`. It returns the bytes, or `null` for a refusal: zlib would raise, or the stream yields more or fewer bytes than `size`. `archiveGuard.ts` keeps the ZIP structures, the CRC-32, the limits and `readMember`, which turns `null` into `invalid_zip`. Inside the inflater, every refusal throws one private sentinel, which `inflateRaw` catches; any other exception is a bug and propagates. The inflater's tests moved to `test/engine/inflate.test.ts`.
- **Why fflate is not used for reading**, as observed with fflate 0.8.3:
  - it accepts a stored block whose NLEN is not the complement of LEN (zlib: "invalid stored block lengths");
  - it throws "unexpected EOF" on a truncated stream that zlib reads as far as it goes;
  - without an output buffer it allocates whatever the stream yields (52,428,800 bytes from 50,970);
  - with a preallocated buffer it returns exactly the buffer and silently drops the rest, while still decoding the whole stream (50 MiB in 213 ms for a 1,000-byte buffer), so the caller cannot tell and the time is unbounded;
  - a stored block that does not fit throws `RangeError`.
- **The three classes the port refuses although the reference reads them** (two more were added in fix round 1; the complete list is in that section):
  1. **ZIP64.** An end record with a ZIP64 locator, or a ZIP64 extra field that zipfile applies. Example: `.abapgit.xml` and `src/zx.prog.abap`, stored, with an EOCD64 record and locator; the reference returns the family PROG ZX.
  2. **bzip2 and LZMA members** (methods 12 and 14) when read. Example: `src/zx.prog.abap` written by zipfile with `ZIP_BZIP2`.
  3. **Data longer or shorter than the declared size**, ruling (c). Examples: a stored member, or a deflate stream, that yields 23 bytes where 22 are declared (the reference returns the first 22); and one that yields 20 bytes whose CRC-32 is the declared one (the reference returns the 20).
- **Test vectors.** `tools/golden/inflate_vectors.py` writes `test/engine/data/inflate-vectors.json`: 783 vectors, each a raw deflate stream (hex), a declared size, and the outcome as the reference interpreter's zlib computes it (the bytes as hex, or `"error"`).
  - The contract is the script's function `outcome(stream, size)`. It is zipfile's own reading, `zlib.decompressobj(-15).decompress(stream, 1 << 30)` followed by `flush()`. A `zlib.error` is `"error"`, and so is any length other than `size` (ruling (c)). Nothing message-specific is recorded.
  - The 171 streams are literal bytes in the script. They were chosen from the Task 8 differential check: hand-assembled streams for every check zlib makes; block types and boundaries; distances up to 32,768 and one byte too far; matches crossing the declared size; streams cut short; the empty stream; declared size 0; trailing data; a 10,000-byte bomb in miniature; five sampled streams for each of the twelve messages macOS's libz printed; 50 sampled streams that zlib reads. So the file does not depend on the machine's zlib build.
  - `tools/golden/run.sh` runs the script after `export_catalogs.py`, so `npm run golden` regenerates the file; a second run leaves it unchanged.
  - `test/engine/inflate.test.ts` replays every vector.
- **The vectors have teeth.** 39 single-change mutants of `inflate.ts` cover:
  - each zlib check, and each table and extra-bits entry it tests;
  - byte alignment, the copy offset and the slow path;
  - truncation at every point;
  - data after the final block, and the size bounds.
  Against the committed tests only, the vectors alone kill 38. The 39th, decoding every code bit by bit without the fast table, is equivalent. A first run left five mutants alive against the vectors (missing end-of-block, empty distance table, empty code-length code, a cut right before a one-bit code, and a fixed-table edit, which my runner had misreported). They led to vectors for every size up to 16 on the hand-assembled refused streams, and three bit-exact streams that end right before a code of a one-code or empty table, where zlib waits instead of refusing. The 40 mutants of `archiveGuard.ts` and `zipReader.ts` stay as before: 37 killed, 3 equivalent.
- **fflate is a development dependency now.** It moved from `dependencies` to `devDependencies` with the same range, and `package-lock.json` was refreshed by a project-local `npm install`. `THIRD_PARTY_LICENSES.md` lists it as used by tests only, to build fixture archives. Nothing under `src/` imports it; the engine's only runtime dependency is `saxes`.

## 2026-11-22 — Task 8 fix round 1: the work budget, and the complete list of refusal classes

The review found one Important issue and one undocumented refusal class. The controller ruled both; this section records the result.

**The work budget.**
- **The shape.** N central-directory entries point at one local header. They all keep the same original name, so the local-name check passes, and each carries a different Unicode Path Extra Field (0x7075) name.
  - zipfile only warns about equal offsets, so all but one of them escape the overlap check.
  - They are N distinct members, and `validateArchive` inflated the same compressed bytes N times; so did `parseZip`, when the names lay in the starting folder.
  - Measured by the reviewer: 20 MiB of empty deflate blocks, declared size 0. N = 20: 7.1 s (reference guard 0.18 s). N = 5,000: about 29 minutes projected (reference 45 s).
- **The rule.** `validateArchive` and `parseZip` each keep one `ReadBudget` per call, starting at `data.length`.
  - `readMember` charges the compressed bytes it is about to copy or inflate, after zipfile's own checks and before any work. It refuses with `invalid_zip` once they exceed what is left.
  - Each distinct member is charged once, because both functions read a member once.
- **Why no ordinary archive can reach it.**
  - zipfile's overlap check bounds the data of every member that does not share its offset: it starts at least 30 bytes after its local header and ends before the next local header by offset, or before the central directory.
  - The ranges of such members are therefore disjoint and lie below the central directory.
  - Members of size 0 add nothing. Stored members count the same bytes. Data before the first local header is never read.
  - Several identical names reach one member, which is charged once.
  - Only entries that share a local header under *different* final names can go past the archive's length, and no writer produces those.
- **Checked:** ten archives written here by Info-ZIP `zip` (`-r`, `-0`, `-D`, to stdout, through a pipe), `ditto -c -k` (also `--sequesterRsrc --keepParent`), `bsdtar` (file and pipe) and zipfile's streaming writer. They use 98.7 to 99.9 % of the budget, the rest being headers and the directory, and both sides read them identically.
- **After the fix:** the reviewer's N = 20 shape is refused in 0.24 s (`validateArchive`) and 0.38 s (`parseZip`), and N = 5,000 in 0.70 s and 0.72 s. The regression test, 300 names on one 2 MiB stream, takes 68 ms; without the budget its `validateArchive` alone took 9.9 s.
- **The differential:** the 111,000 archives of Task 8 give the same table as before, since none of them reads several names through one shared header. A batch of 400 shared-header archives (2 to 6 renamed names, data of 10 to 4,000 bytes, names inside or outside the starting folder) gives 311 both-accept-and-agree and 89 refused by the budget only. With the budget disabled, all 400 agree.

**The classes the port refuses although the reference reads them**, complete (rulings (b) and (c) of Task 8 and of this round; each has a hand-written test in `test/engine/archive.test.ts` whose bytes were run through the reference):

1. **ZIP64.** An end record preceded by a ZIP64 locator, whether or not the classic fields hold `0xFFFFFFFF`, or a directory entry whose ZIP64 extra field zipfile applies (a size or the offset is `0xFFFFFFFF`). Example: `.abapgit.xml` and `src/zx.prog.abap`, stored, with an EOCD64 record and locator. The reference returns the family PROG ZX; the port says `invalid_zip`.
2. **Compression methods other than stored and deflate that zipfile reads,** that is bzip2 (12) and LZMA (14), when such a member is read. Every other method is an error in the reference too. Example: `src/zx.prog.abap` written by zipfile with `ZIP_BZIP2`, which the reference reads.
3. **A stream that yields more or fewer bytes than declared** (ruling (c)). zipfile keeps the first `file_size` bytes of longer data, and accepts shorter data whose CRC-32 matches. Examples: a stored member, or a deflate stream, that yields 23 bytes where 22 are declared (the reference returns 22); and one that yields 20 bytes with the declared CRC-32 (the reference returns 20).
4. **A deflate stream that is invalid beyond the point where the declared size is reached.** The port inflates every member it reads to the end of its stream and refuses on any error.
   - `testzip()` reads in 1 MiB chunks and stops once the declared size is reached, so the reference's guard can pass such a member. What follows depends on whether `parse_zip` reads it.
   - Where `parse_zip` reads it, `read()` inflates all of it and raises `zlib.error`. The reference does not catch that, so its route answers HTTP 500.
   - Where `parse_zip` does not read it (a member outside the starting folder), the reference's guard passes and `parse_zip` returns normally, while the port's `validateArchive` refuses. That case is the refusal class. Example: `.abapgit.xml`, `src/zx.prog.abap`, and `docs/blob.bin` deflated with declared size 0, CRC 0, and a stream of 1.5 MiB of empty blocks followed by a block of type 3. The reference's guard passes and `parse_zip` returns PROG ZX; the port's `validateArchive` says `invalid_zip`, and `parseZip` returns PROG ZX.
5. **Member data read more than once beyond the archive's size** (the work budget above). Example: 300 entries renamed by 0x7075 to `src/z0.prog.abap` … `src/z299.prog.abap`, all on one local header with 2 MiB of empty deflate blocks, declared size 0. The reference's guard passes in 2.7 s, and `parse_zip` returns 300 PROG families in 5.4 s. The port refuses with `invalid_zip` in both functions. A companion archive with three such names on 22 stored bytes stays within the budget and reads as in the reference (PROG ZA, ZB, ZC, plus the ordinary ZOK).

Inherited from Task 7, and not a class of this reader: a DOCTYPE in `.abapgit.xml` or in a metadata file is unparsable in the port.

**Corrections to the sections above:**
- The fflate observation "accepts a distance before the start of the output" was wrong. fflate 0.8.3 throws "invalid distance" on `4b044200` and on `030200`. It was removed from the comment of `inflate.ts`; the build record never contained it.
- "4,000 abapGit-like file sets" in the Task 8 evidence means 400 per seed over the ten seeds. The Task 8 report gave the per-seed number.
