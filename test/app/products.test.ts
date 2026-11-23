// Confluence as an optional product (plan 3, Task 1): whether the installation's contexts name
// Confluence. The brief's test first; then the readings the live documentation leaves open (the case
// of `resourceOwner`, a context whose string form is the plain object's, one whose toString throws).
import { expect, test } from "vitest";
import { isConfluenceContext } from "../../src/app/domain/products";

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
