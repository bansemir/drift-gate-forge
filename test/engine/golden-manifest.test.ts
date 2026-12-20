import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const NAMES = [
  "normalize_tokens", "lex", "find_blocks", "has_bigram", "split_containers", "conjuncts",
  "db_key", "unescape_name", "classify_filename", "parse_fugr_functions", "parse_zip",
  "guard_families", "sequence_matcher", "match_objects", "moved_index_build", "align_object",
  "fail_capable", "apply_policy", "object_verdict", "run_audit", "render_markdown",
  "detector__db_order_by", "detector__db_where_conjunct", "detector__sig_fugr",
  "detector__auth_count", "detector__lock_count", "detector__txn_commit_in_select",
  "detector__sup_new", "detector__hyg_encoding", "detector__hyg_family",
  "detector__str_renamed", "detector__side_deleted", "detector__met_changed",
  "detector__db_unpaired", "detector__side_new",
];

test("the golden corpus was recorded from the pinned reference", () => {
  const m = JSON.parse(readFileSync("golden/MANIFEST.json", "utf8"));
  expect(m.reference_commit.startsWith("3e41469")).toBe(true);
  expect(m.catalog_version).toBe("2026-12-09.1");
  expect(m.reference_tests_passed).toBe(730);
  for (const name of NAMES) {
    expect(m.calls[name], name).toBeGreaterThan(0);
    expect(existsSync(`golden/calls/${name}.jsonl`), name).toBe(true);
  }
});

test("hazard inputs are part of the corpus", () => {
  const tags = (name: string) =>
    readFileSync(`golden/calls/${name}.jsonl`, "utf8").trim().split("\n")
      .map((l) => JSON.parse(l).tag as string);
  expect(tags("lex").filter((t) => t.startsWith("extra:text")).length).toBeGreaterThanOrEqual(14);
  expect(tags("parse_zip").filter((t) => t.startsWith("extra:archive")).length).toBeGreaterThanOrEqual(59);
  const waves = tags("run_audit").filter((t) => t.startsWith("extra:wave"));
  expect(waves).toHaveLength(21);
  expect(waves).toContain("extra:wave:real_code");
  expect(waves.indexOf("extra:wave:real_code")).toBe(waves.indexOf("extra:wave:demo_fixed") + 1);
  expect(tags("align_object").filter((t) => t.startsWith("extra:align")).length).toBeGreaterThanOrEqual(31);
  for (const name of ["detector__db_order_by", "detector__db_where_conjunct"]) {
    expect(tags(name).filter((t) => t.startsWith("extra:db")).length, name).toBeGreaterThanOrEqual(18);
  }
});

test("the published real-code wave contributes 774 calls across the corpus", () => {
  let count = 0;
  for (const file of readdirSync("golden/calls")) {
    const calls = readFileSync(`golden/calls/${file}`, "utf8");
    count += calls.match(/"tag":"extra:wave:real_code"/g)?.length ?? 0;
  }
  expect(count).toBe(774);
});

test("Unicode hazard characters survive, and the corpus files are pure ASCII", () => {
  const sources = readFileSync("golden/calls/lex.jsonl", "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as { tag: string; args: unknown[] })
    .filter((r) => r.tag.startsWith("extra:text"))
    .map((r) => r.args[0] as string);
  for (const code of [0x00a0, 0x2028, 0x01c5]) {
    const ch = String.fromCharCode(code);
    expect(sources.some((s) => s.includes(ch)), `U+${code.toString(16)}`).toBe(true);
  }
  const files = [...readdirSync("golden/calls").map((n) => `golden/calls/${n}`), "golden/MANIFEST.json"];
  for (const f of files) {
    expect(/^[\x00-\x7f]*$/.test(readFileSync(f, "latin1")), f).toBe(true);
  }
});
