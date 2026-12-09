// The issue panel's state (plan 2, Task 7; spec 5.3 items 3 to 5, 5.9): the work item's current run
// as the gate sees it, its gate, its objects with their latest decisions, the notices, and what the
// reader may do. Read-only: nothing here writes. The panel (Task 10) renders this state and decides
// nothing itself. No Forge import (test/app/layering.test.ts).
import type { Producer, WaveAudit } from "../../engine";
import { checkDecide, waveAckTarget } from "../domain/decisions";
import type { DecideRefusal, WaveAckTarget } from "../domain/decisions";
import { approvalNotCounted, auditedSomething, computeGate, hasReaderWarnings, latestDecisions, objectKey, WAVE_ACK_KEY } from "../domain/gate";
import { checkMayStart, isZipName } from "../domain/inputs";
import { checkRecord } from "../domain/record";
import type { Actor, AttachmentInfo, Decision, DecisionKind, GateState, IssueRef, ObjectRow, Run, Settings } from "../domain/types";
import type { Deps } from "../ports";
import { errorFields, readCurrentRun } from "./common";

/**
 * One object of the current run with its latest decision in that run; the nulls and false when it has
 * none. `carriedFrom` (plan 3, Task 5, ruling F14): the run the latest decision was made in when it was
 * carried over into this run, else null, so that the panel never shows a carried decision as one made
 * in this run. `approvalNotCounted` (fix round of 2026-12, G2): the latest decision is an approval that the
 * gate does not count, because independent approval is on in the work item's project now and the person
 * who started the run made it; the object is an open review again.
 */
export interface ObjectView extends ObjectRow {
  decision: DecisionKind | null; decidedBy: string | null; decidedAt: string | null; selfApproval: boolean; carriedFrom: string | null;
  approvalNotCounted: boolean;
}

/**
 * What the panel tells the reader besides the gate. `nothing_audited`: the done run audited no object
 * (ruling F1); the panel shows `serializerWarnings` with it, which are then the archive reader's own.
 * `reader_warnings` (fix round of 2026-12, G1): a done run that audited something has warnings of the
 * archive reader itself (files left out or unreadable), which need the wave acknowledgement; the panel
 * shows the list with it, as with `nothing_audited`. `serializer_warnings`: a done run that audited
 * something has serializer warnings and no reader warning (so only format-drift notes); not given together
 * with `nothing_audited` or `reader_warnings`, which show the same list.
 * `attachments_unavailable` (plan 2, Task 10, the Task 9 review's carry): the app could not read the
 * work item's attachments, so the panel offers none; everything else is shown as usual, and a demo
 * run, which reads no attachment, may still be started.
 */
export type Notice = "demo_data" | "identical_inputs" | "setting_up" | "nothing_audited" | "reader_warnings" | "serializer_warnings" | "attachments_unavailable";

/** Whether the reader may decide, and if not why (the refusal the panel shows). */
export type DecideCheck = { ok: true } | { ok: false; reason: DecideRefusal };

/**
 * The wave-level acknowledgement of a done run that audited nothing (ruling F1) or whose archive reader
 * reported warnings (`kind`; fix round of 2026-12, G1): its latest decision, whether that is an approval the
 * gate does not count (`approvalNotCounted`, as for an object), and whether the reader may decide it. The
 * panel offers it in place of the objects' decisions.
 */
export interface WaveAckView {
  kind: "nothing_audited" | "reader_warnings"; decision: DecisionKind | null; decidedBy: string | null; decidedAt: string | null; selfApproval: boolean;
  approvalNotCounted: boolean; decide: DecideCheck;
}

/**
 * The run fields the panel shows. `demoStep` beyond the brief: the panel offers demo step 2 after step 1 (ruling F4a).
 * `waveName` and `producer` (plan 2, Task 10): the configuration's two typed values, which the panel shows with
 * the run; the producer as declared, never verified. `recordPageUrl` and `recordNotice` (plan 3, Task 3): the
 * record page's link and what the last record job says about the page.
 */
export type PanelRun = Pick<
  Run,
  | "id" | "status" | "isDemo" | "demoStep" | "startedBy" | "startedAt" | "finishedAt" | "oldName" | "newName" | "waveVerdict" | "errorCode"
  | "errorEn" | "errorDe" | "recordAttachmentId" | "recordPageId" | "recordPageUrl" | "recordNotice" | "catalogVersion" | "engineVersion"
> & { waveName: string; producer: Producer };

