// What the issue panel shows for a PanelState (plan 2, Task 10): the state-to-view mapping as pure
// functions, so that test/app/panelView.test.ts covers it without Forge, and the lists of every code
// the backend can send with the translation key that names it, so that test/app/i18n.test.ts can
// check that each has a text in both languages (ruling F26). The panel itself (index.tsx) only lays
// these out with UI Kit components and decides nothing: every rule is the backend's.
//
// Only types come from src/app and src/engine (`import type`, erased when bundled): the frontend
// bundle holds none of the engine's code or catalogs. The few numbers the panel needs from the
// domain are repeated here, and the test asserts that they equal the domain's.
import type { DecideRefusal } from "../../app/domain/decisions";
import type { DemoStartRefusal, StartRefusal } from "../../app/domain/inputs";
import type { RunErrorCode } from "../../app/domain/messages";
import type { AttachmentInfo, DecisionKind, GateReason, GateState, GateStatus, RecordPageNotice, RunStatus } from "../../app/domain/types";
import type { ContextRefusal, ObjectContext } from "../../app/usecases/objectContext";
import type { DocLink, ObjectDetail } from "../../app/usecases/objectDetail";
import type { Notice, ObjectView, PanelRun, PanelState } from "../../app/usecases/panel";
import type { Finding, FindingSeverity, ObjectChange, ObjectVerdict, Producer } from "../../engine";
import { fmt, formatSize, formatTime, type Lang, langOf, pick } from "../shared/i18n";

/** The domain's MAX_WAVE_NAME (domain/inputs.ts): the wave name field's limit. */
export const WAVE_NAME_MAX = 120;
/** The domain's MAX_COMMENT (usecases/decide.ts): the comment field's limit; the field counts UTF-16 units, so it never exceeds the stored code points. */
export const COMMENT_MAX = 2000;
/** How often the panel reads the state again while a run is queued or running. */
export const POLL_MS = 2000;
/** The most polls of one run: a run older than 17 minutes shows as failed (domain STALE_RUN_MS, final fix wave M10), so 18 minutes cover it. */
export const MAX_POLLS = 540;

// ---- Every code the backend can send, by the union that defines it (a Record, so the compiler reports a missing one) ----

/** Every gate reason; the text is `gate.<reason>`. */
export const GATE_REASONS: Readonly<Record<GateReason, true>> = {
  no_run: true, run_in_progress: true, run_failed: true, run_inconsistent: true, demo_disabled: true, nothing_audited: true, reader_warnings: true, fail_objects: true,
  review_rejected: true, reviews_open: true, cleared: true,
};
/** Every gate status; the lozenge's word is `gate.status.<status>`. */
export const GATE_STATUSES: Readonly<Record<GateStatus, "neutral" | "danger" | "success">> = { none: "neutral", blocked: "danger", cleared: "success" };
/** Every notice of the panel state; the text is `notice.<notice>`. */
export const NOTICES: Readonly<Record<Notice, true>> = {
  demo_data: true, identical_inputs: true, setting_up: true, nothing_audited: true, reader_warnings: true, serializer_warnings: true, attachments_unavailable: true,
};
/**
 * What a resolver can refuse with: the start rules (the demo's own since the final fix wave), the decide
 * rules, the decide use case's own three, the payload check, and the context's (plan 3, Task 4).
 */
export type Refusal =
  | StartRefusal | DemoStartRefusal | DecideRefusal | "unknown_run" | "unknown_object" | "too_many_decisions" | "invalid_input" | ContextRefusal;
