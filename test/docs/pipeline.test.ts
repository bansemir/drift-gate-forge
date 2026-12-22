import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, expect, test } from "vitest";
import { parse } from "yaml";
import { defaultWaveConfig, runAudit } from "../../src/engine/index";

const dir = "docs/pipeline";
const script = resolve(dir, "drift-gate-attach.mjs");
const temp = mkdtempSync(join(tmpdir(), "pipeline-"));
const repo = join(temp, "Test package");
const mock = join(temp, "jira.mjs");
const log = join(temp, "requests.jsonl");
const token = "s&c/$'!#?%+;=secret";
const credentials = {
  JIRA_BASE_URL: "https://team.example.invalid/jira/",
  JIRA_EMAIL: "tester@example.invalid",
  JIRA_API_TOKEN: token,
};
const variables = Object.keys(credentials);
const options = ["--before", "--after", "--issue", "--repo", "--name", "--dry-run", "--help"];
const args = ["--before", "old", "--after", "main", "--issue", "TEAM-123"];
const source = "src/zcl_orders.clas.abap";
const start = [
  "CLASS zcl_orders DEFINITION PUBLIC.",
  "  PUBLIC SECTION.",
  "    METHODS run.",
  "ENDCLASS.",
  "CLASS zcl_orders IMPLEMENTATION.",
  "  METHOD run.",
  "    AUTHORITY-CHECK OBJECT 'Z_ORDERS' ID 'ACTVT' FIELD '02'.",
  "    IF sy-subrc <> 0.",
  "      RETURN.",
  "    ENDIF.",
  "    UPDATE zorders SET status = 'C' WHERE id = '1'.",
  "  ENDMETHOD.",
  "ENDCLASS.",
  "",
].join("\n");
const end = start.replace(/    AUTHORITY-CHECK[^]*?    ENDIF\.\n/, "");
const xml = '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA>' +
  "<STARTING_FOLDER>/src/</STARTING_FOLDER><FOLDER_LOGIC>PREFIX</FOLDER_LOGIC></DATA></asx:values></asx:abap>\n";
const note = "keep $Format:%H$\n";
const attributes = "note.txt export-subst\nsrc/* export-ignore\n";
let before: string;
let after: string;
const first = () => "Test package-" + before.slice(0, 7) + "-before.zip";
const second = () => "Test package-" + after.slice(0, 7) + "-after.zip";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
let beforeZip: Buffer;
let afterZip: Buffer;

