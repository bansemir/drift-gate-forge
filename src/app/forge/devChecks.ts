// Whether the developer checks are on for an invocation (final fix wave, M14): the panel's developer
// controls and the dev-only `diag` resolver need the development environment (ruling F28) AND the
// Forge environment variable DEV_CHECKS_VARIABLE set to "on" for that environment. Absent (the
// default) or any other value, they are off, so that the development installation used for the exit
// check and the video shows no developer controls unless someone switches them on:
//   npx forge variables set -e development DRIFT_GATE_DEV_CHECKS on
// and then deploys (a variable reaches the functions with the next deployment); `npx forge variables
// unset -e development DRIFT_GATE_DEV_CHECKS` and a deployment switch them off again.

/** The Forge environment variable that switches the developer checks on. */
export const DEV_CHECKS_VARIABLE = "DRIFT_GATE_DEV_CHECKS";

/** True only in DEVELOPMENT with DRIFT_GATE_DEV_CHECKS exactly "on" in `variables` (the function's process.env on Forge). */
export function devChecksOn(environmentType: unknown, variables: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return environmentType === "DEVELOPMENT" && variables[DEV_CHECKS_VARIABLE] === "on";
}
