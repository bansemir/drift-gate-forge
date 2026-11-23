// What a start needs: who may start, over which latest run, on which attachments, with which
// configuration. Pure rules; the use case startRun (plan 2, Task 6) reads the inputs and applies them.
import { DEFAULT_LIMITS, defaultWaveConfig } from "../../engine";
import type { Language, Producer, WaveConfig } from "../../engine";
import type { Actor, AttachmentInfo, Run, Settings } from "./types";

/** The engine's own upload limit (ruling F29: one value, not a second constant). */
export const MAX_ZIP_BYTES = DEFAULT_LIMITS.max_zip_bytes;
/** The run consumer's time limit (manifest.yml, function `run-consumer`, `timeoutSeconds: 900`), in milliseconds. */
export const RUN_CONSUMER_TIMEOUT_MS = 900 * 1000;
/** The margin past the consumer's limit, for the clocks of different functions (final fix wave, M10). */
export const STALE_MARGIN_MS = 2 * 60 * 1000;
/**
 * A queued or running run older than this no longer blocks a new start and counts as failed: a running
 * one as interrupted, a queued one as never started (domain/gate.ts effectiveRun). The consumer's limit
 * and two minutes (final fix wave, M10): a run that finishes in the last second of its consumer is
 * never failed as stale by a start whose clock runs a little ahead.
 */
export const STALE_RUN_MS = RUN_CONSUMER_TIMEOUT_MS + STALE_MARGIN_MS;
/** The longest wave name a user may give, in characters (code points). */
export const MAX_WAVE_NAME = 120;
/**
 * The longest object name the store holds (`obj_name VARCHAR(1024)`, counted in characters, i.e.
 * code points), moved here from the resolvers in plan 2, Task 10: the resolvers bound what a payload
 * may name with it, and executeRun refuses an audit whose object name would not fit.
 */
export const MAX_OBJ_NAME = 1024;

/**
 * The longest attachment file name the store holds (`runs.old_name` and `new_name` are VARCHAR(255)).
 * Forge SQL's TiDB counts characters (code points) and cuts a longer value without an error (the
 * VARCHAR probe on the demo site, 5.13.0, 2026-11-23: 255 emoji stored as 1,020 bytes; 256 ASCII
 * characters or emoji stored cut to 255; sql_mode without STRICT), so a longer name is refused at
 * the start instead of being stored cut (final fix wave, M8).
 */
export const MAX_ATTACHMENT_NAME = 255;

/** Whether `name` fits the store's object-name column: at most MAX_OBJ_NAME code points. */
export function fitsObjName(name: string): boolean {
  return name.length <= MAX_OBJ_NAME || Array.from(name).length <= MAX_OBJ_NAME;
}

export type StartRefusal = "not_permitted" | "run_in_progress" | "attachment_not_on_issue" | "not_a_zip" | "attachment_name_too_long" | "too_large";
/** What can refuse a start that needs no attachment: the first two of StartRefusal. */
export type MayStartRefusal = Extract<StartRefusal, "not_permitted" | "run_in_progress">;
/** What can refuse a demo run: the first two of StartRefusal, then the project's setting (final fix wave, I1). */
export type DemoStartRefusal = MayStartRefusal | "demo_disabled";

/**
 * True when the run's last sign of life (its claim, or its start before a claim) lies more than
 * STALE_RUN_MS before `nowIso`. A time that does not parse is never stale: the run keeps blocking.
 */
export function runIsStale(run: Pick<Run, "claimedAt" | "startedAt">, nowIso: string): boolean {
  return Date.parse(nowIso) - Date.parse(run.claimedAt ?? run.startedAt) > STALE_RUN_MS;
}

/**
 * The time before which a run's last sign of life makes it stale at `nowIso`: the bound the store's
 * failStaleRun compares with (strictly before), the same rule as runIsStale. `nowIso` must parse.
 */
export function staleBefore(nowIso: string): string {
  return new Date(Date.parse(nowIso) - STALE_RUN_MS).toISOString();
}

/** Whether an attachment's name says ZIP (any case), the test checkStart applies; the panel offers only these (plan 2, Task 7). */
export const isZipName = (filename: string): boolean => filename.toLowerCase().endsWith(".zip");

/**
 * Whether `actor` may start a run now, over the issue's latest run: the first two rules of every start,
 * and all that the bundled demo needs. Starting needs the permission to edit and to transition the work
 * item (spec 5.3 item 4); a queued or running run blocks a new one until it is stale.
 */
