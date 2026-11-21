# Drift Gate — working notes for coding agents

- Read `/Library/Vibes/toolkit/docs/superpowers/plans/2026-11-21-drift-gate-handoff.md` before any work. It names the spec, the plans and the points where you must stop and ask the user.
- `src/engine` is a pure library: no `@forge/*` imports, no network, no file access. Its behaviour must stay identical to the Python reference at `/Library/Vibes/toolkit/abap-drift-auditor`, which is read-only.
- Run the Atlassian CLI as `npx forge`. The bare `forge` on this machine is a different tool (Foundry).
- Commands: `npm test` · `npm run typecheck` · `npm run lint` · `npm run golden` (regenerates the corpus from the reference).
- Record every decision and every deviation from a plan in `docs/build-record/progress.md`.
- The engine is a deterministic heuristic audit, not a proof. Use that wording in every text.
