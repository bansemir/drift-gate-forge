// The settings page's space choice as data (plan 3, Task 3; the cut B exit check): the select's
// options, the chosen one, whether it is disabled, and the notes under it. Pure, so that the tests can
// check it without a UI Kit render; src/frontend/settings/index.tsx renders it.
//
// The Task 3 review's minor: while the reader's spaces cannot be read (`spaces` null), the select was
// disabled as a whole, so a saved space could not be cleared, although clearing needs no list
// (usecases/settings.ts setConfluenceSpace saves null without a check). "No space" now stays
// selectable then, and a note names the saved space by its id and says how to clear it.
import type { SettingsPageState } from "../../app/usecases/settings";

/** The select's value for "no space". */
export const NO_SPACE = "";

/** An option of the select. */
export interface SpaceOption { label: string; value: string }

/** A note under the select: a translation key and its placeholders. */
export interface SpaceNote { key: string; vars: Record<string, string> }

export interface SpaceChoiceView {
  options: SpaceOption[];
  /** The option of the saved space; null when the saved space is no option (the reader cannot see it, or the list could not be read). */
  chosen: SpaceOption | null;
  isDisabled: boolean;
  notes: SpaceNote[];
}

/** A space as the select names it: its name and key. */
const spaceLabel = (sp: { name: string; key: string }): string => (sp.key === "" ? sp.name : `${sp.name} (${sp.key})`);

/**
 * The space choice of `state`. `noneLabel` is the text of "no space"; `locked` disables the select (the
 * reader may not change the settings, or a save is running). The select is disabled too when there is
 * nothing to choose: the spaces cannot be read and no space is saved.
 */
export function spaceChoiceView(state: Pick<SettingsPageState, "space" | "spaces">, noneLabel: string, locked: boolean): SpaceChoiceView {
  const none: SpaceOption = { label: noneLabel, value: NO_SPACE };
  const options: SpaceOption[] = [none, ...(state.spaces ?? []).map((sp) => ({ label: spaceLabel(sp), value: sp.id }))];
  const saved = state.space;
  const chosen = saved === null ? none : options.find((o) => o.value === saved.id) ?? null;
  const notes: SpaceNote[] = [];
  if (state.spaces === null) {
    notes.push({ key: "settings.spaces_unreadable", vars: {} });
    if (saved !== null) notes.push({ key: "settings.space_chosen_unreadable", vars: { id: saved.id } });
  } else if (saved !== null && !saved.visible) {
    notes.push({ key: "settings.space_hidden", vars: { id: saved.id } });
  }
  return { options, chosen, isDisabled: locked || (state.spaces === null && saved === null), notes };
}
