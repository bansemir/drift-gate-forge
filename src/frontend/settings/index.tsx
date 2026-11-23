// The Drift Gate project settings page (plan 2, Task 13; spec 5.3 item 4, 5.9): one toggle, independent
// approval, on by default. It renders what the getSettings resolver answers and decides nothing itself:
// whether the reader may change the setting is the backend's `canChange` (ADMINISTER_PROJECTS on the
// project or the global ADMINISTER, read as the user; ruling P22), and saveSettings checks it again. The project is the Forge context's,
// never the page's. The texts are translation keys in locales/.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import ForgeReconciler, {
  Heading, I18nProvider, Inline, Label, SectionMessage, SectionMessageAction, Spinner, Stack, Text, Toggle, useTranslation,
} from "@forge/react";
import type { SettingsPageState } from "../../app/usecases/settings";
import { makeCall, type Refused } from "../panel/api";

type Load = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; state: SettingsPageState };
type Message = { appearance: "success" | "warning" | "error"; text: string };
type SaveAnswer = { ok: true; independentApproval: boolean } | Refused;

const TOGGLE_ID = "drift-gate-independent-approval";

const App = () => {
  const i18n = useTranslation();
  const { t } = i18n;
  const locale = i18n.ready ? i18n.locale : "en-US";
  const call = useMemo(() => makeCall(locale), [locale]);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [message, setMessage] = useState<Message | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setLoad({ kind: "ready", state: await call<SettingsPageState>("getSettings") });
    } catch {
      setLoad((prev) => (prev.kind === "ready" ? prev : { kind: "failed" }));
    }
  }, [call]);

  useEffect(() => {
    if (i18n.ready) void refresh();
  }, [i18n.ready, refresh]);

  const save = (on: boolean) => {
    setSaving(true);
    call<SaveAnswer>("saveSettings", { independentApproval: on })
      .then(
        (a) => {
          if (a.ok) setMessage({ appearance: "success", text: t(a.independentApproval ? "settings.saved_on" : "settings.saved_off") });
          else setMessage({ appearance: "warning", text: t(a.reason === "not_permitted" ? "settings.not_admin" : "settings.save_failed") });
          return refresh();
        },
        () => setMessage({ appearance: "error", text: t("settings.save_failed") }),
      )
      .finally(() => setSaving(false));
  };

  if (!i18n.ready) return null;
  if (load.kind === "loading") return <Spinner size="medium" label={t("settings.loading")} />;
  if (load.kind === "failed") {
    return (
      <SectionMessage
        appearance="error"
        actions={[<SectionMessageAction key="reload" onClick={() => void refresh()}>{t("action.reload")}</SectionMessageAction>]}
      >
        <Text>{t("settings.unavailable")}</Text>
      </SectionMessage>
    );
  }
  const state = load.state;
  if (!state.ready) {
    return (
      <SectionMessage
        appearance="information"
        actions={[<SectionMessageAction key="reload" onClick={() => void refresh()}>{t("action.reload")}</SectionMessageAction>]}
      >
        <Text>{t("notice.setting_up")}</Text>
      </SectionMessage>
    );
  }

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="medium">{t("settings.heading")}</Heading>
        <Text color="color.text.subtle">{t("settings.intro")}</Text>
      </Stack>

      {message !== null && (
        <SectionMessage appearance={message.appearance}>
          <Text>{message.text}</Text>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Toggle
            id={TOGGLE_ID} isChecked={state.independentApproval} isDisabled={!state.canChange || saving}
            onChange={(e) => save(e.target.checked === true)}
          />
          <Label labelFor={TOGGLE_ID}>{t("settings.independent_label")}</Label>
        </Inline>
        <Text>{t(state.independentApproval ? "settings.independent_on" : "settings.independent_off")}</Text>
        <Text size="small" color="color.text.subtle">{t("settings.independent_default")} {t("settings.independent_demo")}</Text>
        <Text size="small" color="color.text.subtle">{t("settings.effect")}</Text>
        {!state.canChange && <Text size="small" weight="medium">{t("settings.not_admin")}</Text>}
      </Stack>

      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">{t("panel.honesty")}</Text>
        <Text size="small" color="color.text.subtlest">{t("panel.trademark")}</Text>
      </Stack>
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
