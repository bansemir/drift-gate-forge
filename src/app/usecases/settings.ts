// The project's settings (plan 2, Task 13; spec 5.3 item 4, 5.9): independent approval, on by default,
// and since the final fix wave "Allow demo runs" (I1: the user's decision of 2026-11-23, on by default,
// so that a judge can start at once; a project admin switches it off for a real project). Plan 3, Task 3
// adds the Confluence space the record pages go to (spec 5.7, 5.9; ruling F6). Only a person who may
// administer the project in Jira may change them: a project admin or a Jira admin (ruling P22). The
// resolver reads the project from the Forge context (never from the payload) and whether the user may
// administer that project from Jira as the user (ruling F10); a display condition would be no
// protection (digest section 4). Each setter writes only its own setting (ruling P24:
// Store.updateSettings), so that the two toggles and the space never overwrite each other.
//
// The space (ruling F6): the record job writes the page as the app, in a queue consumer without a user
// (plan 3's Global Constraints: user identity never travels into background work). So the choice of a
// space is checked here, as the user: the space must be one of the spaces the admin may view, as the
// resolver lists them as the user (UserSearch.listSpaces), and (a security fix found by the commit
// hook, plan 3, Task 3) one where the admin may create pages, read as the user too
// (UserSearch.canCreatePages). Otherwise a project admin who may only read a space could make the app
// create pages in it (a confused deputy). The list is bounded (adapters/userSearch.ts MAX_SPACES): a
// space beyond it cannot be chosen. No Forge import (test/app/layering.test.ts).
import type { Settings, SettingsPatch } from "../domain/types";
import type { Deps, SpaceInfo } from "../ports";
import type { ConfluenceState } from "./panel";

/** The project's settings; a project without saved settings has both toggles on and no space. */
export async function getSettings(deps: Deps, projectId: string): Promise<Settings> {
  return deps.store.getSettings(projectId);
}

/**
 * The project's chosen space as the settings page shows it: its id, and its key and name when the user
 * may view it (`visible`); a space the user cannot see (or that is beyond the listed spaces) shows by
 * its id only.
 */
export interface ChosenSpace { id: string; key: string; name: string; visible: boolean }

/**
 * What the settings page shows: `ready` false while the store's schema is not there (nothing else is
 * read then, and nothing can be changed); the project's two toggles; whether the user may change them;
 * and since plan 3, Task 3 (ruling F25's settings part) whether Confluence is connected (the backend's
 * ConfluenceGateway.connected(), never the frontend's product context), the project's chosen space, and
 * the spaces the user may choose from: null when Confluence is not connected (the page then hides the
 * space choice, plan 3's Global Constraints) or when they could not be read.
 */
export interface SettingsPageState {
  ready: boolean; independentApproval: boolean; allowDemoRuns: boolean; canChange: boolean;
  confluence: ConfluenceState; space: ChosenSpace | null; spaces: SpaceInfo[] | null;
}

/**
 * The settings page's state. `visible` is the user's spaces as the resolver listed them as the user
 * (null: Confluence is not connected, or the list could not be read); it is passed in, so that this
 * use case needs no user port of its own.
 */
export async function getSettingsPage(deps: Deps, isProjectAdmin: boolean, projectId: string, visible: readonly SpaceInfo[] | null = null): Promise<SettingsPageState> {
  const confluence: ConfluenceState = deps.confluence.connected() ? "connected" : "not_connected";
  const spaces = confluence === "connected" && visible !== null ? visible.map((sp) => ({ ...sp })) : null;
  if (!(await deps.store.ready())) {
    return { ready: false, independentApproval: true, allowDemoRuns: true, canChange: false, confluence, space: null, spaces };
  }
  const s = await getSettings(deps, projectId);
  return {
    ready: true, independentApproval: s.independentApproval, allowDemoRuns: s.allowDemoRuns, canChange: isProjectAdmin,
    confluence, space: chosenSpace(s.confluenceSpaceId, spaces), spaces,
  };
}

function chosenSpace(id: string | null, spaces: readonly SpaceInfo[] | null): ChosenSpace | null {
  if (id === null) return null;
  const known = spaces?.find((sp) => sp.id === id);
  return known ? { ...known, visible: true } : { id, key: "", name: "", visible: false };
}

/** A setting the settings page's toggles change. */
export type SettingKey = "independentApproval" | "allowDemoRuns";
export type SetSettingResult = { ok: true; setting: SettingKey; on: boolean } | { ok: false; reason: "not_permitted" };

/** Writes one setting of the project when the user administers it; refused, and nothing written, otherwise. */
async function setSetting(deps: Deps, isProjectAdmin: boolean, projectId: string, setting: SettingKey, on: boolean): Promise<SetSettingResult> {
  if (!isProjectAdmin) return { ok: false, reason: "not_permitted" };
  const patch: SettingsPatch = setting === "independentApproval" ? { independentApproval: on } : { allowDemoRuns: on };
  await deps.store.updateSettings(projectId, patch);
  return { ok: true, setting, on };
}

/**
 * Independent approval of the project set to `on` by a person who administers it. Decisions already
 * made are not rewritten, but the gate reads the setting each time it is computed (fix round of 2026-12,
 * G2): while it is on, an approval by the person who started the run does not count, so switching it on
 * can block a work item that was cleared, and switching it off counts such approvals again.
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

/**
 * Why a space is not saved: not an admin, Confluence not connected, a space the user may not view, the
 * user's spaces could not be read, or (the security fix) the user may not create pages in the space.
 */
export type SpaceRefusal = "not_permitted" | "confluence_not_connected" | "space_not_visible" | "spaces_unreadable" | "space_not_writable";
export type SetSpaceResult = { ok: true; setting: "confluenceSpaceId"; spaceId: string | null } | { ok: false; reason: SpaceRefusal };

/**
 * The project's Confluence space for the record pages set to `spaceId` (null: none, the record is the
 * Markdown file alone) by a person who administers the project (plan 3, Task 3; ruling F6). `visible`
 * is the user's spaces as listed as the user (null when they could not be read). Refused, and nothing
 * read or written, for a person who may not administer the project; a space (not null) is refused
 * while Confluence is not connected, when `visible` is null, when it is not among `visible`, and (the
 * security fix) when the user may not create pages in it (`deps.search.canCreatePages`, the user's own
 * port: false on any failure; a check that throws, a missing consent, saves nothing). Clearing the space
 * needs neither Confluence, the list nor the check. It changes no page already written: the next record
 * of a run whose page exists updates that page where it is.
 */
export async function setConfluenceSpace(
  deps: Deps, isProjectAdmin: boolean, projectId: string, spaceId: string | null, visible: readonly SpaceInfo[] | null,
): Promise<SetSpaceResult> {
  if (!isProjectAdmin) return { ok: false, reason: "not_permitted" };
  if (spaceId !== null) {
    if (!deps.confluence.connected()) return { ok: false, reason: "confluence_not_connected" };
    if (visible === null) return { ok: false, reason: "spaces_unreadable" };
    if (!visible.some((sp) => sp.id === spaceId)) return { ok: false, reason: "space_not_visible" };
    if ((await deps.search.canCreatePages(spaceId)) !== true) return { ok: false, reason: "space_not_writable" };
  }
  await deps.store.updateSettings(projectId, { confluenceSpaceId: spaceId });
  return { ok: true, setting: "confluenceSpaceId", spaceId };
}
