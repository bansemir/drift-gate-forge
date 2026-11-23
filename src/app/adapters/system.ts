// The clock, the ids and the log of the Forge functions (plan 2, Task 8).
import { randomBytes } from "node:crypto";
import type { Clock, Ids, Logger } from "../ports";

/** The system time, ISO 8601 in UTC with milliseconds. */
export const systemClock: Clock = { now: () => new Date().toISOString() };

/** 128 random bits as 32 lower-case hex characters (node:crypto). Random, not time-ordered: Forge SQL advises against sequential keys. */
export const randomIds: Ids = { next: () => randomBytes(16).toString("hex") };

/**
 * One line per entry in the function's log (`forge logs`), as JSON so that a stack's line breaks
 * stay inside the line (ruling F18: the fields name the error and the run, never archive content).
 */
export const consoleLog: Logger = {
  error(event, fields) {
    console.error(JSON.stringify({ event, ...fields }));
  },
};

/**
 * One informational line in the function's log, as JSON (plan 2, Task 13: the outcome of a granted
 * permission check). The same rule as consoleLog: fields name the check, never content.
 */
export function consoleNote(event: string, fields: Readonly<Record<string, string>>): void {
  console.log(JSON.stringify({ event, ...fields }));
}
