// Developer checks, shown only when getPanel says this is the development environment (`dev`),
// collapsed below the real panel (plan 2, Task 10; the Task 9 controls without those the real panel
// now covers; since Task 13 also the project admin read, the applied migrations and the store contract on Forge SQL). Each calls getPanel or the dev-only `diag` resolver, which refuses outside
// DEVELOPMENT (ruling F28), and shows the answer as JSON text. Never visible in production.
import React, { useState } from "react";
import { Button, CodeBlock, Inline, Spinner, Stack, Text } from "@forge/react";
import { type Call, errorText } from "./api";
import type { T } from "./view";

type Output = null | { label: string; running: true } | { label: string; running: false; text: string };

export function DevControls({ call, t }: { call: Call; t: T }) {
  const [open, setOpen] = useState(false);
  const [out, setOut] = useState<Output>(null);
  const busy = out !== null && out.running;

  const run = (label: string, key: string, payload: Record<string, unknown> = {}) => {
    setOut({ label, running: true });
    call<unknown>(key, payload).then(
      (a) => setOut({ label, running: false, text: JSON.stringify(a, null, 2) }),
      (e: unknown) => setOut({ label, running: false, text: `${t("panel.dev.failed")} ${errorText(e)}` }),
    );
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
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.attachBuffer"), "diag", { check: "attach", variant: "buffer" })}>
              {t("panel.dev.attachBuffer")}
            </Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => run(t("panel.dev.attachForm"), "diag", { check: "attach", variant: "formdata" })}>
              {t("panel.dev.attachForm")}
            </Button>
          </Inline>
          {out !== null && out.running && <Spinner size="small" label={out.label} />}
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