export interface PanelState {
  /** False while the store's schema is not there: the panel says it is setting up, and nothing else was read. */
  ready: boolean;
  gate: GateState;
  /** The work item's latest run through effectiveRun (a run that never reported back shows as failed), or null. */
  run: PanelRun | null;
  /** The done run's wave statistics, or null. */
  stats: WaveAudit["stats"] | null;
  /** The done run's objects, FAIL first, then REVIEW, then PASS, each in the engine's order (`seq`); empty for any other run. */
  objects: ObjectView[];
  /** The work item's attachments whose names say ZIP: what the before and after selects offer; empty when they could not be read. */
  attachments: AttachmentInfo[];
  /** The acknowledgement when the current run is done and audited nothing or its reader reported warnings, else null. */
  waveAck: WaveAckView | null;
  /** The done run's serializer warnings in both languages, as stored (a cut list ends with its count line); empty otherwise. */
  serializerWarnings: { en: string[]; de: string[] };
  /**
   * `start`: the reader may start a run now. `decide`: the reader may decide something in the current
   * run now. `record` (plan 2, Task 13): the reader may have the current run's acceptance record
   * attached (domain/record.ts checkRecord: a done run and the permission to edit the work item).
   */
  can: { start: boolean; decide: boolean; record: boolean };
  /** The project's setting: the person who started a run may not decide on it (the demo run is exempt). */
  independentApproval: boolean;
  /**
   * The project's setting "Allow demo runs" (final fix wave, I1, on by default): while it is off the
   * panel offers no demo, and a demo run never clears the gate (gate reason `demo_disabled`).
   */
  demoRunsAllowed: boolean;
  notices: Notice[];
  /**
   * Whether Confluence is connected to this installation (plan 3, Task 1): the backend's
   * ConfluenceGateway.connected(), never the frontend's product context (ruling F25), in every phase.
   * While it is not connected the panel says so next to the acceptance record (ruling F21), and the
   * record is the Markdown attachment alone.
   */
  confluence: ConfluenceState;
  /**
   * Whether the work item's project has a Confluence space for the record page (plan 3, Task 3; ruling
   * F21: while Confluence is connected and no space is chosen, the panel says that the record is the
   * Markdown file alone). False in the setting-up state, which reads no settings.
   */
  confluenceSpace: boolean;
}

/** Whether Confluence is connected to the app's installation. */
export type ConfluenceState = "connected" | "not_connected";

/** FAIL first, then REVIEW, then PASS; a verdict outside the type sorts with FAIL, as the gate counts it (fail closed). */
const VERDICT_RANK: Readonly<Record<string, number>> = { fail: 0, review: 1, pass: 2 };
const rank = (o: ObjectRow): number => (Object.hasOwn(VERDICT_RANK, o.verdict) ? VERDICT_RANK[o.verdict]! : 0);

const NO_GATE: GateState = computeGate(null, [], [], { demoRunsAllowed: true, independentApproval: true });

/**
 * The panel's state for `actor` on `issue`. When the store's schema is not there, only that is read:
 * the state is `ready: false` with the gate `none` and the notice `setting_up`. Otherwise the current
 * run is read through readCurrentRun (the same reader as the gate's), with the project's settings and
 * the work item's attachments; the done run's header (statistics, warnings) is read with it. Attachments that cannot be read (Jira refuses the app, or cannot be
 * reached) do not fail the panel: the failure is logged (`attachments_unreadable`, ruling F18), the
 * panel offers no attachment and carries the notice `attachments_unavailable`. A store that cannot be
 * read still fails the call: without it there is no gate to show. Whether Confluence is connected is
 * read first, from the installation's contexts (no request), so the setting-up state carries it too.
 */
