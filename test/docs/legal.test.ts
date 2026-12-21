import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const legal = (name: string) => readFileSync("docs/legal/" + name + ".md", "utf8");
const draft = /^<!--([\s\S]*?)-->/;
const body = (md: string) => md.replace(draft, "").trim();
const privacy = body(legal("privacy"));
const terms = body(legal("terms"));
const note = body(legal("README"));

const archiveSentence = "The app does not store the archives.";

function checkStorage(text: string) {
  expect(text).toContain(archiveSentence);
  expect(text).toContain("Findings, including the code excerpts in their evidence");
  expect(text).toMatch(/whole statements.*DR-HYG-002.*a complete test-class include/);
  expect(text).toContain("Very long excerpts are shortened for storage");
}

function unsupportedClaim(text: string) {
  const forbidden = [
    /\b(?:proofs?|prov(?:e[sd]?|en|ing)|guarantee(?:[sd]|ing)?)\b/i,
    /\bAI[-\s\u2010-\u2014]+powered\b|\bverif(?:y|ies|ied|ying)\s+(?:as\s+)?correct/i,
    /\bnobody compares\b|\bno (?:other )?tools? compares?\b/i,
  ];
  for (const pattern of forbidden) {
    const match = text.match(pattern);
    if (match) return match[0];
  }
  return null;
}

