// The dev-only `diag` resolver (plan 2, Task 8; ruling F28): defined always, it refuses unless the
// invocation's `context.environmentType` is DEVELOPMENT and (since the final fix wave, M14) the Forge
// environment variable DRIFT_GATE_DEV_CHECKS is "on" (devChecks.ts). Its checks, which the temporary
// controls of the issue panel call on the demo site:
// - `storeContract`: the store contract against the Forge SQL store, then the deletion of every row
//   whose id starts with `contract-` (the contract's prefix; its object names carry it too);
// - `queue`: a demo run (step 1, or `step` 2) for the current work item through startDemoRun, which
//   creates it queued, enqueues its job and mirrors the gate; the actor is the real one (actorFor,
//   since Task 9), so the check is refused like the startDemo resolver for a user without permission;
// - `run`: the stored run `runId`, read back (status, verdict, times, object counts);
// - `cost`: a cost job of `shape` (ruling F12, costJob.ts);
// - `sizeProbe`: how Forge SQL counts the 1 MiB request limit (the Task 5 review's carry (c));
// - `migrations`: the migrations the runner has applied;
// - `cleanup`: deletes the rows of the contract and of the cost runs;
// - since Task 9: `actor` (the user as actorFor reads them, with the context's account type),
//   `mirror` (the issue property aiGate read back as the app, next to the gate the store gives) and
//   `attach` (ruling F10: a fixed small text attached to the current work item through the Jira gateway
//   in the upload variant `variant`, `buffer` or `formdata`, so that the site shows which form works
//   before the record of Task 13 relies on it). Both act as the app, so both first require the
//   actor's canEdit on the work item (the Task 9 review), and answer `not_permitted` otherwise, as
//   `queue` does through startDemoRun;
// - since Task 11: `forgeMirror` (writes {"status":"cleared"} to the work item's aiGate property as
//   the app, same canEdit rule, and answers the property, the store's gate and the validator's
//   decision, to show on the site that the function validator ignores the mirror);
// - since Task 13: `projectAdmin` (the context's account type, module type and project, the raw
//   project admin read of mypermissions as the user, and projectAdminFor's answer; reads only), to
//   show on the site what the settings page's admin check sees;
// - since the final fix wave (phase A): `readProbe` (step `step` of the read-back probe, readProbe.ts:
//   does the 4 MiB response limit count escaped characters?) and `varcharProbe` (how a VARCHAR(255)
//   column takes a longer value: characters or bytes, refused or cut). Both write only rows whose run
//   id starts with READ_PROBE_PREFIX and delete them again; `cleanup` deletes that prefix too;
// - since plan 3, Task 1: `contexts` (reads only: the installation as getAppContext and as the resolver
//   context give it, whether the Confluence gateway counts Confluence as connected, the resolver
//   context's own keys; and it enqueues the consumer's contexts probe, which logs the same as a queue
//   consumer sees it: brief Step 5 and ruling F24 item 2) and `confluenceProbe` (ruling F11: may the
//   app write pages? As the app it reads the space `space` of the payload, a space id or key, or
//   without one the first space it may see; with a space it creates one page there and updates that
//   page once. It writes nothing else and deletes nothing, as no delete scope exists. Each step's
//   answer or error is reported, the error's status and Forge error code included, so that the site
//   also shows what a request answers while Confluence is not connected (F24 item 5). It writes as
//   the app, so it needs the actor's canEdit on the work item, as `attach` does);
// - since plan 3, Task 3: `pageRenderProbe` (renderProbe.ts: as the app, ONE record page built by
//   buildRecordPage from a synthetic record, into the space `space` of the payload, a space id or key;
//   `language` `abap`, `text` or `none` for the code macro, `person` `mention`, `profile` or `text`, and
//   with `targetBytes` one full page of about that many request bytes without the budget's fallback.
//   The same variant again updates its page. It writes as the app, so it needs the actor's canEdit);
// - since plan 3, Task 6: `objectCost` (ruling F17: one event per shape of the single-object check's
//   cost shapes, or only `shape`, at `chars` characters per source, MAX_SOURCE_CHARS by default, into
//   the dev queue, whose consumer has an action's size; objectCost.ts. The figures are in the log
//   lines `object_cost_start` and `object_cost`. It writes nothing and reads nothing), and since its
//   phase 2a `objectCostSweep` (one chain of ascending sizes per shape that did not finish at 200,000
//   characters on the site, SWEEP_SIZES or the payload's `sizes`; objectCost.ts says why chains);
// - since plan 3, Task 7: `recordChain` (reads only: the record versions of the run `runId`, or else of
//   the current work item's latest run, verifyChain over them, and whether the latest version's digest
//   is the one the run's current decisions give, which a decision made after that record changes).
import { randomBytes } from "node:crypto";
import { CATALOG_VERSION, defaultWaveConfig, ENGINE_VERSION } from "../../engine";
import { deleteByPrefix, forgeSql, objKey, SqlStore, type SqlExecutor } from "../adapters/sqlStore";
import { enqueueObjectCost, ForgeJobQueue } from "../adapters/jobQueue";
import { describeInstallation, ForgeConfluenceGateway, readInstallation } from "../adapters/confluenceGateway";
import { ForgeJiraGateway, readProjectAdmin, type ProjectAdminReadResult, type UploadVariant } from "../adapters/jiraGateway";
import { decisionsDigest, recordVersionDigest, verifyChain } from "../domain/recordChain";
import type { Actor, Run } from "../domain/types";
import type { Deps, Store } from "../ports";
import { runStoreContract } from "../testing/storeContract";
import { gateForIssue } from "../usecases/common";
import { startDemoRun } from "../usecases/startRun";
import { transitionCheck } from "../usecases/transition";
import { actorFor, idOf, issueFromContext, projectAdminFor, projectFromContext, type ResolverContext } from "./context";
import { COST_PREFIX, COST_SHAPE_IDS, OBJECT_COST_SHAPES } from "./costShapes";
import { makeForgeDeps } from "./deps";
import { devChecksOn } from "./devChecks";
import { costChars, costSizes, MIN_COST_CHARS, SWEEP_SHAPES, SWEEP_SIZES } from "./objectCost";
import { MAX_SOURCE_CHARS } from "../usecases/objectCheck";
import { migrations } from "./migrations";
import { forgeProbeEnv, READ_PROBE_PREFIX, readProbe, type ProbeEnv } from "./readProbe";
import { MAX_PROBE_BYTES, MIN_PROBE_BYTES, probePage, writeProbePage } from "./renderProbe";
import type { PageStyle } from "../domain/recordPage";