/** Every refusal; the text is `refuse.<reason>`. An unknown reason shows `refuse.other`. */
export const REFUSALS: Readonly<Record<Refusal, true>> = {
  not_permitted: true, run_in_progress: true, attachment_not_on_issue: true, not_a_zip: true, attachment_name_too_long: true, too_large: true, demo_disabled: true,
  run_superseded: true, run_not_done: true, not_a_review_object: true, independent_approval_required: true,
  unknown_run: true, unknown_object: true, too_many_decisions: true, invalid_input: true, no_user: true,
};
/** Every code a failed run can carry; the title is `error.<code>`, an unknown code shows `error.unknown`. */
export const RUN_ERRORS: Readonly<Record<RunErrorCode, true>> = {
  invalid_zip: true, upload_too_large: true, decompressed_too_large: true, too_many_members: true, xml_doctype: true,
  unsupported_object_type: true, invalid_config: true, invalid_object_name: true, invalid_source: true,
  attachment_unavailable: true, internal_error: true, run_interrupted: true, run_not_started: true, result_too_large: true,
  object_name_too_long: true,
};
/** The producers in the order of the select; the label is `producer.<producer>` (the engine report's own words). */
export const PRODUCERS: Readonly<Record<Producer, true>> = {
  unknown: true, sap_ccm_agent: true, joule_abap_ai: true, copilot_generic: true, smartshift: true, panaya: true, other: true,
};
/** Verdicts: the word is `verdict.<verdict>` (PASS, REVIEW, FAIL in both languages), never the colour alone. */
export const VERDICTS: Readonly<Record<ObjectVerdict, "success" | "warning" | "danger">> = { pass: "success", review: "warning", fail: "danger" };
/** Finding severities: `severity.<severity>`. */
export const SEVERITIES: Readonly<Record<FindingSeverity, "danger" | "warning" | "neutral">> = { fail: "danger", review: "warning", info: "neutral" };
/** Object changes: `change.<change>`. */
export const CHANGES: Readonly<Record<ObjectChange, true>> = { changed: true, new: true, deleted: true, unchanged: true };
/** Match confidences: `match.<confidence>`. */
export const MATCHES: Readonly<Record<NonNullable<Finding["match_confidence"]>, true>> = { exact: true, unique: true, ambiguous: true, unmatched: true };
/** What the decision column says: a decision of a REVIEW object, or why there is none. */
export type DecisionState = DecisionKind | "open" | "not_needed" | "new_run";
export const DECISION_STATES: Readonly<Record<DecisionState, "success" | "danger" | "warning" | null>> = {
  approved: "success", rejected: "danger", open: "warning", not_needed: null, new_run: null,
};

const has = <K extends string>(record: Readonly<Record<K, unknown>>, key: unknown): key is K => typeof key === "string" && Object.hasOwn(record, key);

/** The key of a gate reason, a notice, a refusal or a run error; unknown codes take the fallback. */
export const gateKey = (reason: string): string => (has(GATE_REASONS, reason) ? `gate.${reason}` : "gate.run_failed");
export const noticeKey = (n: Notice): string => `notice.${n}`;
export const refusalKey = (reason: unknown): string => (has(REFUSALS, reason) ? `refuse.${reason}` : "refuse.other");
export const errorKey = (code: string | null): string => (has(RUN_ERRORS, code) ? `error.${code}` : "error.unknown");
export const producerKey = (p: string): string => (has(PRODUCERS, p) ? `producer.${p}` : "producer.unknown");
export const verdictKey = (v: string): string => `verdict.${has(VERDICTS, v) ? v : "fail"}`;
/** A verdict outside the type shows as FAIL, as the gate counts it (fail closed). */
export const verdictAppearance = (v: string): "success" | "warning" | "danger" => (has(VERDICTS, v) ? VERDICTS[v] : "danger");
export const severityKey = (s: string): string => `severity.${has(SEVERITIES, s) ? s : "fail"}`;
export const severityAppearance = (s: string): "danger" | "warning" | "neutral" => (has(SEVERITIES, s) ? SEVERITIES[s] : "danger");
export const changeKey = (c: string): string => (has(CHANGES, c) ? `change.${c}` : "change.changed");
export const matchKey = (m: string | null): string | null => (has(MATCHES, m) ? `match.${m}` : null);

/** The translation function's shape: Forge's `t(key)`. */
export type T = (key: string) => string;

// ---- The panel's phases ----

export type Phase = "setting_up" | "no_run" | "in_progress" | "failed" | "done";

