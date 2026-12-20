import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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
