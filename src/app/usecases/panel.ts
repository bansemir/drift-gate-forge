// The issue panel's state (plan 2, Task 7; spec 5.3 items 3 to 5, 5.9): the work item's current run
// as the gate sees it, its gate, its objects with their latest decisions, the notices, and what the
// reader may do. Read-only: nothing here writes. The panel (Task 10) renders this state and decides
// nothing itself. No Forge import (test/app/layering.test.ts).
import type { WaveAudit } from "../../engine";
import { checkDecide, waveAckTarget } from "../domain/decisions";
import type { DecideRefusal, WaveAckTarget } from "../domain/decisions";
import { auditedSomething, computeGate, latestDecisions, objectKey, WAVE_ACK_KEY } from "../domain/gate";
import { checkMayStart, isZipName } from "../domain/inputs";
import type { Actor, AttachmentInfo, Decision, DecisionKind, GateState, IssueRef, ObjectRow, Run, Settings } from "../domain/types";
import type { Deps } from "../ports";
import { readCurrentRun } from "./common";

/** One object of the current run with its latest decision in that run; the nulls and false when it has none. */
export interface ObjectView extends ObjectRow { decision: DecisionKind | null; decidedBy: string | null; decidedAt: string | null; selfApproval: boolean }

/**
 * What the panel tells the reader besides the gate. `nothing_audited`: the done run audited no object
 * (ruling F1); the panel shows `serializerWarnings` with it, which are then the archive reader's own.
 * `serializer_warnings`: a done run that audited something has serializer warnings (the reader's and
 * the format-drift notes); not given together with `nothing_audited`, which shows the same list.
 */
export type Notice = "demo_data" | "identical_inputs" | "setting_up" | "nothing_audited" | "serializer_warnings";

/** Whether the reader may decide, and if not why (the refusal the panel shows). */
export type DecideCheck = { ok: true } | { ok: false; reason: DecideRefusal };

/**
 * The wave-level acknowledgement of a done run that audited nothing (ruling F1): its latest decision,
 * and whether the reader may decide it. The panel offers it in place of the objects' decisions.
 */
export interface WaveAckView { decision: DecisionKind | null; decidedBy: string | null; decidedAt: string | null; selfApproval: boolean; decide: DecideCheck }

/** The run fields the panel shows. `demoStep` beyond the brief: the panel offers demo step 2 after step 1 (ruling F4a). */
export type PanelRun = Pick<
  Run,
  | "id" | "status" | "isDemo" | "demoStep" | "startedBy" | "startedAt" | "finishedAt" | "oldName" | "newName" | "waveVerdict" | "errorCode"
  | "errorEn" | "errorDe" | "recordAttachmentId" | "recordPageId" | "catalogVersion" | "engineVersion"
>;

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
  /** The work item's attachments whose names say ZIP: what the before and after selects offer. */
  attachments: AttachmentInfo[];
  /** The acknowledgement when the current run is done and audited nothing, else null. */
  waveAck: WaveAckView | null;
  /** The done run's serializer warnings in both languages, as stored (a cut list ends with its count line); empty otherwise. */
  serializerWarnings: { en: string[]; de: string[] };
  /** `start`: the reader may start a run now. `decide`: the reader may decide something in the current run now. */
  can: { start: boolean; decide: boolean };
  /** The project's setting: the person who started a run may not decide on it (the demo run is exempt). */
  independentApproval: boolean;
  notices: Notice[];
}

/** FAIL first, then REVIEW, then PASS; a verdict outside the type sorts with FAIL, as the gate counts it (fail closed). */
const VERDICT_RANK: Readonly<Record<string, number>> = { fail: 0, review: 1, pass: 2 };
const rank = (o: ObjectRow): number => (Object.hasOwn(VERDICT_RANK, o.verdict) ? VERDICT_RANK[o.verdict]! : 0);

const NO_GATE: GateState = computeGate(null, [], []);

