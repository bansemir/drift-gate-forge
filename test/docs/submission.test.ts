import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { describe, expect, test } from "vitest";
import { checkObjectTool } from "../../src/app/usecases/objectCheck";
import { runAudit, type WaveAudit, type WaveConfig } from "../../src/engine/index";
import { loadCalls } from "../engine/helpers/golden";

const guide = () => readFileSync("docs/SETUP.md", "utf8");
const samples = "docs/samples";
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

describe("setup guide", () => {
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
    const intro = guide().match(/^## Try your own archives\n\n([^\n]+)\n\n1\. /m)?.[1];
    expect(intro).toBe(
      "If you have no export at hand, use `second-wave-old.zip` as the before archive and " +
      "`second-wave-new.zip` as the after archive from `docs/samples/` in this repository. " +
      "The pair contains two abapGit exports of the same three synthetic ABAP objects. " +
      "Expect a wave verdict of FAIL, with FAIL for `ZCL_SEC_CHECK` and `ZSEC_REPORT` and PASS for `ZCL_SEC_SAME`.",
    );
  });

  test("moves the Context tab to the end of the tour and preserves the original guide text", () => {
    const md = guide();
    const tour = md.match(/^## Two-minute tour \(demo run\)\n([\s\S]*?)(?=^## )/m)?.[1] ?? "";
    const context = tour.match(/^### The Context tab\n[\s\S]+$/m)?.[0] ?? "";
    expect(context).not.toBe("");
    expect(context.match(/^### /gm)).toHaveLength(1);

    const original = md.replace(context, "")
      .replace(/^(## Try your own archives\n\n)[^\n]+\n\n/m, "$1")
      .replace(/^## Connect Confluence \(optional\)$/m,
        (heading) => context.replace("### The Context tab", "## The Context tab") + heading);
    // Digest of docs/SETUP.md at 21651d8, after reversing the two changes allowed in S1.
    expect(createHash("sha256").update(original).digest("hex"))
      .toBe("4b8b32e5ca2617d27e07f1f6546372a5464329b00c5da7f3c392d022600434f1");
  });
});

const sections = [
  "Inspiration", "What it does", "How it works", "What already exists, and what this adds",
  "Honest limits", "Built before the event", "How we built it", "What's next", "Category and bonus prizes",
];
const devpost = () => readFileSync("docs/submission/devpost.md", "utf8");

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
  const table = script.slice(script.search(/^\|/m)).split(/\r?\n\r?\n/)[0]!;
  const [header, divider, ...lines] = table.split(/\r?\n/);
  const rows = lines.map((line) => line.split("|").map((cell) => cell.trim()));
  const shots = script.slice(script.indexOf(table) + table.length).split(/^## /m).slice(1);

  test("fits the twelve scene budgets and tells the story in captions within three minutes", () => {
    expect(header).toBe("| # | Seconds | On screen | Caption |");
    expect(divider).toMatch(/^\|(?: *-{3,} *\|){4}$/);
    const limits = [20, 15, 20, 20, 15, 15, 15, 20, 15, 15, 15, 10];
    const subjects = [
      "title cards", "demo step 1", "Wave verdict", "DR-AUTH-001", "DR-SUP-001", "Context and History",
      "self-approval", "CLEARED", "Acceptance record", "Rovo", "check-object", "[INSTALL-LINK]",
    ];
    expect(rows).toHaveLength(limits.length);
    let total = 0;
    rows.forEach((row, i) => {
      const [, number, seconds, screen, caption] = row;
      expect(row).toHaveLength(6);
      expect(number).toBe(String(i + 1));
      expect(seconds).toMatch(/^[1-9]\d*$/);
      expect(Number(seconds), screen).toBeLessThanOrEqual(limits[i]!);
      total += Number(seconds);
      expect(screen).toContain(subjects[i]!);
      expect(caption, screen).toMatch(/^(?:[^.!?]+[.!?]){1,2}$/);
    });
    expect(total).toBeGreaterThan(120);
    expect(total).toBeLessThanOrEqual(180);
  });

  test("states the problem and the audience in captions starting before second 30", () => {
    let elapsed = 0;
    const early: string[] = [];
    for (const row of rows) {
      if (elapsed < 30) early.push(row[4]!);
      elapsed += Number(row[2]);
    }
    const opening = early.join(" ");
    expect(opening).toMatch(/\bAI\b.*\bABAP\b.*\bbatches\b/);
    expect(opening).toMatch(/nobody independent signs off/i);
    expect(opening).toContain("QA and transport owners and development leads");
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
    expect(shots[10]).toContain("plain terminal with no client name");
  });

  test("shows two short sources and the single-object verdict returned over MCP", () => {
    expect(rows[10]![3]).toMatch(/Plain terminal.*MCP check-object.*two short sources.*verdict.*fail/);
    const shot = shots[10]!;
    const input = JSON.parse(shot.split("```json")[1]!.split("```")[0]!);
    for (const source of [input.oldSource, input.newSource]) {
      expect(source).toMatch(/^REPORT zdemo\.\n/);
      expect(source.length).toBeLessThan(120);
    }
    const answer = checkObjectTool(input);
    expect(answer).toMatchObject({ ok: true, verdict: "fail", findings: [{ rule_id: "DR-AUTH-001" }] });
    expect(shot).toContain('"verdict": "fail"');
    expect(shot).toContain('"rule_id": "DR-AUTH-001"');
  });

  test("gives a numbered shot list with site preparation and the guide's demo sequence", () => {
    const required = [
      ["Drift Gate: acceptance cleared", "Done", "Confluence space for the acceptance record",
        "Independent approval", "Allow demo runs", "seven MCP tools", "fresh work item"],
      ["View app actions", "Drift Gate", "NO RUN", "Run the demo (step 1: the AI change)", "The audit is running."],
      ["BLOCKED", "11 object(s): 6 FAIL \u00b7 3 REVIEW \u00b7 2 PASS", "ZCL_PM_ORDER_MGR", "DR-DB-002"],
      ["ZCL_PM_AUTH", "DR-AUTH-001", "AUTHORITY-CHECK removed", "Before", "no \u201cAfter\u201d excerpt"],
      ["ZCL_PM_COST_CALC", "DR-SUP-001", "Before", "After", "#EC CI_NOORDER"],
      ["another Jira work item", "Confluence page", "minute", "ZCL_PM_UTIL", "Details", "Context", "History"],
      ["one person", "ZCL_PM_UTIL", "REVIEW", "Approve", "APPROVED", "self-approval", "BLOCKED"],
      ["Transition failed", "ZCL_PM_LOCK_MGR", "ZCL_PM_AUTHCHECK", "Run the demo (step 2: corrected code)",
        "11 object(s): 0 FAIL \u00b7 3 REVIEW \u00b7 8 PASS", "carried over from run", "CLEARED",
        "Cleared: every object passed or was approved.", "Done"],
      ["Attach the acceptance record", "Record page in Confluence:", "Decisions", "Input hashes"],
      ["cleared work item", "Rovo", "Drift Gate", "Explain rule DR-AUTH-001", "free of source code"],
      ["MCP", "check-object"],
      ["deterministic heuristic audit with REVIEW escalation", "[INSTALL-LINK]"],
    ];
    expect(shots).toHaveLength(required.length);
    required.forEach((terms, i) => {
      expect(shots[i]!.startsWith(`${i + 1}. `)).toBe(true);
      for (const term of terms) expect(shots[i], `scene ${i + 1}`).toContain(term);
    });
    expect(rows[6]![4]).toMatch(/real archives.*another person must approve by default/);
    const trial = guide().split("### Try it")[1]!.split("## Try your own archives")[0]!;
    const refusals = trial.match(/Drift Gate: [^"]+/g);
    expect(refusals).toHaveLength(2);
    for (const message of refusals!) expect(shots[7]).toContain(message);
    for (const pattern of forbidden) expect(script).not.toMatch(pattern);
  });
});
