# Third-party licences

Drift Gate itself is licensed under the Apache License, Version 2.0 (`LICENSE`). The table lists what it uses from others. The packages are not part of this repository; `npm` fetches them. For the material that is part of it, the section "Licence texts in this repository" below names the files, the changes and the texts.

| Name | Version | Licence | Source | Scope |
|---|---|---|---|---|
| fflate | 0.8.3 | MIT | https://github.com/101arrowz/fflate | runtime, bundled into the backend (plan 2, Task 8, ruling F12: the dev-only cost job of `diag`, `src/app/forge/costShapes.ts`, builds the cost shapes' archives with it; the engine does not use it, it has its own inflater); also the tests' fixture archives; pinned exactly |
| saxes | 6.0.0 | ISC | https://github.com/lddubeau/saxes | runtime (pinned exactly, see below) |
| xmlchars | 2.2.0 | MIT | https://github.com/lddubeau/xmlchars | runtime (a dependency of saxes) |
| typescript | 5.9.3 | Apache-2.0 | https://github.com/microsoft/TypeScript | dev |
| vitest | 5.1.1 | MIT | https://github.com/vitest-dev/vitest | dev |
| eslint | 10.15.0 | MIT | https://github.com/eslint/eslint | dev |
| typescript-eslint | 8.73.0 | MIT | https://github.com/typescript-eslint/typescript-eslint | dev |
| @types/node | 22.20.5 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped | dev |
| @forge/cli | 15.1.0 | Atlassian Developer Terms (proprietary, `LICENSE.txt` in the package; npm says "SEE LICENSE IN LICENSE.txt") | https://www.npmjs.com/package/@forge/cli | dev (the `forge` command: lint, deploy, install; pinned exactly) |
| @forge/api | 8.5.0 | Atlassian Developer Terms (as above) | https://www.npmjs.com/package/@forge/api | runtime (Jira REST calls, i18n; later tasks; pinned exactly) |
| @forge/resolver | 2.0.2 | Atlassian Developer Terms (as above) | https://www.npmjs.com/package/@forge/resolver | runtime (backend resolver `handler`; pinned exactly) |
| @forge/react | 12.5.0 | Atlassian Developer Terms (as above) | https://www.npmjs.com/package/@forge/react | runtime (UI Kit components, `useTranslation`; pinned exactly) |
| @forge/bridge | 7.3.0 | Atlassian Developer Terms (as above) | https://www.npmjs.com/package/@forge/bridge | runtime (frontend `invoke` of resolvers; pinned exactly) |
| @forge/events | 3.0.10 | Atlassian Developer Terms (as above) | https://www.npmjs.com/package/@forge/events | runtime (the job queue `drift-gate-jobs` and the migration queue, `src/app/adapters/jobQueue.ts`, `src/app/forge/migrations.ts`; pinned exactly) |
| @forge/sql | 4.0.10 | Atlassian Developer Terms (as above) | https://www.npmjs.com/package/@forge/sql | runtime (the Forge SQL store and its migrations, `src/app/adapters/sqlStore.ts`, `src/app/forge/migrations.ts`; pinned exactly) |
| react | 18.3.1 | MIT | https://github.com/facebook/react | runtime (UI Kit panel; 18.x on purpose: `@forge/react` 12.5.0 depends on `^18.2.0`; pinned exactly) |
| yaml | 2.9.1 | ISC | https://github.com/eemeli/yaml | dev (tests only: `test/app/manifest.test.ts` parses `manifest.yml`; pinned exactly) |
| CPython `difflib` (algorithm ported in Task 9) | n/a | PSF-2.0 | https://github.com/python/cpython/blob/main/Lib/difflib.py | algorithm port |
| CPython `zipfile` (the archive reader of Task 8, `src/engine/parsers/archiveGuard.ts` and `zipReader.ts`, follows it) | n/a | PSF-2.0 | https://github.com/python/cpython/blob/main/Lib/zipfile/__init__.py | algorithm port |
| zlib 1.2.12 `inflate.c` and `inftrees.c` (`src/engine/parsers/inflate.ts` follows them check by check) | n/a | Zlib | https://github.com/madler/zlib | algorithm port |
| CPython `xml.etree.ElementTree` (the tree that `src/engine/parsers/xml.ts` builds) | n/a | PSF-2.0 | https://github.com/python/cpython/blob/main/Lib/xml/etree/ElementTree.py | algorithm port |
| Expat 2.7.4 (`src/engine/parsers/xml.ts` follows its rules for the XML declaration, names and namespaces) | n/a | MIT | https://github.com/libexpat/libexpat | algorithm port |
| abapGit, the package `src/persist` at commit `1b295ca` (`docs/samples/PROVENANCE.md`) | n/a | MIT | https://github.com/abapGit/abapGit | sample archives and test data |

`saxes` is pinned to exactly 6.0.0 in `package.json`: the XML reader (`src/engine/parsers/xml.ts`) depends on the timing of its events (for example that a text event fires once the `<` of the next markup has been read), so a new version needs the XML differential of `tools/differential/t07-xml-filenames` re-run before it is taken. Its dependency `xmlchars` is not pinned the same way: `saxes`'s own manifest asks for `^2.2.0`, so the version floats within that range, and only `package-lock.json` holds it at 2.2.0 (`npm ci` and `npm install` keep that version; `npm update` may move it within the range).

The `@forge/*` packages carry no open-source licence: their `LICENSE.txt` grants use "in accordance with the Atlassian Developer Terms" (https://developer.atlassian.com/platform/marketplace/atlassian-developer-terms/). They are pinned exactly like `saxes` so that a Forge CLI or bundler change comes in only on purpose. `@types/react` 18.3.31 is not a direct dependency: `@forge/react` brings it in (and the `.tsx` panel type-checks with it), MIT, https://github.com/DefinitelyTyped/DefinitelyTyped.

## Licence texts in this repository

| Text | Applies to | What was changed |
|---|---|---|
| [`licenses/cpython-3.12.13.txt`](licenses/cpython-3.12.13.txt) | `src/engine/util/sequenceMatcher.ts` (`difflib`), `src/engine/parsers/archiveGuard.ts` and `zipReader.ts` (`zipfile`), `src/engine/parsers/xml.ts` (`xml.etree.ElementTree`) | Rewritten in TypeScript. `difflib`: only the matcher, without a junk function and with `autojunk` off. `zipfile`: reading only, one error for every failure, with size limits and with ZIP64, bzip2 and LZMA refused. `ElementTree`: only the tree, and a document with a DOCTYPE is refused. |
| [`licenses/zlib-1.2.12.txt`](licenses/zlib-1.2.12.txt) | `src/engine/parsers/inflate.ts` | An altered version, not the original software: rewritten in TypeScript, raw deflate only, in one call, and it refuses data that does not have the declared size. |
| [`licenses/expat-2.7.4.txt`](licenses/expat-2.7.4.txt) | `src/engine/parsers/xml.ts` | Rewritten in TypeScript: its name tables, and the checks in which `saxes`, which reads the markup, differs from Expat. |
| [`licenses/abapgit.txt`](licenses/abapgit.txt) | `docs/samples/real-code-old.zip` and `real-code-new.zip`, and the records in `golden/` made from them (`extra:wave:real_code`) | The before archive is unchanged. In the after archive an AI coding agent changed 34 of 42 files; `docs/samples/PROVENANCE.md` lists them. |
