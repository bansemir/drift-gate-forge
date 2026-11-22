import React, { useEffect, useState } from "react";
import ForgeReconciler, { I18nProvider, Spinner, Text, useTranslation } from "@forge/react";
import { invoke } from "@forge/bridge";

type PanelState = { ready: boolean };

const App = () => {
  const { ready, t } = useTranslation();
  const [state, setState] = useState<PanelState | "failed" | null>(null);

  useEffect(() => {
    // invoke() is typed T | { body: T, metadata? }; without a metadata request the resolver's value arrives as is.
    invoke<PanelState>("getPanel").then(
      (response) => setState(response as PanelState),
      () => setState("failed"),
    );
  }, []);

  if (!ready) return null;
  if (state === null) return <Spinner label={t("panel.title")} />;
  if (state === "failed" || !state.ready) return <Text>{t("panel.unavailable")}</Text>;
  return <Text>{t("panel.installed")}</Text>;
};

ForgeReconciler.render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
