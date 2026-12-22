import { createHash } from "node:crypto";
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

function section(text: string, heading: string) {
  const part = text.split(/^## /m).find((part) => part.startsWith(heading + "\n"));
  if (!part) throw new Error("Missing section: " + heading);
  return part.slice(heading.length).trim();
}

function checkLength(text: string, limit: number) {
  expect(text.split(/\s+/).length).toBeLessThanOrEqual(limit);
}

describe("Reviewed drafts", () => {
  test.each([
    ["privacy", "809911ddd0b27bc21a29c6579039359c003944467a194b6fc10f0d6acfa1f6ce"],
    ["terms", "6183a19a319d32c2711dcad44e4c3676f770be262f6663a2e5e3133f128a1acb"],
  ])("%s matches the reviewed file including its draft comment", (name, digest) => {
    const bytes = readFileSync("docs/legal/" + name + ".md");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(digest);
  });

  test.each(["privacy", "terms"])("%s rejects additional placeholders and unsupported claims", (name) => {
    const md = legal(name);
    const placeholders = md.match(draft)![1]!.match(/\[[^\]]+\]/g)!;
    function checkPlaceholders(text: string) {
      for (const token of placeholders) text = text.replaceAll(token, "");
      expect(text).not.toMatch(/\[|\]/);
    }
    checkPlaceholders(body(md));
    expect(() => checkPlaceholders(body(md) + "\n[OTHER]")).toThrow();
    expect(unsupportedClaim(body(md) + "\nThis is proof.")).toBe("proof");
    expect(unsupportedClaim(body(md) + "\nThis guarantees accuracy.")).toBe("guarantees");
  });
});