/** Which of the panel's states the reader sees. A status outside the type shows as failed (fail closed). */
export function phaseOf(state: Pick<PanelState, "ready" | "run">): Phase {
  if (!state.ready) return "setting_up";
  const status: RunStatus | string | undefined = state.run?.status;
  if (!state.run) return "no_run";
  if (status === "queued" || status === "running") return "in_progress";
  if (status === "done") return "done";
  return "failed";
}

export const isActive = (state: Pick<PanelState, "ready" | "run">): boolean => phaseOf(state) === "in_progress";

/** The gate line: the lozenge's word and appearance, and the reason's text with its counts. */
export function gateLine(gate: GateState, t: T): { status: string; appearance: "neutral" | "danger" | "success"; text: string } {
  const status = has(GATE_STATUSES, gate.status) ? gate.status : "blocked";
  return {
    status: t(`gate.status.${status}`),
    appearance: GATE_STATUSES[status],
    text: fmt(t(gateKey(gate.reason)), { fails: gate.fails, rejected: gate.rejected, open: gate.openReviews }),
  };
}

/** The notices the panel shows as messages, in the state's order; `setting_up` has its own screen. */
export function shownNotices(state: Pick<PanelState, "notices">): Notice[] {
  return state.notices.filter((n) => n !== "setting_up");
}

/** The failed run's text in the reader's language: the engine's message and what to do, as executeRun stored them. */
export function runErrorText(run: Pick<PanelRun, "errorEn" | "errorDe">, lang: Lang): string {
  return pick(lang, run.errorEn, run.errorDe);
}

/**
 * The demo actions on offer (ruling F4a): none while the project does not allow demo runs (final fix
 * wave, I1); else step 1 always, and step 2 once the current run is a finished demo run, i.e. step 1
 * is done (or step 2 itself, which can be run again). The panel knows only the current run, so after
 * a run on attachments step 2 is offered again only after step 1.
 */
export function demoSteps(state: Pick<PanelState, "run" | "demoRunsAllowed">): (1 | 2)[] {
  if (state.demoRunsAllowed !== true) return [];
  const run = state.run;
  return run && run.isDemo && run.status === "done" && (run.demoStep === 1 || run.demoStep === 2) ? [1, 2] : [1];
}

/** The run's description lines: when and by whom it started is laid out by the panel; these are the texts. */
export function runLines(run: PanelRun, t: T, locale: string): { started: string; archives: string; wave: string; demoStep: string | null } {
  return {
    started: fmt(t("run.started"), { time: formatTime(run.startedAt, locale) }),
    archives: fmt(t("run.archives"), { before: run.oldName, after: run.newName }),
    wave: fmt(t("run.wave"), { wave: run.waveName, producer: t(producerKey(run.producer)) }),
    demoStep: run.isDemo && run.demoStep !== null ? fmt(t("run.demo_step"), { step: run.demoStep }) : null,
  };
}

// ---- The result ----

/** Objects per verdict, and the open reviews among them. */
export function verdictTally(objects: readonly Pick<ObjectView, "verdict" | "decision">[]): { total: number; fail: number; review: number; pass: number; open: number } {
  const tally = { total: objects.length, fail: 0, review: 0, pass: 0, open: 0 };
  for (const o of objects) {
    if (o.verdict === "pass") tally.pass += 1;
    else if (o.verdict === "review") {
      tally.review += 1;
      if (o.decision === null) tally.open += 1;
    } else tally.fail += 1;
  }
  return tally;
}

/**
 * Whether an object is a file of a type the engine does not compare, present on both sides: the engine
 * calls it "unchanged" without having compared its content, so the panel says "not compared" (final fix
 * wave, M5; the engine is not changed).
 */
export const notCompared = (o: Pick<ObjectView, "objType" | "change">): boolean => o.objType === "UNKNOWN" && o.change === "unchanged";

