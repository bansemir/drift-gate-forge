// The panel's calls of its resolvers (src/app/forge/resolvers.ts) and the shapes of their answers.
// Every call carries the reader's locale: the resolver context has none (digest surprise 7). The
// resolvers take the work item from the Forge context, never from a payload.
import { invoke } from "@forge/bridge";
import type { GateState } from "../../app/domain/types";
import type { ObjectContext } from "../../app/usecases/objectContext";
import type { ObjectDetail } from "../../app/usecases/objectDetail";
import type { PanelState } from "../../app/usecases/panel";

/** getPanel's answer: the PanelState and whether this is the development environment. */
export type Panel = PanelState & { dev: boolean };
/** What an action answers: done, or refused with a reason the panel names (view.ts refusalKey). */
export type Refused = { ok: false; reason: string };
export type StartAnswer = { ok: true; runId: string } | Refused;
export type DecideAnswer = { ok: true; gate: GateState } | Refused;
export type ObjectAnswer = { ok: true; detail: ObjectDetail } | Refused;
/** getContext's answer (plan 3, Task 4): the object's context, searched as the reader, or refused (no_user). */
export type ContextAnswer = { ok: true; context: ObjectContext } | Refused;
/** exportRecord's answer (plan 2, Task 13): the record job is queued, or refused. */
export type RecordAnswer = { ok: true } | Refused;

export type Call = <T>(key: string, payload?: Record<string, unknown>) => Promise<T>;

/** A call function for the reader's locale. Without a metadata request, invoke resolves with the resolver's value as it is. */
export function makeCall(locale: string): Call {
  return <T,>(key: string, payload: Record<string, unknown> = {}) => invoke<T>(key, { ...payload, locale }).then((r) => r as T);
}

/** An error's message for the developer checks. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
