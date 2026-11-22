# drift-gate-forge

A pure TypeScript port of the ABAP drift audit engine, which a later plan bundles into an Atlassian Forge app.

The engine compares two abapGit exports of the same SAP ABAP code, taken before and after a change (typically a change made by an AI tool), and gives every object the verdict PASS, REVIEW or FAIL. It is **a deterministic heuristic audit with REVIEW escalation**: a fixed catalog of 25 rules (12 of them with a detector), and a lexer and an aligner that pair old and new statements with an explicit match confidence. How a rule reaches FAIL differs by rule: the two rules that compare paired statements (DR-DB-001 and DR-DB-002) fail only on a pair with confidence `exact` or `unique` in a matched container (a match by content similarity, an ambiguous or an unmatched pair is capped at REVIEW), and so does DR-SUP-001 when an old counterpart exists that reads the same; DR-AUTH-001 fails when the object-wide count of AUTHORITY-CHECK statements fell and the vanished text is found nowhere in the new side of the wave; DR-TXN-001A takes its severity from the container (FAIL in a matched one, REVIEW in a renamed or added one); DR-SUP-001 also fails a cataloged suppression that has no old counterpart, without consulting the pair confidence; DR-SIG-001 fails from the function-module signatures in the metadata XML. All other rules are REVIEW or INFO. Two later steps can lower a FAIL to REVIEW: an object whose export is incomplete, and serializer format drift between the two sides. Whatever the engine is not sure about becomes REVIEW, and an object whose export is incomplete is never PASS. It reads a change and reports what the rules can see. A PASS means that the rules found nothing to report; it does not say that the change is correct, complete or safe, and the report states this itself. The engine is rule-based and runs without a language model, without a network and without file access. It is a library: nothing under `src/engine` imports `@forge/*`, and the one `node:` module it uses is `node:crypto` (SHA-256).

SAP and ABAP are trademarks of SAP SE. This project is independent of SAP and is not affiliated with, endorsed by or supported by SAP SE.

## The engine API

Everything a caller may use is exported from `src/engine/index.ts` (the thirteen names below plus types; nothing under `src/engine` imports this file). The project is CommonJS-format TypeScript for Node 22 or later; it is bundled into the Forge app, not published as a package.

| Export | What it is |
|---|---|
| `runAudit(oldZip, newZip, config, limits?)` | the audit of one wave |
| `checkObjectPair(objType, objName, oldSource, newSource, config?)` | the audit of one object from two source texts |
| `objectFileHashes(data)` | a fingerprint per object of an archive |
| `renderMarkdown(audit, lang)` | the bilingual report |
| `validateArchive(data, part, limits?)` | the archive guard |
| `DEFAULT_LIMITS`, `defaultWaveConfig()` | the default limits and configuration |
| `DRIFT_RULES`, `RULES_BY_ID`, `DOC_REFERENCES`, `CATALOG_VERSION` | the rule catalog |
| `ENGINE_VERSION` | the engine version, `"0.1.0"` |
| `EngineInputError` | the error class for malformed input |

Types: `WaveAudit`, `ObjectAudit`, `Finding`, `Evidence`, `WaveConfig`, `ObjectCheck`, `ArchiveLimits`, `DriftRule`, `DocRef`, `ObjType`, `ObjectVerdict`, `FindingSeverity`, `ObjectChange`, `Language`, `Producer`, `TargetRelease`. Data are plain objects, `Map`, `Set` and `Uint8Array` with the reference's snake_case field names and enum string values.

### `runAudit(oldZip: Uint8Array, newZip: Uint8Array, config: WaveConfig, limits = DEFAULT_LIMITS): WaveAudit`

The two arguments are the raw bytes of the two abapGit ZIP archives. `runAudit` is the engine's boundary for untrusted input and does its own validation, in this order: the config (below), then `validateArchive` for the old archive, then for the new one, and only then does it read anything. The result is a `WaveAudit`: one `ObjectAudit` per object (change, verdict, findings with evidence and both languages, files, container notes, format-drift notes, not-audited reasons), an inventory of files of unknown object types, the policy result, the footer (input hashes, catalog version, serializer warnings) and the wave roll-up. `footer.app_version` is `ENGINE_VERSION`; `footer.timestamp_utc` is `""` (the caller sets it).

