/**
 * Attach two git commits as ZIP files to a Jira work item for Drift Gate.
 * Sample for you to use, copy and adapt. Needs Node 20 or later, git, both
 * commits locally and (except for a dry run) Jira credentials in the environment.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const usage = `Usage: node drift-gate-attach.mjs --before COMMIT --after COMMIT --issue KEY
       [--repo FOLDER] [--name NAME] [--dry-run]
       node drift-gate-attach.mjs --help
Defaults: current folder for --repo, repository folder name for --name.
Set JIRA_BASE_URL (HTTPS), JIRA_EMAIL and JIRA_API_TOKEN for uploads.
--dry-run builds both ZIPs without contacting Jira.`;

const limit = 20 * 1024 * 1024;
const tooLarge = "Drift Gate would refuse a ZIP over 20 MiB (20,971,520 bytes). Use a smaller export.";
class StepError extends Error {}

function options(args) {
  let values;
  try {
    values = parseArgs({
      args,
      options: {
        before: { type: "string" }, after: { type: "string" }, issue: { type: "string" },
        repo: { type: "string" }, name: { type: "string" },
        "dry-run": { type: "boolean" }, help: { type: "boolean" },
      },
    }).values;
  } catch (error) {
    // Never echo arbitrary arguments, including an accidental command-line secret.
    const option = error.message.match(/--(before|after|issue|repo|name)\b/)?.[0];
    throw new StepError(option ? "Supply a value for " + option + "." : "Invalid arguments. Check --help.");
  }
  if (!values.help) {
    for (const key of ["before", "after", "issue"]) {
      if (!values[key]?.trim()) throw new StepError("Supply --" + key + ". See --help.");
    }
    if (!/^[A-Z][A-Z0-9_]*-\d+$/i.test(values.issue)) {
      throw new StepError("Supply a work item key such as TEAM-123 for --issue.");
    }
  }
  return values;
}

function archives({ repo = ".", before, after, name }, env) {
  const root = resolve(repo);
  const executable = process.platform === "win32" ? "git.exe" : "git";
  const binary = (env.PATH ?? "").split(delimiter).filter(Boolean)
    .map(dir => resolve(dir, executable)).find(path => existsSync(path));
  if (!binary) throw new StepError("Install git and add it to PATH.");
  const gitEnv = {
    PATH: env.PATH, GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
  };
  // Let git apply the caller's ownership checks, including safe.directory.
  // Keep credentials and unrelated environment variables out of child processes.
  const lookupEnv = { ...gitEnv, LC_ALL: "C" };
  for (const key of Object.keys(env)) {
    if (["HOME", "XDG_CONFIG_HOME", "SUDO_UID", "GIT_TEST_ASSUME_DIFFERENT_OWNER"].includes(key) ||
        /^GIT_CONFIG_(GLOBAL|SYSTEM|NOSYSTEM|COUNT|PARAMETERS|KEY_\d+|VALUE_\d+)$/.test(key)) {
      lookupEnv[key] = env[key];
    }
  }
  const archiveEnv = { ...gitEnv, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "", GIT_ATTR_NOSYSTEM: "1" };
  function git(args, failure, cwd = root, childEnv = lookupEnv) {
    const result = spawnSync(binary, args, { cwd, env: childEnv, maxBuffer: limit });
    if (result.error?.code === "ENOBUFS" || result.stdout?.length > limit) throw new StepError(tooLarge);
    if (result.status !== 0 && result.stderr?.includes("fatal: detected dubious ownership")) {
      throw new StepError("Git refused this checkout because it has a different owner. Mark the folder safe in git's configuration or run the step as the checkout's owner.");
    }
    if (result.error || result.status !== 0) throw new StepError(failure);
    return result.stdout;
  }

  const objects = git(["rev-parse", "--git-path", "objects"],
    "This folder is not a git repository. Choose one with --repo.").toString().trimEnd();
  const ids = [before, after].map((ref, i) => git(
    ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
    "Cannot resolve " + (i ? "--after" : "--before") + ". Check the revision. A shallow checkout may lack this commit.",
  ).toString().trim());
  if (ids[0] === ids[1]) {
    throw new StepError("Choose two different commits. Identical archives would pass every object without a decision.");
  }

  // Read the original object store through a private, empty git directory.
  // Override archive and checkout attributes even in nested .gitattributes.
  const scratch = mkdtempSync(join(tmpdir(), "drift-gate-"));
  try {
    const failure = "Cannot build the ZIP. Check the local checkout and temporary folder.";
    git(["init", "--quiet", "--bare", "--template=", "--object-format=" +
      (ids[0].length === 64 ? "sha256" : "sha1")], failure, scratch, archiveEnv);
    mkdirSync(join(scratch, "info"));
    writeFileSync(join(scratch, "info", "attributes"),
      "* -export-ignore -export-subst -text -crlf -ident -filter -working-tree-encoding !eol\n");
    archiveEnv.GIT_OBJECT_DIRECTORY = resolve(root, objects);
    const stem = (name ?? basename(root)).replace(/[^a-zA-Z0-9._ -]/g, "_").trim() || "archive";
    return ids.map((id, i) => {
      const suffix = "-" + id.slice(0, 7) + (i ? "-after.zip" : "-before.zip");
      const bytes = git(["archive", "--format=zip", id], failure, scratch, archiveEnv);
      const hash = createHash("sha256").update(bytes).digest("hex");
      return { filename: stem.slice(0, 255 - suffix.length) + suffix, bytes, hash };
    });
  } finally {
    try {
      rmSync(scratch, { recursive: true, force: true });
    } catch {
      // Some runners forbid removing directories. No ZIP or secret is written here.
    }
  }
}

const hints = {
  401: "Check the account e-mail and API token.",
  403: "Use an account with permission to add attachments to this work item.",
  404: "No such work item or site. Check --issue and JIRA_BASE_URL.",
  413: "The file exceeds the site limit. Use a smaller export.",
};

function site(address) {
  let base;
  try { base = new URL(address); } catch { /* invalid site */ }
  if (base?.protocol !== "https:" || base.username || base.password || /[?#]/.test(base.href)) {
    throw new StepError("Set JIRA_BASE_URL to an HTTPS site address without credentials, query or fragment.");
  }
  return base.href.replace(/\/+$/, "");
}

