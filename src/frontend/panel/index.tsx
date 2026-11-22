import React, { useEffect, useState } from "react";
import ForgeReconciler, { Button, I18nProvider, Spinner, Stack, Text, useTranslation } from "@forge/react";
import { invoke } from "@forge/bridge";

type PanelState = { ready: boolean };
// Temporary (plan 2, Task 2 spike; Task 10 replaces the panel): the answer of the resolver spikeDemo.
type SpikeResult = { wave_verdict: string; objects: number; ms: number };
type SpikeState = null | "running" | SpikeResult | { error: string };

const App = () => {
  const { ready, t } = useTranslation();
  const [state, setState] = useState<PanelState | "failed" | null>(null);
  const [spike, setSpike] = useState<SpikeState>(null);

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

  if (!ready) return null;
  if (state === null) return <Spinner label={t("panel.title")} />;
  if (state === "failed" || !state.ready) return <Text>{t("panel.unavailable")}</Text>;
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
