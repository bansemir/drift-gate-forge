// The object modal (plan 2, Task 10; spec 5.6 item 1, 5.9): the decision area of a REVIEW object,
// then the tabs Findings, History and (plan 3, Task 4; spec 5.6 items 2 and 3) Context. It shows what
// getObject and getContext answer and decides nothing itself: whether the reader may decide is the
// backend's `decide` check, and the decide resolver checks it again.
//
// The Context tab asks getContext once, when it is first chosen (Tabs' onChange), so that opening an
// object makes no search: the other work items and the Confluence pages that mention the object's name,
// searched by the backend as the reader (only what the reader may view appears), with keys, summaries,
// titles, links and times, never a page's body. Its own history stays the History tab (ruling F15).
import React, { useEffect, useRef, useState } from "react";
import {
  Box, Button, Code, CodeBlock, DynamicTable, Heading, Inline, Label, Link, LoadingButton, Lozenge, Modal, ModalBody, ModalFooter,
  ModalHeader, ModalTitle, ModalTransition, SectionMessage, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, TextArea, User, xcss,
} from "@forge/react";
import type { Decision, DecisionKind } from "../../app/domain/types";
import type { DocLink, ObjectDetail } from "../../app/usecases/objectDetail";
import type { ObjectView, PanelRun } from "../../app/usecases/panel";
import type { Finding } from "../../engine";
import { fmt, formatTime, type Lang, pick } from "../shared/i18n";
import type { IssueHit, PageHit } from "../../app/ports";
import type { ObjectContext } from "../../app/usecases/objectContext";
import type { Call, ContextAnswer, DecideAnswer, ObjectAnswer } from "./api";
import {
  browsePath, carriedText, COMMENT_MAX, contextView, decideArea, inputValue, DECISION_STATES, findingDocs, locationText, matchKey, objectSubline, refusalKey,
  historyDecisionNote, selfApprovalText, severityAppearance, severityKey, siteLink, type T, verdictAppearance, verdictKey,
} from "./view";

const card = xcss({
  borderColor: "color.border", borderStyle: "solid", borderWidth: "border.width", borderRadius: "radius.medium", padding: "space.150",
});
const panelSpace = xcss({ paddingBlockStart: "space.150" });

interface Props {
  run: PanelRun;
  object: ObjectView;
  call: Call;
  t: T;
  locale: string;
  lang: Lang;
  onClose: () => void;
  /** After a decision was recorded: the panel closes the modal and reads its state again. */
  onDecided: (objName: string, decision: DecisionKind) => void;
}

type Load = { kind: "loading" } | { kind: "refused"; key: string } | { kind: "failed" } | { kind: "ready"; detail: ObjectDetail };

/** The index of the Context tab among the modal's tabs (Findings, History, Context). */
const CONTEXT_TAB = 2;