/** The summary lines of a done run: objects per verdict, the changes and the findings of the wave statistics; the files not compared are counted apart from the unchanged objects. */
export function summaryLines(state: Pick<PanelState, "objects" | "stats">, t: T): string[] {
  const v = verdictTally(state.objects);
  const lines = [fmt(t("summary.objects"), { total: v.total, fail: v.fail, review: v.review, pass: v.pass })];
  const s = state.stats;
  if (s) {
    const unknown = state.objects.filter(notCompared).length;
    lines.push(fmt(t("summary.changes"), {
      changed: s.objects_changed, new: s.objects_new, deleted: s.objects_deleted, unchanged: Math.max(0, s.objects_unchanged - unknown), notCompared: unknown,
      notAudited: s.objects_not_audited,
    }));
    lines.push(fmt(t("summary.findings"), { fail: s.findings_fail, review: s.findings_review, info: s.findings_info }));
  }
  return lines;
}

/** What the decision column shows for an object: its latest decision when REVIEW, else why none is needed. */
export function decisionState(o: Pick<ObjectView, "verdict" | "decision"> & Partial<Pick<ObjectView, "approvalNotCounted">>): DecisionState {
  if (o.verdict === "pass") return "not_needed";
  if (o.verdict !== "review") return "new_run";
  // an approval the gate does not count (independent approval) leaves the object open
  if (o.decision === "approved" && o.approvalNotCounted === true) return "open";
  return o.decision ?? "open";
}

/** The findings column: the counts per severity that are not zero, or the not-audited mark, or none. */
export function findingCounts(o: Pick<ObjectView, "fails" | "reviews" | "infos" | "notAudited">, t: T): string {
  if (o.notAudited) return t("table.not_audited");
  const parts: string[] = [];
  if (o.fails > 0) parts.push(`${o.fails} ${t("severity.fail")}`);
  if (o.reviews > 0) parts.push(`${o.reviews} ${t("severity.review")}`);
  if (o.infos > 0) parts.push(`${o.infos} ${t("severity.info")}`);
  return parts.length > 0 ? parts.join(" \u00b7 ") : t("table.none");
}

/** A run's id as the panel names it: its first eight characters, as the record's file name does (recordFileName). */
export const shortRunId = (runId: string): string => runId.slice(0, 8);

/**
 * The mark of a decision carried over from an earlier run (plan 3, Task 5, ruling F14): "carried over
 * from run" and that run's short id; null for a decision made in this run (or none).
 */
export const carriedText = (carriedFrom: string | null | undefined, t: T): string | null =>
  carriedFrom === null || carriedFrom === undefined || carriedFrom === "" ? null : fmt(t("decision.carried"), { id: shortRunId(carriedFrom) });

/**
 * The self-approval line of a decision (cut B exit check, the Task 5 review's minor): none when it was
 * no self-approval; for a decision made in this run, that the person who started the run decided; for a
 * carried one, "Self-approval in run" and the short id of the run it was made in, since its flag says
 * that the decider started that run, not this one.
 */
export const selfApprovalText = (d: { selfApproval: boolean; carriedFrom: string | null | undefined }, t: T): string | null => {
  if (!d.selfApproval) return null;
  return d.carriedFrom === null || d.carriedFrom === undefined || d.carriedFrom === ""
    ? t("notice.self_approval")
    : fmt(t("decision.self_carried"), { id: shortRunId(d.carriedFrom) });
};

/**
 * The second line of an object cell: its type and its change, or "not compared" for a file the engine
 * does not compare (M5), and, when its latest decision was carried over from an earlier run (plan 3,
 * Task 5, ruling F14), that mark, so that the row never shows a carried decision as one made in this run.
 */
export const objectSubline = (o: Pick<ObjectView, "objType" | "change"> & Partial<Pick<ObjectView, "carriedFrom">>, t: T): string => {
  const line = `${o.objType} \u00b7 ${t(notCompared(o) ? "change.not_compared" : changeKey(o.change))}`;
  const carried = carriedText(o.carriedFrom, t);
  return carried === null ? line : `${line} \u00b7 ${carried}`;
};

/**
 * Whether the panel shows, under the objects, that independent approval keeps a person from deciding
 * (final fix wave, M9): the project has it on, the done run is no demo run, a REVIEW object still
 * waits for an approval, and the reader may not decide anything in the run. The line says the rule
 * in general (it is also true for a reader who lacks the permission); a reader who may decide does
 * not see it. Display only: the backend decides who may decide.
 */