- Errors: `EngineInputError` with the code `invalid_config`, `invalid_zip`, `upload_too_large`, `decompressed_too_large` or `too_many_members`; each carries `message_en` and `message_de`, and the archive errors name the part (`'old'` or `'new'`). Anything else that escapes is a defect or resource exhaustion, and the caller treats the run as not accepted.
- The config is validated like the reference's route validates it (`WaveConfig.model_validate_json`): it must be a plain object that JSON could carry; a missing field gets its default, a present field must have its type (`wave_name`, `policy_profile`: strings; `producer`, `target_release`, `language`: exactly one of the enum values, so `"DE"` or `null` is refused); unknown extra fields are ignored. A bad config is `invalid_config`, before any archive is read. Because the whole value must be what JSON text can carry, a config built in code is also refused when a field, or an extra field, is explicitly `undefined` (`{ language: maybeLanguage }` with an undefined variable), when one object is reachable under two keys (or a cycle), when a number is `NaN` or infinite, or when it holds a function, a class instance, a `Date`, a `Map` or a getter. "Partial config" holds at run time only: the TypeScript type `WaveConfig` still requires all five fields, so a caller in TypeScript passes a complete one (`defaultWaveConfig()` and then changes) or casts.
- The arguments are not changed.

### `checkObjectPair(objType, objName, oldSource, newSource, config?): ObjectCheck`

Audits one source file of one object given as two strings, without archives. `objType` is `"PROG"`, `"CLAS"` or `"INTF"` (anything else, `FUGR` and `UNKNOWN` included, is `unsupported_object_type`). The result is `{ object, scope_note_en, scope_note_de }`; the scope notes say that only the given source was compared and that other files of the object (local includes, metadata) were not audited, so a caller must not present the result as an audit of the whole object.

The `object` is the one `runAudit` returns for the same object when both archives contain exactly that one source file (`<name lower case>.<type>.abap`, no metadata); a test compares them field for field. Consequences: the strings are the file's content, so a leading U+FEFF is the byte order mark of the file and a lone surrogate becomes U+FFFD; an empty source is a present, empty file, so empty against non-empty is `changed` (never `new`) and two equal sources are `unchanged`; the object name is written as abapGit writes a file name (`/NS/NAME` as `#ns#name`, `.` as `%2e`) and the name in the result is the one the archive reader reads back, upper case. A name that cannot be read back as itself is `invalid_object_name`: for example a NUL, a name of the form `(ns)name` (read back as `/NS/NAME`), a lone surrogate, a non-string, and a name whose case conversion does not round-trip (such as U+0130, the Kelvin sign U+212A, the Ohm sign U+2126, the Angstrom sign U+212B or U+1E9E; the reader lower-cases every file name before it upper-cases it); a source that is not a string is `invalid_source`; a bad config is `invalid_config`. The sources are not size-limited: a caller that takes them from users bounds them first.

### `objectFileHashes(data: Uint8Array): Map<string, string>`

For every object of an archive, the key `${obj_type}:${obj_name}` (for example `PROG:ZDEMO`, `CLAS:/NS/ZCL_X`) and the SHA-256 (lower-case hex) over its files in code-point order of the file name, each written as: the file name in UTF-8, one zero byte, the file's length in bytes as decimal digits (no leading zeros, `0` for an empty file), one zero byte, the file's bytes. Nothing follows the bytes. The length makes the stream unambiguous: file names cannot hold a zero byte, and a file whose content imitates the next file's name and bytes gives another value (a test pins two such pairs).

The value changes when a file is added to the object or removed from it, when a file's bytes change, and when a file's lower-cased base name changes. It does not change with the order of the archive's members, with the folder a member sits in (a wrapper folder, a sub-folder of the starting folder; a member that leaves the starting folder is no longer a file of the object, which is a removal), with the case of a member's name (names are lower-cased on reading), or with any other object in the archive. Unknown files (names outside the object types the engine audits, `package.devc.xml` and the like) are not objects and get no entry; an archive without an object gives an empty map. A file name with a zero byte would be refused with `invalid_zip` (the archive reader cannot produce one). **Precondition: the archive has passed `validateArchive`.** The function reads it with `parseZip`, which applies no limits; it throws `invalid_zip` for an archive it cannot read.

### `renderMarkdown(audit: WaveAudit, lang: Language): string`

