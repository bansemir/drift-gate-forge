// Confluence as an optional product (plan 3, Task 1; spec 5.10). The manifest declares Jira required
// and Confluence optional (`app.compatibility`); an admin connects Confluence when ready, and until
// then the app works with Jira alone. Whether it is connected is read from the installation's
// contexts, one per Atlassian app the installation acts in (the live app-context page: each context
// is a ContextAri with an optional `resourceOwner`, "such as Jira or Confluence", and a toString()
// that gives the context's ARI). The documentation leaves the exact value open, so both readings
// count: the owner compared without case, or the segment `:confluence:` in the string form (the ARI
// `ari:cloud:confluence::site/<cloudId>`).
// No Forge import (test/app/layering.test.ts); the adapter reads the contexts.

/** What a context of the installation is read for: its owner and its string form (the context's ARI). */
export interface ProductContext { resourceOwner?: unknown; toString(): string }

/** The string form of a context, or "" when it has none that can be read (a toString that throws). */
function stringForm(c: unknown): string {
  try {
    return String(c);
  } catch {
    return "";
  }
}

/** Whether one context names Confluence: its `resourceOwner` is `confluence` in any case, or its string form holds `:confluence:` in any case. */
function namesConfluence(c: unknown): boolean {
  if (c === null || c === undefined) return false;
  const owner = typeof c === "object" ? (c as { resourceOwner?: unknown }).resourceOwner : undefined;
  if (typeof owner === "string" && owner.toLowerCase() === "confluence") return true;
  return stringForm(c).toLowerCase().includes(":confluence:");
}

/**
 * True when any of the installation's contexts names Confluence: its `resourceOwner` equals
 * `confluence` without regard to case, or its string form contains `:confluence:` (the context ARI's
 * product segment), also without regard to case. A context that cannot be read counts as no
 * Confluence (fail closed: the app then behaves as a Jira-only app).
 */
export function isConfluenceContext(contexts: ReadonlyArray<{ resourceOwner?: string; toString(): string }>): boolean {
  return contexts.some(namesConfluence);
}

/**
 * The error code the Confluence adapters give an answer that says Confluence is not connected to the
 * installation (plan 3, Task 1). Observed on the demo site on 2026-11-23 before the connect: a request
 * as the app from the issue panel got HTTP 403 `{"code":403,"message":"The app is not installed on
 * this instance"}`, a plain response, no Forge proxy error. A use case tells this failure apart from
 * others (a space the app may not write to, an unreachable Confluence) by isConfluenceNotConnected.
 */
export const CONFLUENCE_NOT_CONNECTED = "confluence_not_connected";

/** Whether a Confluence answer is the not-connected one: status 403 and a body that says the app is not installed on this instance (any case). */
export function isNotInstalledAnswer(status: number, body: string): boolean {
  return status === 403 && /the app is not installed on this instance/i.test(body);
}

/** Whether an error carries CONFLUENCE_NOT_CONNECTED as its `code`. */
export function isConfluenceNotConnected(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === CONFLUENCE_NOT_CONNECTED;
}