export function ObjectModal({ run, object, call, t, locale, lang, onClose, onDecided }: Props) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  // The comment is read when Approve or Reject is pressed, as view.ts readOnPress does: a press can
  // run the callback of an older render, whose closure would hold an older text.
  const comment = useRef("");
  const setComment = (c: string): void => {
    comment.current = c;
  };
  const [busy, setBusy] = useState<DecisionKind | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // whether the Context tab was chosen: only then is the context searched
  const [contextChosen, setContextChosen] = useState(false);

  useEffect(() => {
    let gone = false;
    call<ObjectAnswer>("getObject", { runId: run.id, objType: object.objType, objName: object.objName }).then(
      (a) => {
        if (gone) return;
        setLoad(a.ok ? { kind: "ready", detail: a.detail } : { kind: "refused", key: refusalKey(a.reason) });
      },
      () => {
        if (!gone) setLoad({ kind: "failed" });
      },
    );
    return () => {
      gone = true;
    };
  }, [call, run.id, object.objType, object.objName]);

  const decide = (decision: DecisionKind) => {
    setBusy(decision);
    setProblem(null);
    call<DecideAnswer>("decide", { runId: run.id, objType: object.objType, objName: object.objName, decision, comment: comment.current }).then(
      (a) => {
        setBusy(null);
        if (a.ok) onDecided(object.objName, decision);
        else setProblem(t(refusalKey(a.reason)));
      },
      () => {
        setBusy(null);
        setProblem(t("panel.action_failed"));
      },
    );
  };

  return (
    <ModalTransition>
      <Modal onClose={onClose} width="x-large">
        <ModalHeader>
          <ModalTitle>{object.objName}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.200">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={verdictAppearance(object.verdict)}>{t(verdictKey(object.verdict))}</Lozenge>
              <Text size="small" color="color.text.subtle">{objectSubline(object, t)}</Text>
            </Inline>
            {load.kind === "loading" && <Spinner size="medium" label={t("detail.loading")} />}
            {load.kind === "failed" && (
              <SectionMessage appearance="error">
                <Text>{t("panel.action_failed")}</Text>
              </SectionMessage>
            )}
            {load.kind === "refused" && (
              <SectionMessage appearance="warning">
                <Text>{t(load.key)}</Text>
              </SectionMessage>
            )}
            {load.kind === "ready" && (
              <>
                <DecisionBox
                  detail={load.detail} t={t} locale={locale} setComment={setComment} busy={busy} problem={problem} decide={decide}
                />
                <Tabs
                  id="drift-gate-object-tabs"
                  onChange={(index) => {
                    if (index === CONTEXT_TAB) setContextChosen(true);
                  }}
                >
                  <TabList>
                    <Tab>{t("tab.findings")}</Tab>
                    <Tab>{t("tab.history")}</Tab>
                    <Tab>{t("tab.context")}</Tab>
                  </TabList>
                  <TabPanel>
                    <Box xcss={panelSpace}>
                      <Findings detail={load.detail} t={t} lang={lang} />
                    </Box>
                  </TabPanel>
                  <TabPanel>
                    <Box xcss={panelSpace}>
                      <History detail={load.detail} t={t} locale={locale} />
                    </Box>
                  </TabPanel>
                  <TabPanel>
                    <Box xcss={panelSpace}>
                      {contextChosen && <Context object={object} call={call} t={t} locale={locale} />}
                    </Box>
                  </TabPanel>
                </Tabs>
              </>
            )}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button appearance="subtle" onClick={onClose}>{t("action.close")}</Button>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

/**
 * A decision, its person and time, its comment, the self-approval mark (for a carried decision the run
 * it was made in: selfApprovalText), and (plan 3, Task 5, ruling F14) the mark of a decision carried
 * over from an earlier run.
 */
export function DecisionLine({ d, t, locale, notCounted = false }: { d: Pick<Decision, "decision" | "accountId" | "decidedAt" | "comment" | "selfApproval" | "carriedFrom">; t: T; locale: string; notCounted?: boolean }) {
  const carried = carriedText(d.carriedFrom, t);
  const self = selfApprovalText(d, t);
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={DECISION_STATES[d.decision] ?? "neutral"}>{t(`decision.${d.decision}`)}</Lozenge>
        <Text size="small">{fmt(t("detail.decided_at"), { time: formatTime(d.decidedAt, locale) })}</Text>
        {d.accountId !== "" && <User accountId={d.accountId} />}
        {self !== null && <Text size="small" color="color.text.subtle">{self}</Text>}
        {carried !== null && <Text size="small" color="color.text.subtle">{carried}</Text>}
      </Inline>
      {notCounted && <Text size="small" color="color.text.warning">{t("decision.not_counted")}</Text>}
      {d.comment !== "" && <Text size="small">{d.comment}</Text>}
    </Stack>
  );
}

interface DecisionBoxProps {
  detail: ObjectDetail;
  t: T;
  locale: string;
  setComment: (c: string) => void;
  busy: DecisionKind | null;
  problem: string | null;
  decide: (d: DecisionKind) => void;
}

function DecisionBox({ detail, t, locale, setComment, busy, problem, decide }: DecisionBoxProps) {
  const area = decideArea(detail);
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Heading size="xsmall">{t("detail.decide_heading")}</Heading>
        {detail.decisions.length > 0 && (
          <Stack space="space.100">
            <Text size="small" weight="medium">{t("detail.decisions_heading")}</Text>
            {detail.decisions.map((d) => <DecisionLine key={d.id} d={d} t={t} locale={locale} notCounted={detail.notCounted.includes(d.id)} />)}
          </Stack>
        )}
        {area.kind === "pass" && <Text>{t("detail.pass_no_decision")}</Text>}
        {area.kind === "refusal" && (
          <SectionMessage appearance="information">
            <Text>{t(area.key)}</Text>
          </SectionMessage>
        )}
        {area.kind === "controls" && (
          <Stack space="space.100">
            <Text size="small" color="color.text.subtle">{t("detail.decide_hint")}</Text>
            <Label labelFor="drift-gate-comment">{t("label.comment")}</Label>
            <TextArea
              id="drift-gate-comment" defaultValue="" maxLength={COMMENT_MAX} minimumRows={2} resize="smart" isDisabled={busy !== null}
              onChange={(e) => setComment(inputValue(e))}
            />
            <Inline space="space.100">
              <LoadingButton appearance="primary" isLoading={busy === "approved"} isDisabled={busy !== null} onClick={() => decide("approved")}>
                {t("action.approve")}
              </LoadingButton>
              <LoadingButton isLoading={busy === "rejected"} isDisabled={busy !== null} onClick={() => decide("rejected")}>
                {t("action.reject")}
              </LoadingButton>
            </Inline>
          </Stack>
        )}
        {problem !== null && (
          <SectionMessage appearance="warning">
            <Text>{problem}</Text>
          </SectionMessage>
        )}
      </Stack>
    </Box>
  );
}

