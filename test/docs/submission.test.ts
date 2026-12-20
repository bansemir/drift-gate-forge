import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { describe, expect, test } from "vitest";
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
