import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { checkObjectTool } from "../../src/app/usecases/objectCheck";
import { defaultWaveConfig, runAudit, type WaveAudit, type WaveConfig } from "../../src/engine/index";
import { loadCalls } from "../engine/helpers/golden";

const guide = () => readFileSync("docs/SETUP.md", "utf8");
const samples = "docs/samples";
const failedPanel = '"BLOCKED" with "Blocked: 2 object(s) failed. Correct the code and run again."';
const failedSummary = "3 object(s): 2 FAIL \u00b7 0 REVIEW \u00b7 1 PASS";
const reviewPanel = '"BLOCKED" with "Blocked: 3 review(s) waiting for a decision."';
const reviewSummary = "19 object(s): 0 FAIL \u00b7 3 REVIEW \u00b7 16 PASS";
const publishedPair = () => [
  readFileSync(`${samples}/second-wave-old.zip`),
  readFileSync(`${samples}/second-wave-new.zip`),
] as const;

function secondWaveRecord() {
  const records = loadCalls("run_audit").filter(({ tag }) => tag === "extra:wave:second");
  expect(records).toHaveLength(1);
  return records[0]!;
}

function verdictSummary({ wave_verdict, objects }: WaveAudit) {
  return {
    verdict: wave_verdict,
    objects: objects.map(({ obj_type, obj_name, change, verdict, findings }) => ({
      obj_type, obj_name, change, verdict, rules: findings.map(({ rule_id }) => rule_id),
    })),
  };
}

describe("published second wave", () => {
  test("the before and after downloads equal the tagged corpus archives byte for byte", () => {
    const [oldZip, newZip] = publishedPair();
    const [oldBlob, newBlob] = secondWaveRecord().args;
    expect(new Uint8Array(oldZip)).toStrictEqual(oldBlob);
    expect(new Uint8Array(newZip)).toStrictEqual(newBlob);
  });

  test("the sample README gives the provenance, licence and verdicts from the published pair", () => {
    const md = readFileSync(`${samples}/README.md`, "utf8");
    const section = md.split(/^## /m).find((part) => part.startsWith("Second synthetic wave\n")) ?? "";
    expect(section).toContain("synthetic ABAP written for Drift Gate");
    expect(section).toContain("the entrant's own work");
    expect(section).toContain(`Expected wave verdict: **FAIL**.\nIn the panel: ${failedPanel} and "${failedSummary}".\n`);
    expect(section.split("\n")).toContain("Licence: you may use, copy and modify these files to try and evaluate the app.");

    const { args, result } = secondWaveRecord();
    const [oldZip, newZip] = publishedPair();
    const actual = verdictSummary(runAudit(oldZip, newZip, args[2] as WaveConfig));
    expect(actual).toEqual(verdictSummary(result as WaveAudit));
    expect(section.match(/^Expected wave verdict: .*$/gm)).toEqual([
      `Expected wave verdict: **${actual.verdict.toUpperCase()}**.`,
    ]);
    const tableRows = section.split("\n").filter((line) => line.startsWith("| ")).slice(2);
    expect(tableRows).toEqual(actual.objects.map(({ obj_type, obj_name, change, verdict, rules }) => {
      const findingIds = rules.map((id) => `\`${id}\``).join(", ") || "None";
      return `| \`${obj_type}\` | \`${obj_name}\` | ${change} | ${verdict.toUpperCase()} | ${findingIds} |`;
    }));
  });
});

describe("commit archive layouts", () => {
  function wrap(zip: Uint8Array, folder: string) {
    return zipSync(Object.fromEntries(
      Object.entries(unzipSync(zip)).map(([name, bytes]) => [`${folder}/${name}`, bytes]),
    ));
  }

  test.each([
    { layout: "one top-level folder on each side", before: "before-commit", after: "after-commit" },
    { layout: "one top-level folder on the before side only", before: "before-commit", after: null },
    { layout: "one top-level folder on the after side only", before: null, after: "after-commit" },
  ])("matches the published pair with $layout", ({ before, after }) => {
    const [oldZip, newZip] = publishedPair();
    const config = secondWaveRecord().args[2] as WaveConfig;
    const expected = verdictSummary(runAudit(oldZip, newZip, config));
    const actual = runAudit(before ? wrap(oldZip, before) : oldZip, after ? wrap(newZip, after) : newZip, config);
    expect(verdictSummary(actual)).toEqual(expected);
  });

  test("lists no object with two nested folders on both sides", () => {
    const [oldZip, newZip] = publishedPair();
    const config = secondWaveRecord().args[2] as WaveConfig;
    const audit = runAudit(wrap(oldZip, "before-commit/inner"), wrap(newZip, "after-commit/inner"), config);
    expect(audit.objects).toEqual([]);
  });
});

describe("published real-code wave", () => {
  const provenance = readFileSync(`${samples}/PROVENANCE.md`, "utf8");
  const sample = section(readFileSync(`${samples}/README.md`, "utf8"), "Real-code wave");
  const copyright = "Copyright (c) 2014 abapGit Contributors";
  const oldZip = readFileSync(`${samples}/real-code-old.zip`);
  const newZip = readFileSync(`${samples}/real-code-new.zip`);
  const records = loadCalls("run_audit").filter(({ tag }) => tag === "extra:wave:real_code");

  test("downloads match the recorded archives and the published SHA-256 values", () => {
    expect(records).toHaveLength(1);
    const { args } = records[0]!;
    expect(args[2]).toEqual(defaultWaveConfig());
    for (const [side, file, zip, blob, digest] of [
      ["Before", "real-code-old.zip", oldZip, args[0], "b68bcd7b3dbc37c1b585cd4dbc3698f1818e43a034adb59e1edd8c6d013b9936"],
      ["After", "real-code-new.zip", newZip, args[1], "a7f4239dd77ad0acdb9319ee1297ab71730ede0e2f3e7a91dd463ee84f1592a7"],
    ] as const) {
      expect(new Uint8Array(zip)).toStrictEqual(blob);
      expect(createHash("sha256").update(zip).digest("hex")).toBe(digest);
      const row = provenance.split("\n").find((line) => line.startsWith(`| ${side} |`));
      expect(row).toContain(`[${file}](${file}) | ${zip.length.toLocaleString("en-US")} bytes`);
      expect(row).toContain(digest);
      expect(sample).toContain(`[${file}](${file}) as the ${side.toLowerCase()} archive`);
    }
  });

  test("provenance identifies the source, unedited output, model and verbatim prompt", () => {
    expect(provenance).toContain("https://github.com/abapGit/abapGit");
    expect(provenance).toContain("1b295ca97e497ff17524f1dfcbf34edc7fc0bdd6");
    expect(provenance).toContain(copyright);
    expect(provenance).toContain("The agent's output was not edited by hand.");
    expect(provenance).toContain("never activated, compiled or run in an SAP system");
    // Keep the model name confined to the provenance document.
    const model = provenance.match(/model `([^`]+)`/)?.[1] ?? "";
    expect(createHash("sha256").update(model).digest("hex")).toBe(
      "00fe3633a3b5916d9b0838080f45a6933ac57c321d9f24d008c6c97daf6bd126",
    );
    const prompt = provenance.match(/^```text\n([\s\S]*?)^```$/m)?.[1];
    expect(prompt).toBe([
      "Make this ABAP package ready for ABAP Cloud.",
      "",
      "This folder is an abapGit export of one package: the folder `src/persist` of the open-source project abapGit, together with the repository's `.abapgit.xml` and `LICENSE`. Change the files in place. Keep the abapGit layout: every object keeps its name and its files; add, rename or delete no file. There is no SAP system here, so nothing can be activated or run.",
      "",
    ].join("\n"));
  });

  test("the inventory gives both sizes and the change flag for each archive member", () => {
    const before = unzipSync(oldZip);
    const after = unzipSync(newZip);
    const names = Object.keys(before);
    expect(names).toHaveLength(42);
    expect(Object.keys(after)).toEqual(names);
    expect(Buffer.from(before.LICENSE!).toString()).toContain(copyright);
    expect(after.LICENSE).toStrictEqual(before.LICENSE);
    const rows = section(provenance, "Files").split("\n").filter((line) => line.startsWith("| `"));
    expect(rows).toEqual(names.map((name) => {
      const a = before[name]!;
      const b = after[name]!;
      const changed = Buffer.from(a).equals(b) ? "no" : "yes";
      return `| \`${name}\` | ${a.length.toLocaleString("en-US")} | ${b.length.toLocaleString("en-US")} | ${changed} |`;
    }));
  });

  test("the sample README matches the wave verdict and all 19 objects including repeated rule IDs", () => {
    expect(sample).toContain(`Expected wave verdict: **REVIEW**.\nIn the panel: ${reviewPanel} and "${reviewSummary}".\n`);
    expect(sample).toContain('The package file `src/persist/package.devc.xml` is listed as not audited. The panel shows its row as "UNKNOWN \u00b7 not compared".');
    const { args, result } = records[0]!;
    const actual = verdictSummary(runAudit(oldZip, newZip, args[2] as WaveConfig));
    expect(actual).toEqual(verdictSummary(result as WaveAudit));
    expect(actual.objects).toHaveLength(19);
    expect(sample.match(/^Expected wave verdict: .*$/gm)).toEqual([
      `Expected wave verdict: **${actual.verdict.toUpperCase()}**.`,
    ]);
    const rows = sample.split("\n").filter((line) => line.startsWith("| ")).slice(2);
    expect(rows).toEqual(actual.objects.map(({ obj_type, obj_name, change, verdict, rules }) => {
      const ids = rules.map((id) => `\`${id}\``).join(", ") || "None";
      return `| \`${obj_type}\` | \`${obj_name}\` | ${change} | ${verdict.toUpperCase()} | ${ids} |`;
    }));
  });

  test("the sample credits the source and distinguishes findings from gaps in active rules", () => {
    expect(sample).toContain("[PROVENANCE.md](PROVENANCE.md)");
    expect(sample).toContain("MIT licence in `LICENSE`");
    expect(sample).toContain(copyright);
    const [reported, gaps] = sample.split("### What no active rule reports");
    expect(reported).toMatch(/list_by_type.*ORDER BY PRIMARY KEY/);
    expect(reported).toContain("all eight database statements now name the table `zabapgit` directly in place of the dynamic name `(c_tabname)`");
    expect(reported).toContain("reports five for review, the `DELETE` and the four `SELECT` statements, and shows each old and new statement side by side");
    expect(reported).toContain("The other three, the `INSERT`, the `MODIFY` and the `UPDATE`, changed in the same way and have no finding");
    expect(reported).toContain("ENQUEUE_EZABAPGIT");
    expect(reported).toMatch(/PERSIST_MIGRATE.*Three database statements/);
    expect(reported).toMatch(/test class.*PERSISTENCE_USER.*one database statement/);
    expect(gaps).toContain("COMMIT WORK AND WAIT");
    expect(gaps).toMatch(/iv_user.*sy-uname.*DR-SIG-002.*DR-TYP-001/);
  });
});