export const CONTRACT_PREFIX = "contract-";
export { COST_PREFIX, READ_PROBE_PREFIX };

/** What `diag` reads of the resolver context (the resolvers' context type, context.ts). */
export type DiagContext = ResolverContext;

/** What `attach` and `mirror` need of the Jira gateway (ForgeJiraGateway, as the app). */
export type DiagGateway = Pick<ForgeJiraGateway, "attachText" | "readMirror" | "writeMirrorValue">;

/** What `contexts`, `confluenceProbe` and `pageRenderProbe` need of the Confluence gateway (ForgeConfluenceGateway, as the app; plan 3, Tasks 1 and 3). */
export type DiagConfluence = Pick<ForgeConfluenceGateway, "connected" | "createPage" | "updatePage" | "findPageByTitle" | "spaceAsApp">;

/** The fixed text `attach` uploads: small, Markdown, with characters outside ASCII to show that UTF-8 arrives (escaped here, ruling F19). */
export const DIAG_ATTACH_TEXT =
  "# Drift Gate diagnostic upload\n\n" +
  "A fixed text attached by the development-only check `diag attach` (plan 2, Task 9), not a record.\n\n" +
  "Umlauts: \u00e4 \u00f6 \u00fc \u00df.\n";

export interface DiagEnv {
  deps: () => Deps;
  /** A store for one check of the contract. */
  contractStore: () => Store;
  enqueueCost: (runId: string, shape: string) => Promise<void>;
  deleteByPrefix: (prefix: string) => Promise<Record<string, number>>;
  sql: SqlExecutor;
  listMigrations: () => Promise<unknown>;
  /** The user of the invocation as an Actor (actorFor on Forge). */
  actor: (context: DiagContext) => Promise<Actor>;
  /** The Jira gateway as the app, sending uploads in `variant`. */
  gateway: (variant: UploadVariant) => DiagGateway;
  /** The project admin read as the user (readProjectAdmin on Forge; plan 2, Task 13). */
  projectAdminRead: (projectId: string) => Promise<ProjectAdminReadResult>;
  /** The settings resolvers' check (projectAdminFor on Forge). */
  projectAdmin: (context: DiagContext) => Promise<boolean>;
  /** The read-back probe's SQL, clock and ids (forgeProbeEnv over `sql` on Forge). */
  probe: () => ProbeEnv;
  /** The function's environment variables (process.env on Forge), for DRIFT_GATE_DEV_CHECKS. */
  variables: () => Readonly<Record<string, string | undefined>>;
  /** The Confluence gateway as the app (plan 3, Task 1). */
  confluence: () => DiagConfluence;
  /** The invocation's installation as the runtime hands it over (getAppContext().installation on Forge). */
  installation: () => unknown;
  /** Enqueues the consumer's contexts probe (ForgeJobQueue.enqueueContextsProbe on Forge). */
  enqueueContextsProbe: () => Promise<void>;
  /** Enqueues one shape of the single-object check's cost check into the dev queue, with the sizes after it in a sweep (plan 3, Task 6). */
  enqueueObjectCost: (shape: string, chars: number, next: number[]) => Promise<void>;
}

