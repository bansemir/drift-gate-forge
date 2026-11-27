// Developer checks, shown only when getPanel's `dev` is true, collapsed below the real panel (plan 2,
// Task 10; the Task 9 controls without those the real panel now covers; since Task 13 also the project
// admin read, the applied migrations and the store contract on Forge SQL; since the final fix wave the
// read-back probe, step by step, and the VARCHAR(255) probe; since plan 3, Task 1 the installation's
// contexts and the Confluence probe, with a field for the space; since plan 3, Task 3 the page render
// probe in its variants and the page size probe, with a field for the request bytes; since plan 3, Task 6
// the single-object check's cost check, with a field for the characters per source, and in its phase 2a
// the sweep of the two slow shapes, which reads the same field as a list of sizes; since plan 3, Task 7 the
// record chain of the current run). `dev` is true only in the DEVELOPMENT
// environment (ruling F28) AND with the Forge environment variable DRIFT_GATE_DEV_CHECKS set to "on"
// for it (final fix wave, M14; src/app/forge/devChecks.ts); absent or any other value, the controls
// are hidden on development too. Each control calls getPanel or the dev-only `diag` resolver, which
// answers only under the same two conditions, and shows the answer as JSON text. Never visible in
// production.
import React, { useRef, useState } from "react";
import { Button, CodeBlock, Inline, Label, Spinner, Stack, Text, Textfield } from "@forge/react";
import { fmt } from "../shared/i18n";
import { type Call, errorText } from "./api";
import { inputValue, readOnPress, sizeList, type T } from "./view";

/** What one step of the read-back probe answers (src/app/forge/readProbe.ts), as far as the loop reads it. */
type ProbeAnswer = { ok?: boolean; steps?: number; cls?: string; shape?: string; complete?: boolean; largestOk?: unknown; smallestFail?: unknown; factorVsJson?: unknown; factorVsStored?: unknown };

/** The figures of one step, for the summary above the full answers. */
const probeSummary = (a: ProbeAnswer) => ({
  cls: a.cls, shape: a.shape, complete: a.complete, largestOk: a.largestOk, smallestFail: a.smallestFail, factorVsJson: a.factorVsJson, factorVsStored: a.factorVsStored,
});

type Output = null | { label: string; running: true } | { label: string; running: false; text: string };

/** The page render probe's variants (plan 3, Task 3; diag pageRenderProbe): the button's text key and the payload's style fields. */
const RENDER_PROBES: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ["panel.dev.renderAbap", { language: "abap" }],
  ["panel.dev.renderText", { language: "text" }],
  ["panel.dev.renderNone", { language: "none" }],
  ["panel.dev.renderProfile", { language: "none", person: "profile" }],
  ["panel.dev.renderPlain", { language: "none", person: "text" }],
];

