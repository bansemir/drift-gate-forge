import React, { useEffect, useState } from "react";
import ForgeReconciler, { Button, CodeBlock, I18nProvider, Inline, Spinner, Stack, Text, useTranslation } from "@forge/react";
import { invoke } from "@forge/bridge";

type PanelState = { ready: boolean; dev?: boolean; costShapes?: string[] };
// Temporary (plan 2, Task 2 spike; Task 10 replaces the panel): the answer of the resolver spikeDemo.
type SpikeResult = { wave_verdict: string; objects: number; ms: number };
type SpikeState = null | "running" | SpikeResult | { error: string };
// Temporary (plan 2, Task 8; Task 9 removes them): the controls of the dev-only resolver diag, shown
// in the development environment only. The last answer is shown as JSON text.
type DiagState = null | { label: string; running: true } | { label: string; running: false; text: string };

const App = () => {
  const { ready, t } = useTranslation();
  const [state, setState] = useState<PanelState | "failed" | null>(null);
  const [spike, setSpike] = useState<SpikeState>(null);
  const [diag, setDiag] = useState<DiagState>(null);
  const [lastRunId, setLastRunId] = useState<string | null>(null);

  useEffect(() => {
    // invoke() is typed T | { body: T, metadata? }; without a metadata request the resolver's value arrives as is.
    invoke<PanelState>("getPanel").then(
      (response) => setState(response as PanelState),
      () => setState("failed"),
    );
  }, []);

  const runSpike = () => {
    setSpike("running");
    invoke<SpikeResult>("spikeDemo").then(
      (response) => setSpike(response as SpikeResult),
      (error: unknown) => setSpike({ error: error instanceof Error ? error.message : String(error) }),
    );
  };

  const runDiag = (label: string, payload: Record<string, unknown>) => {
    setDiag({ label, running: true });
    invoke<Record<string, unknown>>("diag", payload).then(
      (response) => {
        const answer = response as Record<string, unknown>;
        if (typeof answer?.runId === "string" && answer.ok !== false) setLastRunId(answer.runId);
        setDiag({ label, running: false, text: JSON.stringify(answer, null, 2) });
      },
      (error: unknown) => setDiag({ label, running: false, text: `${t("panel.diag.failed")} ${error instanceof Error ? error.message : String(error)}` }),
    );
  };

  if (!ready) return null;
  if (state === null) return <Spinner label={t("panel.title")} />;
  if (state === "failed" || !state.ready) return <Text>{t("panel.unavailable")}</Text>;
  const busy = diag !== null && diag.running;
  return (
    <Stack space="space.100">
      <Text>{t("panel.installed")}</Text>
      <Button onClick={runSpike} isDisabled={spike === "running"}>
        {t("panel.spike.run")}
      </Button>
      {spike === "running" && <Spinner label={t("panel.spike.run")} />}
      {spike !== null && spike !== "running" && "error" in spike && (
        <Text>{`${t("panel.spike.failed")} ${spike.error}`}</Text>
      )}
      {spike !== null && spike !== "running" && !("error" in spike) && (
        <Text>
          {`${t("panel.spike.verdict")}: ${spike.wave_verdict.toUpperCase()} | ` +
            `${t("panel.spike.objects")}: ${spike.objects} | ${t("panel.spike.ms")}: ${spike.ms} ms`}
        </Text>
      )}
      {state.dev === true && (
        <Stack space="space.100">
          <Text>{t("panel.diag.title")}</Text>
          <Inline space="space.100" shouldWrap>
            <Button isDisabled={busy} onClick={() => runDiag(t("panel.diag.contract"), { check: "storeContract" })}>{t("panel.diag.contract")}</Button>
            <Button isDisabled={busy} onClick={() => runDiag(t("panel.diag.queue"), { check: "queue" })}>{t("panel.diag.queue")}</Button>
            <Button isDisabled={busy || lastRunId === null} onClick={() => runDiag(t("panel.diag.readRun"), { check: "run", runId: lastRunId })}>
              {t("panel.diag.readRun")}
            </Button>
            <Button isDisabled={busy} onClick={() => runDiag(t("panel.diag.sizeProbe"), { check: "sizeProbe" })}>{t("panel.diag.sizeProbe")}</Button>
            <Button isDisabled={busy} onClick={() => runDiag(t("panel.diag.migrations"), { check: "migrations" })}>{t("panel.diag.migrations")}</Button>
            <Button isDisabled={busy} onClick={() => runDiag(t("panel.diag.cleanup"), { check: "cleanup" })}>{t("panel.diag.cleanup")}</Button>
          </Inline>
          <Text>{t("panel.diag.cost")}</Text>
          <Inline space="space.100" shouldWrap>
            {(state.costShapes ?? []).map((shape) => (
              <Button key={shape} isDisabled={busy} onClick={() => runDiag(`${t("panel.diag.cost")} ${shape}`, { check: "cost", shape })}>
                {shape}
              </Button>
            ))}
          </Inline>
          {lastRunId !== null && <Text>{`${t("panel.diag.lastRun")} ${lastRunId}`}</Text>}
          {diag !== null && diag.running && <Spinner label={diag.label} />}
          {diag !== null && !diag.running && (
            <Stack space="space.050">
              <Text>{diag.label}</Text>
              <CodeBlock language="json" text={diag.text} />
            </Stack>
          )}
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