export function independentApprovalLine(state: Pick<PanelState, "independentApproval" | "can" | "run" | "objects">): boolean {
  const run = state.run;
  if (!state.independentApproval || state.can.decide || run === null || run.status !== "done" || run.isDemo) return false;
  return state.objects.some((o) => o.verdict === "review" && (o.decision !== "approved" || o.approvalNotCounted));
}

/** The look of the acknowledgement notice: information once the run is acknowledged (either kind), a warning before. */
export const acknowledgedAppearance = (notice: string): "information" | "warning" =>
  notice === "notice.acknowledged" || notice === "notice.acknowledged_reader_warnings" ? "information" : "warning";

/**
 * The line under the objects that says how many approvals the gate does not count (independent approval; fix
 * round of 2026-12, G2): the REVIEW rows whose approval does not count, and the acknowledgement when its approval
 * does not. Null when none, so that nothing is shown.
 */
export function notCountedLine(state: { objects: readonly Pick<ObjectView, "verdict" | "approvalNotCounted">[]; waveAck: { approvalNotCounted: boolean } | null }, t: T): string | null {
  const n = state.objects.filter((o) => o.verdict === "review" && o.approvalNotCounted).length + (state.waveAck?.approvalNotCounted === true ? 1 : 0);
  return n === 0 ? null : fmt(t("notice.approvals_not_counted"), { n });
}

/**
 * The mark under a history entry's decision: an approval that was a self-approval (the person who started that
 * run approved it). Whether the gate of that work item counted it depends on its project's setting at that
 * time, which the history does not know, so only the fact is shown.
 */
export const historyDecisionNote = (h: { decision: DecisionKind | null; selfApproval: boolean }, t: T): string | null =>
  h.decision === "approved" && h.selfApproval ? t("decision.self") : null;

// ---- The wave-level acknowledgement (ruling F1) ----

/** The decision key of the acknowledgement: the domain's WAVE_ACK_OBJ_TYPE and WAVE_ACK_OBJ_NAME, repeated here (the test asserts that they agree). */
export const WAVE_ACK_TYPE = "UNKNOWN";
export const WAVE_ACK_NAME = "";

/** The decide payload that acknowledges the run `runId`: an approval of the acknowledgement key, with the comment. */
export function waveAckPayload(runId: string, comment: string): { runId: string; objType: string; objName: string; decision: "approved"; comment: string } {
  return { runId, objType: WAVE_ACK_TYPE, objName: WAVE_ACK_NAME, decision: "approved", comment };
}

/**
 * What the acknowledgement area shows (final fix wave, M2; for a run that audited nothing or whose archive
 * reader reported warnings, `kind`, which defaults to nothing audited): before the approval, the notice with
 * its call to action, the controls when the reader may acknowledge, else the refusal; after it, a short
 * "acknowledged" notice in place of the call to action, and the line of the decision (who and when)
 * whenever a decision is recorded. An approval that the gate does not count (`approvalNotCounted`, fix round
 * of 2026-12) is no acknowledgement: the call to action stays, and `notCounted` says why.
 */
export function waveAckArea(ack: Pick<NonNullable<PanelState["waveAck"]>, "decision" | "decide"> & Partial<Pick<NonNullable<PanelState["waveAck"]>, "kind" | "approvalNotCounted">>):
  {
    notice: "notice.nothing_audited" | "notice.acknowledged" | "notice.reader_warnings" | "notice.acknowledged_reader_warnings";
    decisionLine: boolean; controls: boolean; refusal: string | null; notCounted: boolean;
  } {
  const notCounted = ack.decision === "approved" && ack.approvalNotCounted === true;
  const acknowledged = ack.decision === "approved" && !notCounted;
  const readerWarnings = ack.kind === "reader_warnings";
  return {
    notice: acknowledged
      ? (readerWarnings ? "notice.acknowledged_reader_warnings" : "notice.acknowledged")
      : (readerWarnings ? "notice.reader_warnings" : "notice.nothing_audited"),
    decisionLine: ack.decision !== null,
    controls: !acknowledged && ack.decide.ok,
    refusal: !acknowledged && !ack.decide.ok ? refusalKey(ack.decide.reason) : null,
    notCounted,
  };
}