export function checkMayStart(actor: Actor, latestRun: Run | null, nowIso: string): { ok: true } | { ok: false; reason: MayStartRefusal } {
  if (!actor.canEdit || !actor.canTransition) return { ok: false, reason: "not_permitted" };
  if (latestRun && (latestRun.status === "queued" || latestRun.status === "running") && !runIsStale(latestRun, nowIso)) {
    return { ok: false, reason: "run_in_progress" };
  }
  return { ok: true };
}

/**
 * Whether `actor` may start a demo run now (final fix wave, I1: the user's decision): checkMayStart's
 * rules, then the project's setting "Allow demo runs" (`settings`, the work item's project's), which a
 * project admin switches off for a real project.
 */
export function checkDemoStart(actor: Actor, latestRun: Run | null, nowIso: string, settings: Pick<Settings, "allowDemoRuns">): { ok: true } | { ok: false; reason: DemoStartRefusal } {
  const may = checkMayStart(actor, latestRun, nowIso);
  if (!may.ok) return may;
  return settings.allowDemoRuns === true ? { ok: true } : { ok: false, reason: "demo_disabled" };
}

/** Whether an attachment's file name fits the run's name columns: at most MAX_ATTACHMENT_NAME code points. */
export function fitsAttachmentName(filename: string): boolean {
  return filename.length <= MAX_ATTACHMENT_NAME || Array.from(filename).length <= MAX_ATTACHMENT_NAME;
}

/**
 * Whether `actor` may start a run on the attachments `oldId` and `newId` of the work item. Refusals in
 * the order of StartRefusal, the first two by checkMayStart. The two ids may be the same attachment
 * (identical inputs are a valid run).
 */
export function checkStart(
  actor: Actor,
  latestRun: Run | null,
  nowIso: string,
  attachments: readonly AttachmentInfo[],
  oldId: string,
  newId: string,
): { ok: true; old: AttachmentInfo; new: AttachmentInfo } | { ok: false; reason: StartRefusal } {
  const may = checkMayStart(actor, latestRun, nowIso);
  if (!may.ok) return may;
  const oldAtt = attachments.find((a) => a.id === oldId);
  const newAtt = attachments.find((a) => a.id === newId);
  if (!oldAtt || !newAtt) return { ok: false, reason: "attachment_not_on_issue" };
  if (!isZipName(oldAtt.filename) || !isZipName(newAtt.filename)) return { ok: false, reason: "not_a_zip" };
  if (!fitsAttachmentName(oldAtt.filename) || !fitsAttachmentName(newAtt.filename)) return { ok: false, reason: "attachment_name_too_long" };
  if (oldAtt.size > MAX_ZIP_BYTES || newAtt.size > MAX_ZIP_BYTES) return { ok: false, reason: "too_large" };
  return { ok: true, old: oldAtt, new: newAtt };
}

// The engine's Producer values. A Record over the union, so the compiler reports a value missing here.
const PRODUCER_NAMES: Readonly<Record<Producer, true>> = {
  sap_ccm_agent: true, joule_abap_ai: true, smartshift: true, panaya: true, copilot_generic: true, other: true, unknown: true,
};
const LANGUAGES: Readonly<Record<Language, true>> = { en: true, de: true };

/** The producers a user can declare, for the panel's select. */
export const PRODUCERS: readonly Producer[] = Object.freeze(Object.keys(PRODUCER_NAMES) as Producer[]);

/** A character a one-line name must not hold: C0 and C1 controls, DEL, the two Unicode line breaks, half a surrogate pair. */
function isBadChar(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || (c >= 0xd800 && c <= 0xdfff);
}

/**
 * The engine configuration of a run, built from typed values (handoff 8.2 rule 4, ruling F7): the wave
 * name and the producer from the user's input, the language from the user's locale, every other field
 * from defaultWaveConfig(). Nothing else of a payload reaches the engine. The name is trimmed; an
 * empty one takes the default name. Null when the name is not a string, is longer than MAX_WAVE_NAME,
 * or holds a line break, a control character or a lone surrogate, when the producer is not exactly
 * one of the engine's values, or when the language is neither "en" nor "de".
 */
export function buildWaveConfig({ waveName, producer }: { waveName: unknown; producer: unknown }, lang: Language): WaveConfig | null {
  if (typeof waveName !== "string" || typeof producer !== "string" || typeof lang !== "string") return null;
  if (!Object.hasOwn(PRODUCER_NAMES, producer) || !Object.hasOwn(LANGUAGES, lang)) return null;
  const chars = Array.from(waveName.trim());
  if (chars.length > MAX_WAVE_NAME || chars.some(isBadChar)) return null;
  const config = defaultWaveConfig();
  if (chars.length > 0) config.wave_name = chars.join("");
  config.producer = producer as Producer;
  config.language = lang;
  return config;
}
