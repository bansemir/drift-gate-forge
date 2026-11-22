# Third-party licences

| Name | Version | Licence | Source | Scope |
|---|---|---|---|---|
| fflate | 0.8.3 | MIT | https://github.com/101arrowz/fflate | dev (tests only: builds fixture archives) |
| saxes | 6.0.0 | ISC | https://github.com/lddubeau/saxes | runtime (pinned exactly, see below) |
| xmlchars | 2.2.0 | MIT | https://github.com/lddubeau/xmlchars | runtime (a dependency of saxes) |
| typescript | 5.9.3 | Apache-2.0 | https://github.com/microsoft/TypeScript | dev |
| vitest | 5.1.1 | MIT | https://github.com/vitest-dev/vitest | dev |
| eslint | 10.15.0 | MIT | https://github.com/eslint/eslint | dev |
| typescript-eslint | 8.73.0 | MIT | https://github.com/typescript-eslint/typescript-eslint | dev |
| @types/node | 22.20.5 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped | dev |
| CPython `difflib` (algorithm ported in Task 9) | n/a | PSF-2.0 | https://github.com/python/cpython/blob/main/Lib/difflib.py | algorithm port |
| CPython `zipfile` (the archive reader of Task 8, `src/engine/parsers/archiveGuard.ts` and `zipReader.ts`, follows it) | n/a | PSF-2.0 | https://github.com/python/cpython/blob/main/Lib/zipfile/__init__.py | algorithm port |
| zlib 1.2.12 `inflate.c` and `inftrees.c` (`src/engine/parsers/inflate.ts` follows them check by check) | n/a | Zlib | https://github.com/madler/zlib | algorithm port |

`saxes` is pinned to exactly 6.0.0 in `package.json`: the XML reader (`src/engine/parsers/xml.ts`) depends on the timing of its events (for example that a text event fires once the `<` of the next markup has been read), so a new version needs the XML differential of `tools/differential/t07-xml-filenames` re-run before it is taken. Its dependency `xmlchars` is not pinned the same way: `saxes`'s own manifest asks for `^2.2.0`, so the version floats within that range, and only `package-lock.json` holds it at 2.2.0 (`npm ci` and `npm install` keep that version; `npm update` may move it within the range).