function Findings({ detail, t, lang }: { detail: ObjectDetail; t: T; lang: Lang }) {
  const audit = detail.object.audit;
  const notAudited = pick(lang, audit.not_audited_reason_en, audit.not_audited_reason_de);
  return (
    <Stack space="space.150">
      {detail.object.truncated && (
        <SectionMessage appearance="information">
          <Text>{t("notice.truncated")}</Text>
        </SectionMessage>
      )}
      {notAudited !== "" && <Text>{fmt(t("detail.not_audited"), { reason: notAudited })}</Text>}
      {audit.findings.length === 0 && notAudited === "" && <Text>{t("detail.findings_none")}</Text>}
      {audit.findings.map((f, i) => <FindingCard key={`${i}:${f.rule_id}`} f={f} docs={detail.docs} t={t} lang={lang} />)}
      {audit.format_drift.length > 0 && (
        <Stack space="space.050">
          <Heading size="xxsmall">{t("detail.format_drift")}</Heading>
          {audit.format_drift.map((n, i) => (
            <Text key={`${i}:${n.file}`} size="small">{`${n.file}: ${pick(lang, n.note_en, n.note_de)}`}</Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function FindingCard({ f, docs, t, lang }: { f: Finding; docs: readonly DocLink[]; t: T; lang: Lang }) {
  const detailText = pick(lang, f.detail_en, f.detail_de);
  const match = matchKey(f.match_confidence);
  const where = [locationText(f, t), match ? fmt(t("detail.match"), { match: t(match) }) : ""].filter((s) => s !== "").join(" \u00b7 ");
  const links = findingDocs(f, docs, lang);
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={severityAppearance(f.severity)}>{t(severityKey(f.severity))}</Lozenge>
          <Code>{f.rule_id}</Code>
          <Text weight="semibold">{pick(lang, f.title_en, f.title_de)}</Text>
        </Inline>
        {detailText !== "" && <Text>{detailText}</Text>}
        {where !== "" && <Text size="small" color="color.text.subtle">{where}</Text>}
        {f.evidence.old_excerpt !== "" && (
          <Stack space="space.050">
            <Text size="small" weight="medium">{t("detail.before")}</Text>
            <CodeBlock language="abap" text={f.evidence.old_excerpt} />
          </Stack>
        )}
        {f.evidence.new_excerpt !== "" && (
          <Stack space="space.050">
            <Text size="small" weight="medium">{t("detail.after")}</Text>
            <CodeBlock language="abap" text={f.evidence.new_excerpt} />
          </Stack>
        )}
        {links.length > 0 && (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text size="small">{t("detail.docs")}</Text>
            {links.map((l) => (
              <Text key={l.key} size="small">
                <Link href={l.url} openNewTab>{l.label}</Link>
              </Text>
            ))}
          </Inline>
        )}
      </Stack>
    </Box>
  );
}

function History({ detail, t, locale }: { detail: ObjectDetail; t: T; locale: string }) {
  const head = {
    cells: [
      { key: "item", content: t("history.work_item"), width: 28 },
      { key: "verdict", content: t("history.verdict"), width: 14 },
      { key: "decision", content: t("history.decision"), width: 18 },
      { key: "by", content: t("history.by"), width: 20 },
      { key: "finished", content: t("history.finished"), width: 20 },
    ],
  };
  const rows = detail.history.map((h) => ({
    key: h.runId,
    cells: [
      {
        key: "item",
        content: (
          <Inline space="space.050" alignBlock="center" shouldWrap>
            <Text>
              <Link href={browsePath(h.issueKey)} openNewTab>{h.issueKey}</Link>
            </Text>
            {h.isDemo && <Lozenge appearance="discovery">{t("run.demo")}</Lozenge>}
          </Inline>
        ),
      },
      { key: "verdict", content: <Lozenge appearance={verdictAppearance(h.verdict)}>{t(verdictKey(h.verdict))}</Lozenge> },
      {
        key: "decision",
        content: h.decision ? (
          <Stack space="space.025">
            <Lozenge appearance={DECISION_STATES[h.decision] ?? "neutral"}>{t(`decision.${h.decision}`)}</Lozenge>
            {historyDecisionNote(h, t) !== null && <Text size="small" color="color.text.subtle">{historyDecisionNote(h, t)}</Text>}
          </Stack>
        ) : "",
      },
      { key: "by", content: h.decidedBy ? <User accountId={h.decidedBy} /> : "" },
      { key: "finished", content: <Text size="small">{formatTime(h.finishedAt, locale)}</Text> },
    ],
  }));
  return (
    <Stack space="space.150">
      {detail.suggestedReviewer ? (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text>{t("history.suggested")}</Text>
          <User accountId={detail.suggestedReviewer} />
        </Inline>
      ) : (
        <Text>{t("history.no_suggestion")}</Text>
      )}
      {detail.history.length === 0 ? <Text color="color.text.subtle">{t("history.empty")}</Text> : <DynamicTable label={t("history.label")} head={head} rows={rows} />}
    </Stack>
  );
}

type ContextLoad = { kind: "loading" } | { kind: "refused"; key: string } | { kind: "failed" } | { kind: "ready"; context: ObjectContext };

/** The Context tab: getContext once per object, then the work items and the pages that mention it (view.ts contextView). */
function Context({ object, call, t, locale }: { object: ObjectView; call: Call; t: T; locale: string }) {
  const [load, setLoad] = useState<ContextLoad>({ kind: "loading" });

  useEffect(() => {
    let gone = false;
    call<ContextAnswer>("getContext", { objType: object.objType, objName: object.objName }).then(
      (a) => {
        if (gone) return;
        setLoad(a.ok ? { kind: "ready", context: a.context } : { kind: "refused", key: refusalKey(a.reason) });
      },
      () => {
        if (!gone) setLoad({ kind: "failed" });
      },
    );
    return () => {
      gone = true;
    };
  }, [call, object.objType, object.objName]);

  if (load.kind === "loading") return <Spinner size="medium" label={t("context.loading")} />;
  if (load.kind === "failed") {
    return (
      <SectionMessage appearance="error">
        <Text>{t("panel.action_failed")}</Text>
      </SectionMessage>
    );
  }
  if (load.kind === "refused") {
    return (
      <SectionMessage appearance="warning">
        <Text>{t(load.key)}</Text>
      </SectionMessage>
    );
  }
  const c = load.context;
  const view = contextView(c);
  const term = c.term ?? "";
  return (
    <Stack space="space.200">
      {!view.searched && <Text>{t(view.issues.kind === "text" ? view.issues.key : "context.not_searched")}</Text>}
      {view.searched && (
        <Stack space="space.100">
          <Heading size="xxsmall">{fmt(t("context.issues_heading"), { term })}</Heading>
          {view.issues.kind === "text"
            ? <Text color="color.text.subtle">{t(view.issues.key)}</Text>
            : c.issues.map((h) => <IssueLine key={h.key} h={h} t={t} locale={locale} />)}
        </Stack>
      )}
      {view.pages !== null && (
        <Stack space="space.100">
          {view.searched && <Heading size="xxsmall">{fmt(t("context.pages_heading"), { term })}</Heading>}
          {view.pages.kind === "text"
            ? <Text color="color.text.subtle">{t(view.pages.key)}</Text>
            : c.pages.map((p) => <PageLine key={p.id} p={p} t={t} locale={locale} />)}
        </Stack>
      )}
      {view.searched && <Text size="small" color="color.text.subtle">{t("context.hint")}</Text>}
    </Stack>
  );
}

/** A work item that mentions the object: its key (a link to it), summary, status and last update. */
function IssueLine({ h, t, locale }: { h: IssueHit; t: T; locale: string }) {
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text>
        <Link href={browsePath(h.key)} openNewTab>{h.key}</Link>
      </Text>
      {h.summary !== "" && <Text>{h.summary}</Text>}
      {h.status !== "" && <Lozenge>{h.status}</Lozenge>}
      {h.updated !== "" && <Text size="small" color="color.text.subtle">{fmt(t("context.updated"), { time: formatTime(h.updated, locale) })}</Text>}
    </Inline>
  );
}

/** A page that mentions the object: its title (a link to it when Confluence's link is a safe one, view.ts siteLink) and last change. */
function PageLine({ p, t, locale }: { p: PageHit; t: T; locale: string }) {
  const href = siteLink(p.url);
  const title = p.title !== "" ? p.title : p.id;
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      {href !== null ? (
        <Text>
          <Link href={href} openNewTab>{title}</Link>
        </Text>
      ) : (
        <Text>{title}</Text>
      )}
      {p.lastModified !== "" && <Text size="small" color="color.text.subtle">{fmt(t("context.updated"), { time: formatTime(p.lastModified, locale) })}</Text>}
    </Inline>
  );
}