const forgeDiagEnv = (): DiagEnv => ({
  deps: () => makeForgeDeps(),
  contractStore: () => new SqlStore(),
  enqueueCost: (runId, shape) => new ForgeJobQueue().enqueueCost(runId, shape),
  deleteByPrefix: (prefix) => deleteByPrefix(prefix),
  sql: forgeSql,
  listMigrations: async () => (await migrations.list()).map((m) => ({ name: m.name, migratedAt: m.migratedAt.toISOString() })),
  actor: (context) => actorFor(context),
  gateway: (variant) => new ForgeJiraGateway({ upload: variant }),
  projectAdminRead: (projectId) => readProjectAdmin(projectId),
  projectAdmin: (context) => projectAdminFor(context),
  probe: () => forgeProbeEnv(forgeSql),
  variables: () => process.env,
  confluence: () => new ForgeConfluenceGateway(),
  installation: readInstallation,
  enqueueContextsProbe: () => new ForgeJobQueue().enqueueContextsProbe(),
  enqueueObjectCost: (shape, chars, next) => enqueueObjectCost(shape, chars, next),
});

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const message = (err: unknown): string => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));
const elapsed = (from: string | null, to: string | null): number | null =>
  from && to && !Number.isNaN(Date.parse(from)) && !Number.isNaN(Date.parse(to)) ? (Date.parse(to) - Date.parse(from)) / 1000 : null;

/** The answer of `diag` to anything but a known check in DEVELOPMENT. */
export type DiagRefusal = { ok: false; error: string };

/** What `diag` answers outside DEVELOPMENT, or without DRIFT_GATE_DEV_CHECKS=on (M14); nothing is read or written then. */
export const DIAG_OFF = { ok: false, error: "diag is available in the development environment only, with DRIFT_GATE_DEV_CHECKS=on" } as const;