/** A row key that is unique per object of a run (names compare exactly, so type and name). */
export const rowKey = (o: Pick<ObjectView, "objType" | "objName">): string => `${o.objType}:${o.objName}`;

// ---- The start form ----

/** How an attachment is offered: its name, size and upload time, so that two files of one name can be told apart. */
export function attachmentLabel(a: AttachmentInfo, locale: string): string {
  const parts = [a.filename, formatSize(a.size, langOf(locale)), formatTime(a.created, locale)].filter((p) => p !== "");
  return parts.join(" \u00b7 ");
}

/** A character a one-line name must not hold, as the domain's buildWaveConfig refuses it: a control, a line separator, half a surrogate pair. */
function isBadChar(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || (c >= 0xd800 && c <= 0xdfff);
}

export interface StartSelection { before: string | null; after: string | null; waveName: string; producer: Producer }

/**
 * Whether the start button may be pressed, and the payload it sends: both attachments chosen among
 * the offered ones, a wave name the backend accepts (trimmed, one line, at most WAVE_NAME_MAX
 * characters). The backend checks all of this again.
 */
export function startPayload(state: Pick<PanelState, "attachments">, sel: StartSelection):
  { oldAttachmentId: string; newAttachmentId: string; waveName: string; producer: Producer } | null {
  const ids = new Set(state.attachments.map((a) => a.id));
  if (!sel.before || !sel.after || !ids.has(sel.before) || !ids.has(sel.after)) return null;
  const name = sel.waveName.trim();
  const chars = Array.from(name);
  if (chars.length > WAVE_NAME_MAX || chars.some(isBadChar)) return null;
  return { oldAttachmentId: sel.before, newAttachmentId: sel.after, waveName: name, producer: sel.producer };
}

/** A holder that the change handlers write and a press reads; a React ref has this shape. */
export interface Latest<V> { current: V }

/**
 * A press handler that reads the holder when the button is pressed. UI Kit runs the press callback
 * of the render the host last received; right after typing, that render's closure can predate the
 * last change events (on the demo site a run started that way was named "Bul" instead of "Bulk 19
 * MB pair"). The change events reach the app before the press, so a holder written on every change
 * and read on the press has the field's whole text.
 */
export function readOnPress<V>(latest: Latest<V>, act: (value: V) => void): () => void {
  return () => act(latest.current);
}

/** The start button's press: the payload of the selection at the moment of the press, if any. */
export function startOnPress(
  state: Pick<PanelState, "attachments">,
  latest: Latest<StartSelection>,
  onStart: (payload: NonNullable<ReturnType<typeof startPayload>>) => void,
): () => void {
  return readOnPress(latest, (sel) => {
    const payload = startPayload(state, sel);
    if (payload) onStart(payload);
  });
}

// ---- The object detail ----

/** A finding's location: its file and line range. */
export function locationText(f: Finding, t: T): string {
  const { file, line_start: start, line_end: end } = f.evidence;
  if (!file) return "";
  if (start <= 0) return file;
  return end > start ? fmt(t("detail.lines"), { file, start, end }) : fmt(t("detail.line"), { file, line: start });
}

/** The documentation links of a finding, from the detail's resolved catalog entries, in the finding's order. */
export function findingDocs(f: Pick<Finding, "anchors">, docs: readonly DocLink[], lang: Lang): { key: string; label: string; url: string }[] {
  const byKey = new Map(docs.map((d) => [d.key, d]));
  const out: { key: string; label: string; url: string }[] = [];
  for (const key of new Set(f.anchors)) {
    const d = byKey.get(key);
    if (d) out.push({ key, label: pick(lang, d.labelEn, d.labelDe), url: d.url });
  }
  return out;
}

/** The decision area of the object modal: the controls when the reader may decide, a refusal text, or a line for a PASS object. */
export function decideArea(detail: Pick<ObjectDetail, "object" | "decide">): { kind: "controls" } | { kind: "refusal"; key: string } | { kind: "pass" } {
  if (detail.decide.ok) return { kind: "controls" };
  if (detail.object.verdict === "pass" && detail.decide.reason === "not_a_review_object") return { kind: "pass" };
  return { kind: "refusal", key: refusalKey(detail.decide.reason) };
}

