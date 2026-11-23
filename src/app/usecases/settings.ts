// The project's settings (plan 2, Task 13; spec 5.3 item 4, 5.9): independent approval, on by default.
// Only a person who may administer the project in Jira may change it: a project admin or a Jira admin
// (ruling P22). The resolver reads the project from the Forge context (never from the payload) and
// whether the user may administer that project from Jira as the user (ruling F10);
// a display condition would be no protection (digest section 4). The Confluence space of spec 5.7 is
// plan 3's; saving the toggle keeps whatever is stored for it. No Forge import
// (test/app/layering.test.ts).
import type { Settings } from "../domain/types";
import type { Deps } from "../ports";

export type SaveSettingsResult = { ok: true } | { ok: false; reason: "not_permitted" };

/** The project's settings; a project without saved settings has independent approval on. */
export async function getSettings(deps: Deps, projectId: string): Promise<Settings> {
  return deps.store.getSettings(projectId);
}

/** Saves `s` over the project's settings when the user administers the project; refused, and nothing written, otherwise. */
export async function saveSettings(deps: Deps, isProjectAdmin: boolean, s: Settings): Promise<SaveSettingsResult> {
  if (!isProjectAdmin) return { ok: false, reason: "not_permitted" };
  await deps.store.saveSettings({ projectId: s.projectId, independentApproval: s.independentApproval, confluenceSpaceId: s.confluenceSpaceId });
  return { ok: true };
}

/**
 * What the settings page shows: `ready` false while the store's schema is not there (nothing else is
 * read then, and nothing can be changed); the project's independent approval; and whether the user
 * may change it.
 */
export interface SettingsPageState { ready: boolean; independentApproval: boolean; canChange: boolean }

export async function getSettingsPage(deps: Deps, isProjectAdmin: boolean, projectId: string): Promise<SettingsPageState> {
  if (!(await deps.store.ready())) return { ready: false, independentApproval: true, canChange: false };
  const s = await getSettings(deps, projectId);
  return { ready: true, independentApproval: s.independentApproval, canChange: isProjectAdmin };
}

/**
 * The settings page's toggle: independent approval of the project set to `on` by a project admin. The
 * refusal comes before anything is read; the other settings are kept as stored. Changing it changes
 * no gate: it decides who may decide from now on, and decisions already made stand as recorded.
 */
export async function setIndependentApproval(
  deps: Deps,
  isProjectAdmin: boolean,
  projectId: string,
  on: boolean,
): Promise<{ ok: true; independentApproval: boolean } | { ok: false; reason: "not_permitted" }> {
  if (!isProjectAdmin) return { ok: false, reason: "not_permitted" };
  const current = await getSettings(deps, projectId);
  const saved = await saveSettings(deps, true, { ...current, projectId, independentApproval: on });
  return saved.ok ? { ok: true, independentApproval: on } : saved;
}
