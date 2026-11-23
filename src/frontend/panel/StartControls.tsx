// The start controls (plan 2, Task 10; spec 5.3 item 1): two selects over the work item's .zip
// attachments labelled before and after, the wave name, the declared producer, the start button,
// and the demo actions (ruling F4a). Everything is disabled with the not_permitted text when the
// reader may not start; the backend checks the same rules again. The wave name field is
// uncontrolled (view.ts inputValue: a controlled field loses keystrokes through UI Kit's bridge).
// Every change goes through one holder that is updated at once, so that events in quick succession
// never undo each other, and the start button reads that holder when it is pressed (view.ts
// startOnPress), never the selection of the render it was drawn in.
import React, { useRef, useState } from "react";
import { HelperMessage, Inline, Label, LoadingButton, Select, Stack, Text, Textfield, Heading } from "@forge/react";
import type { PanelState } from "../../app/usecases/panel";
import type { Producer } from "../../engine";
import {
  attachmentLabel, inputValue, PRODUCERS, producerKey, startOnPress, startPayload, type StartSelection, type T, WAVE_NAME_MAX,
} from "./view";

const NO_SELECTION: StartSelection = { before: null, after: null, waveName: "", producer: "unknown" };

type Option = { label: string; value: string };

interface Props {
  state: Pick<PanelState, "attachments" | "can" | "notices">;
  /** The demo steps on offer (view.ts demoSteps); none while the project does not allow demo runs. */
  demo: (1 | 2)[];
  /** Whether the attachment form is shown; a done demo run shows only the demo actions here when false. */
  showForm: boolean;
  t: T;
  locale: string;
  busy: "start" | "demo1" | "demo2" | null;
  onStart: (payload: NonNullable<ReturnType<typeof startPayload>>) => void;
  onDemo: (step: 1 | 2) => void;
}

export function StartControls({ state, demo, showForm, t, locale, busy, onStart, onDemo }: Props) {
  const [sel, setShown] = useState<StartSelection>(NO_SELECTION);
  const latest = useRef<StartSelection>(NO_SELECTION);
  const setSel = (change: (s: StartSelection) => StartSelection): void => {
    latest.current = change(latest.current);
    setShown(latest.current);
  };
  const allowed = state.can.start;
  const disabled = !allowed || busy !== null;
  const options: Option[] = state.attachments.map((a) => ({ label: attachmentLabel(a, locale), value: a.id }));
  const producers: Option[] = (Object.keys(PRODUCERS) as Producer[]).map((p) => ({ label: t(producerKey(p)), value: p }));
  const chosen = (id: string | null): Option | null => options.find((o) => o.value === id) ?? null;
  const payload = startPayload(state, sel);
  const unreadable = state.notices.includes("attachments_unavailable");

  return (
    <Stack space="space.200">
      {!allowed && <Text color="color.text.warning">{t("refuse.not_permitted")}</Text>}
      {showForm && (
        <Stack space="space.100">
          <Heading size="xsmall">{t("start.heading")}</Heading>
          {options.length === 0 && !unreadable && <Text size="small" color="color.text.subtle">{t("start.no_attachments")}</Text>}
          <Stack space="space.050">
            <Label labelFor="drift-gate-before">{t("label.before")}</Label>
            <Select
              id="drift-gate-before" options={options} value={chosen(sel.before)} placeholder={t("label.choose_attachment")}
              isDisabled={disabled || options.length === 0}
              onChange={(o: Option | null) => setSel((s) => ({ ...s, before: o?.value ?? null }))}
            />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="drift-gate-after">{t("label.after")}</Label>
            <Select
              id="drift-gate-after" options={options} value={chosen(sel.after)} placeholder={t("label.choose_attachment")}
              isDisabled={disabled || options.length === 0}
              onChange={(o: Option | null) => setSel((s) => ({ ...s, after: o?.value ?? null }))}
            />
          </Stack>
          {sel.before !== null && sel.before === sel.after && <Text size="small" color="color.text.subtle">{t("start.same_attachment")}</Text>}
          <Stack space="space.050">
            <Label labelFor="drift-gate-wave">{t("label.wave_name")}</Label>
            <Textfield
              id="drift-gate-wave" defaultValue="" maxLength={WAVE_NAME_MAX} placeholder={t("label.wave_name_placeholder")} isDisabled={disabled}
              onChange={(e) => {
                const waveName = inputValue(e);
                setSel((s) => ({ ...s, waveName }));
              }}
            />
            <HelperMessage>{t("label.wave_name_help")}</HelperMessage>
          </Stack>
          <Stack space="space.050">
            <Label labelFor="drift-gate-producer">{t("label.producer")}</Label>
            <Select
              id="drift-gate-producer" options={producers} value={producers.find((p) => p.value === sel.producer) ?? null} isDisabled={disabled}
              onChange={(o: Option | null) => setSel((s) => ({ ...s, producer: (o?.value ?? "unknown") as Producer }))}
            />
            <HelperMessage>{t("label.producer_help")}</HelperMessage>
          </Stack>
          <Text size="small" color="color.text.subtle">{t("panel.boundary")}</Text>
          <Inline>
            <LoadingButton appearance="primary" isLoading={busy === "start"} isDisabled={disabled || payload === null} onClick={startOnPress(state, latest, onStart)}>
              {t("action.start")}
            </LoadingButton>
          </Inline>
        </Stack>
      )}
      {demo.length === 0 ? (
        showForm && <Text size="small" color="color.text.subtle">{t("start.demo_disabled")}</Text>
      ) : (
        <Stack space="space.100">
          {showForm && <Heading size="xsmall">{t("start.demo_heading")}</Heading>}
          <Text size="small" color="color.text.subtle">{t(demo.includes(2) ? "start.demo_step2_hint" : "start.demo_hint")}</Text>
          <Inline space="space.100" shouldWrap>
            {demo.includes(2) && (
              <LoadingButton appearance="primary" isLoading={busy === "demo2"} isDisabled={disabled} onClick={() => onDemo(2)}>
                {t("action.demo_step2")}
              </LoadingButton>
            )}
            <LoadingButton isLoading={busy === "demo1"} isDisabled={disabled} onClick={() => onDemo(1)}>
              {t("action.demo")}
            </LoadingButton>
          </Inline>
        </Stack>
      )}
    </Stack>
  );
}