/**
 * The panel's state for `actor` on `issue`. When the store's schema is not there, only that is read:
 * the state is `ready: false` with the gate `none` and the notice `setting_up`. Otherwise the current
 * run is read through readCurrentRun (the same reader as the gate's), with the project's settings and
 * the work item's attachments.
 */
export async function getPanelState(deps: Deps, actor: Actor, issue: IssueRef): Promise<PanelState> {
  if (!(await deps.store.ready())) return settingUp();
  const now = deps.clock.now();
  const [current, settings, attachments] = await Promise.all([
    readCurrentRun(deps, issue.id, now), deps.store.getSettings(issue.projectId), deps.jira.listAttachments(issue.id),
  ]);
  const { run, rows, decisions } = current;
  const gate = computeGate(run, rows, decisions);
  const done = run !== null && run.status === "done" ? run : null;
  const latest = latestDecisions(decisions);
  const nothingAudited = done !== null && !auditedSomething(rows);
  const ackTarget = done && nothingAudited ? waveAckTarget(done.id, rows) : null;
  const header = done?.auditHeader ?? null;
  const serializerWarnings = { en: [...(header?.footer.serializer_warnings_en ?? [])], de: [...(header?.footer.serializer_warnings_de ?? [])] };

  const notices: Notice[] = [];
  if (run?.isDemo) notices.push("demo_data");
  if (done?.identicalInputs) notices.push("identical_inputs");
  if (nothingAudited) notices.push("nothing_audited");
  else if (serializerWarnings.en.length > 0 || serializerWarnings.de.length > 0) notices.push("serializer_warnings");

  return {
    ready: true,
    gate,
    run: run ? panelRun(run) : null,
    stats: header ? { ...header.stats } : null,
    objects: rows.map((r) => objectView(r, latest.get(objectKey(r.objType, r.objName)))).sort((a, b) => rank(a) - rank(b) || a.seq - b.seq),
    attachments: attachments.filter((a) => isZipName(a.filename)),
    waveAck: done && ackTarget ? waveAckView(latest.get(WAVE_ACK_KEY), check(actor, done, ackTarget, settings)) : null,
    serializerWarnings,
    can: { start: checkMayStart(actor, run, now).ok, decide: done !== null && mayDecideSomething(actor, done, rows, ackTarget, settings) },
    independentApproval: settings.independentApproval,
    notices,
  };
}

function settingUp(): PanelState {
  return {
    ready: false, gate: { ...NO_GATE }, run: null, stats: null, objects: [], attachments: [], waveAck: null, serializerWarnings: { en: [], de: [] },
    // nothing was read: independent approval shows its default (on), and nobody may act until the store is there
    can: { start: false, decide: false }, independentApproval: true, notices: ["setting_up"],
  };
}

function panelRun(run: Run): PanelRun {
  return {
    id: run.id, status: run.status, isDemo: run.isDemo, demoStep: run.demoStep, startedBy: run.startedBy, startedAt: run.startedAt,
    finishedAt: run.finishedAt, oldName: run.oldName, newName: run.newName, waveVerdict: run.waveVerdict, errorCode: run.errorCode,
    errorEn: run.errorEn, errorDe: run.errorDe, recordAttachmentId: run.recordAttachmentId, recordPageId: run.recordPageId,
    catalogVersion: run.catalogVersion, engineVersion: run.engineVersion,
  };
}

function objectView(row: ObjectRow, d: Decision | undefined): ObjectView {
  return { ...row, decision: d?.decision ?? null, decidedBy: d?.accountId ?? null, decidedAt: d?.decidedAt ?? null, selfApproval: d?.selfApproval ?? false };
}

function waveAckView(d: Decision | undefined, decide: DecideCheck): WaveAckView {
  return { decision: d?.decision ?? null, decidedBy: d?.accountId ?? null, decidedAt: d?.decidedAt ?? null, selfApproval: d?.selfApproval ?? false, decide };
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
