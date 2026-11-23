// Confluence as an optional product (plan 3, Task 1): whether the installation's contexts name
// Confluence. The brief's test first; then the readings the live documentation leaves open (the case
// of `resourceOwner`, a context whose string form is the plain object's, one whose toString throws).
import { expect, test } from "vitest";
import { CONFLUENCE_NOT_CONNECTED, isConfluenceContext, isConfluenceNotConnected, isNotInstalledAnswer } from "../../src/app/domain/products";

const ctx = (resourceOwner: string | undefined, ari: string) => ({ resourceOwner, toString: () => ari });

test("Confluence is detected from the installation contexts", () => {
  expect(isConfluenceContext([ctx("jira", "ari:cloud:jira::site/c1")])).toBe(false);
  expect(isConfluenceContext([ctx("jira", "ari:cloud:jira::site/c1"), ctx("Confluence", "x")])).toBe(true);
  expect(isConfluenceContext([ctx(undefined, "ari:cloud:confluence::site/c1")])).toBe(true);
  expect(isConfluenceContext([])).toBe(false);
});

test("resourceOwner compares without case; anything else of it is no Confluence", () => {
  for (const owner of ["confluence", "CONFLUENCE", "Confluence"]) expect(isConfluenceContext([ctx(owner, "x")]), owner).toBe(true);
  for (const owner of ["jira", "confluence-cloud", " confluence", ""]) expect(isConfluenceContext([ctx(owner, "x")]), owner).toBe(false);
});

test("the string form counts when it holds the segment :confluence: in any case", () => {
  expect(isConfluenceContext([ctx(undefined, "ari:cloud:CONFLUENCE::site/c1")])).toBe(true);
  expect(isConfluenceContext([ctx(undefined, "ari:cloud:jira::site/confluence")])).toBe(false);
  expect(isConfluenceContext([ctx(undefined, "confluence")])).toBe(false);
});

test("a context the runtime hands over in another form never throws and counts only when it names Confluence", () => {
  const plain = { cloudId: "c1" } as unknown as { toString(): string };
  const throwing = { toString: () => { throw new Error("no string form"); } };
  const ownerNotString = { resourceOwner: 7, toString: () => "x" } as unknown as { toString(): string };
  expect(isConfluenceContext([plain, throwing, ownerNotString])).toBe(false);
  // an ARI given as a string is its own string form
  expect(isConfluenceContext(["ari:cloud:confluence::site/c1" as unknown as { toString(): string }])).toBe(true);
  expect(isConfluenceContext([null as unknown as { toString(): string }, ctx("confluence", "x")])).toBe(true);
});

// The site's answer while Confluence is not connected (plan 3, Task 1, 2026-11-23, dev 6.0.0): a read
// as the app from the issue panel got HTTP 403 {"code":403,"message":"The app is not installed on this
// instance"}. The adapters give that answer its own error code, so that a use case can tell it apart.
const SITE_403 = '{"code":403,"message":"The app is not installed on this instance"}';

test("the not-connected answer is a 403 that says the app is not installed on this instance", () => {
  expect(isNotInstalledAnswer(403, SITE_403)).toBe(true);
  expect(isNotInstalledAnswer(403, "the APP is NOT installed on this instance.")).toBe(true);
  // another 403 (no permission in the space), and the same text with another status, are other failures
  expect(isNotInstalledAnswer(403, '{"message":"User not permitted to create page"}')).toBe(false);
  expect(isNotInstalledAnswer(404, SITE_403)).toBe(false);
  expect(isNotInstalledAnswer(403, "")).toBe(false);
});

test("an error carries the not-connected code or it does not", () => {
  expect(isConfluenceNotConnected(Object.assign(new Error("x"), { code: CONFLUENCE_NOT_CONNECTED }))).toBe(true);
  expect(isConfluenceNotConnected(Object.assign(new Error("x"), { code: "other" }))).toBe(false);
  for (const v of [new Error("The app is not installed on this instance"), null, undefined, "confluence_not_connected", { code: CONFLUENCE_NOT_CONNECTED }]) {
    expect(isConfluenceNotConnected(v), String(v)).toBe(typeof v === "object" && v !== null && !(v instanceof Error));
  }
});
