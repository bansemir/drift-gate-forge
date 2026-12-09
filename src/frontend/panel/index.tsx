// The Drift Gate issue panel (plan 2, Task 10; spec 5.3, 5.6, 5.9). It renders the PanelState that
// getPanel answers and decides nothing itself: what the reader may do is the backend's `can`, every
// action goes through a resolver that checks it again, and the gate is the backend's. States:
// loading; storage being set up; no run (what to attach, the start form, the demo); a run in
// progress (polled every two seconds); a failed run (the stored error text in the reader's language
// and the start form); a done run (the gate, the notices, the objects FAIL first, the object modal,
// the wave-level acknowledgement of ruling F1, the acceptance record of Task 13, and a new start).
// The texts are translation keys in locales/; view.ts maps the state onto them.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForgeReconciler, {
  Button, DynamicTable, I18nProvider, Inline, Label, Link, LoadingButton, Lozenge, SectionMessage, SectionMessageAction, Spinner, Stack, Text,
  TextArea, User, useTranslation,
} from "@forge/react";
import { events } from "@forge/bridge";
import type { DecisionKind } from "../../app/domain/types";
import type { Notice, ObjectView, PanelRun } from "../../app/usecases/panel";
import { fmt, type Lang, langOf } from "../shared/i18n";
import { type DecideAnswer, makeCall, type Panel, type RecordAnswer, type StartAnswer } from "./api";
import { DevControls } from "./DevControls";
import { DecisionLine, ObjectModal } from "./ObjectModal";
import { StartControls } from "./StartControls";
import {
  attachmentPath, COMMENT_MAX, decisionState, DECISION_STATES, demoSteps, findingCounts, gateLine, independentApprovalLine, isActive, notCountedLine, acknowledgedAppearance, MAX_POLLS,
  noticeKey, objectSubline, phaseOf, POLL_MS, inputValue, readOnPress, recordConfluenceKey, recordFileName, recordNoticeIsWarning, recordNoticeKey, recordPageLink,
  recordRefusalKey, type RecordWait, recordWaitStep,
  refusalKey, rowKey,
  runErrorText, runLines, shownNotices, summaryLines, type T, verdictAppearance, verdictKey, errorKey, waveAckArea, waveAckPayload,
} from "./view";

type Load = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; panel: Panel };
type Message = { appearance: "success" | "warning" | "error" | "information"; text: string };
type Busy = "start" | "demo1" | "demo2" | "ack" | null;