beforeAll(() => {
  const git = process.env.PATH!.split(delimiter).map(p => join(p, "git")).find(p => existsSync(p))!;
  mkdirSync(repo);
  mkdirSync(join(repo, "src"));
  const invoke = (...cmd: string[]) => execFileSync(git, cmd, {
    cwd: repo, encoding: "utf8", env: {
      PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "",
      GIT_AUTHOR_DATE: "2026-12-21T12:00:00Z", GIT_COMMITTER_DATE: "2026-12-21T12:00:00Z",
    },
  }).trim();
  invoke("init", "--quiet", "--initial-branch=main");
  writeFileSync(join(repo, ".abapgit.xml"), xml);
  writeFileSync(join(repo, ".gitattributes"), attributes);
  writeFileSync(join(repo, "note.txt"), note);
  function commit(text: string, label: string) {
    writeFileSync(join(repo, source), text);
    invoke("add", ".");
    invoke("-c", "user.name=Tester", "-c", "user.email=test@example.invalid", "commit", "-qm", label);
    return invoke("rev-parse", "HEAD");
  }
  before = commit(start, "before");
  invoke("tag", "old");
  after = commit(end, "after");
  writeFileSync(join(repo, source), "uncommitted");

  // Preload a stand-in before the real CLI starts. No HTTP transport is used.
  writeFileSync(mock, `
    import { appendFileSync, writeFileSync } from "node:fs";
    import child from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const { LOG, JIRA_API_TOKEN: token, SIM } = process.env;
    const sim = JSON.parse(SIM);
    const spawn = child.spawnSync;
    let archives = 0;
    child.spawnSync = (file, args, options) => {
      if (token && JSON.stringify([file, args, options.env]).includes(token)) process.exit(91);
      if (sim.bytes && args[0] === "archive" && ++archives === 2) {
        return { status: 0, stdout: Buffer.alloc(sim.bytes) };
      }
      return spawn(file, args, options);
    };
    syncBuiltinESMExports();
    let count = 0;
    const timers = new WeakMap();
    const simulateTimeout = sim.error === "timeout" || sim.error === "body-timeout";
    if (simulateTimeout) {
      AbortSignal.timeout = ms => {
        const timer = new AbortController();
        timers.set(timer.signal, { ms, timer });
        return timer.signal;
      };
    }
    globalThis.fetch = async (url, init) => {
      const deadline = timers.get(init.signal);
      if (simulateTimeout && deadline?.ms !== 300_000) process.exit(92);
      timers.delete(init.signal); // Each request needs its own five minutes.
      const file = init.body?.get("file");
      const attachment = file && { filename: file.name, size: file.size };
      const entry = {
        url, method: init.method, redirect: init.redirect, headers: init.headers,
        fields: init.body && [...init.body.keys()], attachment, type: file?.type,
      };
      appendFileSync(LOG, JSON.stringify(entry) + "\\n");
      if (file) writeFileSync(LOG + count, new Uint8Array(await file.arrayBuffer()));
      if (count++ === (sim.failAt ?? 0)) {
        if (deadline) {
          const expire = async () => {
            deadline.timer.abort(new DOMException("Deadline expired", "TimeoutError"));
            init.signal.throwIfAborted();
          };
          return sim.error === "timeout" ? expire() : {
            status: 200, json: expire, body: new ReadableStream({ pull: expire }, { highWaterMark: 0 }),
          };
        }
        if (sim.error === "offline") throw new Error(token);
        if (sim.error === "invalid") return new Response(token);
        if (sim.error) return new Response(token, {status: sim.error, headers: {Location: "https://other.invalid"}});
      }
      if (url.includes("/attachment/content/")) {
        const id = new URL(url).pathname.split("/").pop();
        const bytes = Buffer.from(sim.content[id], "base64");
        const size = sim.existing.find(a => a.id === id).size;
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, -1));
            controller.enqueue(bytes.subarray(-1));
            if (bytes.length <= size) controller.close();
          },
          // An oversized response must be abandoned at the first excess byte.
          pull() { throw new Error("Read past excess byte"); },
        }, { highWaterMark: 0 }));
      }
      return Response.json(file ? [attachment] : { fields: { attachment: sim.existing ?? [] } });
    };
  `);
  success(cli());
  beforeZip = readFileSync(log + "1");
  afterZip = readFileSync(log + "2");
}, 15000);

