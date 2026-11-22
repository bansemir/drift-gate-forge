// Temporary (plan 2, Task 3 spike; Task 11 replaces it): the workflow validator of the function
// type. It holds no decision logic, only the fixed spike return, and logs one line per invocation
// (issue key, whether the context argument carried a principal, a timestamp) for `forge logs`.

interface ValidatorPayload {
  issue?: { key?: string };
}

interface ValidatorContext {
  principal?: unknown;
}

// Set to true after the blocked check on the demo site (plan 2, Task 3, step 3).
const SPIKE_RESULT = false;

export const validate = (payload: ValidatorPayload, context?: ValidatorContext) => {
  const hasPrincipal = context?.principal !== undefined && context?.principal !== null;
  console.log(
    `drift-gate-validator invoked issue=${payload?.issue?.key ?? "none"} principal=${hasPrincipal} at=${new Date().toISOString()}`,
  );
  return { result: SPIKE_RESULT, errorMessage: "Drift Gate spike: blocked." };
};