/** A list of sizes typed into a developer field, separated by commas, semicolons or blanks (the sweep of plan 3, Task 6; `diag` checks each). */
export const sizeList = (text: string): number[] => text.split(/[\s,;]+/).filter((x) => x !== "").map(Number);

/**
 * The text of an input event of a Textfield or TextArea: `event.target.value` when it is a string,
 * else "". The panel's text fields are uncontrolled (`defaultValue`, never `value`): UI Kit renders
 * through the bridge, so a controlled field whose value makes a round trip through the app's state
 * on every keystroke loses keystrokes when the reader types fast (SITE step 4 of plan 2, Task 10).
 * Each change event carries the field's whole text, so the last one read is the field's text.
 */
export function inputValue(event: unknown): string {
  const target: unknown = typeof event === "object" && event !== null ? (event as { target?: unknown }).target : undefined;
  const value: unknown = typeof target === "object" && target !== null ? (target as { value?: unknown }).value : undefined;
  return typeof value === "string" ? value : "";
}

/** The work item link of a history entry: Jira's own browse path on the site. */
export const browsePath = (issueKey: string): string => `/browse/${encodeURIComponent(issueKey)}`;

// ---- The acceptance record (plan 2, Task 13) ----

/**
 * The most polls after a record was asked for: 90 of POLL_MS, three minutes (plan 3, Task 3, ruling F9:
 * the wait includes the Confluence page; on the site a 1,000-object record, a 2.7 MB page, took 39 s in
 * the job and 66 s to the panel's link, and a page at the 4.5 MB budget is larger). A demo record is
 * attached within seconds.
 */
export const RECORD_MAX_POLLS = 90;

/** The record's file name as the backend writes it (domain/record.ts recordFilename; the test asserts that they agree). */
export const recordFileName = (runId: string): string => `drift-gate-record-${runId.slice(0, 8)}.md`;

/** The path of an attachment's content on the site (Jira's REST endpoint, which the reader's browser session may open). */
export const attachmentPath = (attachmentId: string): string => `/rest/api/3/attachment/content/${encodeURIComponent(attachmentId)}`;

/** The text of a refused record request: editing is all it needs, so `not_permitted` has its own text; the rest are the refusals' texts. */
export const recordRefusalKey = (reason: unknown): string => (reason === "not_permitted" ? "record.not_permitted" : refusalKey(reason));

/**
 * The line the record section shows about Confluence (plan 3, Task 1; ruling F21): the not-connected
 * text while the backend says Confluence is not connected (ruling F25), next to the record and not
 * among the notices at the top; once it is connected, the no-space text while the work item's project
 * has no space (plan 3, Task 3), else none. A value outside the type counts as not connected, as the
 * record is then the Markdown file alone.
 */
export const recordConfluenceKey = (state: Pick<PanelState, "confluence" | "confluenceSpace">): string | null =>
  state.confluence !== "connected" ? "notice.confluence_not_connected" : state.confluenceSpace === true ? null : "notice.confluence_no_space";

/**
 * Every notice a record job leaves on the run (domain/types.ts RecordPageNotice; plan 3, Task 3) with
 * the key of its line in the record section: "" (the page was written in full, or none was to be) has
 * none. A Record over the union, so that the compiler reports a missing one.
 */
export const RECORD_NOTICES: Readonly<Record<RecordPageNotice, string | null>> = {
  "": null,
  page_pending: "record.page_pending",
  confluence_failed: "notice.confluence_failed",
  link_failed: "notice.confluence_link_failed",
  page_too_large: "notice.page_too_large",
  page_without_excerpts: "notice.page_without_excerpts",
  page_findings_only: "notice.page_findings_only",
  record_conflict: "notice.record_conflict",
};

/** The key of the run's record notice, or null for none and for a notice outside the type (it is informational). */
export const recordNoticeKey = (run: Pick<PanelRun, "recordNotice">): string | null =>
  has(RECORD_NOTICES, run.recordNotice) ? RECORD_NOTICES[run.recordNotice] : null;