const App = () => {
  const i18n = useTranslation();
  const { t } = i18n;
  const locale = i18n.ready ? i18n.locale : "en-US";
  const lang = langOf(locale);
  const call = useMemo(() => makeCall(locale), [locale]);

  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [opened, setOpened] = useState<ObjectView | null>(null);
  const [newRun, setNewRun] = useState(false);
  const [tick, setTick] = useState(0);
  const [pollStopped, setPollStopped] = useState(false);
  const [recordWait, setRecordWait] = useState<RecordWait | null>(null);
  const [recordBusy, setRecordBusy] = useState(false);
  const polls = useRef(0);

  /** Reads the panel state; a failure keeps a state already shown and fails the first load only. */
  const refresh = useCallback(async (): Promise<Panel | null> => {
    try {
      const panel = await call<Panel>("getPanel");
      setLoad({ kind: "ready", panel });
      return panel;
    } catch {
      setLoad((prev) => (prev.kind === "ready" ? prev : { kind: "failed" }));
      return null;
    }
  }, [call]);

  // the first read waits for the translations, so that every call carries the reader's locale
  useEffect(() => {
    if (i18n.ready) void refresh();
  }, [i18n.ready, refresh]);

  // poll every POLL_MS while a run is queued or running, at most MAX_POLLS times per run
  useEffect(() => {
    if (load.kind !== "ready" || !isActive(load.panel)) {
      polls.current = 0;
      return;
    }
    if (polls.current >= MAX_POLLS) {
      setPollStopped(true);
      return;
    }
    const id = setTimeout(() => {
      polls.current += 1;
      void refresh().finally(() => setTick((n) => n + 1));
    }, POLL_MS);
    return () => clearTimeout(id);
  }, [load, tick, refresh]);

  // after a record was asked for: read the state every POLL_MS until the run holds a new record, at most RECORD_MAX_POLLS times
  useEffect(() => {
    if (recordWait === null || load.kind !== "ready") return;
    const step = recordWaitStep(recordWait, load.panel.run);
    if (step !== "poll") {
      setRecordWait(null);
      setMessage(step === "arrived" ? { appearance: "success", text: t("record.done") } : { appearance: "warning", text: t("record.not_arrived") });
      return;
    }
    const id = setTimeout(() => {
      void refresh().finally(() => setRecordWait((w) => (w === null ? null : { ...w, polls: w.polls + 1 })));
    }, POLL_MS);
    return () => clearTimeout(id);
  }, [recordWait, load, refresh]);

  // a change of the work item (an attachment added, for example) reads the state again
  useEffect(() => {
    if (!i18n.ready) return;
    let gone = false;
    let unsubscribe: (() => void) | null = null;
    events.on("JIRA_ISSUE_CHANGED", () => void refresh()).then(
      (s) => (gone ? s.unsubscribe() : (unsubscribe = s.unsubscribe)),
      () => undefined,
    );
    return () => {
      gone = true;
      unsubscribe?.();
    };
  }, [i18n.ready, refresh]);

  const afterStart = (a: StartAnswer) => {
    if (a.ok) {
      setMessage(null);
      setNewRun(false);
      setPollStopped(false);
      polls.current = 0;
    } else setMessage({ appearance: "warning", text: t(refusalKey(a.reason)) });
    return refresh();
  };
  const failed = () => setMessage({ appearance: "error", text: t("panel.action_failed") });

  const start = (payload: Record<string, unknown>) => {
    setBusy("start");
    call<StartAnswer>("startRun", payload).then(afterStart, failed).finally(() => setBusy(null));
  };
  const demo = (step: 1 | 2) => {
    setBusy(step === 2 ? "demo2" : "demo1");
    call<StartAnswer>("startDemo", { step }).then(afterStart, failed).finally(() => setBusy(null));
  };
  const decided = (objName: string, decision: DecisionKind) => {
    setOpened(null);
    setMessage({ appearance: "success", text: fmt(t("notice.decided"), { name: objName, decision: t(`decision.${decision}`) }) });
    void refresh();
  };
  const askRecord = (run: PanelRun) => {
    setRecordBusy(true);
    call<RecordAnswer>("exportRecord", { runId: run.id })
      .then((a) => {
        if (a.ok) {
          setMessage({ appearance: "information", text: t("record.requested") });
          setRecordWait({ before: run.recordAttachmentId, polls: 0 });
        } else setMessage({ appearance: "warning", text: t(recordRefusalKey(a.reason)) });
      }, failed)
      .finally(() => setRecordBusy(false));
  };
  const acknowledge = (runId: string, comment: string) => {
    setBusy("ack");
    // the wave-level acknowledgement is a decision on its key under the decide rules (ruling F1; view.ts waveAckPayload)
    call<DecideAnswer>("decide", waveAckPayload(runId, comment))
      .then((a) => {
        setMessage(a.ok ? null : { appearance: "warning", text: t(refusalKey(a.reason)) });
        return refresh();
      }, failed)
      .finally(() => setBusy(null));
  };

  if (!i18n.ready) return null;
  if (load.kind === "loading") return <Spinner size="medium" label={t("panel.loading")} />;
  if (load.kind === "failed") {
    return (
      <SectionMessage
        appearance="error" title={t("panel.unavailable")}
        actions={[<SectionMessageAction key="reload" onClick={() => void refresh()}>{t("action.reload")}</SectionMessageAction>]}
      >
        <Text>{t("panel.unavailable_detail")}</Text>
      </SectionMessage>
    );
  }

  const panel = load.panel;
  const phase = phaseOf(panel);
  if (phase === "setting_up") {
    return (
      <SectionMessage
        appearance="information"
        actions={[<SectionMessageAction key="reload" onClick={() => void refresh()}>{t("action.reload")}</SectionMessageAction>]}
      >
        <Text>{t("notice.setting_up")}</Text>
      </SectionMessage>
    );
  }

  const run = panel.run;
  const gate = gateLine(panel.gate, t);
  const startBusy = busy === "ack" ? null : busy;
  const startControls = (showForm: boolean) => (
    <StartControls state={panel} demo={demoSteps(panel)} showForm={showForm} t={t} locale={locale} busy={startBusy} onStart={start} onDemo={demo} />
  );

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={gate.appearance}>{gate.status}</Lozenge>
          <Text weight="medium">{gate.text}</Text>
        </Inline>
        <Text size="small" color="color.text.subtle">{t("panel.honesty")}</Text>
      </Stack>

      {message !== null && (
        <SectionMessage appearance={message.appearance}>
          <Text>{message.text}</Text>
        </SectionMessage>
      )}

      {run !== null && <RunInfo run={run} t={t} locale={locale} />}
      <Notices panel={panel} t={t} lang={lang} />

      {phase === "no_run" && (
        <Stack space="space.200">
          <Text>{t("panel.empty")}</Text>
          {startControls(true)}
        </Stack>
      )}

      {phase === "in_progress" && (
        <Stack space="space.100">
          <Inline space="space.150" alignBlock="center">
            <Spinner size="medium" label={t("run.running")} />
            <Stack space="space.025">
              <Text>{t("run.running")}</Text>
              <Text size="small" color="color.text.subtle">{t("run.running_detail")}</Text>
            </Stack>
          </Inline>
          {pollStopped && (
            <SectionMessage
              appearance="warning"
              actions={[<SectionMessageAction key="reload" onClick={() => { polls.current = 0; setPollStopped(false); void refresh(); }}>{t("action.reload")}</SectionMessageAction>]}
            >
              <Text>{t("run.poll_stopped")}</Text>
            </SectionMessage>
          )}
        </Stack>
      )}

      {phase === "failed" && run !== null && (
        <Stack space="space.200">
          <SectionMessage appearance="error" title={t(errorKey(run.errorCode))}>
            <Text>{runErrorText(run, lang) || t("gate.run_failed")}</Text>
          </SectionMessage>
          {startControls(true)}
        </Stack>
      )}

      {phase === "done" && run !== null && (
        <Stack space="space.200">
          {panel.waveAck !== null && (
            <WaveAck panel={panel} run={run} t={t} locale={locale} lang={lang} busy={busy === "ack"} onAcknowledge={acknowledge} />
          )}
          <Stack space="space.050">
            {summaryLines(panel, t).map((line, i) => (
              <Text key={`summary-${i}`} size={i === 0 ? "medium" : "small"} color={i === 0 ? "color.text" : "color.text.subtle"}>{line}</Text>
            ))}
          </Stack>
          <ObjectsTable objects={panel.objects} t={t} onOpen={setOpened} />
          {notCountedLine(panel, t) !== null && <Text size="small" color="color.text.warning">{notCountedLine(panel, t)}</Text>}
          {independentApprovalLine(panel) && <Text size="small" color="color.text.subtle">{t("notice.independent_approval")}</Text>}
          <RecordSection run={run} panel={panel} t={t} busy={recordBusy || recordWait !== null} onRecord={askRecord} />
          {demoSteps(panel).includes(2) && !newRun && startControls(false)}
          <Inline>
            <Button appearance="subtle" iconBefore={newRun ? "chevron-down" : "chevron-right"} onClick={() => setNewRun(!newRun)}>
              {t(newRun ? "action.hide_new_run" : "action.new_run")}
            </Button>
          </Inline>
          {newRun && startControls(true)}
        </Stack>
      )}

      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">{t("notice.validator")}</Text>
        <Text size="small" color="color.text.subtle">
          {run !== null ? `${t("panel.method")} ${fmt(t("panel.versions"), { catalog: run.catalogVersion, engine: run.engineVersion })}` : t("panel.method")}
        </Text>
        <Text size="small" color="color.text.subtlest">{t("panel.trademark")}</Text>
      </Stack>

      {panel.dev && <DevControls call={call} t={t} />}

      {opened !== null && run !== null && (
        <ObjectModal run={run} object={opened} call={call} t={t} locale={locale} lang={lang} onClose={() => setOpened(null)} onDecided={decided} />
      )}
    </Stack>
  );
};

