// The project's settings (plan 2, Task 13; spec 5.3 item 4, 5.9): independent approval, on by default,
// and since the final fix wave "Allow demo runs" (I1: the user's decision of 2026-11-23, on by default,
// so that a judge can start at once; a project admin switches it off for a real project). Only a
// person who may administer the project in Jira may change them: a project admin or a Jira admin
// (ruling P22). The resolver reads the project from the Forge context (never from the payload) and
// whether the user may administer that project from Jira as the user (ruling F10); a display
// condition would be no protection (digest section 4). Each setter writes only its own setting
// (ruling P24: Store.updateSettings), so that the two toggles, and plan 3's Confluence space, never
// overwrite each other. No Forge import (test/app/layering.test.ts).
import type { Settings } from "../domain/types";
import type { Deps } from "../ports";

/** The project's settings; a project without saved settings has both toggles on. */
export async function getSettings(deps: Deps, projectId: string): Promise<Settings> {
  return deps.store.getSettings(projectId);
}

/**
 * What the settings page shows: `ready` false while the store's schema is not there (nothing else is
 * read then, and nothing can be changed); the project's two toggles; and whether the user may change
 * them.
 */
export interface SettingsPageState { ready: boolean; independentApproval: boolean; allowDemoRuns: boolean; canChange: boolean }

export async function getSettingsPage(deps: Deps, isProjectAdmin: boolean, projectId: string): Promise<SettingsPageState> {
  if (!(await deps.store.ready())) return { ready: false, independentApproval: true, allowDemoRuns: true, canChange: false };
  const s = await getSettings(deps, projectId);
  return { ready: true, independentApproval: s.independentApproval, allowDemoRuns: s.allowDemoRuns, canChange: isProjectAdmin };
}

/** A setting the settings page's toggles change. */
export type SettingKey = "independentApproval" | "allowDemoRuns";
export type SetSettingResult = { ok: true; setting: SettingKey; on: boolean } | { ok: false; reason: "not_permitted" };

/** Writes one setting of the project when the user administers it; refused, and nothing written, otherwise. */
async function setSetting(deps: Deps, isProjectAdmin: boolean, projectId: string, setting: SettingKey, on: boolean): Promise<SetSettingResult> {
  if (!isProjectAdmin) return { ok: false, reason: "not_permitted" };
  await deps.store.updateSettings(projectId, setting === "independentApproval" ? { independentApproval: on } : { allowDemoRuns: on });
  return { ok: true, setting, on };
}

/**
 * Independent approval of the project set to `on` by a person who administers it. Changing it changes
 * no gate: it decides who may decide from now on, and decisions already made stand as recorded.
 */
export function setIndependentApproval(deps: Deps, isProjectAdmin: boolean, projectId: string, on: boolean): Promise<SetSettingResult> {
  return setSetting(deps, isProjectAdmin, projectId, "independentApproval", on);
}

/**
 * "Allow demo runs" of the project set to `on` by a person who administers it (final fix wave, I1).
 * While it is off, a demo run cannot be started, and an existing demo run never clears the gate
 * (ruling P23); switching it on again lets such a run's gate count as before.
 */
export function setAllowDemoRuns(deps: Deps, isProjectAdmin: boolean, projectId: string, on: boolean): Promise<SetSettingResult> {
  return setSetting(deps, isProjectAdmin, projectId, "allowDemoRuns", on);
}