const unexpected = "Unexpected Jira response. Check the site address and the work item's attachments.";

async function contentHash(body, size) {
  const hash = createHash("sha256");
  let remaining = size;
  for await (const chunk of body) {
    remaining -= chunk.byteLength;
    if (remaining < 0) return null; // Leaving the loop cancels the stream.
    hash.update(chunk);
  }
  return remaining === 0 ? hash.digest("hex") : null;
}

function jira(env, issue, request) {
  for (const key of ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"]) {
    if (!env[key]?.trim()) throw new StepError("Set " + key + " in the environment.");
  }
  const api = site(env.JIRA_BASE_URL) + "/rest/api/3/";
  const endpoint = "issue/" + issue;
  const auth = Buffer.from(env.JIRA_EMAIL + ":" + env.JIRA_API_TOKEN).toString("base64");
  async function send(path, { file, size } = {}) {
    const headers = { Authorization: "Basic " + auth, Accept: size === undefined ? "application/json" : "*/*" };
    const init = { headers, method: file ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(300_000) };
    if (file) {
      headers["X-Atlassian-Token"] = "no-check";
      init.body = new FormData();
      init.body.append("file", new Blob([file.bytes], { type: "application/zip" }), file.filename);
    }
    let response, data;
    try {
      response = await request(api + path, init);
      if (response.status === 200) {
        if (size !== undefined) return await contentHash(response.body, size);
        data = await response.json();
      }
    } catch (error) {
      if (init.signal.aborted || error?.name === "TimeoutError") {
        throw new StepError("The Jira request took longer than five minutes. Retry the step. It skips files that are already attached with the same content.");
      }
      if (!response) throw new StepError("Cannot reach Jira. Check JIRA_BASE_URL and the connection, then retry.");
      throw new StepError(unexpected);
    }
    if (response.status !== 200) {
      throw new StepError("Jira HTTP " + response.status + ". " +
        (hints[response.status] ?? "Check JIRA_BASE_URL and Jira availability, then retry."));
    }
    const attachments = file ? data : data?.fields?.attachment;
    if (!Array.isArray(attachments) || (file && !attachments.length) ||
        !attachments.every(a => typeof a?.filename === "string" && Number.isInteger(a.size) && a.size >= 0)) {
      throw new StepError(unexpected);
    }
    return attachments;
  }
  return {
    list: () => send(endpoint + "?fields=attachment"),
    upload: file => send(endpoint + "/attachments", { file }),
    hash({ id, size }) {
      const validString = typeof id === "string" && id.trim() && id !== "." && id !== "..";
      if (!validString && !Number.isSafeInteger(id)) throw new StepError(unexpected);
      return send("attachment/content/" + encodeURIComponent(id) + "?redirect=false", { size });
    },
  };
}

async function execute(args, env, request) {
  const opts = options(args);
  if (opts.help) return usage;
  if (opts["dry-run"] && env.JIRA_BASE_URL) site(env.JIRA_BASE_URL);
  const client = opts["dry-run"] ? null : jira(env, opts.issue, request);
  const files = archives(opts, env);
  if (!client) {
    return files.map(f => "Would attach " + f.filename + " (" + f.bytes.length + " bytes, SHA-256 " +
      f.hash + ") to " + opts.issue + ".").join("\n");
  }
  const existing = await client.list();
  const attached = new Set();
  for (const file of files) {
    for (const attachment of existing) {
      if (attachment.filename !== file.filename) continue;
      if (attachment.size !== file.bytes.length || await client.hash(attachment) !== file.hash) {
        throw new StepError(file.filename + " is on " + opts.issue +
          " with other content. Remove that attachment or use a fresh --name, then retry.");
      }
      attached.add(file.filename);
    }
  }
  const lines = [];
  for (const file of files) {
    if (attached.has(file.filename)) {
      lines.push("Already attached (same content, SHA-256 " + file.hash + "): " + file.filename);
    } else {
      try {
        await client.upload(file);
      } catch (error) {
        if (!lines.length) throw error;
        throw new StepError(files[0].filename + " is on " + opts.issue + ". " + error.message);
      }
      lines.push("Attached " + file.filename + " (SHA-256 " + file.hash + ")");
    }
  }
  return [...lines, 'Open the "Drift Gate" panel on ' + opts.issue +
    ", choose the two attachments and start the run."].join("\n");
}

export async function run(args, env = process.env, request = fetch) {
  const redact = text => env.JIRA_API_TOKEN ? text.replaceAll(env.JIRA_API_TOKEN, "[redacted]") : text;
  try {
    return redact(await execute(args, env, request));
  } catch (error) {
    throw new StepError(redact(error instanceof StepError ? error.message :
      "Cannot prepare attachments. Check the checkout and temporary folder, then retry."));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(await run(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