describe("Privacy statement", () => {
  const sections = privacy.split(/^## /m).slice(1);
  const [publisher, data, hosting, readers, tools, retention, logs] = sections;

  test("identifies the publisher and covers the seven topics in order", () => {
    expect(privacy.match(/^# .+$/gm)).toEqual(["# Drift Gate for ABAP \u2014 Privacy statement"]);
    expect(sections.map((part) => part.split("\n")[0])).toEqual([
      "Publisher and contact", "What Drift Gate reads, stores and writes", "Where the data stays",
      "Who can see the data", "What Rovo and MCP clients receive", "Retention and deletion",
      "What the publisher can see",
    ]);
    expect(publisher).toContain("[PUBLISHER NAME], a freelance consultant in Germany");
    expect(publisher).toContain("[POSTAL ADDRESS]");
    expect(publisher).toMatch(/rights of access, correction, erasure[^.]*\[CONTACT EMAIL\]/);
    expect(unsupportedClaim(privacy)).toBeNull();
  });

  test("directs requests about stored data to the site administrator", () => {
    expect(publisher).toContain(
      "To exercise your rights of access, correction, erasure, restriction, portability or objection, contact [CONTACT EMAIL]. " +
      "The publisher cannot see or change the data that the app stores in your site's installation. " +
      "For that data, contact the administrator of your Jira site.",
    );
  });

  test("matches the setup guide on archives and stored code evidence", () => {
    const guide = readFileSync("docs/SETUP.md", "utf8");
    const storage = guide.split(/^## What the app stores$/m)[1]?.split(/^## /m)[0];
    checkStorage(storage ?? "");
    checkStorage(data!);
  });

  test("rejects a privacy statement missing the archive sentence", () => {
    const missing = privacy.replace(archiveSentence, "");
    expect(() => checkStorage(missing)).toThrow(archiveSentence);
  });

  test("describes Jira reads, stored decisions, all three writes and record access", () => {
    expect(data).toContain("reads Jira work items and their attachments");
    expect(data).toContain("SHA-256 hashes of both archives");
    expect(data).toContain("account id, approval or rejection, time, comment");
    expect(data).toContain("aiGate");
    expect(data).toContain("attaches a Markdown file");
    expect(data).toContain("links to the record page");
    expect(data).toContain("one Confluence page per run");
    expect(readers).toContain("view the Jira work item can see its panel and attached records");
    expect(readers).toContain("read the Confluence space can read the page and its excerpts");
  });

  test("distinguishes the hosted audit from Rovo and external MCP answers", () => {
    expect(hosting).toContain("Forge SQL storage for your site");
    expect(hosting).toContain("Nothing leaves Atlassian");
    expect(hosting).toContain("no external network access and calls no language model");
    expect(tools).toMatch(/Rovo processes your question.*read-only actions.*line ranges.*no source code/);
    expect(tools).toContain(
      "These answers include gate status, verdicts, rule ids, object names, file names and line ranges. " +
      "For an object that was decided, they also include the decision, its time and the Atlassian account id of the person who decided. " +
      "They contain no source code and no decision comments.",
    );
    expect(tools).toContain("never decides, approves or changes a verdict");
    expect(tools).toMatch(/external MCP client.*receives the answers/);
    expect(tools).toContain("six work-item and rule tools return no source code");
    expect(tools).toMatch(/check-object.*excerpts of those sources to your MCP client.*stores nothing/);
  });

  test("separates hosted deletion and recovery from customer records", () => {
    expect(retention).toMatch(/soft deleted.*28 days from uninstallation.*then deletes/);
    expect(retention).toContain(
      "When you uninstall the app, Atlassian marks the data as deleted (it is soft deleted) and keeps it for its retention period, " +
      "currently 28 days from uninstallation. Atlassian then deletes it for good.",
    );
    expect(retention).toMatch(/does not automatically restore.*request recovery.*within 21 days/);
    expect(retention).toContain("requires the app to be uninstalled");
    expect(retention).toMatch(/Jira work items.*record pages in Confluence.*until you delete them/);
  });

  test("distinguishes publisher access from admin-controlled diagnostics", () => {
    expect(logs).toContain("no access to your site or the app's stored data");
    expect(logs).toMatch(/technical logs and metrics.*site admin turns off/);
    for (const label of ["Analytics access", "Logs access", "Custom metrics access"]) {
      expect(logs).toContain(label);
    }
    expect(logs).toMatch(/work item keys.*permission check results.*timings.*stack traces/);
    expect(logs).toContain("Log entries can include work item keys and ids; project, space, run, job, attachment and page ids; account type,");
  });
});

describe("Terms of use", () => {
  test("has the installation title and at most 600 words after the draft comment", () => {
    expect(terms.match(/^# .+$/gm)).toEqual(["# Drift Gate for ABAP \u2014 Terms of use"]);
    expect(terms.split(/\s+/).length).toBeLessThanOrEqual(600);
  });

  test("states the audit, transition and agent limits without unsupported claims", () => {
    expect(unsupportedClaim(terms)).toBeNull();
    expect(terms).toContain("a deterministic heuristic audit with REVIEW escalation");
    expect(terms).toContain("Rule-based, deterministic, runs without an LLM \u2014 built with AI.");
    expect(terms).toContain("A PASS means the rules found nothing to report");
    expect(terms).toContain("The Rovo agent explains results. It never decides, approves or changes a verdict.");
    expect(terms).toMatch(/blocks the transition.*recorded run.*identified people.*recorded all required decisions/);
    expect(terms).toMatch(/record shows the hashes.*does not establish.*true before and after states/);
    expect(terms).toContain("SAP and ABAP are trademarks of SAP SE. Drift Gate is an independent project.");
  });

  test("requires approvals and no failed object and explains when the demo counts", () => {
    const description = terms.split("## What the app does\n")[1]?.split(/^## /m)[0];
    expect(description).toContain(
      "With the workflow rule in place, the gate blocks the transition until there is a recorded run with no failed object " +
      "and identified people have recorded all required decisions as approvals. " +
      "A run of the bundled demo counts as a run unless a project admin has switched demo runs off.",
    );
  });

  test("rejects a guarantee added to the terms", () => {
    expect(unsupportedClaim(terms + "\nWe guarantee accuracy.")).toBe("guarantee");
  });

  test("assigns customer decisions and duties and states price, liability, changes and contact", () => {
    expect(terms).toContain("You decide whether to approve or reject each REVIEW object and whether to accept the change");
    expect(terms).toContain("must have the rights to upload and process the code");
    expect(terms).toContain("You control access on your site");
    expect(terms).toContain("free of charge and without a service level");
    expect(terms).toContain("excludes liability for ordinary negligence to the extent permitted by law");
    expect(terms).toContain("Liability for intent and gross negligence remains unaffected");
    expect(terms).toMatch(/update these terms.*revised version.*effective date/);
    expect(terms).toContain("governed by [GOVERNING LAW]");
    expect(terms).toContain("email [CONTACT EMAIL] or write to [PUBLISHER NAME], [POSTAL ADDRESS]");
  });
});

describe("Owner review", () => {
  const common = ["[PUBLISHER NAME]", "[POSTAL ADDRESS]", "[CONTACT EMAIL]", "[DATE]"];
  const all = [...common, "[GOVERNING LAW]"];

  test.each([
    { name: "privacy", required: common },
    { name: "terms", required: all },
    { name: "README", required: all },
  ])("$name lists exactly its placeholders in the draft comment and body", ({ name, required }) => {
    const md = legal(name);
    const comment = md.match(draft)?.[1] ?? "";
    expect(comment).toContain("Draft for the owner to review before publishing");
    for (const part of [comment, body(md)]) {
      let remaining = part;
      for (const token of required) {
        expect(part).toContain(token);
        remaining = remaining.replaceAll(token, "");
      }
      expect(remaining).not.toMatch(/\[|\]/);
    }
  });

  test("maps both published URLs to distribution settings for the owner", () => {
    expect(note).toMatch(/owner reviews.*publishes both pages on their own website/);
    expect(note).toMatch(/distribution settings.*privacy\.md.*Privacy policy.*terms\.md.*Terms of service/);
  });
});
