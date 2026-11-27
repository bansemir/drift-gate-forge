import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { NO_SPACE, spaceChoiceView } from "../../src/frontend/settings/view";

// The settings page's space choice as data (src/frontend/settings/view.ts; plan 3, Task 3, and the cut B
// exit check). The Task 3 review's minor: while the reader's spaces cannot be read, the select was
// disabled as a whole, so a saved space could not be cleared, although clearing needs no list
// (usecases/settings.ts setConfluenceSpace). "No space" now stays selectable then.

const NONE = "No space: the record is the Markdown file alone";
const QA = { id: "s1", key: "QA", name: "QA" };
const OPS = { id: "s2", key: "OPS", name: "Ops" };

describe("the space choice (src/frontend/settings/view.ts)", () => {
  test("the reader's spaces: No space first, then each space by name and key; the saved one is chosen", () => {
    const v = spaceChoiceView({ space: { ...OPS, visible: true }, spaces: [QA, OPS] }, NONE, false);
    expect(v.options).toEqual([{ label: NONE, value: NO_SPACE }, { label: "QA (QA)", value: "s1" }, { label: "Ops (OPS)", value: "s2" }]);
    expect(v.chosen).toEqual({ label: "Ops (OPS)", value: "s2" });
    expect(v.isDisabled).toBe(false);
    expect(v.notes).toEqual([]);
    expect(spaceChoiceView({ space: null, spaces: [QA] }, NONE, false).chosen).toEqual({ label: NONE, value: NO_SPACE });
  });

  test("spaces that cannot be read: No space stays selectable while a space is saved, so it can be cleared", () => {
    const v = spaceChoiceView({ space: { id: "s2", key: "", name: "", visible: false }, spaces: null }, NONE, false);
    expect(v.options).toEqual([{ label: NONE, value: NO_SPACE }]);
    expect(v.isDisabled).toBe(false);
    // the saved space is no option to choose again (it could not be checked), so the select shows none
    expect(v.chosen).toBeNull();
    // the page says why the list is empty and how to clear the saved space, not that the space is hidden
    expect(v.notes).toEqual([{ key: "settings.spaces_unreadable", vars: {} }, { key: "settings.space_chosen_unreadable", vars: { id: "s2" } }]);
  });

  test("spaces that cannot be read and no space saved: nothing to choose, so the select is disabled", () => {
    const v = spaceChoiceView({ space: null, spaces: null }, NONE, false);
    expect(v.isDisabled).toBe(true);
    expect(v.chosen).toEqual({ label: NONE, value: NO_SPACE });
    expect(v.notes).toEqual([{ key: "settings.spaces_unreadable", vars: {} }]);
  });

  test("a saved space the reader cannot see is named by its id; a reader who may not change it gets a disabled select", () => {
    const v = spaceChoiceView({ space: { id: "s9", key: "", name: "", visible: false }, spaces: [QA] }, NONE, false);
    expect(v.chosen).toBeNull();
    expect(v.isDisabled).toBe(false);
    expect(v.notes).toEqual([{ key: "settings.space_hidden", vars: { id: "s9" } }]);
    expect(spaceChoiceView({ space: null, spaces: [QA] }, NONE, true).isDisabled).toBe(true);
    expect(spaceChoiceView({ space: { id: "s2", key: "", name: "", visible: false }, spaces: null }, NONE, true).isDisabled).toBe(true);
  });

  test("a space without a key is named by its name alone", () => {
    expect(spaceChoiceView({ space: null, spaces: [{ id: "s3", key: "", name: "Personal" }] }, NONE, false).options[1]).toEqual({ label: "Personal", value: "s3" });
  });

  test("the settings page renders the view (source check) and no longer disables the select for an unreadable list", () => {
    const src = readFileSync(join("src", "frontend", "settings", "index.tsx"), "utf8");
    expect(src).toMatch(/const view = spaceChoiceView\(state, t\("settings\.space_none"\), disabled\);/);
    expect(src).toMatch(/isDisabled=\{view\.isDisabled\}/);
    expect(src).not.toMatch(/state\.spaces === null\}/);
  });
});