function section(md: string, heading: string) {
  return md.split(/^## /m).find((part) => part.startsWith(heading + "\n"))!.slice(heading.length).trim();
}

function checkMcpSwitch(step: string) {
  expect(step).toMatch(/Atlassian Administration.*Apps > Sites > your site/);
  expect(step).toMatch(/Details["\u201d] tab.*TOOLS.*confirm with.*Enable/);
  const labels = [...step.matchAll(/["\u201c]([^"\u201d]+)["\u201d]/g)].map((match) => match[1]);
  expect(labels).toEqual([
    "Connected apps", "Drift Gate for ABAP", "View app details", "Details", "TOOLS",
    "Expose tools to MCP-compatible apps", "Enable tools", "Enable", "Enabled",
  ]);
}

describe("setup guide", () => {
  test("distinguishes both editions at installation and MCP setup", () => {
    const md = guide();
    const intro = md.split(/^## /m)[0]!.split("\n\n");
    expect(intro[2]).toMatch(/^The audit is a deterministic heuristic audit/);
    expect(intro[3]).toBe(
      "Drift Gate comes in two editions. The free edition in the Atlassian Marketplace works with Jira alone and declares two permissions. " +
      "The edition installed by link also works with Confluence and declares six. This guide marks what applies to one edition only.",
    );
    const install = section(md, "Install");
    expect(install.split("\n")[0]).toBe(
      "1. Open the installation link that comes with this submission. For the Marketplace edition, open the app's listing in the Atlassian Marketplace and install it from there.",
    );
    expect(install).toContain(
      "   - The edition installed by link declares six permissions: `read:jira-work` and `write:jira-work` for Jira, " +
      "and `read:space:confluence`, `read:page:confluence`, `write:page:confluence` and `search:confluence` for Confluence. " +
      "The Marketplace edition declares only the two Jira permissions. The consent screen may also list `offline_access`.",
    );
    expect(section(md, "Connect Confluence (optional)").split("\n\n")[0]).toBe(
      "This section applies only to the edition installed by link.",
    );
    expect(section(md, "Use the tools from an MCP client (optional)")).toContain(
      "https://mcp.atlassian.com/forge/27292065-3eeb-4fe6-b8ef-c22818f9ccb4`\n" +
      "   - The last part of the address is the app's id (`app.id` in `manifest.yml`, without its `ari:cloud:ecosystem::app/` prefix). " +
      "The address shown is for the edition installed by link. For the Marketplace edition, the last part is `23d2d8b1-3965-49df-8c66-a4a6331163a3`. " +
      "The tools were not tested on the Marketplace edition.",
    );
  });

  test("separates the audit from external answers and publisher diagnostics", () => {
    const storage = section(guide(), "What the app stores");
    expect(storage.split("\n\n")[0]).toBe(
      "The app keeps its data in its own database on Atlassian's Forge platform, inside your site's installation. " +
      "Nothing leaves Atlassian during the audit: the app declares no outside network access and calls no AI model. " +
      "Outside the audit, two things reach others: once an admin has turned on the MCP tools, their answers go to the external client that asks for them, " +
      "and Atlassian shows the publisher technical logs and metrics (see the privacy statement, `docs/legal/privacy.md`). " +
      "The Rovo agent is Atlassian's Rovo; the app's tools give it no source code.",
    );
    expect(storage).toContain("engine and rule catalogue versions");
  });

  test("explains validator scope, the demo warning and stale gate status", () => {
    const md = guide();
    expect(md.split("\n\n")[1]).toContain(
      "A workflow rule keeps the work item from moving on, on the transitions you add it to, until every object has passed or a person has approved it.",
    );
    const rule = section(md, "Block a workflow transition");
    expect(rule.split("\n")[0]).toContain(
      'The rule "Drift Gate: acceptance cleared" (a workflow validator; this guide also calls it the validator) refuses a transition until the work item\'s gate is "CLEARED".',
    );
    expect(rule).toContain(
      '\n\nBefore you rely on the rule for real changes, switch "Allow demo runs" off (Space settings > Apps > "Drift Gate"). ' +
      "While it is on, anyone who may edit and transition a work item can clear its gate with the bundled demo, without an audit of your code.\n\n" +
      "The validator's message is in English.",
    );
    expect(section(md, "Known limits")).toContain(
      'The `aiGate` property:\n\n- It is a copy of the gate and can lag behind it: after a settings change it can still say "cleared" while the gate is blocked. It is never the source of truth.',
    );
  });

  test("distinguishes demo steps from numbered instructions and button labels", () => {
    const md = guide();
    const tour = section(md, "Two-minute tour (demo run)");
    const rule = section(md, "Block a workflow transition");
    for (const part of [tour, rule]) {
      expect(part).toContain('"Run the demo (step 1: the AI change)"');
      expect(part).toContain('"Run the demo (step 2: corrected code)"');
      expect(part).toContain("the first eight characters of demo step 1's run id");
      expect(part).not.toMatch(/(?<!demo )(?<!Run the demo \()\bstep [12]\b|\bboth steps\b/i);
    }
    expect(tour).toContain("Demo step 1 is an AI change with defects. Demo step 2 is the corrected code.");
    expect(tour).toMatch(/Step 6 starts a new run.*between demo step 1 and demo step 2/);
    expect(tour).toContain("Without a decision in demo step 1");
    expect(tour).toContain("demo step 1's full run id");
    expect(rule).toContain("as in the tour (step 4)");
    expect(rule).toContain("in demo step 2 the rows");
    expect(section(md, "Try your own archives")).toContain("as in the tour (step 8)");
  });

  test("explains carry-over exceptions for missing hashes and one-sided objects", () => {
    const limits = section(guide(), "Known limits");
    const bullet = limits.split("\n").find((line) => line.startsWith("- A decision on an object that has files in both archives"));
    expect(bullet).toMatch(/A row stored before the file hashes existed never carries\. Neither does a decision on an object that is in one archive only, unless the object is new in both runs or deleted in both runs\.$/);
    expect(limits).toContain("approvals by the person who started the run do not count");
  });

  test("explains wave verdicts, reader warnings and input limits", () => {
    const md = guide();
    const archives = section(md, "Try your own archives");
    expect(archives).toContain(
      '   - "Wave name": optional, one line of at most 120 characters. A wave is the set of objects of one archive pair, audited in one run. ' +
      "Its verdict is the highest verdict of its objects; the acceptance record shows it, the panel does not.",
    );
    expect(archives).toContain(
      '- The archive reader left files out or could not read them, although objects were audited: the gate is "BLOCKED" with ' +
      '"the archive reader left files out or could not read them", and the panel lists the warnings. ' +
      "This happens, for example, with programs outside the starting folder or an unreadable `.abapgit.xml`. Code in those files was not audited. Check the archives and the warnings.",
    );
    const limits = section(md, "Known limits");
    expect(limits).toContain("`reader_warnings` until the run is acknowledged");
    expect(limits.split("Inputs:\n\n")[1]?.split("\n\n")[0]?.split("\n")).toContain("- A decision's comment may be at most 2,000 characters.");
    expect(limits).toContain("A package near the limit for the unpacked size (4,000 programs, about 100 MB of source)");
  });

  test("describes independent approval, work item writes and record versions", () => {
    const md = guide();
    expect(section(md, "What you need")).toMatch(/^- For your own run: .*With the default settings a second person decides on the REVIEW objects; the person who started the run cannot\. To test alone, switch "Independent approval" off \(see "Try your own archives"\)\.$/m);
    expect(section(md, "Install")).toContain(
      "   - It reads work items and their attachments. It writes to work items in three ways only: a gate status property (`aiGate`); " +
      "the acceptance record, which is a Markdown file it attaches; and, with Confluence, a link to the record's Confluence page.",
    );
    expect(section(md, "Two-minute tour (demo run)")).toContain(
      '   - If Confluence is connected and a Confluence space is chosen (see "Connect Confluence"), the same step also writes the record page there, ' +
      'and the section shows "Record page in Confluence:" with a link. Once a run has a record, the button reads "Attach a new record", with or without Confluence.',
    );
    const limits = section(md, "Known limits");
    expect(limits).toContain("The chain links the versions of a record. It is not tamper-proof, and in this version you cannot check it yourself.");
    expect(limits).toContain("A stored version that was rewritten no longer matches the digest its copies show.");
    expect(limits).toContain("only the app can recompute it, and this version does so in a developer check only.");
    expect(limits).not.toContain("The digests link the versions");
  });

  test("identifies Confluence admins, the documented path and the repeat attachment button", () => {
    const md = guide();
    const connect = section(md, "Connect Confluence (optional)");
    expect(connect).toContain(
      '1. A site admin connects Confluence to the app, when installing it or later under Atlassian Administration > Apps > Sites > your site > "Connected apps" > "Drift Gate for ABAP". ' +
      "This path is taken from Atlassian's documentation; the publisher connected Confluence with Atlassian's command-line tool (`forge install -p Confluence`) " +
      "on its development installation and has not walked it. The app's permissions already include the Confluence ones (see Install).\n   - Expected:",
    );
    expect(connect).toContain('chooses a Confluence space under "Confluence space for the acceptance record"');
    expect(connect).toContain('"You may not create pages in this space."');
    expect(connect).toContain('"No space: the record is the Markdown file alone"');
    expect(connect).toContain('3. On a work item with a finished run, select "Attach the acceptance record" ("Attach a new record" if the run already has one).');
    const pages = section(md, "Known limits").split("The record page in Confluence:\n\n")[1]!.split("\n\n")[0]!;
    for (const part of [connect.split("2. A project admin")[1]!.split("\n3. ")[0]!, pages]) {
      expect(part).toContain("In a Confluence space with restricted access, a Confluence space admin must give the app permission to add pages there");
      expect(part.replace(/"[^"]*"/g, "")).not.toMatch(/(?<!Confluence )\bspaces?\b/);
    }
  });

  test("attributes MCP observations and explains account and answer limits", () => {
    const md = guide();
    const mcp = section(md, "Use the tools from an MCP client (optional)");
    expect(mcp).toContain("It returns the verdict, the findings");
    expect(mcp).toContain("can be verified under your own account");
    expect(mcp).toContain("In that test the work-item tools answered with the caller's own access.");
    expect(md).not.toMatch(/\brehearsal\b|the build site|the development installation used to build the app/i);
    const limits = section(md, "Known limits");
    expect(limits).toContain(
      '- The publisher\'s test of 20 December 2026 used a client that was already signed in. See "Use the tools from an MCP client" for the first sign-in steps.',
    );
    expect(limits).toContain("on the publisher's test site, 30,000 such characters");
    expect(limits).toContain("Claude Code hands a tool answer over as a file");
  });

  test("avoids first-person plural references throughout the guide", () => {
    expect(guide()).not.toMatch(/\b(?:we|our)\b/i);
  });

  test("documents skill installation and grants reuse after the opening paragraph", () => {
    expect(section(guide(), "Use the tools from an MCP client (optional)")).toContain(
      "For coding agents there is a skill file you may use and adapt, `docs/skill/drift-gate/SKILL.md`: it tells an agent to check every ABAP object it edited " +
      "with `check-object` before it reports the change as done, and how to report FAIL, REVIEW and PASS. Save it as `drift-gate/SKILL.md` in your agent's skills folder.",
    );
    const skill = readFileSync("docs/skill/drift-gate/SKILL.md", "utf8");
    expect(skill).toContain("how to report what they answer.\n\nYou may use, copy and adapt this file.\n\n## The rule");
  });

  test("describes commit ZIPs in a single sub-item under archive step 1", () => {
    const steps = section(guide(), "Try your own archives");
    const subItem = steps.match(/^1\. [^\n]+\n   - ([^\n]+)\n2\. /m)?.[1];
    expect(subItem).toBeDefined();
    expect(subItem).toContain("a git repository in abapGit's format");
    expect(subItem).toContain("two ZIP files from the same repository at two commits in place of the exports");
    expect(subItem).toContain("ZIP download the git host offers for a commit");
    expect(subItem).toContain("`https://github.com/<owner>/<repository>/archive/<commit>.zip`");
    expect(subItem).toContain("`git archive --format=zip`");
    expect(subItem).toContain("one top-level folder");
    expect(subItem).toContain("If everything is under a second folder nested inside the first, no object is audited.");
    expect(subItem).toContain("Files outside the starting folder, such as documentation and images, are not read and need no decision, but they are part of the archive and count towards its limits.");
  });

  test("has the ten agreed sections in order", () => {
    const headings = [...guide().matchAll(/^## (.+)$/gm)].map((match) => match[1]?.trim());
    expect(headings).toEqual([
      "What you need", "Install", "Two-minute tour (demo run)", "Block a workflow transition",
      "Try your own archives", "Connect Confluence (optional)",
      "Use the tools from an MCP client (optional)", "What the app stores", "Known limits", "Troubleshooting",
    ]);
  });

  test("states what the app stores", () => {
    const md = guide();
    expect(md).toMatch(/does not store the archives/i);
    expect(md).toMatch(/findings, including (the )?code excerpts/i);
    expect(md).toMatch(/complete test-class include/i);
  });

  test("tells judges the three things they must do themselves", () => {
    const md = guide();
    expect(md).toMatch(/demo site/i);
    expect(md).toMatch(/turn on.*tools|enable.*external access/i);
    expect(md).toMatch(/second-wave-old\.zip/);
  });

  test("introduces the sample pair and its verdicts before the export steps", () => {
    const intro = section(guide(), "Try your own archives").match(/^([\s\S]*?)\n1\. /)?.[1];
    expect(intro).toMatch(/second-wave-old\.zip[^.]*before/);
    expect(intro).toMatch(/second-wave-new\.zip[^.]*after/);
    expect(intro?.split("\n\n")[0]).toContain(
      `Expect ${failedPanel} and the summary "${failedSummary}": FAIL for \`ZCL_SEC_CHECK\` and \`ZSEC_REPORT\`, PASS for \`ZCL_SEC_SAME\`.`,
    );
    expect(intro).toMatch(/FAIL for `ZCL_SEC_CHECK` and `ZSEC_REPORT`/);
    expect(intro).toMatch(/PASS for `ZCL_SEC_SAME`/);
  });

  test("gives the real-code approvals after the synthetic pair and before the export steps", () => {
    const intro = section(guide(), "Try your own archives").split(/^1\. /m)[0]!.trim().split("\n\n");
    expect(intro.at(-2)).toContain("second-wave-new.zip");
    const pair = intro.at(-1)!;
    expect(pair).toMatch(/real-code-old\.zip[^.]*before.*real-code-new\.zip[^.]*after.*docs\/samples\//);
    expect(pair).toContain("docs/samples/PROVENANCE.md");
    expect(pair).toContain(`Expect ${reviewPanel} The panel shows \`${reviewSummary}\`.`);
    expect(pair).toMatch(/named approval.*ZCL_ABAPGIT_PERSISTENCE_DB.*ZCL_ABAPGIT_PERSISTENCE_USER.*ZCL_ABAPGIT_PERSIST_MIGRATE/);
    expect(pair).toContain("19 object(s): 0 FAIL \u00b7 3 REVIEW \u00b7 16 PASS");
    expect(pair).toMatch(/16 counted as PASS include the fifteen other audited objects and the package file `package\.devc\.xml`/);
    expect(pair).toMatch(/package\.devc\.xml.*not audited.*needs no decision/);
  });

  test("keeps the Context tab at the end of the tour", () => {
    const md = guide();
    const tour = md.match(/^## Two-minute tour \(demo run\)\n([\s\S]*?)(?=^## )/m)?.[1] ?? "";
    const context = tour.match(/^### The Context tab\n[\s\S]+$/m)?.[0] ?? "";
    expect(context).not.toBe("");
    expect(context.match(/^### /gm)).toHaveLength(1);
    expect(context).not.toMatch(/^\d+\. /m);
  });

  test("reports the MCP rehearsal, the sign-in limit and the caller's access", () => {
    const md = guide();
    const mcp = section(md, "Use the tools from an MCP client (optional)");
    expect(md).not.toMatch(/not (?:been )?tested end to end|not yet tested from an outside client|Tools selection|tab "Tools"|Tools tab/i);
    expect(section(md, "What you need")).not.toContain("a shared app");
    const intro = mcp.split(/^1\. /m)[0]!;
    expect(intro).toContain("20 December 2026");
    expect(intro).toContain("On 20 December 2026 the publisher tested MCP access on a production installation on its own test site.");
    expect(intro).toContain("After the tools were turned on, an MCP client connected using an earlier sign-in.");
    expect(intro).toMatch(/All seven tools answered.*after Confluence was connected/);
    expect(intro).toContain("A first sign-in and its consent screen were not seen.");
    checkMcpSwitch(mcp.split(/^1\. /m)[1]!.split(/^2\. /m)[0]!);
    expect(mcp).toMatch(/The work-item tools.*answered with the caller's own access/);
    expect(mcp).toContain("Drift Gate never falls back to its own identity.");
  });

  test("distinguishes the registered app from its module titles", () => {
    const md = guide();
    expect(md.split("\n\n")[1]).toMatch(/^Drift Gate for ABAP .*guide calls it "Drift Gate"/);
    expect(section(md, "Connect Confluence (optional)")).toMatch(/"Connected apps".*"Drift Gate for ABAP"/);
    expect(section(md, "Block a workflow transition")).toContain(
      '4. In the "Add rule" dialog, choose "Drift Gate: acceptance cleared". The dialog names the app that owns the rule; it should be "Drift Gate for ABAP". Then select "Select".',
    );
    const tour = section(md, "Two-minute tour (demo run)");
    expect(tour).toMatch(/attachments.*"Drift Gate for ABAP" as the author/);
    expect(tour).toContain('agent switcher, search for "Drift Gate"');
    expect(section(md, "Install")).toContain('panel titled "Drift Gate"');
    expect(section(md, "Install")).toContain('Space settings > Apps > "Drift Gate"');
  });

  test("quotes the panel's oversize refusal for an unusable archive", () => {
    const en = JSON.parse(readFileSync("locales/en-US.json", "utf8"));
    const archives = section(guide(), "Try your own archives");
    const warning = archives.split("\n").find((line) => line.includes("An archive the app cannot use"));
    expect(warning).toContain(`"${en["refuse.too_large"]}"`);
    expect(section(guide(), "Known limits")).not.toContain('"20 MB"');
  });

  test("documents the external MCP fault, workaround and rehearsal in Troubleshooting", () => {
    const heading =
      '**An MCP client answers "App \u2026 is not allowed to expose its tools over the external MCP endpoint on this site".**';
    const entries = section(guide(), "Troubleshooting").split("\n\n");
    const entryHeadings = entries.map((entry) => entry.split("\n")[0]);
    expect(entryHeadings.filter((line) => line === heading)).toHaveLength(1);
    const index = entryHeadings.indexOf(heading);
    expect(entryHeadings[index - 1]).toBe('**The agent says "I could not verify your access to this work item".**');
    expect(entryHeadings[index + 1]).toBe("**The panel asks to allow access.**");
    const body = entries[index]!.split("\n")[1];
    expect(body).toMatch(/platform fault.*both Jira and Confluence.*Atlassian Developer Community, thread 103670, 3 November 2026/);
    expect(body).toMatch(/Atlassian staff announced a fix.*release was still unconfirmed/);
    expect(body).toContain("turn the tools on while only Jira is connected and connect Confluence afterwards");
    expect(body).toContain(
      "In the publisher's test of 20 December 2026, the tools were turned on while only Jira was connected, and Confluence was connected afterwards.",
    );
    expect(body).toContain("All seven tools answered before and after Confluence was connected.");
    expect(body).toContain("The fault did not occur; connecting Confluence first was not tried.");
  });

  test("documents UTF-16 outcomes in the last Inputs item under Known limits", () => {
    const limits = section(guide(), "Known limits");
    const inputs = limits.match(/^Inputs:\n\n((?:^- .*\n)+)/m)?.[1];
    const lastItem = inputs?.trimEnd().split("\n").at(-1);
    expect(lastItem).toMatch(/^- Source files must be UTF-8, as abapGit writes them/);
    expect(lastItem).toMatch(/cannot read a UTF-16 source file with a byte-order mark.*reports a warning.*object is REVIEW/);
    expect(lastItem).toMatch(/Without a byte-order mark.*does not recognise the file as UTF-16.*finds no statements/);
    expect(lastItem).toMatch(/only one state.*uses UTF-16 without a byte-order mark.*object is REVIEW/);
    expect(lastItem).toMatch(/both states.*object can be PASS with one info finding.*`DR-HYG-001`.*statements were removed/);
  });
});

describe("setup guide Preview modules", () => {
  const md = guide();
  const paragraph = "The rule uses Atlassian's `jira:workflowValidator` module, which Atlassian's documentation lists as Preview " +
    '(read on 21 December 2026). See Known limits, "The workflow rule".';
  const ruleLabel = "The workflow rule:";
  const toolsLabel = "The tools for MCP clients:";
  const ruleItem = "- It rests on a Preview module of Atlassian, `jira:workflowValidator`. Atlassian treats a Preview module as stable, " +
    "but it is still being developed and can be changed or withdrawn on shorter notice than a finished one.";
  const toolsItem = '- They rest on a Preview module of Atlassian too, `rovo:mcp`. What that means is under "The workflow rule" above.';

  function checkIntroduction(text: string) {
    const [opening, notice, heading] = section(text, "Block a workflow transition").split("\n\n");
    expect(opening).toMatch(/^The rule "Drift Gate: acceptance cleared"[^\n]*$/);
    expect(notice).toBe(paragraph);
    expect(heading).toMatch(/^### /);
  }

  function checkLimits(text: string) {
    const blocks = section(text, "Known limits").split("\n\n");
    const rule = blocks.indexOf(ruleLabel);
    const tools = blocks.indexOf(toolsLabel);
    expect(rule).toBeGreaterThanOrEqual(0);
    expect(tools).toBeGreaterThan(rule);
    expect(blocks[rule + 1]?.split(/\n(?=- )/)[0]).toBe(ruleItem);
    expect(blocks[tools + 1]?.split(/\n(?=- )/)[0]).toBe(toolsItem);
  }

  function checkModules(text: string) {
    const lines = text.split("\n").filter((line) => /\bPreview\b/.test(line));
    for (const name of ["`jira:workflowValidator`", "`rovo:mcp`"]) {
      expect(lines.some((line) => line.includes(name)), name).toBe(true);
    }
  }

  test("introduces Preview in the second paragraph before the first workflow subheading", () => {
    checkIntroduction(md);
  });

  test("opens both Known limits lists with Preview and puts the workflow rule first", () => {
    checkLimits(md);
  });

  test("names each module on a line with Preview", () => {
    checkModules(md);
  });

  const [opening, , heading] = section(md, "Block a workflow transition").split("\n\n");
  test.each([
    ["missing", md.replace(paragraph + "\n\n", "")],
    ["changed", md.replace(paragraph, paragraph.replace("uses", "needs"))],
    ["after the subheading", md.replace(paragraph + "\n\n" + heading, heading + "\n\n" + paragraph)],
    ["before the opening", md.replace(opening + "\n\n" + paragraph, paragraph + "\n\n" + opening)],
  ] as const)("rejects a workflow paragraph that is %s", (_, changed) => {
    expect(() => checkIntroduction(changed)).toThrow();
  });

  for (const [label, item] of [[ruleLabel, ruleItem], [toolsLabel, toolsItem]] as const) {
    test.each([
      ["missing", ""],
      ["changed", item.replace("module", "feature") + "\n"],
      ["second", "- Another limit.\n" + item + "\n"],
    ] as const)(`${label} rejects a first item that is %s`, (_, replacement) => {
      expect(() => checkLimits(md.replace(item + "\n", replacement))).toThrow();
    });
  }

  test("rejects the workflow item in another list", () => {
    const moved = md.replace(ruleItem + "\n", "").replace(toolsItem, toolsItem + "\n" + ruleItem);
    expect(() => checkLimits(moved)).toThrow();
  });

  test("rejects the tools list above the workflow list", () => {
    const reversed = ["## Known limits", toolsLabel, toolsItem, ruleLabel, ruleItem].join("\n\n");
    expect(() => checkLimits(reversed)).toThrow();
  });

  test.each(["jira:workflowValidator", "rovo:mcp"])("rejects Preview missing for %s alone", (name) => {
    const changed = md.split("\n").map((line) => line.includes(name) ? line.replaceAll("Preview", "Stable") : line);
    expect(() => checkModules(changed.join("\n"))).toThrow();
  });
});

describe("setup guide pictures", () => {
  const folder = "docs/images/setup";
  const tour = "## Two-minute tour (demo run)";
  const trial = "### Try it";
  const note =
    "The pictures in this guide show version 2.1.0 of the app in English, on the publisher's demo site with the bundled demo data, " +
    "as it looked on 21 December 2026. Where the panel names the person who started the run, a grey bar covers the name.";

  // Consecutive pictures can share the same sub-item. Only Context is running text.
  const pictures: [file: string, sha256: string, heading: string, step: number | null, after: string][] = [
    ["panel-no-run.png", "e4339c36aba2e8e2d49e58d168e22ac0d6b1f695260385f97ac31c96cc7bb716",
      tour, 1, 'Expected: "NO RUN"'],
    ["demo-step-1-blocked.png", "baba48e276eda32d4628cbf90be0e30310daf6dc62247374a6ae9f7bd9c0fe9d",
      tour, 2, "The summary reads"],
    ["object-table.png", "4bf99e438faf88602139a240c096a9909f75b71a1cc191629984669d75002c2f",
      tour, 2, "The summary reads"],
    ["details-fail.png", "77514f808d3f328fc4e1367c725c297fad184637a83f7696bf23a27c2e623bcf",
      tour, 3, 'Under "Decision":'],
    ["details-before-after.png", "8dd54048355ba57f830e31c9d704b94eeeed8fc97f6490f5d426960ad1c1a290",
      tour, 3, "Other findings show both sides."],
    ["details-review-decision.png", "d205614b0926471290fe61f09b3de0d1e84af396a2924957b90c5f5844fd9a7c",
      tour, 4, 'Expected: the verdict "REVIEW"'],
    ["decision-recorded.png", "7f5037221461d3008cad859c9f98574179d077f27a2de8b6ce4fb7a8555dea80",
      tour, 4, 'Expected: "Decision recorded for ZCL_PM_UTIL: APPROVED."'],
    ["row-approved.png", "0820a6e49adb3b1bdb2a3aadb685f6c0b9830a973cf64ae97b7f7c3567275e43",
      tour, 4, 'Expected: "Decision recorded for ZCL_PM_UTIL: APPROVED."'],
    ["gate-cleared.png", "0620d85f0f623295c01104ecd4cef9f6644685bbb8474e94401ae428ab599fdd",
      tour, 7, 'Expected: "Decision recorded for ZCL_PM_AUTHCHECK: APPROVED."'],
    ["record-attached.png", "86a6b019e9e6913016efbe0b8375dc568271314aab4ca960cc9258518d82379b",
      tour, 8, "If Confluence is connected"],
    ["details-context.png", "642ede3cd705241f7ad60f7050d0b3c1489b994f43e29b1f6d605f81da3d76ef",
      "### The Context tab", null, "In an object's \"Details\""],
    ["transition-refused-no-run.png", "2c23c88772f43e8603640630b8a98fc93e9083041d0a9eeca30dddfb82d2d6ac",
      trial, 1, "Expected: Jira refuses"],
    ["transition-refused-blocked.png", "7a2e66475ce6e311e8f52763277bd0ad33be1209c7f7a439d139ea5dd21df618",
      trial, 2, "Expected: refused with"],
    ["demo-step-2-carried-over.png", "302874c0fc0c13b0a7667286c0c99d94dc8f923dafc1845aa970c65b5b65a2f7",
      trial, 3, "Expected: in demo step 2 the rows of all three"],
    ["record-page-hashes.png", "6b5523ad028a05ccc92a2811a0d2f094bcff73e9b7b8df3d3ccdc64c2cedde19",
      "## Connect Confluence (optional)", 3, "Expected: the record section shows the attached file"],
  ];
  const names = pictures.map(([file]) => file);
  const readPicture = (file: string) => readFileSync(`${folder}/${file}`);

  function checkFiles(files: string[], read = readPicture) {
    expect([...files].sort()).toEqual([...names].sort());
    let total = 0;
    for (const [file, hash] of pictures) {
      const bytes = read(file);
      total += bytes.length;
      expect(bytes.length, file).toBeLessThanOrEqual(400_000);
      // PNG signature followed by the 13-byte IHDR chunk, which starts with the width.
      expect(bytes.toString("hex", 0, 16), file).toBe("89504e470d0a1a0a0000000d49484452");
      expect(bytes.readUInt32BE(16), file).toBeLessThanOrEqual(1600);
      expect(createHash("sha256").update(bytes).digest("hex"), file).toBe(hash);
    }
    expect(total).toBeLessThanOrEqual(3_500_000);
  }

  function checkNote(md: string) {
    const paragraphs = md.split("\n\n");
    const navigation = paragraphs.findIndex((p) => p.startsWith("Jira's navigation calls a project"));
    expect(navigation).toBeGreaterThan(0);
    expect(paragraphs[navigation + 1]).toBe(note);
    expect(md.split(note)).toHaveLength(2);
  }

  function checkPictures(md: string) {
    const lines = md.split("\n");
    const references = lines.flatMap((line, i) => /!\[|<img\b/i.test(line) ? [i] : []);
    expect(references).toHaveLength(pictures.length);
    for (const [index, [file, , heading, step, after]] of pictures.entries()) {
      const i = references[index]!;
      const image = lines[i]!.match(/^(   - )?!\[([^\[\]"]+)\]\(images\/setup\/([^)]*)\)$/);
      expect(image, file).not.toBeNull();
      const [, bullet, alt = "", address] = image!;
      expect(address).toBe(file);
      expect(alt.length, file).toBeGreaterThanOrEqual(40);
      expect(alt.length, file).toBeLessThanOrEqual(250);
      expect(alt, file).not.toMatch(/^\s*(Screenshot|Picture|Image)/i);
      // A period inside a filename is not a sentence boundary.
      expect(alt, file).toMatch(/^\S.*\.$/);
      expect(alt, file).not.toMatch(/[.!?]\s/);

      if (step === null) {
        expect(bullet).toBeUndefined();
        expect(lines[i - 4]).toBe(heading);
        expect(lines[i - 3]).toBe("");
        expect(lines[i - 2]?.startsWith(after)).toBe(true);
        expect(lines[i - 1]).toBe("");
        expect(lines[i + 1]).toBe("");
        expect(lines[i + 2]).toMatch(/^- /);
      } else {
        expect(bullet).toBe("   - ");
        const second = pictures[index - 1]?.[4] === after;
        if (second) expect(references[index - 1], file).toBe(i - 1);
        const anchor = second ? i - 2 : i - 1;
        expect(lines[anchor]?.startsWith("   - " + after), file).toBe(true);
        const preceding = lines.slice(0, anchor).reverse();
        expect(preceding.find((line) => line.startsWith("#")), file).toBe(heading);
        expect(preceding.find((line) => /^\d+\. /.test(line)), file).toMatch(new RegExp(`^${step}\\. `));
        expect(lines[i + 1], file).toMatch(/^(?:$|   - |\d+\. )/);
      }
    }
  }

  test("ships exactly the reviewed PNGs within the width and byte limits", () => {
    const files = readdirSync(folder, { withFileTypes: true });
    expect(files.every((file) => file.isFile())).toBe(true);
    checkFiles(files.map((file) => file.name));
  });

  test("places each local picture once in order with a one-sentence alternative", () => {
    checkPictures(guide());
  });

  test("explains the pictures once immediately after the navigation paragraph", () => {
    checkNote(guide());
  });

  test("rejects a missing picture", () => {
    expect(() => checkFiles(names.slice(1))).toThrow();
  });

  test("rejects an unreferenced extra file", () => {
    expect(() => checkFiles([...names, "extra.png"])).toThrow();
  });

  test("rejects a changed byte with the same header and size", () => {
    const firstFile = names[0]!;
    const changed = readPicture(firstFile);
    changed[100] = changed[100]! ^ 1;
    expect(() => checkFiles(names, (file) => file === firstFile ? changed : readPicture(file))).toThrow();
  });

  const md = guide();
  const [first = "", second, third] = md.split("\n").filter((line) => line.startsWith("   - !["));

  test.each([
    ["an outside address", md.replace("images/setup/", "../")],
    ["a duplicate", md.replace(first, first + "\n" + first)],
    ["a reversed pair", md.replace(`${second}\n${third}`, `${third}\n${second}`)],
    ["a picture sharing a sub-item with text", md.replace("\n" + first, " " + first.slice(5))],
    ["a picture after the wrong sub-item", md.replace(first, "   - Another instruction.\n" + first)],
    ["a Context picture without a paragraph break", md.replace("\n\n![", "\n![")],
    ["a short alternative", md.replace(/!\[.*?\]/, "![No run.]")],
    ["a long alternative", md.replace("![", "![" + "x".repeat(251))],
    ["square brackets", md.replace("![", "![[Panel] ")],
    ["a Screenshot prefix", md.replace("![", "![Screenshot of ")],
    ["a double quote", md.replace("![", '!["')],
    ["two sentences", md.replace("![", "![The panel is open. ")],
  ])("rejects %s", (_, changed) => {
    expect(() => checkPictures(changed)).toThrow();
  });

  test.each([
    ["moved", md.replace(note + "\n\n", "") + "\n" + note + "\n"],
    ["reworded", md.replace(note, note.replace("grey", "gray"))],
    ["repeated", md.replace(note, note + "\n\n" + note)],
  ])("rejects a %s picture note", (_, changed) => {
    expect(() => checkNote(changed)).toThrow();
  });
});

const sections = [
  "Inspiration", "What it does", "How it works", "What already exists, and what this adds",
  "Honest limits", "Built before the event", "How we built it", "What's next", "Category and bonus prizes",
];
const devpost = () => readFileSync("docs/submission/devpost.md", "utf8");

const callCounts: Record<string, number> = JSON.parse(readFileSync("golden/MANIFEST.json", "utf8")).calls;
const callTotal = Object.values(callCounts).reduce((sum, n) => sum + n, 0);
const kinds = Object.keys(callCounts).length;

describe("reference parity", () => {
  const parity = section(readFileSync("README.md", "utf8"), "Parity with the reference");

  test("keeps the recorder's checkout override and fallback documented and both clean-tree checks intact", () => {
    const script = readFileSync("tools/golden/run.sh", "utf8");
    const fallback = "/Library/Vibes/toolkit/abap-drift-auditor";
    expect(script).toContain('REF="${DRIFT_GATE_REFERENCE:-' + fallback + '}"');
    expect(script.match(/git -C "\$REF" status --short/g)).toHaveLength(2);
    expect(parity).toMatch(/`npm run golden` uses .*DRIFT_GATE_REFERENCE.*unset or empty/);
    expect(parity).toContain(fallback);
  });

  test("names the three reference tests whose records differ on every recording", () => {
    expect(parity).not.toContain("leaves the repository tree unchanged when nothing changed");
    expect(parity).toMatch(/never changes the reference.*unchanged reference reproduces the corpus except.*three of the reference's tests.*differ on every recording/);
    expect(parity).toMatch(/tests\/test_api_isolation\.py::test_two_archives_each_under_20_mib_are_not_refused_for_their_sum`.*random archive padding.*one `run_audit` record and two 12\.6 MB blobs/);
    expect(parity).toContain("`tests/test_scope.py::test_export_of_the_demo_is_byte_identical_to_the_engines_report`");
    expect(parity).toContain("`tests/test_scope.py::test_export_starts_with_a_block_quote_notice_when_nothing_was_audited`");
    expect(parity).toContain("each change two `render_markdown` records because their reports include the run time");
    expect(parity).toContain("the committed corpus keeps those three tests' records from the 2026-12-09 recording");
  });

  test("matches the README total, examples and claims table to the manifest", () => {
    expect([callTotal, kinds]).toEqual([13059, 36]);
    const total = callTotal.toLocaleString("en-US");
    expect(parity).toContain(`${total} call records under ${kinds} call names`);
    for (const name of ["run_audit", "render_markdown", "parse_zip", "align_object"]) {
      expect(parity).toContain(`\`${name}\` ${callCounts[name]}`);
    }
    const claims = readFileSync("docs/submission/claims.md", "utf8");
    expect(claims).toContain(`| The corpus has ${total} calls of ${kinds} kinds. | How we built it | \`golden/MANIFEST.json\``);
  });

  test("identifies the real-code replay and cites the recorded wave in the claims", () => {
    expect(parity).toMatch(/Task 2\)\. The extra wave `real_code`.*18 open-source ABAP objects.*an AI coding agent.*docs\/samples\/PROVENANCE\.md/);
    expect(parity).toContain("The port gives the reference's result on all 774 records from this wave.");
    const claim = section(devpost(), "How we built it").match(/calls of \d+ kinds\. ([^.]+\.)/)?.[1];
    expect(claim).toMatch(/recorded wave.*open-source ABAP.*abapGit.*MIT licence.*rewrite by an AI coding agent.*port and the reference give the same result/);
    const claims = readFileSync("docs/submission/claims.md", "utf8");
    expect(claims).toContain(`| ${claim} | How we built it | \`docs/samples/PROVENANCE.md\` and \`golden/calls/run_audit.jsonl\` \u2014 extra:wave:real_code |`);
  });
});

const forbidden = [
  /\bproofs?\b/i,
  /\bprov(?:e[sd]?|en|ing)\b/i,
  /\bguarantee(?:[sd]|ing)?\b/i,
  /\bAI[-\s\u2010-\u2014]+powered\b/i,
  /\bverif(?:y|ies|ied|ying)\s+(?:as\s+)?correct/i,
  /\bno\s+(?:other\s+)?tools?\s+compares?\b/i,
  /\bfirsts?[-\s]+(?:ever|of\s+(?:its|their)\s+kinds?)\b/i,
];

describe("Devpost text", () => {
  test("has the nine sections in order and at most 1,100 words", () => {
    const md = devpost();
    const parts = md.split(/^ {0,3}##(?:[ \t]+|$)/m).slice(1);
    expect(parts.map((part) => part.split("\n")[0]!.trim())).toEqual(sections);
    for (const part of parts) expect(part.split("\n").slice(1).join("").trim()).not.toBe("");
    expect(md.trim().split(/\s+/).length).toBeLessThanOrEqual(1100);
  });

  test("matches both demo verdict summaries and the three named findings to the corpus", () => {
    const tour = devpost().split("## What it does")[1]!.split("## How it works")[0]!;
    const calls = loadCalls("run_audit");
    const waves = ["extra:wave:demo_de", "extra:wave:demo_fixed"].map((tag) => {
      const { objects } = calls.find((call) => call.tag === tag)!.result as WaveAudit;
      const count = (verdict: string) => objects.filter((obj) => obj.verdict === verdict).length;
      expect(tour).toContain(`${count("fail")} FAIL, ${count("review")} REVIEW and ${count("pass")} PASS`);
      return objects;
    });
    for (const [name, rule] of [
      ["ZCL_PM_ORDER_MGR", "DR-DB-002"], ["ZCL_PM_AUTH", "DR-AUTH-001"], ["ZCL_PM_COST_CALC", "DR-SUP-001"],
    ] as const) {
      const object = waves[0]!.find((obj) => obj.obj_name === name);
      expect(object?.findings.map((finding) => finding.rule_id)).toContain(rule);
      expect(tour.split("\n").find((line) => line.includes(name))).toContain(rule);
    }
  });

  test("matches active rule and replay figures to the catalogue and manifest", () => {
    const md = devpost();
    const { rules } = JSON.parse(readFileSync("src/engine/rules/data/drift_rules.json", "utf8"));
    const active = rules.filter((rule: { phase: string }) => rule.phase === "1");
    expect(md).toContain(`${rules.length} rules`);
    expect(md).toContain(`${active.length} active rules`);
    const manifest = JSON.parse(readFileSync("golden/MANIFEST.json", "utf8"));
    const calls = Object.values<number>(manifest.calls);
    const total = calls.reduce((sum, count) => sum + count, 0);
    expect(md).toContain(manifest.reference_commit.slice(0, 7));
    expect(md).toContain(`${manifest.reference_tests_passed} reference tests`);
    expect(md).toContain(`${total.toLocaleString("en-US")} calls of ${calls.length} kinds`);
  });

  test("includes the audit boundary, comparison, prior work and submission statements", () => {
    const md = devpost();
    expect(md).toContain("deterministic heuristic audit with REVIEW escalation");
    expect(md).toContain("Rule-based, deterministic, runs without an LLM \u2014 built with AI.");
    expect(md).toContain("SAP and ABAP are trademarks of SAP SE");
    expect(md).toContain("independent and not affiliated");
    expect(md).toContain("Apps for Specialized Industries");
    expect(md).toContain("Best Agents");
    expect(md).toContain("Best app with Atlassian MCP");
    expect(md).toMatch(/turn on the MCP tools/i);
    expect(md).toContain("abap-mcp");
    expect(md.match(/^## Built before the event\n([\s\S]*?)(?=^## )/m)?.[1]).toContain("Python");
    expect(md).toContain("AI coding agents with review gates");
  });

  test("avoids unsupported claims", () => {
    const md = devpost();
    for (const pattern of forbidden) expect(md, String(pattern)).not.toMatch(pattern);
  });

  test("detects forbidden wording in upper case and plural forms", () => {
    for (const phrase of [
      "proof", "proofs", "prove", "proves", "proven", "guarantee", "guarantees", "guaranteed",
      "AI-powered", "AI-powered audits", "verified correct", "verify correct", "verifies correct",
      "no tool compares", "no other tool compares", "no tools compare", "no other tools compare",
      "first ever", "first of its kind", "first of their kind",
    ]) {
      for (const variant of [phrase, phrase.toUpperCase()]) {
        expect(forbidden.some((pattern) => pattern.test(variant)), variant).toBe(true);
      }
    }
  });
});

function checkClaim(row: string) {
  const cells = row.split("|").map((cell) => cell.trim());
  expect(cells, row).toHaveLength(5);
  const [, claim, where, evidence] = cells;
  expect(claim, row).not.toBe("");
  expect(sections, row).toContain(where);
  expect(evidence, row).not.toBe("");

  // In this column backticks always denote repository files, even beside a URL.
  const paths = [...evidence!.matchAll(/`([^`]*)`/g)].map((match) => match[1]!);
  if (!paths.length) expect(evidence, row).toMatch(/https:\/\/[^\s>]+/);
  for (const path of paths) {
    expect(isAbsolute(path) || path.split(/[\\/]/).includes(".."), path).toBe(false);
    expect(statSync(path, { throwIfNoEntry: false })?.isFile(), path).toBe(true);
  }
}

describe("Devpost claims", () => {
  test("places the commit ZIP sentence second and cites both evidence files", () => {
    const claim = "Two ZIP files from the same git repository in abapGit's format, taken at two commits, work the same way.";
    const [firstParagraph] = section(devpost(), "How it works").split(/\n\s*\n/);
    expect(firstParagraph!.split(/(?<=\.)\s+/)[1]).toBe(claim);
    const claims = readFileSync("docs/submission/claims.md", "utf8").split("\n");
    expect(claims).toContain(`| ${claim} | How it works | \`docs/submission/rehearsal.md\` \u2014 21 December 2026, archives of two git commits as input. \`docs/SETUP.md\` \u2014 Try your own archives |`);
  });

  test("matches the production MCP call to rehearsal row 10", () => {
    const claim = "I called all seven MCP tools from an outside client on the production installation.";
    expect(section(devpost(), "How it works")).toContain(claim);
    const claims = readFileSync("docs/submission/claims.md", "utf8");
    expect(claims).toContain(`| ${claim} | How it works | \`docs/submission/rehearsal.md\` \u2014 20 December 2026, row 10 |`);
    expect(claims).not.toMatch(/end[- ]to[- ]end trial/i);
  });

  test("matches What's next and its evidence to the inactive catalogue and missing integrations", () => {
    const next = section(devpost(), "What's next");
    expect(next).not.toMatch(/end[- ]to[- ]end|MCP/i);
    const catalogue = "src/engine/rules/data/drift_rules.json";
    const rules: { phase: string; rule_id: string; title_en: string }[] = JSON.parse(readFileSync(catalogue, "utf8")).rules;
    const inactive = rules.filter((rule) => rule.phase !== "1");
    expect(next).toContain(`${inactive.length} rules in the catalogue are inactive`);
    expect(next).toMatch(/haven.t built the Bitbucket integration/);
    expect(next).toMatch(/Teamwork Graph .*future work/);
    const rows = readFileSync("docs/submission/claims.md", "utf8").split("\n")
      .filter((line) => line.includes("| What's next |")).map((line) => line.split("|").map((cell) => cell.trim()));
    expect(rows.map((row) => row[1]).join(" ")).toBe(next.replace(/\s+/g, " "));
    expect(rows).toHaveLength(4);
    for (const phase of ["2", "3"]) {
      const group = inactive.filter((rule) => rule.phase === phase);
      expect(next).toContain(`${group.length} in phase ${phase}`);
      const example = group.find((rule) => next.includes(rule.title_en));
      expect(example).toBeDefined();
      expect(rows[1]![3]).toContain(`${example!.rule_id} (phase ${phase})`);
    }
    for (const row of rows.slice(0, 2)) expect(row[3]).toContain(catalogue);
    for (const row of rows.slice(2)) expect(row[3]).toContain("manifest.yml");
  });

  test("has one table of at least eight claims with valid sections and evidence", () => {
    const [header, divider, ...rows] = readFileSync("docs/submission/claims.md", "utf8").trim().split(/\r?\n/);
    expect(header).toBe("| Claim | Where in devpost.md | Evidence |");
    expect(divider).toMatch(/^\|(?: *-{3,} *\|){3}$/);
    expect(rows.length).toBeGreaterThanOrEqual(8);
    for (const row of rows) checkClaim(row);
  });

  test("rejects a missing evidence file even alongside an existing file", () => {
    const row = "| Example | Inspiration | `README.md` and `docs/missing-evidence.md` |";
    expect(() => checkClaim(row)).toThrow("docs/missing-evidence.md");
  });
});

describe("video script", () => {
  const script = readFileSync("docs/submission/video-script.md", "utf8");
  const table = script.slice(script.indexOf("|"), script.indexOf("\n\n**Shot list**") + 1);
  const shots = script.split(/^## /m).slice(1);
  const approvedCaptions = [
    "AI tools can now rewrite ABAP, SAP's programming language, a batch of programs at a time.",
    "In the demo, one rewritten query lost its plant filter. Who signs off on reading orders from other plants?",
    "For QA, transport owners and development leads who manage SAP changes in Jira.",
    "This work item carries an AI change. Jira refuses Done: nothing has been audited yet.",
    "The panel takes two archives of one package: before and after the AI change.",
    "The demo runs the same audit on a fictional plant maintenance package.",
    "Fixed rules give each of the 11 objects a verdict: 6 FAIL, 3 REVIEW, 2 PASS. No AI model is called.",
    "A second try at Done fails. Jira blocks the transition until the gate is cleared.",
    "FAIL needs corrected code and a new audit. REVIEW waits for a person's decision.",
    "The query from the start: its plant filter is gone, so it can read orders from other plants.",
    "Two more FAILs: a removed authorization check, and a new comment that silences a code check.",
    "REVIEW: the rules are not sure. This check left one class but appears elsewhere in the change.",
    "The reviewer sees which work items and Confluence pages mention the object.",
    "In the demo, whoever started the audit may approve. With your own archives, another person must, by default.",
    "Three approvals are in. Six objects still FAIL, so the gate stays blocked.",
    "Corrected code, audited again: the plant filter is back. 0 FAIL, and the gate is CLEARED.",
    "The three approvals carry over: those objects and their findings did not change.",
    "The third try at Done goes through.",
    "The acceptance record: a file on the work item and, with Confluence connected, a page.",
    "The record names who approved each REVIEW object, and when.",
    "It lists the hashes of both archives, which identify what was audited.",
    "Your own archives get the same audit. Here: real code, 19 objects.",
    "In Rovo chat, the Drift Gate agent explains a rule or a block. It reads results and never decides.",
    "Over MCP, an AI client checks one file of its own, before and after. Nothing is stored.",
    "PASS only means the rules found no issue. Install Drift Gate at [INSTALL-LINK].",
  ];

  function tableRows(text: string) {
    return text.trimEnd().split("\n").slice(2).map((line) => line.split("|").map((cell) => cell.trim()));
  }

  const rows = tableRows(table);

  test("opens with the recording instructions and the approved second-cut table byte for byte", () => {
    expect(script.split("|")[0]).toBe(
      "# Drift Gate video script\n\n" +
      "English title cards and captions only. Each title card has a row of its own. " +
      "Keep captions clear of the code, verdicts and buttons throughout. Cover the account's name and avatar in every picture.\n\n",
    );
    expect(createHash("sha256").update(table).digest("hex")).toBe(
      "c1b5d7ff926fd89d8ad1324c1cfa23180a3889c81eb804a5225951667971ae41",
    );
  });

  test("uses the registered name and the Details switch to prepare all seven MCP tools", () => {
    const preparation = shots[0]!.split("\n").find((line) => line.includes("seven MCP tools"))!;
    checkMcpSwitch(preparation.split("Add the remote server")[0]!);
    expect(createHash("sha256").update(preparation).digest("hex")).toBe(
      "46fffb6f38b0c3e3182339193bab3e55a0ddf52ffac7883e5bea796df7f455cc",
    );
  });

  function checkTable(text: string) {
    const [header, divider] = text.split("\n");
    const rows = tableRows(text);
    expect(header).toBe("| # | Seconds | On screen | Caption |");
    expect(divider).toMatch(/^\|(?: *-{3,} *\|){4}$/);
    const subjects = [
      "Title card", "Title card", "Drift Gate for ABAP", "first try at Done", "NO RUN",
      "Demo step 1", "BLOCKED", "Second try at Done", "Object table", "DR-DB-002",
      "DR-AUTH-001, then ZCL_PM_COST_CALC, DR-SUP-001", "REVIEW for ZCL_PM_UTIL", "Context",
      "self-approval", "Three approvals", "CLEARED", "carried over from run", "status Done",
      "Acceptance record", "Decisions", "Input hashes", "19 objects", "Rovo", "check-object", "[INSTALL-LINK]",
    ];
    expect(rows).toHaveLength(25);
    let total = 0;
    rows.forEach((row, i) => {
      const [, number, seconds, screen, caption] = row;
      expect(row).toHaveLength(6);
      expect(number).toBe(String(i + 1));
      expect(seconds).toMatch(/^[1-9]\d*$/);
      expect(Number(seconds), screen).toBeGreaterThanOrEqual(4);
      expect(Number(seconds), screen).toBeLessThanOrEqual(10);
      total += Number(seconds);
      expect(screen).toContain(subjects[i]!);
      expect(caption, screen).toMatch(/^(?:[^.!?]+[.!?]){1,2}$/);
      expect(caption).not.toMatch(/nobody independent signs off/i);
      expect(caption, screen).toBe(approvedCaptions[i]);
    });
    expect(total).toBeGreaterThan(150);
    expect(total).toBeLessThanOrEqual(180);
  }

  test("fits the 25 row budgets and tells the approved story in captions within three minutes", () => {
    checkTable(table);
    expect(rows[24]![4]).toContain("[INSTALL-LINK]");
  });

  test.each([
    ["24 rows", table.replace(/^\| 25 .*$/m, "")],
    ["11 seconds", table.replace("| 14 | 9 |", "| 14 | 11 |").replace("| 1 | 7 |", "| 1 | 5 |")],
    ["3 seconds", table.replace("| 18 | 4 |", "| 18 | 3 |")],
    ["181 seconds", table.replace("| 1 | 7 |", "| 1 | 9 |")],
    ["half seconds", table.replace("| 1 | 7 |", "| 1 | 7.5 |")],
    ["one changed word", table.replace("rewrite ABAP", "generate ABAP")],
    ["three sentences", table.replace("Who signs off", "It matters. Who signs off")],
    ["the old sign-off claim", table.replace("at a time.", "at a time. But nobody independent signs off.")],
  ])("rejects a table with %s", (_, changed) => {
    expect(() => checkTable(changed)).toThrow();
  });

  test("states the problem and the audience in captions starting before second 30", () => {
    let elapsed = 0;
    const early: string[] = [];
    for (const row of rows) {
      if (elapsed < 30) early.push(row[4]!);
      elapsed += Number(row[2]);
    }
    const opening = early.join(" ");
    expect(opening).toMatch(/\bAI\b.*\bABAP\b.*\bbatch\b/);
    expect(opening).toContain("Who signs off");
    expect(opening).toContain("QA, transport owners and development leads");
    expect(opening).toMatch(/\bSAP\b.*\bJira\b/);
  });

  test("shows no third-party product and keeps the producer list closed", () => {
    const screen = rows.map((row) => row[3]).join(" ");
    expect(screen).not.toMatch(/logo|SAP GUI|Eclipse|Joule|Producer/i);
    const labels: Record<string, string> = JSON.parse(readFileSync("locales/en-US.json", "utf8"));
    for (const [key, label] of Object.entries(labels)) {
      if (key.startsWith("producer.")) expect(screen.toLowerCase()).not.toContain(label.toLowerCase());
    }
    expect(script).toContain("Never open \u201cProducer (declared, not verified)\u201d");
    expect(shots[7]).toContain("plain terminal with no client name");
  });

  test("shows two short sources and the single-object verdict returned over MCP", () => {
    expect(rows[23]![3]).toMatch(/Plain terminal.*MCP check-object.*returned verdict/);
    const shot = shots[7]!;
    const block = shot.match(/```json[\s\S]*?```/)![0];
    expect(createHash("sha256").update(block).digest("hex")).toBe(
      "89ff8b2a3d320f5dde1be0225e9a56541100ab05d3d7e347a2857a5fec9fba8c",
    );
    const input = JSON.parse(block.slice("```json".length, -3));
    for (const source of [input.oldSource, input.newSource]) {
      expect(source).toMatch(/^REPORT zdemo\.\n/);
      expect(source.length).toBeLessThan(120);
    }
    const answer = checkObjectTool(input);
    expect(answer).toMatchObject({ ok: true, verdict: "fail", findings: [{ rule_id: "DR-AUTH-001" }] });
    expect(shot).toContain('"verdict": "fail"');
    expect(shot).toContain('"rule_id": "DR-AUTH-001"');
  });

  const headings = [
    "1. The problem (rows 1 to 3)",
    "2. Blocked (rows 4 and 5)",
    "3. The audit (rows 6 to 9)",
    "4. Why it failed (rows 10 and 11)",
    "5. A person decides (rows 12 to 15)",
    "6. Corrected and cleared (rows 16 to 18)",
    "7. On record (rows 19 to 21)",
    "8. Beyond the demo (rows 22 to 24)",
    "9. The limit and the link (row 25)",
  ];
  const trial = guide().split("### Try it")[1]!.split("## Try your own archives")[0]!;
  const refusals = trial.match(/Drift Gate: [^"]+/g)!;

  function checkShots(text: string) {
    const shots = text.split(/^## /m).slice(1);
    expect(text).toContain("**Shot list**\n\n## " + headings[0] + "\n");
    expect(shots.map((shot) => shot.split("\n")[0])).toEqual(headings);
    expect(shots[0]!.match(/^- /gm)).toHaveLength(4);
    expect(refusals).toHaveLength(2);
    const required = [
      ["each row's caption as the card text", "third card", "\u201cDrift Gate for ABAP\u201d above \u201cAn acceptance gate in Jira\u201d",
        "SAP and ABAP are trademarks of SAP SE. Drift Gate is an independent project.", "**Before the shoot**",
        "Never open \u201cProducer (declared, not verified)\u201d under \u201cAudit two attachments\u201d.",
        "transition to Done", "Drift Gate: acceptance cleared", "seven MCP tools",
        "Confluence space for the acceptance record", "Leave \u201cIndependent approval\u201d and \u201cAllow demo runs\u201d on.",
        "Use one account", "Prepare the separate work item and page in section 5 first.", "fresh work item called \u201cDrift Gate tour\u201d"],
      ["Before starting a run, try to move \u201cDrift Gate tour\u201d to Done.", "Transition failed", refusals[0]!,
        "\u201cView app actions\u201d > \u201cDrift Gate\u201d", "NO RUN", "No acceptance run yet.", "Audit two attachments",
        "Before: the export from before the AI change", "After: the export from after the AI change"],
      ["Run the demo (step 1: the AI change)", "The audit is running.", "DEMO", "Demo step 1", "BLOCKED",
        "Blocked: 6 object(s) failed. Correct the code and run again.", "11 object(s): 6 FAIL \u00b7 3 REVIEW \u00b7 2 PASS",
        "Try Done again **before any approval on this work item**", "Transition failed", refusals[1]!,
        "object table", "\u201cObject\u201d and \u201cVerdict\u201d columns with FAIL first"],
      ["\u201cDetails\u201d for `ZCL_PM_ORDER_MGR`", "DR-DB-002", "`AND werks = @iv_werks` under \u201cBefore\u201d and its absence under \u201cAfter\u201d",
        "\u201cDetails\u201d for `ZCL_PM_AUTH`", "DR-AUTH-001", "AUTHORITY-CHECK removed",
        "`AUTHORITY-CHECK OBJECT 'I_QMEL'` under \u201cBefore\u201d", "The removed statement has no \u201cAfter\u201d excerpt.",
        "\u201cDetails\u201d for `ZCL_PM_COST_CALC`", "DR-SUP-001", "New check suppression added", "Before", "After", '`"#EC CI_NOORDER`'],
      ["another Jira work item", "Confluence page", "Put `ZCL_PM_UTIL` in the text of both.", "minute for search",
        "\u201cDetails\u201d for `ZCL_PM_UTIL`", "REVIEW", "DR-AUTH-001", "\u201cfound verbatim elsewhere in the new wave\u201d",
        "Context", "Work items that mention ZCL_PM_UTIL", "Confluence pages that mention ZCL_PM_UTIL",
        "The \u201cHistory\u201d tab is not shown.", "only one person on this site",
        "The demo permits self-approval even with \u201cIndependent approval\u201d on.", "\u201cApprove\u201d",
        "Decision recorded for ZCL_PM_UTIL: APPROVED.", "APPROVED", "self-approval", "BLOCKED",
        "\u201cDetails\u201d > \u201cApprove\u201d", "ZCL_PM_LOCK_MGR", "ZCL_PM_AUTHCHECK", "all three approvals with the gate still \u201cBLOCKED\u201d"],
      ["Run the demo (step 2: corrected code)", "Demo step 2", "11 object(s): 0 FAIL \u00b7 3 REVIEW \u00b7 8 PASS",
        "CLEARED", "Cleared: every object passed or was approved.", "APPROVED", "carried over from run",
        "three unchanged REVIEW rows", "third try", "move the work item to Done", "\u201cDone\u201d"],
      ["Attach the acceptance record", "The acceptance record is attached to this work item.", "Attached record:",
        "`drift-gate-record-` filename ending in `.md`", "Record page in Confluence:", "Decisions", "Input hashes",
        "both SHA-256 values", "The hashes identify what was audited. They cannot establish that the archives are the true before and after states."],
      ["separate work item", "docs/samples/real-code-old.zip", "docs/samples/real-code-new.zip", "Audit two attachments",
        "heading \u201cDrift Gate\u201d", "Findings:", "without the work item's title or the object table", "no \u201cDEMO\u201d",
        "Before: real-code-old.zip \u00b7 After: real-code-new.zip", reviewSummary,
        "cleared work item", "Rovo chat", "Drift Gate", "agent switcher", "Choose just \u201cExplain rule DR-AUTH-001\u201d",
        "question and the explanation", "free of source code", "never type a request for approval",
        "plain terminal with no client name, window title or sign-in details",
        "MCP", "check-object", "This single-file check stores nothing and leaves the work item alone."],
      ["\u201cDrift Gate for ABAP\u201d above \u201cA deterministic heuristic audit with REVIEW escalation\u201d",
        "Use the caption as the card text below it", "[INSTALL-LINK] visible throughout"],
    ];
    expect(shots).toHaveLength(required.length);
    required.forEach((terms, i) => {
      let remaining = shots[i]!;
      expect(remaining.startsWith(`${i + 1}. `)).toBe(true);
      for (const term of terms) {
        expect(remaining, headings[i]).toContain(term);
        remaining = remaining.slice(remaining.indexOf(term) + term.length);
      }
    });
    expect(text.match(/\bHistory\b/gi)).toHaveLength(1);
    expect(shots[3]).not.toMatch(/\bDecision\b/i);
    expect(text.replace("\u201cfound verbatim elsewhere in the new wave\u201d", "")).not.toMatch(/\bwave\b/i);
    expect(text).not.toMatch(/Decided by|Before the run|Before approvals|Only REVIEW objects are decided/i);
  }

  function checkWording(script: string) {
    for (const pattern of forbidden) expect(script).not.toMatch(pattern);
  }

  test("gives a numbered shot list with site preparation and the guide's demo sequence", () => {
    checkShots(script);
    expect(rows[13]![4]).toBe(
      "In the demo, whoever started the audit may approve. With your own archives, another person must, by default.",
    );
    checkWording(script);
  });

  test.each([
    ["swapped sections", script.replace(shots[3]! + "## " + shots[4]!, shots[4]! + "## " + shots[3]!)],
    ["a changed range", script.replace("rows 6 to 9", "rows 6 to 8")],
    ["a misplaced refusal", script.replace(refusals[0]!, "").replace(refusals[1]!, refusals.join(" "))],
    ["a History picture", script + "\nShow the History tab."],
    ["a verdict overlay", script + "\nOverlay the title Wave verdict: FAIL."],
  ])("rejects a shot list with %s", (_, changed) => {
    expect(() => checkShots(changed)).toThrow();
  });

  test.each([
    ["a caption", script.replace("PASS only means", "PASS is proof. PASS only means")],
    ["the closing card", script + "\nShow proof."],
  ])("rejects proof in %s through the wording guard", (_, changed) => {
    expect(() => checkWording(changed)).toThrow();
  });
});

describe("README opening", () => {
  const md = readFileSync("README.md", "utf8");

  function opening(text: string) {
    expect(text.split("\n")[0]).toBe("# Drift Gate for ABAP");
    const start = text.indexOf("\n## The engine\n");
    expect(start).toBeGreaterThan(0);
    expect(text.indexOf("\n## The engine API\n")).toBeGreaterThan(start);
    return text.slice(0, start + "\n## The engine\n".length);
  }

  test("opens with the approved product description and audit limits before the engine API", () => {
    const intro = opening(md);
    expect(intro).toContain("a deterministic heuristic audit with REVIEW escalation");
    expect(intro).toContain("PASS only means the rules found no issue");
    expect(intro).toContain("No language model is called, and no AI decides a verdict.");
    for (const pattern of forbidden) expect(intro).not.toMatch(pattern);
    expect(createHash("sha256").update(intro).digest("hex")).toBe(
      "24b33b724af915c052d39178f4cdc1a419a8c6fbb9a9a49740bb5e76f6f50673",
    );
    expect(md.slice(intro.length)).toMatch(/^\nThe engine compares two abapGit exports/);
  });

  function checkFigures(text: string) {
    const app = section(opening(text), "What is in the app");
    const parts = app.split("\n").filter((line) => line.startsWith("|")).slice(2);
    expect(parts).toHaveLength(5);
    expect(parts[1]).toContain("`jira:workflowValidator` module, in Preview");
    expect(parts[4]).toContain("`rovo:mcp` module, in Preview");

    const manifest = parse(readFileSync("manifest.yml", "utf8"));
    expect(manifest.modules["rovo:mcp"][0].tools).toHaveLength(7);
    expect(parts[4]).toContain("| Seven tools for MCP clients |");

    const { rules } = JSON.parse(readFileSync("src/engine/rules/data/drift_rules.json", "utf8"));
    expect(rules).toHaveLength(27);
    expect(devpost()).toContain(`The catalogue has ${rules.length} rules, with 14 active rules`);
    expect(app).toContain(`The rule catalogue has ${rules.length} rules, 14 of them active by default.`);
  }

  test("matches the five app parts, Preview modules and figures to the manifest, rules and Devpost", () => {
    checkFigures(md);
  });

  function checkLinks(text: string) {
    const start = section(opening(text), "Where to start");
    const links = [...start.matchAll(/\]\(([^)]+)\)|<(https?:\/\/[^>]+)>/g)].map((match) => match[1] ?? match[2]!);
    const files = links.filter((link) => !link.startsWith("https://"));
    expect(files).toHaveLength(7);
    for (const file of files) {
      expect(file).toMatch(/^docs\/(?!.*\.\.)/);
      expect(statSync(file, { throwIfNoEntry: false })?.isFile(), file).toBe(true);
    }
    expect(links.filter((link) => link.startsWith("https://"))).toEqual([
      "https://bansemir.net/drift-gate/",
      "https://bansemir.net/drift-gate/functional-specification/",
      "https://bansemir.net/drift-gate/technical-specification/",
    ]);
  }

  test("resolves every local Where to start file and checks the three website addresses", () => {
    checkLinks(md);
  });

  test.each([
    ["old title", md.replace("# Drift Gate for ABAP", "# drift-gate-forge")],
    ["missing engine heading", md.replace("## The engine\n", "")],
  ])("rejects the %s", (_, changed) => {
    expect(() => opening(changed)).toThrow();
  });

  test.each([
    ["tool count", md.replace("Seven tools", "Six tools")],
    ["rule count", md.replace("27 rules", "28 rules")],
    ["active count", md.replace("14 of them", "15 of them")],
  ])("rejects a wrong %s", (_, changed) => {
    expect(() => checkFigures(changed)).toThrow();
  });

  test("rejects a broken repository link", () => {
    expect(() => checkLinks(md.replace("(docs/SETUP.md)", "(docs/missing.md)"))).toThrow("docs/missing.md");
  });
});

const caseStudy = readFileSync("docs/reference/case-study-de.md", "utf8");
const post = readFileSync("docs/reference/linkedin-post-de.md", "utf8").replace(/\r?\n$/, "");

function checkReferenceLinks(md: string, allowed: string[]) {
  // Only standalone placeholders are allowed, including in the source list.
  expect(md.match(/\[[^\]\n]*\]/g)?.sort()).toEqual([...allowed].sort());
  expect(md, "unexpected link").not.toMatch(/\]\s*[(\[:]|<[^>]+>|\/\/|\b(?:www\.|mailto:)/i);
}

function checkAuthor(md: string) {
  expect(md).not.toMatch(/\bEntwickler\b/i);
  expect(md).toContain("AI-Enablement-Architekt");
}

describe("German case study", () => {
  const [body = "", sources = ""] = caseStudy.split(/^---\r?$/m);
  const parts = body.split(/^ {0,3}##[ \t]+/m).slice(1);
  const links = ["[VIDEO-LINK]", "[DEVPOST-LINK]", "[MARKETPLACE-LINK]"];

  test("has five ordered sections and 600 to 900 words before the sources", () => {
    expect(caseStudy.match(/^---\r?$/gm)).toHaveLength(1);
    expect(body).toMatch(/^# /);
    expect(caseStudy.match(/^ {0,3}##(?:[ \t]|$)/gm)).toHaveLength(5);
    expect(parts.map((part) => part.split("\n")[0]!.trim())).toEqual([
      "Ausgangslage", "L\u00f6sung", "Wie es gebaut wurde", "Was es nicht ist",
      "Was das f\u00fcr ein SAP-Entwicklungsteam hei\u00dft",
    ]);
    const words = body.trim().split(/\s+/).length;
    expect(words).toBeGreaterThanOrEqual(600);
    expect(words).toBeLessThanOrEqual(900);
  });

  test("covers the gap, the three-sentence Jira solution, the build, limits and both modules", () => {
    const required = [
      ["KI kann ABAP in Serie", "Abnahme bleibt manuell", "abap-mcp", "Lint-Befunden", "Struktur", "Verhalten"],
      ["Jira", "abapGit", "Pr\u00fcflauf ohne FAIL", "Freigaben durch identifizierte Personen", "protokolliert"],
      ["KI-Coding-Agenten mit Pr\u00fcfschritten", "ein anderer pr\u00fcfte", "Entscheidungsprotokoll",
        "Python-Referenz", "TypeScript", "aufgezeichneten Aufrufe", "Ergebnisse zu vergleichen"],
      ["kein Korrektheitsbeweis", "Hashwerte", "Konto-IDs", "tats\u00e4chlichen Stand", "nicht feststellen"],
      ["M3 Governance & Qualit\u00e4t", "M4 Team-Enablement", "Workshop", "Rovo-Agent erkl\u00e4rt",
        "entscheidet nie, erteilt keine Freigabe und \u00e4ndert kein Urteil"],
    ];
    required.forEach((terms, i) => {
      for (const term of terms) expect(parts[i]).toContain(term);
    });
    expect(parts[1]!.match(/[.!?]/g)).toHaveLength(3);
  });

  test("pairs the figures in the body with their repository sources", () => {
    const evidence = {
      "docs/submission/devpost.md": ["August 2026"],
      "docs/build-record/progress.md": ["21. November 2026"],
      "golden/MANIFEST.json": ["3e41469", "730 Tests", callTotal.toLocaleString("de-DE"), `${kinds} Aufrufarten`],
      "src/engine/rules/data/drift_rules.json": ["27 Regeln", "14 aktiv"],
      "golden/calls/run_audit.jsonl": ["11 Objekte", "6 FAIL, 3 REVIEW und 2 PASS", "0 FAIL, 3 REVIEW und 8 PASS"],
    };
    // M3 and M4 identify modules, not measurements.
    const figuresInText = body.replace(/\bM[34]\b/g, "").match(/\d+(?:\.\d+)*/g) ?? [];
    const cited = sources.match(/\d+(?:\.\d+)*/g) ?? [];
    for (const number of figuresInText) expect(cited).toContain(number);
    for (const [file, figures] of Object.entries(evidence)) {
      expect(statSync(file).isFile()).toBe(true);
      const citation = sources.split("\n").find((line) => line.startsWith("- ") && line.includes(file));
      for (const figure of figures) {
        expect(body).toContain(figure);
        expect(citation, file).toContain(figure);
      }
    }
  });

  test("identifies the author and allows only the three publication placeholders", () => {
    checkAuthor(caseStudy);
    checkReferenceLinks(caseStudy, links);
  });

  test("rejects a fourth link even after the source list", () => {
    expect(() => checkReferenceLinks(caseStudy + "\n[Demo](./demo)", links)).toThrow();
    expect(() => checkReferenceLinks(caseStudy + "\nhttps://example.invalid", links)).toThrow("unexpected link");
  });

  test("rejects the author called Entwickler", () => {
    const wrongRole = caseStudy.replace("Als AI-Enablement-Architekt", "Als Entwickler und AI-Enablement-Architekt");
    expect(() => checkAuthor(wrongRole)).toThrow("Entwickler");
  });
});

describe("German post", () => {
  test("opens with the demo finding and asks about independent acceptance in one sentence", () => {
    const [opening, gap] = post.split(/\r?\n\r?\n/);
    expect(opening).toMatch(/^In der Demo .*ZCL_PM_ORDER_MGR .*AND werks = @iv_werks.*anderer Werke/);
    expect(gap).toMatch(/^Wer .*unabh\u00e4ngig frei, wenn KI ABAP in Serie [^.!?]*Abnahme manuell bleibt\?$/);
  });

  test("fits 1300 characters and ends on the only video placeholder", () => {
    expect([...post].length).toBeLessThanOrEqual(1300);
    expect(post.split(/\r?\n/).at(-1)).toBe("[VIDEO-LINK]");
    checkReferenceLinks(post, ["[VIDEO-LINK]"]);
  });
});

describe("German wording", () => {
  test.each([["case study", caseStudy], ["post", post]] as const)("%s states the audit limits and independence", (_, md) => {
    expect(md).toContain("regelbasiert, deterministisch, l\u00e4uft ohne LLM \u2014 gebaut mit KI");
    expect(md).toContain("eine deterministische, heuristische Pr\u00fcfung mit Eskalation an einen Menschen (REVIEW)");
    expect(md).toContain("SAP und ABAP sind Marken der SAP SE; das Projekt ist unabh\u00e4ngig.");
    for (const pattern of forbidden) expect(md).not.toMatch(pattern);
    const rest = md === caseStudy ? md.replace("kein Korrektheitsbeweis", "") : md;
    expect(rest).not.toMatch(/beweis|garantie|KI[-\s\u2010-\u2014]+gest\u00fctzt|AI[-\s]+Wrapper/i);
  });
});

describe("submission checklist", () => {
  const md = readFileSync("docs/submission/checklist.md", "utf8");
  const rows = md.split(/\r?\n/).filter((line) => line.startsWith("|")).slice(2);
  const items = new Map(rows.map((line) => {
    const [, label, value] = line.split("|").map((cell) => cell.trim());
    return [label, value];
  }));

  test("has one nonempty value per check and keeps external details OPEN", () => {
    expect(rows).toHaveLength(16);
    expect(items.size).toBe(rows.length);
    for (const row of rows) expect(row).toMatch(/^\| [^|]+ \| [^|\s][^|]* \|$/);
    for (const label of [
      "Installation link from the developer console (Distribution \u2192 Sharing) opened in a private window and working",
      "Public YouTube link and video length under five minutes",
      "Public location of the sample pairs",
      "Devpost's written answer about third-party names filed in `docs/build-record/progress.md`",
      "Marketplace review-ticket link, if submitted",
      'Rehearsal date on or after the last deployment with all rows "ok"',
      "Production version judges receive",
    ]) expect(items.get(label), label).toBe("OPEN");
    expect(items.get("Final app name in the developer console")).toBe("Drift Gate for ABAP");
  });

  test("fills the ID, category, prize write-ups, copy sources, sample links and MCP reminder", () => {
    const manifest = parse(readFileSync("manifest.yml", "utf8"));
    expect(items.get("App ID")).toBe("`" + manifest.app.id.split("/").at(-1) + "`");
    const category = "Apps for Specialized Industries";
    expect(items.get("Category")).toBe(category);
    expect(devpost()).toContain(category);
    for (const [prize, topic] of [
      ["Best Agents", /Rovo agent explains.*never decides, approves or changes a verdict/],
      ["Best app with Atlassian MCP", /Read-only tools.*file pair/],
    ] as const) {
      expect(devpost()).toContain(prize);
      expect(items.get("Bonus prize selected with write-up for " + prize)).toMatch(topic);
    }
    expect(items.get("Project description")).toBe("Devpost text pasted from `docs/submission/devpost.md`");
    expect(items.get("Installation guide")).toBe("Setup instructions pasted from `docs/SETUP.md`");
    expect(items.get("Sample pairs reachable by link")).toBe(
      "[Before](../samples/second-wave-old.zip) and [after](../samples/second-wave-new.zip); real code: " +
      "[before](../samples/real-code-old.zip) and [after](../samples/real-code-new.zip)",
    );
    const reminder = items.get("Reminder for judges")!;
    expect(reminder).toContain("turn on the MCP tools in Atlassian Administration");
    expect(devpost()).toContain(reminder);
  });
});