/** Whether a record notice says that something failed (shown as a warning) rather than how the page was written. */
export const recordNoticeIsWarning = (run: Pick<PanelRun, "recordNotice">): boolean =>
  run.recordNotice === "confluence_failed" || run.recordNotice === "link_failed" || run.recordNotice === "page_too_large" || run.recordNotice === "record_conflict";

/**
 * The record page's link as the panel may open it: the link Confluence answered (stored, never built
 * from the title, plan 3, Task 1's site check) when it is an `https://` link or a path on the site;
 * null for none and for anything else, so that a stored value can never be a script or another
 * scheme's link.
 */
export function recordPageLink(run: Pick<PanelRun, "recordPageUrl">): string | null {
  return siteLink(run.recordPageUrl);
}

/** `url` when it is an `https://` link or a path on the site, null for anything else (another scheme, a protocol-relative link, not a string). */
export function siteLink(url: unknown): string | null {
  if (typeof url !== "string") return null;
  return url.startsWith("https://") || (url.startsWith("/") && !url.startsWith("//")) ? url : null;
}

// ---- The Context tab (plan 3, Task 4) ----

/** One part of the Context tab: its hits, or the key of the text that stands in their place. */
export type ContextPart = { kind: "hits" } | { kind: "text"; key: string };

/**
 * What the Context tab shows (ruling F15: other work items and Confluence pages only; the object's own
 * history is the History tab). Nothing searched (no term): the line `context.not_searched` for the work
 * items, and for the pages the not-connected line or nothing. Searched: for the work items the hits,
 * `context.jira_failed` or `context.issues_none`; for the pages the hits, `context.confluence_not_connected`
 * (the tab still shows the work items, and never fails, when Confluence is not connected),
 * `context.pages_failed` or `context.pages_none`.
 */
export interface ContextView { searched: boolean; issues: ContextPart; pages: ContextPart | null }

export function contextView(c: Pick<ObjectContext, "term" | "issues" | "pages" | "confluence" | "jira">): ContextView {
  const notConnected: ContextPart = { kind: "text", key: "context.confluence_not_connected" };
  if (c.term === null) {
    return { searched: false, issues: { kind: "text", key: "context.not_searched" }, pages: c.confluence === "not_connected" ? notConnected : null };
  }
  const issues: ContextPart = c.jira === "failed"
    ? { kind: "text", key: "context.jira_failed" }
    : c.issues.length === 0 ? { kind: "text", key: "context.issues_none" } : { kind: "hits" };
  const pages: ContextPart = c.confluence === "not_connected"
    ? notConnected
    : c.confluence === "failed"
      ? { kind: "text", key: "context.pages_failed" }
      : c.pages.length === 0 ? { kind: "text", key: "context.pages_none" } : { kind: "hits" };
  return { searched: true, issues, pages };
}

/** Every key contextView can name (test/app/i18n.test.ts checks that each has a text in both languages). */
export const CONTEXT_TEXTS = [
  "context.not_searched", "context.jira_failed", "context.issues_none", "context.confluence_not_connected", "context.pages_failed", "context.pages_none",
] as const;

/** While a record is awaited: the attachment id the run held when it was asked for, and the polls made since. */
export interface RecordWait { before: string | null; polls: number }

/**
 * What the panel does next while a record is awaited, given the run now: `arrived` once the run holds
 * an attachment id other than the one before (a new file) and no record page is being written (plan 3,
 * Task 3, ruling F9: the notice `page_pending`), `gave_up` after RECORD_MAX_POLLS polls, `poll`
 * otherwise.
 */
export function recordWaitStep(wait: RecordWait, run: Pick<PanelRun, "recordAttachmentId" | "recordNotice"> | null): "arrived" | "gave_up" | "poll" {
  const current = run?.recordAttachmentId ?? null;
  if (current !== null && current !== wait.before && run?.recordNotice !== "page_pending") return "arrived";
  if (wait.polls >= RECORD_MAX_POLLS) return "gave_up";
  return "poll";
}
