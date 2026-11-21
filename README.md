# drift-gate-forge

This repository will contain a pure TypeScript port of the ABAP drift audit engine, which a later plan bundles into an Atlassian Forge app. The engine is a deterministic heuristic audit, not a proof of correctness. It is a library with no `@forge/*` imports, no network access and no file access.

## Scripts

- `npm test` runs the Vitest suite.
- `npm run typecheck` runs `tsc --noEmit`.
- `npm run lint` runs ESLint.
- `npm run golden` regenerates the golden corpus from the reference implementation.