afterAll(() => {
  try {
    rmSync(temp, { recursive: true, force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
  }
});

interface Simulation {
  bytes?: number;
  error?: number | "offline" | "invalid" | "timeout" | "body-timeout";
  failAt?: number;
  existing?: { filename: string; size: number; id?: string; content?: string }[];
  content?: Record<string, string>;
}

function cli(argv = args, sim: Simulation = {}, overrides: NodeJS.ProcessEnv = {}) {
  writeFileSync(log, "");
  const result = spawnSync(process.execPath, ["--import", mock, script, ...argv], {
    cwd: repo, encoding: "utf8",
    env: { PATH: process.env.PATH, TMPDIR: temp, ...credentials, LOG: log, SIM: JSON.stringify(sim), ...overrides },
  });
  expect(result.error).toBeUndefined();
  expect(result.stdout + result.stderr).not.toContain(token);
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
  return { ...result, calls };
}

function success(result: ReturnType<typeof cli>) {
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe("");
  return result.stdout.trimEnd();
}

function failure(result: ReturnType<typeof cli>, message: string, requests = 0) {
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe(message + "\n");
  expect(result.calls).toHaveLength(requests);
}

test("A1 A9 standalone usage and documented options", () => {
  const head = readFileSync(script, "utf8").split("*/")[0]!;
  for (const phrase of ["Attach two git commits", "Node 20", "git", "use, copy and adapt"]) {
    expect(head).toContain(phrase);
  }
  const help = cli(["--help"], {}, { PATH: "" });
  expect(help.calls).toEqual([]);
  expect(success(help)).toMatch(/^Usage: node drift-gate-attach\.mjs/);
  for (const word of [...options, ...variables]) expect(help.stdout).toContain(word);
  failure(cli([]), "Supply --before. See --help.");
  failure(cli(["--before"]), "Supply a value for --before.");
  failure(cli([...args, "--token", token]), "Invalid arguments. Check --help.");
});

test("A1 A2 dry run accepts short IDs, custom repo and a long name without credentials", () => {
  const result = cli(["--repo", repo, "--before", before.slice(0, 9), "--after", after.slice(0, 8),
    "--issue", "TEAM-123", "--name", "a".repeat(300), "--dry-run"], {}, {
    JIRA_BASE_URL: undefined, JIRA_EMAIL: undefined, JIRA_API_TOKEN: undefined,
  });
  expect(result.calls).toEqual([]);
  const lines = success(result).split("\n");
  expect(lines).toHaveLength(2);
  for (const [i, expected] of [first(), second()].entries()) {
    const filename = lines[i]!.match(/^Would attach (.+) \([1-9]\d* bytes, SHA-256 [a-f0-9]{64}\) to TEAM-123\.$/)?.[1];
    expect(filename).toHaveLength(255);
    expect(filename).toBe(expected.slice("Test package".length).padStart(255, "a"));
  }
});

test("A2 A3 A4 A6 full IDs produce whole committed trees and the engine reports the removed check", () => {
  const result = cli(["--before", before, "--after", after, "--issue", "TEAM-123"]);
  expect(success(result)).toBe([
    "Attached " + first() + " (SHA-256 " + sha256(beforeZip) + ")",
    "Attached " + second() + " (SHA-256 " + sha256(afterZip) + ")",
    'Open the "Drift Gate" panel on TEAM-123, choose the two attachments and start the run.',
  ].join("\n"));
  const endpoint = credentials.JIRA_BASE_URL + "rest/api/3/issue/TEAM-123";
  const headers = {
    Authorization: "Basic " + Buffer.from(credentials.JIRA_EMAIL + ":" + token).toString("base64"),
    Accept: "application/json",
  };
  const zips = [readFileSync(log + "1"), readFileSync(log + "2")] as const;
  expect(zips).toEqual([beforeZip, afterZip]);
  expect(result.calls).toEqual([
    { url: endpoint + "?fields=attachment", method: "GET", headers, redirect: "manual" },
    ...zips.map((zip, i) => ({
      url: endpoint + "/attachments", method: "POST", redirect: "manual",
      headers: { ...headers, "X-Atlassian-Token": "no-check" },
      fields: ["file"], type: "application/zip", attachment: { filename: i ? second() : first(), size: zip.length },
    })),
  ]);
  zips.forEach((zip, i) => {
    const files = Object.fromEntries(Object.entries(unzipSync(zip)).map(([key, data]) => [key, Buffer.from(data).toString()]));
    expect(files).toEqual({ ".abapgit.xml": xml, ".gitattributes": attributes, "note.txt": note, "src/": "", [source]: i ? end : start });
  });
  const resultAudit = runAudit(...zips, defaultWaveConfig());
  expect(resultAudit.objects).toMatchObject([{
    obj_type: "CLAS", obj_name: "ZCL_ORDERS", change: "changed", verdict: "fail", findings: [{ rule_id: "DR-AUTH-001" }],
  }]);
});

test("S24 dry run prints both uploaded ZIP hashes without requests", () => {
  const dry = cli([...args, "--dry-run"]);
  expect(dry.calls).toEqual([]);
  expect(success(dry)).toBe([beforeZip, afterZip].map((zip, i) =>
    "Would attach " + (i ? second() : first()) + " (" + zip.length + " bytes, SHA-256 " +
    sha256(zip) + ") to TEAM-123.").join("\n"));
});

function contentRequest(id: string, site = credentials.JIRA_BASE_URL) {
  return {
    url: site + "rest/api/3/attachment/content/" + id + "?redirect=false",
    method: "GET", redirect: "manual",
    headers: {
      Authorization: "Basic " + Buffer.from(credentials.JIRA_EMAIL + ":" + token).toString("base64"),
      Accept: "*/*",
    },
  };
}

test("A2 tag and branch skip only matching content", () => {
  const result = cli();
  success(result);
  const site = "https://team.example.invalid/";
  const repeat = cli(args, {
    existing: [
      { ...result.calls[1].attachment, id: "17", content: "https://other.invalid/file" },
      { filename: "unrelated.zip", size: 1 },
    ],
    content: { "17": beforeZip.toString("base64") },
  }, { JIRA_BASE_URL: site });
  expect(success(repeat)).toBe([
    "Already attached (same content, SHA-256 " + sha256(beforeZip) + "): " + first(),
    "Attached " + second() + " (SHA-256 " + sha256(afterZip) + ")",
    'Open the "Drift Gate" panel on TEAM-123, choose the two attachments and start the run.',
  ].join("\n"));
  expect(repeat.calls).toHaveLength(3);
  expect(repeat.calls[0].url).toBe("https://team.example.invalid/rest/api/3/issue/TEAM-123?fields=attachment");
  expect(repeat.calls[1]).toEqual(contentRequest("17", site));
  expect(repeat.calls[2].attachment).toEqual(result.calls[2].attachment);
  expect(repeat.calls[2].method).toBe("POST");
  expect(readFileSync(log + "2")).toEqual(afterZip);
});

const conflict = () => second() + " is on TEAM-123 with other content. Remove that attachment or use a fresh --name, then retry.";
const existingAfter = () => ({ filename: second(), size: afterZip.length, id: "18" });

test("S24 wrong size stops before any download or upload", () => {
  failure(cli(args, { existing: [{ ...existingAfter(), size: 1 }] }), conflict(), 1);
});

test.each(["different bytes", "one extra byte", "one byte short", "conflicting duplicate"])(
  "S24 second archive blocks both uploads for %s", scenario => {
    let other = Buffer.from(afterZip);
    if (scenario === "one extra byte") other = Buffer.concat([afterZip, Buffer.of(0)]);
    else if (scenario === "one byte short") other = other.subarray(0, -1);
    else other[0] = other[0]! ^ 1;
    const existing = [existingAfter()];
    if (scenario === "conflicting duplicate") existing.unshift({ ...existingAfter(), id: "17" });
    const result = cli(args, { existing, content: { "17": afterZip.toString("base64"), "18": other.toString("base64") } });
    failure(result, conflict(), 1 + existing.length);
    expect(result.calls.slice(1)).toEqual(existing.map(a => contentRequest(a.id)));
    expect(result.calls.every(call => call.method === "GET")).toBe(true);
  },
);

test("S24 all identical copies skip both files", () => {
  const result = cli(args, {
    existing: [{ filename: first(), size: beforeZip.length, id: "16" }, existingAfter(), { ...existingAfter(), id: "19" }],
    content: { "16": beforeZip.toString("base64"), "18": afterZip.toString("base64"), "19": afterZip.toString("base64") },
  });
  expect(success(result)).toBe([
    "Already attached (same content, SHA-256 " + sha256(beforeZip) + "): " + first(),
    "Already attached (same content, SHA-256 " + sha256(afterZip) + "): " + second(),
    'Open the "Drift Gate" panel on TEAM-123, choose the two attachments and start the run.',
  ].join("\n"));
  expect(result.calls.slice(1)).toEqual(["16", "18", "19"].map(id => contentRequest(id)));
});

test("S24 matching name without an id stops before reading content", () => {
  failure(cli(args, { existing: [{ filename: second(), size: afterZip.length }] }),
    "Unexpected Jira response. Check the site address and the work item's attachments.", 1);
});

const timeout = "The Jira request took longer than five minutes. Retry the step. It skips files that are already attached with the same content.";
test.each([
  [302, "Jira HTTP 302. Check JIRA_BASE_URL and Jira availability, then retry."],
  [401, "Jira HTTP 401. Check the account e-mail and API token."],
  ["timeout", timeout],
  ["body-timeout", timeout],
] as const)("S24 content request stops safely on %s", (error, message) => {
  const result = cli(args, { existing: [existingAfter()], failAt: 1, error });
  failure(result, message, 2);
  expect(result.calls[1]).toEqual(contentRequest("18"));
  expect(result.calls[0].url).toBe(credentials.JIRA_BASE_URL + "rest/api/3/issue/TEAM-123?fields=attachment");
});

test("A2 A5 inclusive size limit on the second ZIP before any request", () => {
  const result = cli([...args, "--dry-run"], { bytes: 20_971_520 });
  expect(success(result)).toContain(second() + " (20971520 bytes, SHA-256 " + sha256(Buffer.alloc(20_971_520)) + ")");
  expect(result.calls).toEqual([]);
  failure(cli(args, { bytes: 20_971_521 }),
    "Drift Gate would refuse a ZIP over 20 MiB (20,971,520 bytes). Use a smaller export.");
});

test.each(["--before", "--after", "--issue"])("A5 missing %s", option => {
  const copy = [...args];
  copy.splice(copy.indexOf(option), 2);
  failure(cli(copy), "Supply " + option + ". See --help.");
});

test.each(variables)("A5 missing %s", name => {
  failure(cli(args, {}, { [name]: undefined }), "Set " + name + " in the environment.");
});

test("A4 A5 refuses HTTP and embedded credentials", () => {
  for (const url of ["http://team.example.invalid", "https://user:pass@team.example.invalid"]) {
    failure(cli(args, {}, { JIRA_BASE_URL: url }), "Set JIRA_BASE_URL to an HTTPS site address without credentials, query or fragment.");
  }
});

test("A5 git missing or outside a repository", () => {
  failure(cli(args, {}, { PATH: temp }), "Install git and add it to PATH.");
  failure(cli([...args, "--repo", temp]), "This folder is not a git repository. Choose one with --repo.");
});

test("R1 A5 git refuses a checkout owned by another user before any request", () => {
  failure(cli(args, {}, {
    GIT_TEST_ASSUME_DIFFERENT_OWNER: "1", GIT_CONFIG_GLOBAL: "", GIT_CONFIG_NOSYSTEM: "1",
  }), "Git refused this checkout because it has a different owner. Mark the folder safe in git's configuration or run the step as the checkout's owner.");
});

test.each(["user", "system"])("R1 A2 git accepts a safe checkout and %s settings leave both archives unchanged", scope => {
  const baseline = cli();
  success(baseline);
  const original = [readFileSync(log + "1"), readFileSync(log + "2")];
  const globalAttributes = join(temp, "attributes");
  writeFileSync(globalAttributes, "* text eol=crlf\n*.abap export-ignore\n");
  const config = join(temp, ".gitconfig");
  writeFileSync(config, [
    "[safe]", '  directory = "' + repo + '"',
    "[core]", "  autocrlf = true", '  attributesFile = "' + globalAttributes + '"',
  ].join("\n"));
  const trusted = cli(args, {}, {
    GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
    ...(scope === "user" ? { HOME: temp, GIT_CONFIG_NOSYSTEM: "1" } : { GIT_CONFIG_SYSTEM: config, GIT_CONFIG_GLOBAL: "" }),
  });
  expect(success(trusted)).toBe(baseline.stdout.trimEnd());
  expect(trusted.calls).toEqual(baseline.calls);
  expect([readFileSync(log + "1"), readFileSync(log + "2")]).toEqual(original);
}, 15000);

test.each(["--before", "--after"])("A5 unresolved %s", option => {
  const copy = [...args];
  copy[args.indexOf(option) + 1] = "unknown";
  failure(cli(copy), "Cannot resolve " + option + ". Check the revision. A shallow checkout may lack this commit.");
});

test.each(["old", "HEAD~1"])("A5 same commit via old and %s", ref => {
  failure(cli(["--before", "old", "--after", ref, "--issue", "TEAM-123"]),
    "Choose two different commits. Identical archives would pass every object without a decision.");
});

test.each([
  [401, "Check the account e-mail and API token."],
  [403, "Use an account with permission to add attachments to this work item."],
  [404, "No such work item or site. Check --issue and JIRA_BASE_URL."],
  [413, "The file exceeds the site limit. Use a smaller export."],
  [500, "Check JIRA_BASE_URL and Jira availability, then retry."],
  [302, "Check JIRA_BASE_URL and Jira availability, then retry."],
] as const)("A3 A4 A5 Jira HTTP %i", (status, hint) => {
  const failAt = status === 413 ? 1 : 0;
  failure(cli(args, { error: status, failAt }), "Jira HTTP " + status + ". " + hint, failAt + 1);
});

test("A4 A5 failed connection or unreadable response hides sensitive details", () => {
  failure(cli(args, { error: "offline" }), "Cannot reach Jira. Check JIRA_BASE_URL and the connection, then retry.", 1);
  failure(cli(args, { error: "invalid" }), "Unexpected Jira response. Check the site address and the work item's attachments.", 1);
});

test("A5 partial upload names the first file", () => {
  failure(cli(args, { error: 413, failAt: 2 }),
    first() + " is on TEAM-123. Jira HTTP 413. The file exceeds the site limit. Use a smaller export.", 3);
});

test("R2 A5 each request has five minutes including the response body", () => {
  const message = timeout;
  failure(cli(args, { error: "timeout", failAt: 2 }), first() + " is on TEAM-123. " + message, 3);
  failure(cli(args, { error: "body-timeout" }), message, 1);
}, 15000);

const read = (file: string) => readFileSync(join(dir, file), "utf8");
const github = "github-actions.yml";
const bitbucket = "bitbucket-pipelines.yml";
const step = "drift-gate-attach.mjs";
const readme = read("README.md");
const heading = "### Let a pipeline attach the archives (optional)";
const section = readFileSync("docs/SETUP.md", "utf8")
  .split("\n## Try your own archives\n")[1]!.split("\n## Connect Confluence (optional)\n")[0]!;
const guide = section.split(heading)[1]!;

test("R1 R2 A7 README explains git configuration and the request timeout", () => {
  expect(readme).toContain("Git reads your user and system settings, including `safe.directory`, to find the checkout and resolve both commits.");
  expect(readme).toContain("The step ignores those settings when building the ZIPs.");
  expect(readme).toContain("Each Jira request can take up to five minutes.");
});

test("A7 A9 four published files, matching options, variables and instructions", () => {
  expect(readdirSync(dir).sort()).toEqual(["README.md", bitbucket, step, github].sort());
  const source = read(step);
  for (const match of source.matchAll(/\b(?:from\s+|import\s*\(?\s*|require\s*\(\s*)["']([^"']+)["']/g)) {
    expect(match[1]).toMatch(/^node:/);
  }
  expect([...source.matchAll(/(\w+): \{ type: "(?:string|boolean)" \}/g)].map(m => "--" + m[1]))
    .toEqual(options.filter(o => o !== "--dry-run"));
  expect(source).toContain('"dry-run": { type: "boolean" }');
  expect([...new Set(source.match(/JIRA_[A-Z_]+/g))].sort()).toEqual([...variables].sort());
  for (const text of [readme, guide]) {
    expect(text).toContain(step);
    for (const word of [...options, ...variables]) expect(text).toContain(word);
  }
  for (const phrase of [
    github, bitbucket, "samples to adapt", "not been run on GitHub or Bitbucket", "Node 20 or later", "git",
    "starts no run, makes no decision, writes no comment and changes no field",
    "it changes and deletes nothing", "only from the environment", "HTTP Basic authentication over HTTPS",
    "never prints it or passes it to git", "git archive --format=zip", "curl --proto '=https'", "X-Atlassian-Token: no-check",
    '--form "file=@$file"', "/rest/api/3/issue/$issue/attachments",
  ]) expect(readme).toContain(phrase);
});

test("S24 README pins the dry run, comparison and Bitbucket guidance", () => {
  const lines = readme.split("\n");
  expect(lines[8]).toContain("A dry run builds both ZIPs in memory and prints their names, sizes and SHA-256 values without a request.");
  expect(lines[18]).toBe("The step runs `git archive` against the local objects with archive exclusions and file conversions disabled. It refuses either ZIP over 20 MiB before contacting Jira. It lists attachments, reads an attachment that carries the name of one of its files, and adds files; it changes and deletes nothing. If the work item already has an attachment with a file's name, the step compares it with its own file by size and SHA-256: if they are the same it says so and skips the file, which makes a retry after a partial upload possible; if they differ it stops and uploads nothing. Remove the other attachment or use a fresh `--name`, then run the step again. The step prints the SHA-256 of each file it builds, so that you can compare it with the hashes in the acceptance record.");
  expect(lines[27]).toBe("- Adapt [bitbucket-pipelines.yml](bitbucket-pipelines.yml) at the repository root for Bitbucket Cloud. Set all three as secured repository variables. The pipeline uses the merge base with the destination branch and the source commit and reads the script from the destination branch. On Bitbucket a branch can change the pipeline file itself, so these variables are within reach of every branch that may open a pull request; where that is not acceptable, keep them in a deployment environment that only trusted branches may use and name it in the step, or run the step on the destination branch after the merge.");
});

test("A7 GitHub pull request uses base, head, branch key and repository secrets", () => {
  const workflow = parse(read(github));
  expect(workflow.on).toBe("pull_request");
  const [checkout, attach] = workflow.jobs.attach.steps;
  expect(checkout.uses).toMatch(/^actions\/checkout@/);
  expect(checkout.with["fetch-depth"]).toBe(0);
  expect(attach.env.BASE).toBe("${{ github.event.pull_request.base.sha }}");
  expect(attach.env.HEAD_SHA).toBe("${{ github.event.pull_request.head.sha }}");
  for (const key of variables) expect(attach.env[key]).toBe("${{ secrets." + key + " }}");
  expect(attach.run).toContain('issue=$(printf \'%s\\n\' "$GITHUB_HEAD_REF" | grep -Eo \'[A-Z][A-Z0-9_]*-[0-9]+\'');
  expect(attach.run).toContain('git show "$BASE:docs/pipeline/drift-gate-attach.mjs"');
  expect(attach.run).toContain('node "$RUNNER_TEMP/drift-gate-attach.mjs" --before "$BASE" --after "$HEAD_SHA" --issue "$issue"');
});

test("A7 Bitbucket pull request uses merge base, source commit, branch key and secured variables", () => {
  const pipeline = parse(read(bitbucket));
  expect(pipeline.clone.depth).toBe("full");
  const script = pipeline.pipelines["pull-requests"]["**"][0].step.script.join("\n");
  for (const key of variables) {
    expect(script).toContain("${" + key + ":?}");
    expect(read(bitbucket)).not.toMatch(new RegExp(key + "\\s*[=:]\\s*[^?]"));
  }
  expect(script).toContain('issue=$(printf \'%s\\n\' "$BITBUCKET_BRANCH" | grep -Eo \'[A-Z][A-Z0-9_]*-[0-9]+\'');
  expect(script).toContain('git fetch origin "refs/heads/$BITBUCKET_PR_DESTINATION_BRANCH"');
  expect(script).toContain('base=$(git merge-base FETCH_HEAD "$BITBUCKET_COMMIT")');
  expect(script).toContain("# A branch can change this file itself. See docs/pipeline/README.md for where to keep the variables.");
  expect(script.trimEnd().split("\n").slice(-5)).toEqual([
    'git fetch origin "refs/heads/$BITBUCKET_PR_DESTINATION_BRANCH"',
    'base=$(git merge-base FETCH_HEAD "$BITBUCKET_COMMIT")',
    'tmp=$(mktemp -d)',
    'git show "FETCH_HEAD:docs/pipeline/drift-gate-attach.mjs" > "$tmp/drift-gate-attach.mjs"',
    'node "$tmp/drift-gate-attach.mjs" --before "$base" --after "$BITBUCKET_COMMIT" --issue "$issue" --name "$BITBUCKET_REPO_SLUG"',
  ]);
  expect(read(bitbucket)).not.toMatch(/\bnode\s+.*docs\/pipeline\/drift-gate-attach\.mjs/);
});

test("A8 A9 pipeline guidance closes the archive section with the testing boundary", () => {
  expect(section.match(/^#+ .*$/gm)).toEqual([heading]);
  expect(section).toContain('They need no decision.\n\n' + heading);
  for (const phrase of [
    "git repository in abapGit's format", "your own pipeline", "build both ZIP archives from two commits",
    "attach them to the work item", "docs/pipeline/", "GitHub Actions and Bitbucket Cloud",
    "Node 20 or later and git", "both commits present in the checkout",
    "account that may add attachments to the work item", "that account's API token",
    "from your pipeline to your own Jira site", "app still makes no outbound request",
    "step does not start the run", 'step 3 above, open the "Drift Gate" panel, choose the two attachments and start the run',
  ]) expect(guide).toContain(phrase);
  expect(guide.trimEnd().endsWith(
    "As of 21 December 2026 the step has been tested against a stand-in for Jira's interface, not against a live site.",
  )).toBe(true);
});

const pointer = "   - If the package is in a git repository in abapGit's format, a step in your own pipeline can take over steps 1 and 2: it builds both archives from two commits and attaches them to the work item. See \"Let a pipeline attach the archives (optional)\" at the end of this section and [`docs/pipeline/`](pipeline/).";

function attachmentItem(text: string) {
  return text.match(/^2\. Attach both ZIP files to a work item\.\n([^\n]+)\n3\. /m)?.[1];
}

test("archive step 2 has only the exact pipeline pointer before step 3", () => {
  expect(attachmentItem(section)).toBe(pointer);
});

const withoutPointer = section.replace(pointer + "\n", "");
test.each([
  ["missing", withoutPointer],
  ["one word changed", section.replace(pointer, pointer.replace("both", "some"))],
  ["under step 1", withoutPointer.replace("\n2. ", "\n" + pointer + "\n2. ")],
  ["under step 3", withoutPointer.replace("\n4. ", "\n" + pointer + "\n4. ")],
  ["second sub-item", section.replace(pointer, pointer + "\n   - Another option.")],
])("rejects a misplaced or altered pipeline pointer (%s)", (_, text) => {
  expect(attachmentItem(text)).not.toBe(pointer);
});

function pointsPastSteps(text: string) {
  const title = attachmentItem(text)?.match(/See "([^"]+)"/)?.[1];
  const lines = text.split("\n");
  const index = lines.indexOf("### " + title);
  return index >= 0 && !lines.slice(index + 1).some(line => /^\d+\. /.test(line));
}

test("the quoted pipeline heading follows the numbered archive steps in the same section", () => {
  expect(pointsPastSteps(section)).toBe(true);
  expect(pointsPastSteps(section.replace(heading, "### Pipeline instructions"))).toBe(false);
  const start = section.indexOf(heading);
  expect(pointsPastSteps(section.slice(start) + section.slice(0, start))).toBe(false);
});

function linksToReadme(item: string, guideDir: string) {
  const folder = item.match(/\]\(([^)]+)\)/)?.[1];
  return !!folder && statSync(join(guideDir, folder, "README.md"), { throwIfNoEntry: false })?.isFile() === true;
}

test("the step 2 link leads to a folder beside the guide with a README.md file", () => {
  const item = attachmentItem(section)!;
  expect(linksToReadme(item, "docs")).toBe(true);
  mkdirSync(join(temp, "pipeline"));
  writeFileSync(join(temp, "pipeline", "README.md"), "");
  expect(linksToReadme(item, temp)).toBe(true);
  mkdirSync(join(temp, "empty"));
  expect(linksToReadme(item.replace("(pipeline/)", "(missing/)"), temp)).toBe(false);
  expect(linksToReadme(item.replace("(pipeline/)", "(empty/)"), temp)).toBe(false);
});