function RunInfo({ run, t, locale }: { run: PanelRun; t: T; locale: string }) {
  const lines = runLines(run, t, locale);
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {run.isDemo && <Lozenge appearance="discovery">{t("run.demo")}</Lozenge>}
        {lines.demoStep !== null && <Text size="small" weight="medium">{lines.demoStep}</Text>}
        <Text size="small" color="color.text.subtle">{lines.started}</Text>
        {run.startedBy !== "" && <User accountId={run.startedBy} />}
      </Inline>
      <Text size="small" color="color.text.subtle">{lines.archives}</Text>
      <Text size="small" color="color.text.subtle">{lines.wave}</Text>
    </Stack>
  );
}

const NOTICE_LOOK: Readonly<Record<Notice, "information" | "warning">> = {
  demo_data: "information", identical_inputs: "warning", setting_up: "information", nothing_audited: "warning",
  reader_warnings: "warning", serializer_warnings: "warning", attachments_unavailable: "warning",
};

function Notices({ panel, t, lang }: { panel: Panel; t: T; lang: Lang }) {
  const warnings = lang === "de" && panel.serializerWarnings.de.length > 0 ? panel.serializerWarnings.de : panel.serializerWarnings.en;
  // nothing_audited and reader_warnings are shown with their acknowledgement (WaveAck)
  const notices = shownNotices(panel).filter((n) => n !== "nothing_audited" && n !== "reader_warnings");
  if (notices.length === 0) return null;
  return (
    <Stack space="space.100">
      {notices.map((n) => (
        <SectionMessage key={n} appearance={NOTICE_LOOK[n]}>
          <Stack space="space.050">
            <Text>{t(noticeKey(n))}</Text>
            {n === "serializer_warnings" && warnings.map((w, i) => <Text key={`w-${i}`} size="small">{w}</Text>)}
          </Stack>
        </SectionMessage>
      ))}
    </Stack>
  );
}

