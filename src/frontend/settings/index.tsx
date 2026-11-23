// The Drift Gate project settings page (plan 2, Task 13; spec 5.3 item 4, 5.9): two toggles, independent
// approval and (final fix wave, I1) "Allow demo runs", both on by default; each saves only its own
// setting (ruling P24). Since plan 3, Task 3 (spec 5.7, 5.9; rulings F6, F21, F25) also the Confluence
// space of the record pages, a select of the spaces the reader may view, shown only while the backend
// says Confluence is connected (plan 3's Global Constraints: a Jira-only installation hides it). It
// renders what the getSettings resolver answers and decides nothing itself: whether the reader may
// change a setting is the backend's `canChange` (ADMINISTER_PROJECTS on the project or the global
// ADMINISTER, read as the user; ruling P22), and saveSettings checks it again, the space against the
// reader's own spaces too. The project is the Forge context's, never the page's. The texts are
// translation keys in locales/.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import ForgeReconciler, {
  Heading, HelperMessage, I18nProvider, Inline, Label, SectionMessage, SectionMessageAction, Select, Spinner, Stack, Text, Toggle, useTranslation,
} from "@forge/react";
import type { SettingKey, SettingsPageState } from "../../app/usecases/settings";
import { makeCall, type Refused } from "../panel/api";
import { fmt } from "../shared/i18n";

type Load = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; state: SettingsPageState };
type Message = { appearance: "success" | "warning" | "error"; text: string };
type SaveAnswer = { ok: true; setting: SettingKey; on: boolean } | Refused;
type SpaceAnswer = { ok: true; setting: "confluenceSpaceId"; spaceId: string | null } | Refused;
type Option = { label: string; value: string };

const TOGGLE_ID = "drift-gate-independent-approval";
const DEMO_TOGGLE_ID = "drift-gate-allow-demo-runs";
const SPACE_ID = "drift-gate-confluence-space";
/** The select's value for "no space". */
const NO_SPACE = "";

/** The message after a saved toggle: which setting, and on or off. */
const savedKey = (setting: SettingKey, on: boolean): string =>
  setting === "allowDemoRuns" ? (on ? "settings.demo_saved_on" : "settings.demo_saved_off") : on ? "settings.saved_on" : "settings.saved_off";

/** The text of a refused space (plan 3, Task 3): each reason setConfluenceSpace gives, else the general one. */
const SPACE_REFUSALS: Readonly<Record<string, string>> = {
  not_permitted: "settings.not_admin", space_not_visible: "settings.space_not_visible", confluence_not_connected: "settings.space_not_connected",
  spaces_unreadable: "settings.spaces_unreadable", space_not_writable: "settings.space_not_writable",
};
const spaceRefusalKey = (reason: string): string => (Object.hasOwn(SPACE_REFUSALS, reason) ? SPACE_REFUSALS[reason]! : "settings.save_failed");

/** A space as the select names it: its name and key. */
const spaceLabel = (sp: { name: string; key: string }): string => (sp.key === "" ? sp.name : `${sp.name} (${sp.key})`);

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

  const save = (setting: SettingKey, on: boolean) => {
    setSaving(true);
    call<SaveAnswer>("saveSettings", { [setting]: on })
      .then(
        (a) => {
          if (a.ok) setMessage({ appearance: "success", text: t(savedKey(a.setting, a.on)) });
          else setMessage({ appearance: "warning", text: t(a.reason === "not_permitted" ? "settings.not_admin" : "settings.save_failed") });
          return refresh();
        },
        () => setMessage({ appearance: "error", text: t("settings.save_failed") }),
      )
      .finally(() => setSaving(false));
  };

  const saveSpace = (spaceId: string | null, label: string) => {
    setSaving(true);
    call<SpaceAnswer>("saveSettings", { confluenceSpaceId: spaceId })
      .then(
        (a) => {
          if (a.ok) setMessage({ appearance: "success", text: a.spaceId === null ? t("settings.space_saved_none") : fmt(t("settings.space_saved"), { space: label }) });
          else setMessage({ appearance: "warning", text: t(spaceRefusalKey(a.reason)) });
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
            onChange={(e) => save("independentApproval", e.target.checked === true)}
          />
          <Label labelFor={TOGGLE_ID}>{t("settings.independent_label")}</Label>
        </Inline>
        <Text>{t(state.independentApproval ? "settings.independent_on" : "settings.independent_off")}</Text>
        <Text size="small" color="color.text.subtle">{t("settings.independent_default")} {t("settings.independent_demo")}</Text>
        <Text size="small" color="color.text.subtle">{t("settings.effect")}</Text>
      </Stack>

      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Toggle
            id={DEMO_TOGGLE_ID} isChecked={state.allowDemoRuns} isDisabled={!state.canChange || saving}
            onChange={(e) => save("allowDemoRuns", e.target.checked === true)}
          />
          <Label labelFor={DEMO_TOGGLE_ID}>{t("settings.demo_label")}</Label>
        </Inline>
        <Text>{t(state.allowDemoRuns ? "settings.demo_on" : "settings.demo_off")}</Text>
        <Text size="small" color="color.text.subtle">{t("settings.demo_default")}</Text>
      </Stack>

      {state.confluence === "connected" && (
        <SpaceChoice state={state} t={t} disabled={!state.canChange || saving} onChoose={saveSpace} />
      )}

      {!state.canChange && <Text size="small" weight="medium">{t("settings.not_admin")}</Text>}

      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">{t("panel.honesty")}</Text>
        <Text size="small" color="color.text.subtlest">{t("panel.trademark")}</Text>
      </Stack>
    </Stack>
  );
};

interface SpaceChoiceProps {
  state: SettingsPageState; t: (key: string) => string; disabled: boolean; onChoose: (spaceId: string | null, label: string) => void;
}

/**
 * The Confluence space of the record pages (plan 3, Task 3): "no space" and the reader's own spaces; a
 * chosen space the reader cannot see is named by its id. Choosing saves at once, as the toggles do.
 */
function SpaceChoice({ state, t, disabled, onChoose }: SpaceChoiceProps) {
  const none: Option = { label: t("settings.space_none"), value: NO_SPACE };
  const options: Option[] = [none, ...(state.spaces ?? []).map((sp) => ({ label: spaceLabel(sp), value: sp.id }))];
  const chosen = state.space === null ? none : options.find((o) => o.value === state.space!.id) ?? null;
  return (
    <Stack space="space.100">
      <Stack space="space.050">
        <Label labelFor={SPACE_ID}>{t("settings.space_label")}</Label>
        <Select
          id={SPACE_ID} options={options} value={chosen} isDisabled={disabled || state.spaces === null}
          onChange={(o: Option | null) => {
            const value = o?.value ?? NO_SPACE;
            onChoose(value === NO_SPACE ? null : value, o?.label ?? "");
          }}
        />
        <HelperMessage>{t("settings.space_help")}</HelperMessage>
      </Stack>
      {state.spaces === null && <Text size="small" color="color.text.warning">{t("settings.spaces_unreadable")}</Text>}
      {state.space !== null && !state.space.visible && <Text size="small" color="color.text.subtle">{fmt(t("settings.space_hidden"), { id: state.space.id })}</Text>}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