export function DevControls({ call, t }: { call: Call; t: T }) {
  const [open, setOpen] = useState(false);
  const [out, setOut] = useState<Output>(null);
  // the Confluence probes' space and the size probe's bytes, read when a button is pressed (view.ts readOnPress)
  const space = useRef("");
  const bytes = useRef("");
  const chars = useRef("");
  const busy = out !== null && out.running;

  const run = (label: string, key: string, payload: Record<string, unknown> = {}) => {
    setOut({ label, running: true });
    call<unknown>(key, payload).then(
      (a) => setOut({ label, running: false, text: JSON.stringify(a, null, 2) }),
      (e: unknown) => setOut({ label, running: false, text: `${t("panel.dev.failed")} ${errorText(e)}` }),
    );
  };

  // the read-back probe: one diag call per step of its plan, until the answer says it was the last
  const runProbe = async () => {
    const label = t("panel.dev.readProbe");
    const answers: (ProbeAnswer | { step: number; failed: string })[] = [];
    for (let step = 0; ; step += 1) {
      setOut({ label: fmt(t("panel.dev.probeStep"), { label, n: step + 1 }), running: true });
      let a: ProbeAnswer;
      try {
        a = await call<ProbeAnswer>("diag", { check: "readProbe", step });
      } catch (e) {
        answers.push({ step, failed: `${t("panel.dev.failed")} ${errorText(e)}` });
        break;
      }
      answers.push(a);
      if (a.ok !== true || typeof a.steps !== "number" || step + 1 >= a.steps) break;
    }
    const summary = answers.map((a) => ("failed" in a ? a : probeSummary(a)));
    setOut({ label, running: false, text: JSON.stringify({ summary, answers }, null, 2) });
  };

  return (
    <Stack space="space.100">
      <Inline>
        <Button appearance="subtle" spacing="compact" iconBefore={open ? "chevron-down" : "chevron-right"} onClick={() => setOpen(!open)}>
          {t("panel.dev.toggle")}
        </Button>
      </Inline>
      {open && (
        <Stack space="space.100">
          <Inline space="space.100" shouldWrap>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.state"), "getPanel")}>{t("panel.dev.state")}</Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.mirror"), "diag", { check: "mirror" })}>{t("panel.dev.mirror")}</Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.forgeMirror"), "diag", { check: "forgeMirror" })}>
              {t("panel.dev.forgeMirror")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.actor"), "diag", { check: "actor" })}>{t("panel.dev.actor")}</Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.projectAdmin"), "diag", { check: "projectAdmin" })}>
              {t("panel.dev.projectAdmin")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.migrations"), "diag", { check: "migrations" })}>
              {t("panel.dev.migrations")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.contract"), "diag", { check: "storeContract" })}>
              {t("panel.dev.contract")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.recordChain"), "diag", { check: "recordChain" })}>
              {t("panel.dev.recordChain")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.attachBuffer"), "diag", { check: "attach", variant: "buffer" })}>
              {t("panel.dev.attachBuffer")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.attachForm"), "diag", { check: "attach", variant: "formdata" })}>
              {t("panel.dev.attachForm")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => void runProbe()}>{t("panel.dev.readProbe")}</Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.varcharProbe"), "diag", { check: "varcharProbe" })}>
              {t("panel.dev.varcharProbe")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.contexts"), "diag", { check: "contexts" })}>
              {t("panel.dev.contexts")}
            </Button>
          </Inline>
          <Stack space="space.050">
            <Label labelFor="drift-gate-dev-space">{t("panel.dev.space")}</Label>
            <Textfield
              id="drift-gate-dev-space" defaultValue="" maxLength={255} isDisabled={busy}
              onChange={(e) => {
                space.current = inputValue(e);
              }}
            />
            <Inline>
              <Button
                spacing="compact" isDisabled={busy}
                onClick={readOnPress(space, (s) => run(t("panel.dev.confluenceProbe"), "diag", { check: "confluenceProbe", space: s }))}
              >
                {t("panel.dev.confluenceProbe")}
              </Button>
            </Inline>
            <Inline space="space.100" shouldWrap>
              {RENDER_PROBES.map(([key, variant]) => (
                <Button
                  key={key} spacing="compact" isDisabled={busy}
                  onClick={readOnPress(space, (s) => run(t(key), "diag", { check: "pageRenderProbe", space: s, ...variant }))}
                >
                  {t(key)}
                </Button>
              ))}
            </Inline>
            <Label labelFor="drift-gate-dev-bytes">{t("panel.dev.sizeBytes")}</Label>
            <Textfield
              id="drift-gate-dev-bytes" defaultValue="" maxLength={9} isDisabled={busy}
              onChange={(e) => {
                bytes.current = inputValue(e);
              }}
            />
            <Inline>
              <Button
                spacing="compact" isDisabled={busy}
                onClick={readOnPress(bytes, (b) => run(t("panel.dev.sizeProbe"), "diag", { check: "pageRenderProbe", space: space.current, targetBytes: Number(b.trim()) }))}
              >
                {t("panel.dev.sizeProbe")}
              </Button>
            </Inline>
            <Label labelFor="drift-gate-dev-chars">{t("panel.dev.objectCostChars")}</Label>
            <Textfield
              id="drift-gate-dev-chars" defaultValue="" maxLength={120} isDisabled={busy}
              onChange={(e) => {
                chars.current = inputValue(e);
              }}
            />
            <Inline>
              <Button
                spacing="compact" isDisabled={busy}
                onClick={readOnPress(chars, (c) => run(t("panel.dev.objectCost"), "diag", { check: "objectCost", ...(c.trim() === "" ? {} : { chars: Number(c.trim()) }) }))}
              >
                {t("panel.dev.objectCost")}
              </Button>
              <Button
                spacing="compact" isDisabled={busy}
                onClick={readOnPress(chars, (c) =>
                  run(t("panel.dev.objectCostSweep"), "diag", { check: "objectCostSweep", ...(c.trim() === "" ? {} : { sizes: sizeList(c) }) }))}
              >
                {t("panel.dev.objectCostSweep")}
              </Button>
            </Inline>
          </Stack>
          {out !== null && out.running && (
            <Inline space="space.100" alignBlock="center">
              <Spinner size="small" label={out.label} />
              <Text size="small">{out.label}</Text>
            </Inline>
          )}
          {out !== null && !out.running && (
            <Stack space="space.050">
              <Text size="small">{out.label}</Text>
              <CodeBlock language="json" text={out.text} />
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );
}