export async function getPanelState(deps: Deps, actor: Actor, issue: IssueRef): Promise<PanelState> {
  const confluence: ConfluenceState = deps.confluence.connected() ? "connected" : "not_connected";
  if (!(await deps.store.ready())) return settingUp(confluence);
  const now = deps.clock.now();
  const [current, settings, attachments] = await Promise.all([
    readCurrentRun(deps, issue, now, { header: true }), deps.store.getSettings(issue.projectId), readAttachments(deps, issue),
  ]);
  const { run, rows, decisions, gate, rules } = current;
  const done = run !== null && run.status === "done" ? run : null;
  const latest = latestDecisions(decisions);
  const nothingAudited = done !== null && !auditedSomething(rows);
  const readerWarnings = done !== null && hasReaderWarnings(done);
  const ackTarget = done && (nothingAudited || readerWarnings) ? waveAckTarget(done, rows) : null;
  const notCounted = (d: Decision | undefined): boolean => done !== null && approvalNotCounted(done, d, rules);
  const header = done ? current.header : null;
  const serializerWarnings = { en: [...(header?.footer.serializer_warnings_en ?? [])], de: [...(header?.footer.serializer_warnings_de ?? [])] };

  const notices: Notice[] = [];
  if (run?.isDemo) notices.push("demo_data");
  if (done?.identicalInputs) notices.push("identical_inputs");
  if (nothingAudited) notices.push("nothing_audited");
  else if (readerWarnings) notices.push("reader_warnings");
  else if (serializerWarnings.en.length > 0 || serializerWarnings.de.length > 0) notices.push("serializer_warnings");
  if (attachments === null) notices.push("attachments_unavailable");

  return {
    ready: true,
    gate,
    run: run ? panelRun(run) : null,
    stats: header ? { ...header.stats } : null,
    objects: rows.map((r) => { const d = latest.get(objectKey(r.objType, r.objName)); return objectView(r, d, notCounted(d)); }).sort((a, b) => rank(a) - rank(b) || a.seq - b.seq),
    attachments: (attachments ?? []).filter((a) => isZipName(a.filename)),
    waveAck: done && ackTarget
      ? waveAckView(nothingAudited ? "nothing_audited" : "reader_warnings", latest.get(WAVE_ACK_KEY), notCounted(latest.get(WAVE_ACK_KEY)), check(actor, done, ackTarget, settings))
      : null,
    serializerWarnings,
    can: {
      start: checkMayStart(actor, run, now).ok,
      decide: done !== null && mayDecideSomething(actor, done, rows, ackTarget, settings),
      // the current run is the latest by construction
      record: done !== null && checkRecord(actor, done, done.id).ok,
    },
    independentApproval: settings.independentApproval,
    demoRunsAllowed: settings.allowDemoRuns,
    notices,
    confluence,
    confluenceSpace: settings.confluenceSpaceId !== null && settings.confluenceSpaceId !== "",
  };
}

function settingUp(confluence: ConfluenceState): PanelState {
  return {
    ready: false, gate: { ...NO_GATE }, run: null, stats: null, objects: [], attachments: [], waveAck: null, serializerWarnings: { en: [], de: [] },
    // nothing was read: independent approval shows its default (on), and nobody may act until the store is there
    can: { start: false, decide: false, record: false }, independentApproval: true, demoRunsAllowed: true, notices: ["setting_up"],
    // not read from the store or Jira: the installation's contexts
    confluence, confluenceSpace: false,
  };
}

/** The work item's attachments, or null when they cannot be read (logged). */
async function readAttachments(deps: Deps, issue: IssueRef): Promise<AttachmentInfo[] | null> {
  try {
    return await deps.jira.listAttachments(issue.id);
  } catch (err) {
    deps.log.error("attachments_unreadable", { issueId: issue.id, issueKey: issue.key, ...errorFields(err) });
    return null;
  }
}

function panelRun(run: Run): PanelRun {
  return {
    id: run.id, status: run.status, isDemo: run.isDemo, demoStep: run.demoStep, startedBy: run.startedBy, startedAt: run.startedAt,
    finishedAt: run.finishedAt, oldName: run.oldName, newName: run.newName, waveVerdict: run.waveVerdict, errorCode: run.errorCode,
    errorEn: run.errorEn, errorDe: run.errorDe, recordAttachmentId: run.recordAttachmentId, recordPageId: run.recordPageId,
    recordPageUrl: run.recordPageUrl, recordNotice: run.recordNotice,
    catalogVersion: run.catalogVersion, engineVersion: run.engineVersion, waveName: run.config.wave_name, producer: run.config.producer,
  };
}

function objectView(row: ObjectRow, d: Decision | undefined, notCounted: boolean): ObjectView {
  return {
    ...row, decision: d?.decision ?? null, decidedBy: d?.accountId ?? null, decidedAt: d?.decidedAt ?? null, selfApproval: d?.selfApproval ?? false,
    carriedFrom: d?.carriedFrom ?? null, approvalNotCounted: notCounted,
  };
}

function waveAckView(kind: WaveAckView["kind"], d: Decision | undefined, notCounted: boolean, decide: DecideCheck): WaveAckView {
  return {
    kind, decision: d?.decision ?? null, decidedBy: d?.accountId ?? null, decidedAt: d?.decidedAt ?? null, selfApproval: d?.selfApproval ?? false,
    approvalNotCounted: notCounted, decide,
  };
}

/** checkDecide in the current run, which is the latest run by construction, without the self-approval flag. */
function check(actor: Actor, run: Run, target: ObjectRow | WaveAckTarget, settings: Settings): DecideCheck {
  const c = checkDecide(actor, run, run.id, target, settings);
  return c.ok ? { ok: true } : { ok: false, reason: c.reason };
}

/** Whether `actor` may decide at least one target of the done run: a REVIEW object, or the acknowledgement. */
function mayDecideSomething(actor: Actor, run: Run, rows: readonly ObjectRow[], ack: WaveAckTarget | null, settings: Settings): boolean {
  const targets: (ObjectRow | WaveAckTarget)[] = rows.filter((r) => r.verdict === "review");
  if (ack) targets.push(ack);
  return targets.some((t) => check(actor, run, t, settings).ok);
}