export async function runDiag(payload: unknown, context: DiagContext | undefined, env: DiagEnv = forgeDiagEnv()): Promise<unknown> {
  if (!context || !devChecksOn(context.environmentType, env.variables())) return DIAG_OFF;
  const p = (payload ?? {}) as Record<string, unknown>;
  try {
    switch (p.check) {
      case "storeContract":
        return await storeContract(env);
      case "queue":
        return await queueCheck(env, context, p.step === 2 ? 2 : 1);
      case "run":
        return await readRun(env, p.runId);
      case "cost":
        return await costCheck(env, context, p.shape);
      case "sizeProbe":
        return await sizeProbe(env.sql);
      case "readProbe":
        return await readProbe(p.step, env.probe());
      case "varcharProbe":
        return await varcharProbe(env.probe());
      case "migrations":
        return { ok: true, applied: await env.listMigrations() };
      case "cleanup":
        return {
          ok: true, contract: await env.deleteByPrefix(CONTRACT_PREFIX), cost: await env.deleteByPrefix(COST_PREFIX),
          probe: await env.deleteByPrefix(READ_PROBE_PREFIX),
        };
      case "actor":
        return { ok: true, accountType: typeof context.accountType === "string" ? context.accountType : null, actor: await env.actor(context) };
      case "mirror":
        return await mirrorCheck(env, context);
      case "attach":
        return await attachCheck(env, context, p.variant);
      case "forgeMirror":
        return await forgeMirrorCheck(env, context);
      case "projectAdmin":
        return await projectAdminCheck(env, context);
      case "contexts":
        return await contextsCheck(env, context);
      case "confluenceProbe":
        return await confluenceProbe(env, context, p.space);
      case "pageRenderProbe":
        return await pageRenderProbe(env, context, p);
      case "objectCost":
        return await objectCostCheck(env, p.shape, p.chars);
      case "objectCostSweep":
        return await objectCostSweep(env, p.sizes);
      case "recordChain":
        return await recordChainCheck(env, context, p.runId);
      default:
        return { ok: false, error: `unknown check ${JSON.stringify(p.check ?? null)}` };
    }
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

/**
 * The single-object check's cost check (plan 3, Task 6; ruling F17): one dev-queue event per shape
 * (or only `shape`) at `chars` characters per source. Refused for an unknown shape or a `chars` that is
 * not a whole number from MIN_COST_CHARS to MAX_SOURCE_CHARS.
 */
async function objectCostCheck(env: DiagEnv, shape: unknown, charsInput: unknown) {
  const chars = costChars(charsInput);
  if (chars === null) return { ok: false, error: `chars must be a whole number from ${MIN_COST_CHARS} to ${MAX_SOURCE_CHARS}` };
  const ids = OBJECT_COST_SHAPES.map((s) => s.id);
  if (shape !== undefined && (typeof shape !== "string" || !ids.includes(shape))) return { ok: false, error: `unknown shape ${JSON.stringify(shape)}; known: ${ids.join(", ")}` };
  const enqueued = shape === undefined ? ids : [shape];
  for (const id of enqueued) await env.enqueueObjectCost(id, chars, []);
  return {
    ok: true, enqueued, chars,
    read: "the log lines object_cost_start and object_cost of the function dev-check (npx forge logs -e development); a start line without its end line is a shape the platform stopped",
  };
}

/**
 * The sweep of the two slow shapes (plan 3, Task 6, phase 2a): one chain per shape of SWEEP_SHAPES, its
 * first event at the first size, the others as its `next`. `sizes` is SWEEP_SIZES unless the payload
 * names 1 to 20 ascending sizes within the check's bounds.
 */
async function objectCostSweep(env: DiagEnv, sizesInput: unknown) {
  const sizes = sizesInput === undefined ? [...SWEEP_SIZES] : costSizes(sizesInput);
  if (sizes === null || sizes.length === 0) {
    return { ok: false, error: `sizes must be 1 to 20 ascending whole numbers from ${MIN_COST_CHARS} to ${MAX_SOURCE_CHARS}` };
  }
  for (const shape of SWEEP_SHAPES) await env.enqueueObjectCost(shape, sizes[0]!, sizes.slice(1));
  return {
    ok: true, shapes: SWEEP_SHAPES, sizes,
    read: "per shape, the object_cost lines of the function dev-check (npx forge logs -e development); a chain stops at the first size that did not finish, the size after its last object_cost line",
  };
}

/**
 * The installation's contexts (plan 3, Task 1, brief Step 5): as getAppContext gives them to this
 * function, as the resolver's own context carries them, whether the Confluence gateway counts
 * Confluence as connected, and the resolver context's keys (names only). The consumer's view comes as
 * the log line `contexts_probe` of the job this enqueues. Reads only.
 */
async function contextsCheck(env: DiagEnv, context: DiagContext) {
  let appContext: ReturnType<typeof describeInstallation> | { error: string };
  try {
    appContext = describeInstallation(env.installation());
  } catch (err) {
    appContext = { error: message(err) };
  }
  let consumer: string;
  try {
    await env.enqueueContextsProbe();
    consumer = "enqueued: the consumer logs the line contexts_probe (npx forge logs -e development)";
  } catch (err) {
    consumer = `not enqueued: ${message(err)}`;
  }
  return {
    ok: true, connected: env.confluence().connected(), appContext, requestContext: describeInstallation(context.installation),
    contextKeys: Object.keys(context), consumer,
  };
}

/** A space id (digits) or key as the probe takes it: letters, digits, `~`, `_` and `-`, at most 255 characters. */
const SPACE_RE = /^[A-Za-z0-9~_-]{1,255}$/;

/**
 * What a failed step of the probe reports: the error's name and message, and the HTTP status, the
 * Forge error code and the adapter's code (CONFLUENCE_NOT_CONNECTED, plan 3, Task 1) when it has them.
 */
function errorView(err: unknown): Record<string, unknown> {
  const e = err as { name?: unknown; message?: unknown; status?: unknown; errorCode?: unknown; code?: unknown };
  const view: Record<string, unknown> = {
    name: typeof e?.name === "string" ? e.name : "Error",
    message: (typeof e?.message === "string" ? e.message : String(err)).slice(0, 400),
  };
  if (typeof e?.status === "number") view.status = e.status;
  if (typeof e?.errorCode === "string") view.errorCode = e.errorCode;
  if (typeof e?.code === "string") view.code = e.code;
  return view;
}

/** The body of the probe's page in Confluence's storage format: what it is and when it was written (no excerpt, nothing from an archive). */
const probeBody = (what: string, at: string): string => `<p>Drift Gate development probe (plan 3, Task 1): ${what} as the app at ${at}.</p>`;

/**
 * Ruling F11: may the app write pages in a space? Reads the space as the app; with a space in the
 * payload, creates one page in it ("Drift Gate probe <time>") and updates that page once. Each step
 * runs only when the one before succeeded; each reports its answer or its error.
 */
async function confluenceProbe(env: DiagEnv, context: DiagContext, space: unknown) {
  const given = space === undefined || space === null || (typeof space === "string" && space.trim() === "") ? null : space;
  const spaceArg = typeof given === "string" ? given.trim() : given;
  if (spaceArg !== null && (typeof spaceArg !== "string" || !SPACE_RE.test(spaceArg))) return { ok: false, error: "space must be a Confluence space id or key" };
  // writes as the app: only for a user who may edit the work item
  if (!(await env.actor(context)).canEdit) return NOT_PERMITTED;
  const g = env.confluence();
  const out: Record<string, unknown> = { ok: true, connected: g.connected(), space: spaceArg };
  let found: { id: string } | null = null;
  try {
    found = await g.spaceAsApp(spaceArg);
    out.read = { ok: true, space: found };
  } catch (err) {
    out.read = { ok: false, error: errorView(err) };
  }
  let pageId: string | null = null;
  if (spaceArg === null) out.create = "skipped: no space given";
  else if (!found) out.create = (out.read as { ok: boolean }).ok ? "skipped: the space was not found" : "skipped: the space could not be read";
  else {
    const now = env.deps().clock.now();
    const title = `Drift Gate probe ${now}`;
    try {
      const page = await g.createPage(found.id, title, probeBody("created", now));
      pageId = page.id;
      out.create = { ok: true, id: page.id, url: page.url, title };
    } catch (err) {
      out.create = { ok: false, error: errorView(err) };
    }
    if (pageId !== null) {
      try {
        const page = await g.updatePage(pageId, title, probeBody("created and then updated once", now), "Drift Gate development probe: one update");
        out.update = { ok: true, id: page.id, url: page.url };
      } catch (err) {
        out.update = { ok: false, error: errorView(err) };
      }
    }
  }
  if (pageId === null) out.update = "skipped: no page created";
  return out;
}

const CODE_LANGUAGES: Readonly<Record<string, PageStyle["codeLanguage"]>> = { abap: "abap", text: "text", none: null };
const PERSONS: Readonly<Record<string, PageStyle["person"]>> = { mention: "mention", profile: "profile", text: "text" };

/**
 * The record page on the site (plan 3, Task 3; renderProbe.ts): as the app, one page of a synthetic
 * record in `space`, in the probe's style, or a full page of about `targetBytes` request bytes; the same
 * variant again writes a new version of its page. Answers the space, the style, the title, the level,
 * the request bytes and the page, or the step that failed with its error (status included).
 */
async function pageRenderProbe(env: DiagEnv, context: DiagContext, p: Record<string, unknown>) {
  const space = typeof p.space === "string" ? p.space.trim() : "";
  if (!SPACE_RE.test(space)) return { ok: false, error: "space must be a Confluence space id or key" };
  const language = p.language === undefined ? "none" : p.language;
  if (typeof language !== "string" || !Object.hasOwn(CODE_LANGUAGES, language)) return { ok: false, error: "language must be abap, text or none" };
  const personKey = p.person === undefined ? "mention" : p.person;
  if (typeof personKey !== "string" || !Object.hasOwn(PERSONS, personKey)) return { ok: false, error: "person must be mention, profile or text" };
  const target = p.targetBytes;
  if (target !== undefined && (typeof target !== "number" || !Number.isInteger(target) || target < MIN_PROBE_BYTES || target > MAX_PROBE_BYTES)) {
    return { ok: false, error: `targetBytes must be a whole number from ${MIN_PROBE_BYTES} to ${MAX_PROBE_BYTES}` };
  }
  // writes as the app: only for a user who may edit the work item
  const actor = await env.actor(context);
  if (!actor.canEdit) return NOT_PERMITTED;
  const g = env.confluence();
  const found = await g.spaceAsApp(space);
  if (found === null) return { ok: false, error: `the space ${space} was not found` };
  const style: PageStyle = { codeLanguage: CODE_LANGUAGES[language]!, person: PERSONS[personKey]! };
  const now = env.deps().clock.now();
  const page = probePage({
    space: found, style, targetBytes: typeof target === "number" ? target : null, issueKey: issueFromContext(context)?.key ?? "PROBE-1", accountId: actor.accountId, now,
  });
  const out = { space: found, style, title: page.title, level: page.level, requestBytes: page.requestBytes, ...(typeof target === "number" ? { targetBytes: target } : {}) };
  const written = await writeProbePage(g, found.id, page.title, page.body, now);
  return written.ok ? { ok: true, ...out, action: written.action, page: written.page } : { ok: false, ...out, action: written.action, error: errorView(written.error) };
}

/** What the settings page's admin check sees for this context (plan 2, Task 13). Reads only. */
async function projectAdminCheck(env: DiagEnv, context: DiagContext) {
  const projectId = projectFromContext(context);
  if (!projectId) return { ok: false, error: "the context names no project" };
  return {
    ok: true,
    accountType: context.accountType === undefined ? "(missing)" : context.accountType,
    extensionType: idOf(context.extension?.type),
    projectId,
    read: await env.projectAdminRead(projectId),
    projectAdmin: await env.projectAdmin(context),
  };
}

async function storeContract(env: DiagEnv) {
  const t0 = performance.now();
  const results = await runStoreContract(async () => env.contractStore(), CONTRACT_PREFIX);
  const ms = Math.round(performance.now() - t0);
  let deleted: Record<string, number> | string;
  try {
    deleted = await env.deleteByPrefix(CONTRACT_PREFIX);
  } catch (err) {
    deleted = message(err);
  }
  const failed = results.filter((r) => !r.ok).map((r) => ({ name: r.name, error: r.error ?? "" }));
  return { ok: failed.length === 0, checks: results.length, passed: results.length - failed.length, failed, ms, deleted };
}

async function queueCheck(env: DiagEnv, context: DiagContext, step: 1 | 2) {
  const issue = issueFromContext(context);
  if (!issue) return { ok: false, error: "the context names no work item" };
  const result = await startDemoRun(env.deps(), await env.actor(context), issue, step);
  return { ...result, step };
}

/** The refusal of `mirror` and `attach` for a user who may not edit the work item (the shape of startDemoRun's). */
const NOT_PERMITTED = { ok: false, reason: "not_permitted" } as const;

/** The issue property aiGate as Jira holds it (read as the app), and the gate the store gives now: after a state change both agree. */
async function mirrorCheck(env: DiagEnv, context: DiagContext) {
  const issue = issueFromContext(context);
  if (!issue) return { ok: false, error: "the context names no work item" };
  // read as the app: only for a user who may edit the work item
  if (!(await env.actor(context)).canEdit) return NOT_PERMITTED;
  const [mirror, store] = await Promise.all([env.gateway("buffer").readMirror(issue.id), gateForIssue(env.deps(), issue)]);
  return { ok: true, issueKey: issue.key, property: "aiGate", mirror, store };
}

/** The value `forgeMirror` writes to the issue property aiGate: a mirror that says cleared (plan 2, Task 11). */
export const FORGED_MIRROR_VALUE = { status: "cleared" } as const;

/**
 * Writes {"status":"cleared"} to the work item's aiGate property as the app, then answers the property
 * read back next to the store's gate and what the workflow validator decides for the work item now
 * (transitionCheck, the validator's own use case): the site shows that a forged mirror changes nothing,
 * because the validator reads the store (ruling F3). Writes as the app, so, like `mirror` and `attach`,
 * only for a user who may edit the work item. The next change of the gate overwrites the forged value.
 */
async function forgeMirrorCheck(env: DiagEnv, context: DiagContext) {
  const issue = issueFromContext(context);
  if (!issue) return { ok: false, error: "the context names no work item" };
  if (!(await env.actor(context)).canEdit) return NOT_PERMITTED;
  const gateway = env.gateway("buffer");
  await gateway.writeMirrorValue(issue.id, FORGED_MIRROR_VALUE);
  const deps = env.deps();
  const [mirror, store, validator] = await Promise.all([
    gateway.readMirror(issue.id), gateForIssue(deps, issue), transitionCheck(deps, issue.id, issue.key, issue.projectId),
  ]);
  return { ok: true, issueKey: issue.key, property: "aiGate", written: FORGED_MIRROR_VALUE, mirror, store, validator };
}

/** Attaches DIAG_ATTACH_TEXT to the current work item in the upload variant asked for (ruling F10). */
async function attachCheck(env: DiagEnv, context: DiagContext, variant: unknown) {
  const issue = issueFromContext(context);
  if (!issue) return { ok: false, error: "the context names no work item" };
  if (variant !== "buffer" && variant !== "formdata") return { ok: false, error: 'variant must be "buffer" or "formdata"' };
  // uploaded as the app: only for a user who may edit the work item
  if (!(await env.actor(context)).canEdit) return NOT_PERMITTED;
  const filename = `drift-gate-diag-${variant}.md`;
  const attachmentId = await env.gateway(variant).attachText(issue.id, filename, DIAG_ATTACH_TEXT);
  return { ok: true, issueKey: issue.key, variant, filename, attachmentId, bytes: new TextEncoder().encode(DIAG_ATTACH_TEXT).length };
}

/**
 * The record chain of a run (plan 3, Task 7): the run `runId`, or without one the current work item's
 * latest run; its versions, verifyChain's answer over them and whether the latest version's digest is
 * the one the run's current decisions give (null without a version). Reads only.
 */
async function recordChainCheck(env: DiagEnv, context: DiagContext, runIdInput: unknown) {
  const { store } = env.deps();
  let runId = str(runIdInput);
  if (runId === null) {
    const issue = issueFromContext(context);
    if (!issue) return { ok: false, error: "the context names no work item" };
    runId = (await store.latestRunForIssue(issue.id))?.id ?? null;
    if (runId === null) return { ok: true, found: false };
  }
  if (runId.length > 64) return { ok: false, error: "runId must be a run id" };
  const [versions, decisions] = await Promise.all([store.listRecordVersions(runId), store.listDecisions(runId)]);
  const last = versions.at(-1);
  return {
    ok: true, found: true, runId, chain: verifyChain(versions), versions,
    latestMatchesCurrentDecisions: last === undefined ? null : recordVersionDigest(runId, last.version, last.prevDigest, decisionsDigest(decisions)) === last.digest,
  };
}

async function readRun(env: DiagEnv, runId: unknown) {
  const id = str(runId);
  if (!id || id.length > 64) return { ok: false, error: "runId must be a run id" };
  const { store } = env.deps();
  const run = await store.getRun(id);
  if (!run) return { ok: true, found: false, runId: id };
  const [rows, header] = await Promise.all([store.listObjectRows(id), store.getRunHeader(id)]);
  const verdicts = { fail: 0, review: 0, pass: 0 };
  for (const r of rows) verdicts[r.verdict] += 1;
  return {
    ok: true, found: true, runId: run.id, issueKey: run.issueKey, status: run.status, isDemo: run.isDemo, demoStep: run.demoStep,
    waveVerdict: run.waveVerdict, startedAt: run.startedAt, claimedAt: run.claimedAt, finishedAt: run.finishedAt,
    queuedSeconds: elapsed(run.startedAt, run.claimedAt), runSeconds: elapsed(run.claimedAt, run.finishedAt),
    errorCode: run.errorCode, errorEn: run.errorEn, stats: header?.stats ?? null, objectsTotal: run.objectsTotal, objects: rows.length, verdicts,
  };
}

async function costCheck(env: DiagEnv, context: DiagContext, shape: unknown) {
  const id = str(shape);
  if (!id || !COST_SHAPE_IDS.includes(id)) return { ok: false, error: `shape must be one of ${COST_SHAPE_IDS.join(", ")}` };
  const deps = env.deps();
  const runId = `${COST_PREFIX}${randomBytes(8).toString("hex")}`;
  const now = deps.clock.now();
  const run: Run = {
    id: runId, issueId: runId, issueKey: "COST-1", projectId: `${COST_PREFIX}project`, status: "queued", isDemo: true, demoStep: 1,
    startedBy: str(context.accountId) ?? "diag", startedAt: now, claimedAt: null, finishedAt: null, config: defaultWaveConfig(),
    oldAttachmentId: null, newAttachmentId: null, oldName: `${id}-old.zip`, newName: `${id}-new.zip`, sha256Old: "", sha256New: "",
    identicalInputs: false, catalogVersion: CATALOG_VERSION, engineVersion: ENGINE_VERSION, waveVerdict: null, auditHeader: null, objectsTotal: null, readerWarnings: null,
    errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "",
  };
  const created = await deps.store.createRun(run);
  if (!created.ok) return created;
  await env.enqueueCost(runId, id);
  return { ok: true, runId, shape: id };
}

/**
 * Writes object rows of a probe run whose audit column holds values of chosen sizes, and reports
 * for each whether Forge SQL took it: so that the site shows whether the 1 MiB request limit counts
 * the bound parameters, and in which encoding (Forge SQL sends `{query, params, method}` as JSON, so
 * a `"` in a value takes two bytes of the request and an `a-umlaut` two bytes of UTF-8). The rows
 * are deleted afterwards.
 */
export async function sizeProbe(executor: SqlExecutor) {
  const runId = `${CONTRACT_PREFIX}probe-${randomBytes(4).toString("hex")}`;
  const KiB = 1024;
  const MiB = 1024 * KiB;
  const cases: [label: string, value: () => string][] = [
    ["ascii 960 KiB", () => "x".repeat(MiB - 64 * KiB)],
    ["ascii 1088 KiB", () => "x".repeat(MiB + 64 * KiB)],
    ["quotes 600 KB (1.2 MB as JSON)", () => '"'.repeat(600_000)],
    ["a-umlaut 540,000 (1,080,000 UTF-8 bytes)", () => String.fromCodePoint(0xe4).repeat(540_000)],
    ["ascii 2 MiB", () => "x".repeat(2 * MiB)],
  ];
  const statement =
    "INSERT INTO object_results (run_id, obj_key, seq, obj_type, obj_name, change_kind, verdict, fails, reviews, infos, not_audited, " +
    "file_hash_old, file_hash_new, truncated, audit) VALUES (?, ?, 0, 'UNKNOWN', ?, 'changed', 'pass', 0, 0, 0, 0, '', '', 0, ?)";
  const out: Record<string, unknown>[] = [];
  for (const [n, [label, make]] of cases.entries()) {
    const value = make();
    const name = `${runId}/case-${n}`;
    const params = [runId, objKey("UNKNOWN", name), name, value];
    const requestBytes = new TextEncoder().encode(JSON.stringify({ query: statement, params, method: "all" })).length;
    const valueBytes = new TextEncoder().encode(value).length;
    const t0 = performance.now();
    try {
      await executor.update(statement, params);
      const rows = await executor.select<{ n: number | string }>(
        "SELECT OCTET_LENGTH(audit) AS n FROM object_results WHERE run_id = ? AND obj_key = ?", [runId, objKey("UNKNOWN", name)],
      );
      out.push({ label, chars: value.length, valueBytes, requestBytes, ok: true, storedBytes: Number(rows[0]?.n ?? -1), ms: Math.round(performance.now() - t0) });
    } catch (err) {
      const e = err as { code?: unknown; context?: unknown };
      out.push({
        label, chars: value.length, valueBytes, requestBytes, ok: false, ms: Math.round(performance.now() - t0),
        code: typeof e.code === "string" ? e.code : null, error: message(err).slice(0, 400), context: JSON.stringify(e.context ?? null).slice(0, 400),
      });
    }
  }
  const deleted = await executor.update("DELETE FROM object_results WHERE run_id = ?", [runId]);
  return { ok: true, limitBytes: MiB, cases: out, deleted };
}

/** The values varcharProbe writes to the VARCHAR(255) column runs.old_name: at and just above 255 characters, in characters of 1, 2 and 4 UTF-8 bytes. */
export const VARCHAR_CASES: readonly (readonly [label: string, value: string])[] = [
  ["ascii 255 (255 bytes)", "x".repeat(255)],
  ["ascii 256 (256 bytes)", "x".repeat(256)],
  ["a-umlaut 255 (510 bytes)", String.fromCodePoint(0xe4).repeat(255)],
  ["emoji 255 (1,020 bytes)", String.fromCodePoint(0x1f600).repeat(255)],
  ["emoji 256 (1,024 bytes)", String.fromCodePoint(0x1f600).repeat(256)],
];

const VARCHAR_INSERT =
  "INSERT INTO runs (run_id, issue_id, issue_key, project_id, status, is_demo, started_by, started_at, config, old_name, new_name, " +
  "sha256_old, sha256_new, identical_inputs, catalog_version, engine_version, error_en, error_de) " +
  "VALUES (?, ?, 'PROBE-1', ?, 'failed', 1, 'diag', ?, '{}', ?, 'probe-new.zip', '', '', 0, 'probe', 'probe', '', '')";

/**
 * How Forge SQL's TiDB takes a value for a VARCHAR(255) column (the final review's M8: are the 255
 * characters or bytes, and is a longer value refused or cut?): one probe run row per VARCHAR_CASES
 * entry, its `old_name` the case's value, then the stored characters and bytes read back, and the
 * session's sql_mode where it can be read. The rows (run ids under READ_PROBE_PREFIX) are deleted.
 */
export async function varcharProbe(env: ProbeEnv) {
  const base = env.runId();
  const cases: Record<string, unknown>[] = [];
  let deleted = 0;
  for (const [n, [label, value]] of VARCHAR_CASES.entries()) {
    const runId = `${base}-v${n}`;
    const chars = Array.from(value).length;
    const bytes = new TextEncoder().encode(value).length;
    try {
      await env.sql.update(VARCHAR_INSERT, [runId, runId, `${READ_PROBE_PREFIX}project`, env.isoNow(), value]);
      const rows = await env.sql.select<{ chars: number | string; bytes: number | string }>(
        "SELECT CHAR_LENGTH(old_name) AS chars, OCTET_LENGTH(old_name) AS bytes FROM runs WHERE run_id = ?", [runId],
      );
      cases.push({ label, chars, bytes, ok: true, storedChars: Number(rows[0]?.chars ?? -1), storedBytes: Number(rows[0]?.bytes ?? -1) });
    } catch (err) {
      const e = err as { code?: unknown };
      cases.push({ label, chars, bytes, ok: false, code: typeof e.code === "string" ? e.code : null, error: message(err).slice(0, 300) });
    }
    deleted += await env.sql.update("DELETE FROM runs WHERE run_id = ?", [runId]);
  }
  let sqlMode: string;
  try {
    const rows = await env.sql.select<{ m: string }>("SELECT @@SESSION.sql_mode AS m", []);
    sqlMode = String(rows[0]?.m ?? "");
  } catch (err) {
    sqlMode = `(not readable: ${message(err).slice(0, 200)})`;
  }
  return { ok: true, column: "runs.old_name VARCHAR(255)", cases, sqlMode, deleted };
}