interface RecordSectionProps { run: PanelRun; panel: Panel; t: T; busy: boolean; onRecord: (run: PanelRun) => void }

/**
 * The acceptance record of the done run (plan 2, Task 13): the link to the attached file, and the
 * button that attaches a new one; since plan 3, Task 1, the line that Confluence is not connected,
 * here and not among the notices at the top (ruling F21); since plan 3, Task 3, the link to the
 * record's Confluence page (as Confluence answered it; view.ts recordPageLink), what the last record job
 * says about the page (view.ts recordNoticeKey: being written, failed, not linked, too large, shortened)
 * and the line that the project has no space.
 */
function RecordSection({ run, panel, t, busy, onRecord }: RecordSectionProps) {
  const canRecord = panel.can.record;
  const page = recordPageLink(run);
  if (!canRecord && run.recordAttachmentId === null && page === null) return null;
  const confluence = recordConfluenceKey(panel);
  const notice = recordNoticeKey(run);
  return (
    <Stack space="space.075">
      <Text weight="medium">{t("record.heading")}</Text>
      {run.recordAttachmentId !== null && (
        <Inline space="space.075" alignBlock="center" shouldWrap>
          <Text size="small">{t("record.attached")}</Text>
          <Link href={attachmentPath(run.recordAttachmentId)} openNewTab>{recordFileName(run.id)}</Link>
        </Inline>
      )}
      {page !== null && (
        <Inline space="space.075" alignBlock="center" shouldWrap>
          <Text size="small">{t("record.page")}</Text>
          <Link href={page} openNewTab>{t("record.page_open")}</Link>
        </Inline>
      )}
      {notice !== null && (
        <Text size="small" color={recordNoticeIsWarning(run) ? "color.text.warning" : "color.text.subtle"}>{t(notice)}</Text>
      )}
      <Text size="small" color="color.text.subtle">{t("record.hint")}</Text>
      {confluence !== null && <Text size="small" color="color.text.subtle">{t(confluence)}</Text>}
      {canRecord && (
        <Inline>
          <LoadingButton isLoading={busy} isDisabled={busy} onClick={() => onRecord(run)}>
            {t(run.recordAttachmentId === null ? "action.record" : "action.record_again")}
          </LoadingButton>
        </Inline>
      )}
    </Stack>
  );
}

interface WaveAckProps { panel: Panel; run: PanelRun; t: T; locale: string; lang: Lang; busy: boolean; onAcknowledge: (runId: string, comment: string) => void }

/**
 * A done run that audited nothing (ruling F1) or whose archive reader reported warnings (fix round of
 * 2026-12, G1): the notice with the reader's warnings and one wave-level
 * acknowledgement; once acknowledged, a short notice in place of the call to action, and the decision's
 * line with the person and the time (view.ts waveAckArea; final fix wave, M2).
 */
