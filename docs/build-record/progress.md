# Progress ledger

## 2026-11-21 — Task 1: repository scaffold

Toolchain scaffolded on branch `feat/engine-port`. Installed versions: Node v26.8.2, npm 11.19.1, typescript 5.9.3, vitest 5.1.1, eslint 10.15.0, typescript-eslint 8.73.0, @types/node 22.20.5, fflate 0.8.3, saxes 6.0.0. The package is CommonJS-format (no `"type"` field, extensionless relative imports).

Deviations from the brief, both toolchain-only:

- `typescript` is pinned to `^5.9` (installed 5.9.3), not the latest 6.0.3. TypeScript 6 no longer loads `@types/node` automatically (`types` defaults to `[]`), so `node:fs` imports in tests failed `tsc`; the brief fixes the `tsconfig.json` option list exactly, so the compiler was pinned instead of adding a `types` option.
- `vitest.config.ts` uses `module.exports` instead of `export default`: with no `"type"` field in `package.json`, an ESM-syntax config makes Vite print a native-config-loader warning on every run.

## 2026-11-21 — Task 1 amendment

`@types/node` pinned to `^22` (installed 22.20.5): the app runs on Forge's Node 22/24 runtimes and no feature newer than Node 22 may be used, so Node 26 typings are not allowed to mask such use. `typescript` `^5.9` and the CommonJS `vitest.config.ts` were accepted in review.