The acceptance report as Markdown, character for character what the reference renders. `lang` is `"en"` or `"de"`; any other value renders German. It never changes the audit. Throws no `EngineInputError`; a verdict, severity, change or confidence outside the model's enum values is a plain `Error` (`KeyError: ...`, as the reference's `KeyError`), and a value that is no audit a `TypeError`. See the caller's duties below: **the report escapes nothing.**

### `validateArchive(data, part, limits?)`, `DEFAULT_LIMITS`

Returns when the archive is acceptable, else throws `EngineInputError`. It checks the upload size, reads the central directory, checks the member count and the sum of the declared sizes, and then reads every member once (the reference's `testzip()`), so that a corrupt archive is refused here and not later. `part` (`"old"` or `"new"`) only names the archive in the error text. `DEFAULT_LIMITS` is frozen: `max_zip_bytes` 20 MiB, `max_decompressed_bytes` 100 MiB, `max_members` 5,000. `runAudit` calls it itself; `objectFileHashes` and `parseZip` do not, so a caller of those calls it first.

### Errors

Malformed input is an `EngineInputError` (`code`, `message_en`, `message_de`); nothing else is turned into one.

| Function | Codes it throws |
|---|---|
| `runAudit` | `invalid_config`; then, for the old archive and then the new one, `upload_too_large`, `invalid_zip`, `too_many_members`, `decompressed_too_large` |
| `checkObjectPair` | `invalid_config`, `unsupported_object_type`, `invalid_object_name`, `invalid_source` |
| `validateArchive` | `upload_too_large`, `invalid_zip`, `too_many_members`, `decompressed_too_large` |
| `objectFileHashes` | `invalid_zip` |
| `renderMarkdown` | none (see above) |

A wrong argument type (an archive that is not a `Uint8Array`, `null`, a malformed `limits` object: `{}` switches all three limits off) is a programming error that TypeScript catches; it is not turned into an `EngineInputError` and the engine does not check for it (a `null` archive gives a `TypeError`, a string or an `ArrayBuffer` an `invalid_zip` that does not describe the real mistake).

### Catalog

`DRIFT_RULES` (25 rules), `RULES_BY_ID` and `DOC_REFERENCES` (17 documentation references) are read-only data generated from the reference; `CATALOG_VERSION` is `2026-08-17.1`.

## What the caller must do

The engine is a pure function of its inputs and does not bound itself beyond the limits above.

- **Bound the run in time and memory, and treat a run that does not finish, or crashes, as "not accepted".** Inputs within the limits can need more than 1 GB; the shape that completed under a 1 GB heap is one shape, not a ceiling. Measured on the build machine (Node 26, CPython 3.12 for the reference): a wave at the upload limits (4,000 programs, 99.4 MB of source per side, 9.3 MB archive; build record, Task 14) takes 54.9 s and about 504 MB peak and completes under a 1 GB heap cap; 2,000 small programs take 0.85 s. Against that, one PROG whose source holds a single statement of 20,000,000 characters (an archive of 20,303 bytes) made `runAudit` abort with "JavaScript heap out of memory" after 5.8 s under `--max-old-space-size=1024`; without a cap it returned PASS in 15.7 s at 1.39 GB peak, where the reference returns PASS in 28.4 s at 642 MB; a 50 MB comment line, by contrast, took 1.1 s and 390 MB, so the cost is per statement (measured in the Task 16 review; the engine's memory per statement is open for the final review of the branch). Above roughly 134 million characters in one statement the port throws `RangeError: Invalid array length` (seen at 2×10^8 characters through `checkObjectPair`, same review). A small hostile archive that produces 300,000 findings on one object needs about 0.8 GB (an earlier measurement, recorded in the closing section of the build record), and one program with 2,000 renamed FORMs took 43 s and 388 MB (Task 10). An out-of-memory abort inside V8 cannot be caught, so the caller has to size and bound the run from outside and treat a crashed one as not accepted. The time on Forge's hardware has not been measured.
- **Bound the number of findings before you render.** A string longer than about 540 million characters cannot be built in V8 (figure recorded in the closing section of the build record); the reference's output is linear in the findings (one object with 300,000 findings rendered to 147.6 million characters in 0.9 s).
- **Treat the Markdown report as untrusted text.** It escapes nothing: names, titles, details, excerpts and warnings that contain `|`, backticks, a leading `#`, HTML or line breaks go into the report as they are, and an excerpt can close its own code fence. Escape or sanitise it in the layer that displays it.
- **Bound the sources you give `checkObjectPair`.** It applies no size limit of its own (the limits above are archive limits); the memory figures above apply to a single source as much as to an archive.
- **Pass `"en"` or `"de"` as the language.**
- **Validate before you fingerprint.** Call `validateArchive` on an archive before `objectFileHashes`.
- **Treat REVIEW as a decision a person has to take**, and do not turn a PASS into an acceptance the report does not make.

## Parity with the reference

The reference is the Python app `abap-drift-auditor`, commit `d27bc40` (`d27bc40dc17de8bee54a7c422049965a5aaed832`), rule catalog version `2026-08-17.1`. Parity is established by a recorded corpus, `golden/`: `npm run golden` runs the reference's own 334 tests under a recording plugin plus scripts of extra cases and writes 5,049 call records under 34 call names (for example `run_audit` 33, `render_markdown` 605, `parse_zip` 334, `align_object` 168; the counts are in `golden/MANIFEST.json`). The test suite replays every record against the port and compares the results strictly. For the pipeline and the report, differentials against the live reference on generated archives back the corpus: 5,000 whole-wave audits compared field for field and 12,000 audits rendered in both languages (24,000 reports), with no difference (build record, Tasks 14 and 15). `checkObjectPair` has no reference counterpart; its parity is its consistency with `runAudit`, above. `npm run golden` needs the reference checkout and its virtual environment, never changes the reference, and leaves the repository tree unchanged when nothing changed.

## Known deviations from the reference

Every one is also in `docs/build-record/progress.md`.

1. **XML with a DOCTYPE is unparseable.** The reference parses it (and expands internal entities); the port refuses to, as a parse error, to keep entity expansion out. For `.abapgit.xml` the defaults are used with a warning (if that file declared another starting folder, every object file may then lie outside the default folder `/src/` and be left out of the audit, with a warning each); for a metadata file no serializer is read (so the serializer comparison sees an empty version on that side, which can downgrade FAIL findings to REVIEW) and the metadata rule (DR-MET-001) and the function-group signature rule (DR-SIG-001) return nothing for the object. abapGit never writes a DOCTYPE.
2. **XML with a lone surrogate is unparseable.** The reference raises an exception nothing catches; the port treats it as a parse error. It cannot come from an archive, because members are decoded strictly as UTF-8.
3. **Metadata nested deeper than the reference's recursion limit is compared.** The reference's metadata comparison recurses and aborts with a `RecursionError` at a nesting of about 500 levels (497 or 498 measured, lower under a web server); the port compares at any depth.
4. **Five classes of archives are refused although the reference reads them:** ZIP64 archives; members compressed with bzip2 or LZMA; a member whose data yields more or fewer bytes than its declared size; a deflate stream that is invalid beyond the point where the declared size is reached; and archives whose members hand the inflater more compressed bytes than the archive is long (the work budget). The port's guard also refuses these before anything is audited. The reverse is true as well: an archive that is within the reference's limits (item 6) but beyond the port's is refused.
5. **`runAudit` validates both archives and the config itself.** In the reference the HTTP route does this and `run_audit` assumes valid input.
6. **The input limits and their codes differ from the reference's route** (`app/api/routes.py`, lines 49-50 and 73-108; the port's are `DEFAULT_LIMITS` in `src/engine/parsers/archiveGuard.ts` and `validateArchive`). The reference limits the two uploads together to 64 MiB and answers `upload_too_large`; the port limits each archive to 20 MiB and answers `upload_too_large` (so it also refuses one archive of 21 to 64 MiB). The reference limits the declared decompressed size of an archive to 256 MiB and answers `upload_too_large`; the port limits it to 100 MiB and answers `decompressed_too_large`. The reference has no limit on the number of members; the port refuses more than 5,000 with `too_many_members`. The 100 MiB, 20 MiB and 5,000 are the spec's limits.
7. **Error texts differ.** The reference's archive errors name the form fields (`'old_zip'`, `'new_zip'`), the port names the part (`'old'`, `'new'`). The size texts differ: the reference says that the two uploads together exceed 64 MB and that an archive decompresses to more than 256 MB, the port says that one archive is larger than 20 MB and that it decompresses to more than 100 MB; the member-count text has no counterpart. The reference's config error names the `config` form field, the port says `The audit configuration is not a valid WaveConfig.` (German: `Die Prüfkonfiguration ist keine gültige WaveConfig.`).
8. **`renderMarkdown(audit, "en")` renders English.** The reference tests the language by identity with its enum member, so a plain Python string `"en"` renders German there; its route cannot reach that, because the model coerces. Any other value than `"en"` renders German in both.

`footer.app_version` is `ENGINE_VERSION`; `footer.timestamp_utc` is `""` (the caller sets it).

- Errors: `EngineInputError` with the code `invalid_config`, `invalid_zip`, `upload_too_large`, `decompressed_too_large` or `too_many_members`; each carries `message_en` and `message_de`, and the archive errors name the part (`'old'` or `'new'`). Anything else that escapes is a defect or resource exhaustion, and the caller treats the run as not accepted.
- The config is validated like the reference's route validates it (`WaveConfig.model_validate_json`): it must be a plain object that JSON could carry; a missing field gets its default, a present field must have its type (`wave_name`, `policy_profile`: strings; `producer`, `target_release`, `language`: exactly one of the enum values, so `"DE"` or `null` is refused); unknown extra fields are ignored. A bad config is `invalid_config`, before any archive is read. Because the whole value must be what JSON text can carry, a config built in code is also refused when a field, or an extra field, is explicitly `undefined` (`{ language: maybeLanguage }` with an undefined variable), when one object is reachable under two keys (or a cycle), when a number is `NaN` or infinite, or when it holds a function, a class instance, a `Date`, a `Map` or a getter. "Partial config" holds at run time only: the TypeScript type `WaveConfig` still requires all five fields, so a caller in TypeScript passes a complete one (`defaultWaveConfig()` and then changes) or casts.
- The arguments are not changed.

### `checkObjectPair(objType, objName, oldSource, newSource, config?): ObjectCheck`

Audits one source file of one object given as two strings, without archives. `objType` is `"PROG"`, `"CLAS"` or `"INTF"` (anything else, `FUGR` and `UNKNOWN` included, is `unsupported_object_type`). The result is `{ object, scope_note_en, scope_note_de }`; the scope notes say that only the given source was compared and that other files of the object (local includes, metadata) were not audited, so a caller must not present the result as an audit of the whole object.

The `object` is the one `runAudit` returns for the same object when both archives contain exactly that one source file (`<name lower case>.<type>.abap`, no metadata); a test compares them field for field. Consequences: the strings are the file's content, so a leading U+FEFF is the byte order mark of the file and a lone surrogate becomes U+FFFD; an empty source is a present, empty file, so empty against non-empty is `changed` (never `new`) and two equal sources are `unchanged`; the object name is written as abapGit writes a file name (`/NS/NAME` as `#ns#name`, `.` as `%2e`) and the name in the result is the one the archive reader reads back, upper case. A name that cannot be read back as itself is `invalid_object_name`: for example a NUL, a name of the form `(ns)name` (read back as `/NS/NAME`), a lone surrogate, a non-string, and a name whose case conversion does not round-trip (such as U+0130, the Kelvin sign U+212A, the Ohm sign U+2126, the Angstrom sign U+212B or U+1E9E; the reader lower-cases every file name before it upper-cases it); a source that is not a string is `invalid_source`; a bad config is `invalid_config`. The sources are not size-limited: a caller that takes them from users bounds them first.

### `objectFileHashes(data: Uint8Array): Map<string, string>`

For every object of an archive, the key `${obj_type}:${obj_name}` (for example `PROG:ZDEMO`, `CLAS:/NS/ZCL_X`) and the SHA-256 (lower-case hex) over its files in code-point order of the file name, each written as: the file name in UTF-8, one zero byte, the file's length in bytes as decimal digits (no leading zeros, `0` for an empty file), one zero byte, the file's bytes. Nothing follows the bytes. The length makes the stream unambiguous: file names cannot hold a zero byte, and a file whose content imitates the next file's name and bytes gives another value (a test pins two such pairs).

The value changes when a file is added to the object or removed from it, when a file's bytes change, and when a file's lower-cased base name changes. It does not change with the order of the archive's members, with the folder a member sits in (a wrapper folder, a sub-folder of the starting folder; a member that leaves the starting folder is no longer a file of the object, which is a removal), with the case of a member's name (names are lower-cased on reading), or with any other object in the archive. Unknown files (names outside the object types the engine audits, `package.devc.xml` and the like) are not objects and get no entry; an archive without an object gives an empty map. A file name with a zero byte would be refused with `invalid_zip` (the archive reader cannot produce one). **Precondition: the archive has passed `validateArchive`.** The function reads it with `parseZip`, which applies no limits; it throws `invalid_zip` for an archive it cannot read.

### `renderMarkdown(audit: WaveAudit, lang: Language): string`

The acceptance report as Markdown, character for character what the reference renders. `lang` is `"en"` or `"de"`; any other value renders German. It never changes the audit. Throws no `EngineInputError`; a verdict, severity, change or confidence outside the model's enum values is a plain `Error` (`KeyError: ...`, as the reference's `KeyError`), and a value that is no audit a `TypeError`. See the caller's duties below: **the report escapes nothing.**