describe("Privacy statement", () => {
  const publisher = section(privacy, "Publisher and contact");
  const data = section(privacy, "What Drift Gate reads, stores and writes");
  const hosting = section(privacy, "Where the data stays");
  const readers = section(privacy, "Who can see the data");
  const tools = section(privacy, "What Rovo and MCP clients receive");
  const retention = section(privacy, "Retention and deletion");
  const logs = section(privacy, "What the publisher can see");

  function checkTopics(text: string) {
    const sections = text.split(/^## /m).slice(1);
    expect(sections.map((part) => part.split("\n")[0])).toEqual([
      "Who is responsible for the data", "Publisher and contact", "Purposes and legal bases",
      "Your rights", "Right to complain", "What Drift Gate reads, stores and writes",
      "Where the data stays", "Recipients and place of processing",
      "Who can see the data", "What Rovo and MCP clients receive", "Required data and automated decisions",
      "Retention and deletion",
      "What the publisher can see", "Information for organisations",
    ]);
  }

  test("identifies the publisher and covers the fourteen topics in order", () => {
    expect(privacy.match(/^# .+$/gm)).toEqual(["# Drift Gate for ABAP \u2014 Privacy statement"]);
    checkTopics(privacy);
    expect(publisher).toContain("[PUBLISHER NAME], a freelance consultant in Germany");
    expect(publisher).toContain("[POSTAL ADDRESS]");
    expect(publisher).toContain("email [CONTACT EMAIL] for support.");
    expect(unsupportedClaim(privacy)).toBeNull();
  });

  test("rejects a missing section and two swapped sections", () => {
    const start = privacy.indexOf("## Your rights");
    const next = privacy.indexOf("## Right to complain");
    const end = privacy.indexOf("## What Drift Gate reads");
    const rights = privacy.slice(start, next);
    const complaint = privacy.slice(next, end);
    expect(() => checkTopics(privacy.replace(rights, ""))).toThrow();
    expect(() => checkTopics(privacy.replace(rights + complaint, complaint + rights))).toThrow();
  });

  test("limits the statement to 2200 words after the draft comment", () => {
    checkLength(privacy, 2200);
    expect(() => checkLength(privacy + " word".repeat(2201 - privacy.split(/\s+/).length), 2200)).toThrow();
  });

  test("identifies the controllers, processor and sub-processor", () => {
    const roles = section(privacy, "Who is responsible for the data");
    expect(roles).toContain("The controller under the GDPR is the organisation that runs the Jira site and installed the app");
    expect(roles).toContain("The publisher provides the app and processes this data only on the organisation\u2019s behalf (Art. 28 GDPR).");
    expect(roles).toContain("with Atlassian acting as a sub-processor.");
    expect(roles).toContain("The publisher, not Atlassian, answers to users for how the app handles data.");
    expect(roles).toContain("The publisher ([PUBLISHER NAME], [POSTAL ADDRESS], [CONTACT EMAIL]) is the controller for messages you send it and for the logs, metrics and installation details Atlassian shows it.");
  });

  test("gives the legal bases, complaint right and automated decision disclosure", () => {
    const bases = section(privacy, "Purposes and legal bases");
    expect(bases).toContain("its legitimate interest in documenting acceptance (Art. 6(1)(f) GDPR) or the performance of the employment contract (Art. 6(1)(b) GDPR).");
    expect(bases).toContain("all in the publisher\u2019s legitimate interest (Art. 6(1)(f) GDPR).");
    expect(section(privacy, "Right to complain")).toMatch(/You can lodge a complaint with a data protection supervisory authority.*\(Art\. 77 GDPR\)/);
    expect(section(privacy, "Required data and automated decisions")).toContain("There is no automated decision-making, including profiling (Art. 22 GDPR).");
  });

  const objection = "**You have the right to object at any time on grounds relating to your particular situation (Art. 21 GDPR) " +
    "if processing is based on a legitimate interest (Art. 6(1)(f) GDPR).**";
  const deletion = "The app has no function to correct or delete individual runs or decisions, " +
    "so the organisation can delete the app\u2019s data only as a whole by uninstalling it and can delete Jira and Confluence records in those services.";

  function checkRights(text: string) {
    const rights = section(text, "Your rights");
    expect(rights).toContain(
      "You have the right to access (Art. 15 GDPR), rectification (Art. 16), erasure (Art. 17), " +
      "restriction of processing (Art. 18) and data portability (Art. 20).",
    );
    expect(rights.split("\n\n")).toContain(objection);
    expect(rights).toContain(
      "For data the app stores on your Jira site, contact the organisation that runs the site, " +
      "for example the site admin or the organisation\u2019s data protection officer. The publisher has no access to this data. " +
      deletion,
    );
    expect(rights).toContain("Where the publisher is the controller, email [CONTACT EMAIL].");
  }

  test("directs rights requests to the responsible controller and explains deletion limits", () => {
    checkRights(privacy);
  });

  test("rejects an unbolded or merged objection and a missing deletion limit", () => {
    expect(() => checkRights(privacy.replace(objection, objection.slice(2, -2)))).toThrow();
    expect(() => checkRights(privacy.replace("\n\n" + objection, " " + objection))).toThrow();
    expect(() => checkRights(privacy.replace(deletion, ""))).toThrow();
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

  test("describes personal data, notifications, decision comments and History visibility", () => {
    expect(data).toContain("the Atlassian account id of the person who starts a run and the start time");
    expect(data).toContain("for each decision, the account id, approval or rejection, time, comment and whether it was a self-approval");
    expect(data).toContain("Each decision, including the person's account id, approval or rejection, time, comment, whether it was a self-approval and, for a carried decision, the original run.");
    expect(data).toContain("mentions of these accounts in the Confluence record, which cause Confluence to notify each person mentioned every time the page is written");
    expect(data).toContain("The app does not read or store names or email addresses from Atlassian profiles.");
    expect(data).toContain("Decision comments appear in the attached acceptance record and on the record page in Confluence.");
    expect(readers).toContain("The History tab for an object shows who made decisions about the same object in other work items you may view.");
  });

  test("attributes processing locations and transfer safeguards to the dated documentation", () => {
    const place = section(privacy, "Recipients and place of processing");
    expect(place).toContain(
      "According to Atlassian\u2019s documentation as of 21 December 2026, the app\u2019s data is held in Atlassian\u2019s Forge storage " +
      "in the location an admin has chosen for your Jira site. If the admin makes no choice or selects \u201cGlobal\u201d, Atlassian chooses the location.",
    );
    expect(place).toContain("Atlassian\u2019s documentation does not say where technical logs are stored.");
    expect(place).toContain("Atlassian aims to run the app in the same location but may run individual calls elsewhere.");
    expect(place).toContain("For transfers outside the European Economic Area, Atlassian names the EU-U.S. Data Privacy Framework and, where no adequacy decision applies, standard contractual clauses.");
  });

  test("distinguishes the hosted audit from Rovo and external MCP answers", () => {
    expect(hosting).toContain("Forge SQL storage for your site");
    expect(hosting).toContain("Nothing leaves Atlassian");
    expect(hosting).toContain("no external network access and calls no language model");
    expect(tools).toMatch(/Rovo processes your question.*read-only actions.*line ranges.*no source code/);
    expect(tools).toContain(
      "These answers include gate status, verdicts, rule ids, object names, file names and line ranges. " +
      "For an object that was decided, they also include the decision and the Atlassian account id of the person who decided, " +
      "but only `object-history` includes the time of the decision. " +
      "They contain no source code and no decision comments.",
    );
    expect(tools).toContain("never decides, approves or changes a verdict");
    expect(tools).toMatch(/external MCP client.*receives the answers/);
    expect(tools).toContain("The operator of an external MCP client decides what the client does with the answers, including whether it passes them on to a language model provider.");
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
    expect(logs).toContain("The publisher has no access to your site. The app has no function that shows or sends stored data to the publisher.");
    expect(logs).toContain(
      "For each installation, Atlassian\u2019s developer console shows the publisher the site name, app version, environment, installation date, " +
      "licence and whether an admin has left \u201cLogs access\u201d, \u201cAnalytics access\u201d and \u201cCustom metrics access\u201d on. " +
      "The publisher sees technical metrics and, when \u201cLogs access\u201d is on, technical logs.",
    );
    for (const label of ["Analytics access", "Logs access", "Custom metrics access"]) {
      expect(logs).toContain(label);
    }
    expect(logs).toMatch(/work item keys.*permission check results.*timings.*stack traces/);
    expect(logs).toContain("Log entries can include work item keys and ids; project, space, run, job, attachment and page ids; account type,");
  });

  test("covers works council rights, processing records and the agreement on request", () => {
    const organisations = section(privacy, "Information for organisations");
    expect(organisations).toContain("Check whether your works council has a right of co-determination (\u00a7 87 Abs. 1 Nr. 6 BetrVG) and add the app to your record of processing activities.");
    expect(organisations).toContain("The publisher will enter into a data processing agreement (Art. 28 GDPR) if you request one at [CONTACT EMAIL].");
  });
});

describe("Terms of use", () => {
  test("has the installation title, ten sections in order and at most 900 words after the draft comment", () => {
    expect(terms.match(/^# .+$/gm)).toEqual(["# Drift Gate for ABAP \u2014 Terms of use"]);
    expect(terms.split(/^## /m).slice(1).map((part) => part.split("\n")[0])).toEqual([
      "Scope", "What the app does", "Relationship with Atlassian", "Your responsibilities",
      "Price and availability", "Duration and termination", "Liability", "Changes and governing law",
      "Contact", "Language versions",
    ]);
    checkLength(terms, 900);
    expect(() => checkLength(terms + " word".repeat(901 - terms.split(/\s+/).length), 900)).toThrow();
  });

  test("identifies the contracting parties, installation and eligibility", () => {
    const scope = section(terms, "Scope");
    expect(scope).toContain("These terms apply between [PUBLISHER NAME] (the publisher) and the organisation on whose Jira Cloud site the app is installed (the customer).");
    expect(scope).toContain("By installing the app, you confirm that the customer has authorised you to do so. Installation creates a contract on these terms.");
    expect(scope).toContain(
      "The app is only for businesses (\u00a7 14 BGB), legal entities under public law and special funds under public law. " +
      "Consumers (\u00a7 13 BGB) may not install the app.",
    );
  });

  test("limits the legal effect of records and distinguishes the publisher from Atlassian", () => {
    expect(section(terms, "What the app does")).toContain(
      "The acceptance record documents what was decided in the app and does not by itself constitute legal acceptance " +
      "of a third party\u2019s work (\u00a7 640 BGB) \u2013 that depends on your contract with that party.",
    );
    expect(section(terms, "Relationship with Atlassian")).toContain(
      "Drift Gate is the publisher\u2019s app, not an Atlassian product. Atlassian is not a party to these terms and does not provide support for the app. " +
      "Your agreements with Atlassian apply to Jira, Confluence, Rovo and the Forge platform. Jira, Confluence, Rovo and Forge are trademarks of Atlassian.",
    );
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

  function checkLiability(text: string) {
    expect(section(text, "Liability")).toBe(
      "The publisher provides Drift Gate free of charge. The publisher is liable for intent and gross negligence. " +
      "For slight negligence, the publisher is liable only for a breach of an essential contractual duty and only up to the amount of foreseeable damage typical of the contract. " +
      "The publisher is liable for defects in the app only if it fraudulently concealed them.\n\n" +
      "These limits do not apply to death, bodily injury or damage to health, to liability under the German Product Liability Act (Produkthaftungsgesetz) " +
      "or to the extent that the publisher has expressly assured a particular quality of the app (a \u201cGarantie\u201d under German law).",
    );
  }

  test("rejects a changed liability word or a missing exception", () => {
    expect(() => checkLiability(terms.replace("foreseeable", "unforeseeable"))).toThrow();
    expect(() => checkLiability(terms.replace("to death, bodily injury or damage to health, ", ""))).toThrow();
  });

  function checkLanguage(text: string) {
    expect(section(text, "Language versions")).toBe(
      "These terms are available in German and English. If the versions differ, the German version prevails.",
    );
  }

  test("requires German to prevail if the versions differ", () => {
    checkLanguage(terms);
    expect(() => checkLanguage(terms.replace("the German version prevails", "the English version prevails"))).toThrow();
  });

  test("assigns customer decisions and duties and states price, liability, changes and contact", () => {
    expect(terms).toContain("You decide whether to approve or reject each REVIEW object and whether to accept the change");
    expect(terms).toContain("must have the rights to upload and process the code");
    expect(terms).toContain("You control access on your site");
    expect(terms).toContain("free of charge and without a service level");
    checkLiability(terms);
    const duration = section(terms, "Duration and termination");
    expect(duration).toContain("The publisher may discontinue the app or change or remove features by giving 30 days\u2019 notice on this page.");
    expect(duration).toContain("The publisher may do so without notice for good cause");
    const changes = section(terms, "Changes and governing law");
    expect(changes).toContain(
      "The publisher may revise these terms for future use of the app if the law, Atlassian\u2019s platform or the app\u2019s features change. " +
      "The publisher will post the revised terms on this page at least 30 days before they take effect and highlight the changes.",
    );
    expect(changes).toContain("Changes that substantially increase your obligations require your express consent.");
    expect(terms).toContain("governed by [GOVERNING LAW]");
    expect(changes).toContain(
      "These terms are governed by [GOVERNING LAW]. If, contrary to these terms, a customer is a consumer, " +
      "the mandatory consumer protection rules of the country where the customer habitually resides still apply.",
    );
    expect(terms).not.toMatch(/\b(?:jurisdiction|venue|forum|courts?)\b/i);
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