function WaveAck({ panel, run, t, locale, lang, busy, onAcknowledge }: WaveAckProps) {
  // Read when the button is pressed (view.ts readOnPress), not from the render that drew the button.
  const comment = useRef("");
  const ack = panel.waveAck!;
  const area = waveAckArea(ack);
  const warnings = lang === "de" && panel.serializerWarnings.de.length > 0 ? panel.serializerWarnings.de : panel.serializerWarnings.en;
  return (
    <Stack space="space.150">
      <SectionMessage appearance={acknowledgedAppearance(area.notice)}>
        <Stack space="space.050">
          <Text>{t(area.notice)}</Text>
          {warnings.length > 0 && <Text size="small" weight="medium">{t("notice.nothing_audited_warnings")}</Text>}
          {warnings.map((w, i) => <Text key={`w-${i}`} size="small">{w}</Text>)}
        </Stack>
      </SectionMessage>
      {area.notCounted && <Text size="small" color="color.text.subtle">{t("decision.not_counted")}</Text>}
      {area.decisionLine && ack.decision !== null && ack.decidedBy !== null && ack.decidedAt !== null && (
        <DecisionLine d={{ decision: ack.decision, accountId: ack.decidedBy, decidedAt: ack.decidedAt, comment: "", selfApproval: ack.selfApproval, carriedFrom: null }} t={t} locale={locale} />
      )}
      {area.controls && (
        <Stack space="space.100">
          <Label labelFor="drift-gate-ack-comment">{t("label.comment")}</Label>
          <TextArea
            id="drift-gate-ack-comment" defaultValue="" maxLength={COMMENT_MAX} minimumRows={2} resize="smart" isDisabled={busy}
            onChange={(e) => {
              comment.current = inputValue(e);
            }}
          />
          <Inline>
            <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={readOnPress(comment, (c) => onAcknowledge(run.id, c))}>
              {t("action.acknowledge")}
            </LoadingButton>
          </Inline>
        </Stack>
      )}
      {area.refusal !== null && <Text color="color.text.subtle">{t(area.refusal)}</Text>}
    </Stack>
  );
}

function ObjectsTable({ objects, t, onOpen }: { objects: ObjectView[]; t: T; onOpen: (o: ObjectView) => void }) {
  const head = {
    cells: [
      { key: "object", content: t("table.object"), width: 38 },
      { key: "verdict", content: t("table.verdict"), width: 14 },
      { key: "findings", content: t("table.findings"), width: 20 },
      { key: "decision", content: t("table.decision"), width: 16 },
      { key: "details", content: t("table.details"), width: 12 },
    ],
  };
  const rows = objects.map((o) => {
    const state = decisionState(o);
    const look = DECISION_STATES[state];
    return {
      key: rowKey(o),
      cells: [
        {
          key: "object",
          content: (
            <Stack space="space.025">
              <Text weight="medium" maxLines={2}>{o.objName}</Text>
              <Text size="small" color="color.text.subtle">{objectSubline(o, t)}</Text>
            </Stack>
          ),
        },
        { key: "verdict", content: <Lozenge appearance={verdictAppearance(o.verdict)}>{t(verdictKey(o.verdict))}</Lozenge> },
        { key: "findings", content: <Text size="small">{findingCounts(o, t)}</Text> },
        {
          key: "decision",
          content: look ? (
            <Stack space="space.025">
              <Lozenge appearance={look}>{t(`decision.${state}`)}</Lozenge>
              {o.selfApproval && <Text size="small" color="color.text.subtle">{t("decision.self")}</Text>}
              {o.approvalNotCounted && <Text size="small" color="color.text.subtle">{t("decision.not_counted")}</Text>}
            </Stack>
          ) : (
            <Text size="small" color="color.text.subtle">{t(`decision.${state}`)}</Text>
          ),
        },
        { key: "details", content: <Button spacing="compact" onClick={() => onOpen(o)}>{t("action.open")}</Button> },
      ],
    };
  });
  return (
    <DynamicTable
      label={t("table.label")} head={head} rows={rows} rowsPerPage={20} emptyView={<Text>{t("table.empty")}</Text>}
      paginationi18n={{ prev: t("table.prev"), next: t("table.next"), label: t("table.pages"), pageLabel: t("table.page") }}
    />
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
