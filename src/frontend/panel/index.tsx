import React, { useEffect, useRef, useState } from "react";
import ForgeReconciler, { Button, CodeBlock, I18nProvider, Inline, Spinner, Stack, Text, useTranslation } from "@forge/react";
import { invoke } from "@forge/bridge";

// Until Task 10 builds the panel, it only says that Drift Gate is installed. In the development
// environment (`dev` from getPanel) it shows temporary developer checks (plan 2, Task 9; Task 10
// removes them): each calls one resolver, or the dev-only `diag` resolver, and shows the answer as
// JSON text. The resolvers take the work item from the Forge context, never from these payloads.

type Answer = Record<string, unknown>;
type PanelAnswer = Answer & {
  ready?: boolean;
  dev?: boolean;
  run?: { id?: string; status?: string } | null;
  objects?: { objType: string; objName: string; verdict: string }[];
  attachments?: { id: string; filename: string }[];
};
type Output = null | { label: string; running: true } | { label: string; running: false; text: string };

const POLL_MS = 2000;
const MAX_POLLS = 60;
const active = (status: string | undefined): boolean => status === "queued" || status === "running";

const App = () => {
  const i18n = useTranslation();
  const { ready, t } = i18n;
  // the resolver context carries no locale: the frontend sends it (digest surprise 7)
  const locale = i18n.ready ? i18n.locale : "en-US";
  const [panel, setPanel] = useState<PanelAnswer | { failed: string } | null>(null);
  const [out, setOut] = useState<Output>(null);
  const polls = useRef(0);

  // invoke() is typed T | { body: T, metadata? }; without a metadata request the resolver's value arrives as is.
  const call = (key: string, payload: Answer): Promise<Answer> => invoke<Answer>(key, { locale, ...payload }).then((r) => r as Answer);

  useEffect(() => {
    call("getPanel", {}).then(
      (r) => setPanel(r as PanelAnswer),
      (e: unknown) => setPanel({ failed: e instanceof Error ? e.message : String(e) }),
    );
  }, []);

  const show = (label: string, answer: unknown) => setOut({ label, running: false, text: JSON.stringify(answer, null, 2) });
  const fail = (label: string, error: unknown) =>
    setOut({ label, running: false, text: `${t("panel.dev.failed")} ${error instanceof Error ? error.message : String(error)}` });

  const run = (label: string, key: string, payload: Answer = {}, after?: (a: Answer) => void) => {
    setOut({ label, running: true });
    call(key, payload).then(
      (a) => {
        show(label, a);
        after?.(a);
      },
      (e: unknown) => fail(label, e),
    );
  };

  /** getPanel, and again every POLL_MS while the run is queued or running (at most MAX_POLLS times). */
  const readPanel = (label: string, poll: boolean) => {
    setOut({ label, running: true });
    call("getPanel", {}).then(
      (a) => {
        const p = a as PanelAnswer;
        setPanel(p);
        const label2 = poll && active(p.run?.status) ? `${label} (${t("panel.dev.polling")} ${polls.current + 1})` : label;
        show(label2, a);
        if (poll && active(p.run?.status) && polls.current < MAX_POLLS) {
          polls.current += 1;
          setTimeout(() => readPanel(label, true), POLL_MS);
        }
      },
      (e: unknown) => fail(label, e),
    );
  };

  const startDemo = (step: 1 | 2) =>
    run(`${t("panel.dev.demo")} ${step}`, "startDemo", { step }, (a) => {
      if (a.ok === true) {
        polls.current = 0;
        readPanel(t("panel.dev.panel"), true);
      }
    });

  if (!ready) return null;
  if (panel === null) return <Spinner label={t("panel.title")} />;
  if ("failed" in panel) return <Text>{`${t("panel.unavailable")} ${String(panel.failed)}`}</Text>;
  if (panel.dev !== true) return <Text>{t("panel.installed")}</Text>;

  const busy = out !== null && out.running;
  const review = (panel.objects ?? []).find((o) => o.verdict === "review");
  const runId = panel.run?.id ?? null;
  const zip = (panel.attachments ?? [])[0];
  return (
    <Stack space="space.100">
      <Text>{t("panel.installed")}</Text>
      <Text>{t("panel.dev.title")}</Text>
      <Inline space="space.100" shouldWrap>
        <Button isDisabled={busy} onClick={() => readPanel(t("panel.dev.panel"), true)}>{t("panel.dev.panel")}</Button>
        <Button isDisabled={busy} onClick={() => startDemo(1)}>{`${t("panel.dev.demo")} 1`}</Button>
        <Button isDisabled={busy} onClick={() => startDemo(2)}>{`${t("panel.dev.demo")} 2`}</Button>
        <Button isDisabled={busy} onClick={() => run(t("panel.dev.mirror"), "diag", { check: "mirror" })}>{t("panel.dev.mirror")}</Button>
        <Button isDisabled={busy} onClick={() => run(t("panel.dev.attachBuffer"), "diag", { check: "attach", variant: "buffer" })}>
          {t("panel.dev.attachBuffer")}
        </Button>
        <Button isDisabled={busy} onClick={() => run(t("panel.dev.attachForm"), "diag", { check: "attach", variant: "formdata" })}>
          {t("panel.dev.attachForm")}
        </Button>
        <Button isDisabled={busy} onClick={() => run(t("panel.dev.actor"), "diag", { check: "actor" })}>{t("panel.dev.actor")}</Button>
        <Button
          isDisabled={busy || !review || runId === null}
          onClick={() => run(t("panel.dev.object"), "getObject", { runId, objType: review?.objType, objName: review?.objName })}
        >
          {t("panel.dev.object")}
        </Button>
        <Button
          isDisabled={busy || !review || runId === null}
          onClick={() =>
            run(t("panel.dev.approve"), "decide", { runId, objType: review?.objType, objName: review?.objName, decision: "approved", comment: "diag" }, () =>
              readPanel(t("panel.dev.panel"), false),
            )
          }
        >
          {t("panel.dev.approve")}
        </Button>
        <Button
          isDisabled={busy || !zip}
          onClick={() =>
            run(t("panel.dev.startRun"), "startRun", { oldAttachmentId: zip?.id, newAttachmentId: zip?.id, waveName: "diag", producer: "unknown" }, (a) => {
              if (a.ok === true) {
                polls.current = 0;
                readPanel(t("panel.dev.panel"), true);
              }
            })
          }
        >
          {t("panel.dev.startRun")}
        </Button>
      </Inline>
      {out !== null && out.running && <Spinner label={out.label} />}
      {out !== null && !out.running && (
        <Stack space="space.050">
          <Text>{out.label}</Text>
          <CodeBlock language="json" text={out.text} />
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