### `validateArchive(data, part, limits?)`, `DEFAULT_LIMITS`

Returns when the archive is acceptable, else throws `EngineInputError`. It checks the upload size, reads the central directory, checks the member count and the sum of the declared sizes, and then reads every member once (the reference's `testzip()`), so that a corrupt archive is refused here and not later. `part` (`"old"` or `"new"`) only names the archive in the error text. `DEFAULT_LIMITS` is frozen: `max_zip_bytes` 20 MiB, `max_decompressed_bytes` 100 MiB, `max_members` 5,000. `runAudit` calls it itself; `objectFileHashes` and `parseZip` do not, so a caller of those calls it first.

### Errors

Malformed input is an `EngineInputError` (`code`, `message_en`, `message_de`); nothing else is turned into one.

| Function | Codes it throws |
|---|---|
| `runAudit` | `invalid_config`; then, for the old archive and then the new one, `upload_too_large`, `invalid_zip`, `too_many_members`, `decompressed_too_large` |
| `checkObjectPair` | `invalid_config`, `unsupported_object_type`, `invalid_object_name`, `invalid_source` |
| `validateArchive` | `upload_too_large`, `invalid_zip`, `too_many_members`, `decompressed_too_large` |
| `objectFileHashes` | `invalid_zip` |
| `renderMarkdown` | none (see above) |

A wrong argument type (an archive that is not a `Uint8Array`, `null`, a malformed `limits` object: `{}` switches all three limits off) is a programming error that TypeScript catches; it is not turned into an `EngineInputError` and the engine does not check for it (a `null` archive gives a `TypeError`, a string or an `ArrayBuffer` an `invalid_zip` that does not describe the real mistake).

### Catalog

`DRIFT_RULES` (25 rules), `RULES_BY_ID` and `DOC_REFERENCES` (17 documentation references) are read-only data generated from the reference; `CATALOG_VERSION` is `2026-08-17.1`.

## What the caller must do

The engine is a pure function of its inputs and does not bound itself beyond the limits above.

- **Bound the run in time and memory, and treat a run that does not finish, or crashes, as "not accepted".** Inputs within the limits can need more than 1 GB; the shape that completed under a 1 GB heap is one shape, not a ceiling. Measured on the build machine (Node 26, CPython 3.12 for the reference): a wave at the upload limits (4,000 programs, 99.4 MB of source per side, 9.3 MB archive; build record, Task 14) takes 54.9 s and about 504 MB peak and completes under a 1 GB heap cap; 2,000 small programs take 0.85 s. Against that, one PROG whose source holds a single statement of 20,000,000 characters (an archive of 20,303 bytes) made `runAudit` abort with "JavaScript heap out of memory" after 5.8 s under `--max-old-space-size=1024`; without a cap it returned PASS in 15.7 s at 1.39 GB peak, where the reference returns PASS in 28.4 s at 642 MB; a 50 MB comment line, by contrast, took 1.1 s and 390 MB, so the cost is per statement (measured in the Task 16 review; the engine's memory per statement is open for the final review of the branch). Above roughly 134 million characters in one statement the port throws `RangeError: Invalid array length` (seen at 2×10^8 characters through `checkObjectPair`, same review). A small hostile archive that produces 300,000 findings on one object needs about 0.8 GB (an earlier measurement, recorded in the closing section of the build record), and one program with 2,000 renamed FORMs took 43 s and 388 MB (Task 10). An out-of-memory abort inside V8 cannot be caught, so the caller has to size and bound the run from outside and treat a crashed one as not accepted. The time on Forge's hardware has not been measured.
- **Bound the number of findings before you render.** A string longer than about 540 million characters cannot be built in V8 (figure recorded in the closing section of the build record); the reference's output is linear in the findings (one object with 300,000 findings rendered to 147.6 million characters in 0.9 s).
- **Treat the Markdown report as untrusted text.** It escapes nothing: names, titles, details, excerpts and warnings that contain `|`, backticks, a leading `#`, HTML or line breaks go into the report as they are, and an excerpt can close its own code fence. Escape or sanitise it in the layer that displays it.
- **Bound the sources you give `checkObjectPair`.** It applies no size limit of its own (the limits above are archive limits); the memory figures above apply to a single source as much as to an archive.
- **Pass `"en"` or `"de"` as the language.**
- **Validate before you fingerprint.** Call `validateArchive` on an archive before `objectFileHashes`.
- **Treat REVIEW as a decision a person has to take**, and do not turn a PASS into an acceptance the report does not make.

## Parity with the reference

The reference is the Python app `abap-drift-auditor`, commit `d27bc40` (`d27bc40dc17de8bee54a7c422049965a5aaed832`), rule catalog version `2026-08-17.1`. Parity is established by a recorded corpus, `golden/`: `npm run golden` runs the reference's own 334 tests under a recording plugin plus scripts of extra cases and writes 5,049 call records under 34 call names (for example `run_audit` 33, `render_markdown` 605, `parse_zip` 334, `align_object` 168; the counts are in `golden/MANIFEST.json`). The test suite replays every record against the port and compares the results strictly. For the pipeline and the report, differentials against the live reference on generated archives back the corpus: 5,000 whole-wave audits compared field for field and 12,000 audits rendered in both languages (24,000 reports), with no difference (build record, Tasks 14 and 15). `checkObjectPair` has no reference counterpart; its parity is its consistency with `runAudit`, above. `npm run golden` needs the reference checkout and its virtual environment, never changes the reference, and leaves the repository tree unchanged when nothing changed.

## Known deviations from the reference

Every one is also in `docs/build-record/progress.md`.

1. **XML with a DOCTYPE is unparseable.** The reference parses it (and expands internal entities); the port refuses to, as a parse error, to keep entity expansion out. For `.abapgit.xml` the defaults are used with a warning (if that file declared another starting folder, every object file may then lie outside the default folder `/src/` and be left out of the audit, with a warning each); for a metadata file no serializer is read (so the serializer comparison sees an empty version on that side, which can downgrade FAIL findings to REVIEW) and the metadata rule (DR-MET-001) and the function-group signature rule (DR-SIG-001) return nothing for the object. abapGit never writes a DOCTYPE.
2. **XML with a lone surrogate is unparseable.** The reference raises an exception nothing catches; the port treats it as a parse error. It cannot come from an archive, because members are decoded strictly as UTF-8.
3. **Metadata nested deeper than the reference's recursion limit is compared.** The reference's metadata comparison recurses and aborts with a `RecursionError` at a nesting of about 500 levels (497 or 498 measured, lower under a web server); the port compares at any depth.
4. **Five classes of archives are refused although the reference reads them:** ZIP64 archives; members compressed with bzip2 or LZMA; a member whose data yields more or fewer bytes than its declared size; a deflate stream that is invalid beyond the point where the declared size is reached; and archives whose members hand the inflater more compressed bytes than the archive is long (the work budget). The port's guard also refuses these before anything is audited. The reverse is true as well: an archive that is within the reference's limits (item 6) but beyond the port's is refused.
5. **`runAudit` validates both archives and the config itself.** In the reference the HTTP route does this and `run_audit` assumes valid input.
6. **Two error texts differ.** The reference's archive errors name the form fields (`'old_zip'`, `'new_zip'`) and its config error names the `config` form field; the port names the part (`'old'`, `'new'`) and says `The audit configuration is not a valid WaveConfig.` (German: `Die Prüfkonfiguration ist keine gültige WaveConfig.`).

`footer.app_version` is `ENGINE_VERSION` and `footer.timestamp_utc` is `""`, as the reference's `run_audit` leaves the timestamp.

## Scripts

- `npm test` runs the Vitest suite.
- `npm run typecheck` runs `tsc --noEmit`.
- `npm run lint` runs ESLint.
- `npm run golden` regenerates the golden corpus from the reference implementation.
