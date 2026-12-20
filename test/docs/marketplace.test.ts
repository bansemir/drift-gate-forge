import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const listing = readFileSync("docs/submission/marketplace.md", "utf8");

function sections(markdown: string, marker: RegExp) {
  return markdown.split(marker).slice(1).map((section) => {
    const [title, ...lines] = section.split(/\r?\n/);
    return { title: title!.trim(), body: lines.join("\n").trim() };
  });
}

const fields = sections(listing, /^## /m);
const field = (name: string) => fields.find(({ title }) => title === name)!.body;
const fitsTagline = (text: string) => text.length > 0 && text.length <= 80;
const forbidden = /\b(?:proof|proves?|guarantee\w*|verified\s+correct|AI[-\s]+powered)\b/i;

test("the listing fields appear once in order with the published name and open ticket", () => {
  expect(fields.map(({ title }) => title)).toEqual([
    "Listing name",
    "Tagline",
    "Summary",
    "Description",
    "Highlights",
    "What this listing does not include",
    "Privacy and security answers",
    "Support and documentation",
    "Review ticket",
  ]);
  expect(field("Listing name")).toBe("Drift Gate for ABAP");
  expect(field("Review ticket")).toBe("OPEN");
});

test("the tagline, summary, description and three highlights fit their fields", () => {
  expect(fitsTagline(field("Tagline"))).toBe(true);
  expect(field("Summary").length).toBeGreaterThan(0);
  expect(field("Summary").length).toBeLessThanOrEqual(250);
  const words = field("Description").split(/\s+/).length;
  expect(words).toBeGreaterThanOrEqual(300);
  expect(words).toBeLessThanOrEqual(500);
  const highlights = sections(field("Highlights"), /^### /m);
  expect(highlights).toHaveLength(3);
  for (const { title, body } of highlights) {
    expect(title.length).toBeGreaterThan(0);
    expect(title.length).toBeLessThanOrEqual(50);
    expect(body.length).toBeGreaterThan(0);
    expect(body.length).toBeLessThanOrEqual(220);
  }
});

test("the description explains the audit, audience, gate and limits of the evidence", () => {
  const description = field("Description");
  for (const wording of [
    "QA and transport owners and development leads",
    "two abapGit exports of the same package",
    "a deterministic heuristic audit with REVIEW escalation",
    "Rule-based, deterministic, runs without an LLM \u2014 built with AI.",
    "abap-mcp gives a before/after verdict on lint findings and structural changes",
    "Drift Gate checks for behavioural drift in the statements themselves",
    "blocks that transition until there is a recorded run with no failures",
    "identified people have recorded all required approvals",
    "hashes of both audited archives",
    "cannot establish that the two archives are the true before and after states",
    "Rovo agent why a work item is blocked. It explains findings and never decides, approves or changes a verdict.",
    "SAP and ABAP are trademarks of SAP SE. Drift Gate is an independent project.",
  ]) expect(description).toContain(wording);
  expect(description).not.toMatch(forbidden);
  expect(listing).not.toMatch(forbidden);
});

test("an 81-character tagline fails the tagline limit", () => {
  expect(fitsTagline("a".repeat(80))).toBe(true);
  expect(fitsTagline("a".repeat(81))).toBe(false);
});

test("adding a guarantee to the description fails the wording check", () => {
  expect(field("Description") + " We guarantee correctness.").toMatch(forbidden);
});

test("the Jira-only listing explains the record, Context tab and panel messages", () => {
  const limits = field("What this listing does not include");
  expect(limits).toContain("free Marketplace edition works with Jira only");
  expect(limits).toContain("Confluence record page and the Context tab's page search belong to the edition installed by link");
  expect(limits).toContain("Markdown file attached to the work item");
  expect(limits).toContain("Panel messages about Confluence refer to a connection this edition cannot have");
});

test("privacy answers cover the audit boundary, storage, permissions and uninstallation", () => {
  const privacy = field("Privacy and security answers");
  expect(privacy).toContain("no data leaves Atlassian; no external network access; no model calls");
  expect(privacy).toContain("Forge SQL database on Atlassian");
  expect(privacy).toContain("findings with code excerpts, decisions with account IDs");
  expect(privacy).toContain("does not store the archives");
  expect(privacy).toContain("This edition requests two permissions");
  expect(privacy).toContain("edition installed by link requests six permissions");
  expect(privacy).toContain("`read:jira-work` reads work items and attachments");
  expect(privacy).toContain("`write:jira-work` writes the searchable `aiGate` property and attaches the Markdown record");
  expect(privacy).toContain("`read:space:confluence` lists spaces");
  expect(privacy).toContain("`read:page:confluence` finds the record page");
  expect(privacy).toContain("`write:page:confluence` creates or updates the record page");
  expect(privacy).toContain("`search:confluence` searches pages for object names");
  expect(privacy).toContain("soft deletes the Forge data and deletes it permanently after 28 days");
  expect(privacy).toContain("Request recovery within 21 days of the original uninstallation");
  expect(privacy).toContain("Jira attachments and Confluence pages remain until you delete them");
});

test("support and documentation retain all four placeholders", () => {
  for (const placeholder of ["[CONTACT EMAIL]", "[DOCUMENTATION URL]", "[PRIVACY URL]", "[TERMS URL]"]) {
    expect(field("Support and documentation")).toContain(placeholder);
  }
});
