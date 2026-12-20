import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { MAX_WAVE_NAME, STALE_RUN_MS } from "../../src/app/domain/inputs";
import { RUN_ERROR_ACTIONS } from "../../src/app/domain/messages";
import { MAX_COMMENT } from "../../src/app/usecases/decide";
import { fmt, formatSize, formatTime, langOf, pick, placeholders } from "../../src/frontend/shared/i18n";
import {
  CHANGES, COMMENT_MAX, DECISION_STATES, GATE_REASONS, GATE_STATUSES, MATCHES, MAX_POLLS, NOTICES, POLL_MS, PRODUCERS, RECORD_MAX_POLLS,
  recordRefusalKey, REFUSALS, RUN_ERRORS, SEVERITIES, VERDICTS, WAVE_ACK_NAME, WAVE_ACK_TYPE, waveAckPayload, WAVE_NAME_MAX,
} from "../../src/frontend/panel/view";
import { WAVE_ACK_OBJ_NAME, WAVE_ACK_OBJ_TYPE } from "../../src/app/domain/gate";
import type { RecordRefusal } from "../../src/app/domain/record";
import { listFiles } from "../helpers/files";

// Plan 2, Task 10: `fmt` (brief step 2), and ruling F26: every code the backend can send has a text
// in both languages, every key the panel names exists in both files with the same placeholders, the
// brief's texts stand as written, and the wording rules of handoff section 7 hold.

const en: Record<string, string> = JSON.parse(readFileSync("locales/en-US.json", "utf8"));
const de: Record<string, string> = JSON.parse(readFileSync("locales/de-DE.json", "utf8"));

describe("fmt", () => {
  test("the brief's cases", () => {
    expect(fmt("Blocked: {fails} object(s)", { fails: 2 })).toBe("Blocked: 2 object(s)");
    expect(fmt("Blocked: {fails} object(s), {open} open", { fails: 2 })).toBe("Blocked: 2 object(s), {open} open");
  });

  test("every occurrence is replaced, zero and strings included, and a value is never expanded again", () => {
    expect(fmt("{a}/{a}/{b}", { a: 0, b: "x" })).toBe("0/0/x");
    expect(fmt("{a}", { a: "{b}", b: "no" })).toBe("{b}");
    expect(fmt("{ a } {1x} {}", { a: 1 })).toBe("{ a } {1x} {}");
    expect(fmt("no placeholders", {})).toBe("no placeholders");
    // a name of Object.prototype is no value
    expect(fmt("{toString}", {})).toBe("{toString}");
  });

  test("placeholders lists each name once in the order of first use", () => {
    expect(placeholders("{b} {a} {b}")).toEqual(["b", "a"]);
    expect(placeholders("none")).toEqual([]);
  });
});

describe("language, time and size", () => {
  test("langOf: German for de in any form and case, English for everything else", () => {
    for (const l of ["de", "de-DE", "de_CH", "DE-at"]) expect(langOf(l), l).toBe("de");
    for (const l of ["en-US", "en", "fr-FR", "", "deu", "denmark", undefined, null]) expect(langOf(l), String(l)).toBe("en");
  });

  test("pick takes the German text for German, the English one otherwise and when the German is empty", () => {
    expect(pick("de", "en", "de")).toBe("de");
    expect(pick("en", "en", "de")).toBe("en");
    expect(pick("de", "en", "")).toBe("en");
  });

  test("formatTime writes the locale's date and time; a time that does not parse comes back as it is", () => {
    expect(formatTime("2026-11-23T02:02:16.775Z", "en-US", "UTC")).toBe("Nov 23, 2026, 2:02 AM");
    expect(formatTime("2026-11-23T02:02:16.775Z", "de-DE", "UTC")).toBe("23.11.2026, 02:02");
    expect(formatTime("not a time", "en-US")).toBe("not a time");
    expect(formatTime(null, "en-US")).toBe("");
    expect(formatTime("2026-11-23T02:02:16.775Z", "xx-invalid-locale-!!", "UTC")).toBe("2026-11-23T02:02:16.775Z");
  });

  test("formatSize", () => {
    expect(formatSize(0)).toBe("0 B");
    expect(formatSize(1023)).toBe("1023 B");
    expect(formatSize(1536)).toBe("1.5 KB");
    expect(formatSize(204_800)).toBe("200 KB");
    expect(formatSize(20 * 1024 * 1024)).toBe("20 MB");
    expect(formatSize(-1)).toBe("");
    // German writes the decimal comma (final fix wave, German pass)
    expect(formatSize(1536, "de")).toBe("1,5 KB");
    expect(formatSize(2.25 * 1024 * 1024, "de")).toBe("2,3 MB");
    expect(formatSize(204_800, "de")).toBe("200 KB");
    expect(formatSize(1536, "en")).toBe("1.5 KB");
  });
});

describe("translation keys (ruling F26)", () => {
  const families: [string, Readonly<Record<string, unknown>>, (code: string) => string][] = [
    ["gate reasons", GATE_REASONS, (c) => `gate.${c}`],
    ["gate statuses", GATE_STATUSES, (c) => `gate.status.${c}`],
    ["notices", NOTICES, (c) => `notice.${c}`],
    ["refusals", REFUSALS, (c) => `refuse.${c}`],
    ["run errors", RUN_ERRORS, (c) => `error.${c}`],
    ["producers", PRODUCERS, (c) => `producer.${c}`],
    ["verdicts", VERDICTS, (c) => `verdict.${c}`],
    ["severities", SEVERITIES, (c) => `severity.${c}`],
    ["changes", CHANGES, (c) => `change.${c}`],
    ["match confidences", MATCHES, (c) => `match.${c}`],
    ["decision states", DECISION_STATES, (c) => `decision.${c}`],
  ];

  test.each(families)("every one of the %s has a text in both languages", (_name, codes, key) => {
    const missing: string[] = [];
    for (const code of Object.keys(codes)) {
      const k = key(code);
      if (!(en[k] ?? "").trim() || !(de[k] ?? "").trim()) missing.push(k);
    }
    expect(missing).toEqual([]);
  });

  test("the fallbacks for a code outside the lists exist", () => {
    for (const k of ["refuse.other", "error.unknown", "decision.self"]) {
      expect(en[k], k).toBeTruthy();
      expect(de[k], k).toBeTruthy();
    }
  });

  test("the panel's run errors are exactly the domain's codes", () => {
    expect(Object.keys(RUN_ERRORS).sort()).toEqual(Object.keys(RUN_ERROR_ACTIONS).sort());
  });

  test("the domain's refusals and notices reach the panel's lists (the panel answers each by its key)", () => {
    // the start, decide and payload refusals of the resolvers and use cases
    for (const r of ["not_permitted", "run_in_progress", "attachment_not_on_issue", "not_a_zip", "too_large", "run_superseded", "run_not_done",
      "not_a_review_object", "independent_approval_required", "unknown_run", "unknown_object", "invalid_input", "no_user"]) {
      expect(Object.hasOwn(REFUSALS, r), r).toBe(true);
    }
    expect(Object.keys(NOTICES).sort()).toEqual(
      ["attachments_unavailable", "demo_data", "identical_inputs", "nothing_audited", "reader_warnings", "serializer_warnings", "setting_up"],
    );
  });

  test("every key the panel's code names exists in both languages", () => {
    const files = listFiles(join("src", "frontend")).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
    expect(files).toContain(join("src", "frontend", "panel", "index.tsx"));
    const named = new Set<string>();
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*"([^"]+)"\s*\)/g)) named.add(m[1]!);
    }
    expect(named.size).toBeGreaterThan(50);
    const missing = [...named].filter((k) => !Object.hasOwn(en, k) || !Object.hasOwn(de, k));
    expect(missing).toEqual([]);
  });

  test("both files have the same keys, no empty text, and the same placeholders per key", () => {
    expect(Object.keys(de).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en)) {
      expect(en[k]!.trim(), k).not.toBe("");
      expect(de[k]!.trim(), k).not.toBe("");
      expect(placeholders(de[k]!).sort(), k).toEqual(placeholders(en[k]!).sort());
    }
  });

  test("the gate texts name the counts the panel fills in", () => {
    expect(placeholders(en["gate.fail_objects"]!)).toEqual(["fails"]);
    expect(placeholders(en["gate.review_rejected"]!)).toEqual(["rejected"]);
    expect(placeholders(en["gate.reviews_open"]!)).toEqual(["open"]);
  });
});

describe("the record and the settings page (plan 2, Task 13; ruling F26)", () => {
  // the keys the two places name, the ones chosen by a condition included (the scan above sees only t("literal"))
  const KEYS = [
    "action.record", "action.record_again", "record.heading", "record.hint", "record.attached", "record.requested", "record.done", "record.not_arrived",
    "record.not_permitted", "notice.confluence_not_connected",
    "settings.title", "settings.heading", "settings.intro", "settings.independent_label", "settings.independent_default", "settings.independent_on",
    "settings.independent_off", "settings.independent_demo", "settings.effect", "settings.saved_on", "settings.saved_off", "settings.not_admin",
    "settings.loading", "settings.unavailable", "settings.save_failed", "notice.setting_up", "action.reload", "panel.honesty", "panel.trademark",
    // plan 3, Task 3: the record page and the space
    "notice.confluence_no_space", "notice.confluence_failed", "notice.confluence_link_failed", "notice.page_too_large", "notice.page_without_excerpts",
    "notice.page_findings_only", "record.page", "record.page_open", "record.page_pending", "settings.space_label", "settings.space_none", "settings.space_help",
    "settings.space_hidden", "settings.spaces_unreadable", "settings.space_not_visible", "settings.space_not_connected", "settings.space_saved",
    "settings.space_saved_none", "settings.space_not_writable",
    // the cut B exit check: the space choice's notes, named in src/frontend/settings/view.ts
    "settings.space_chosen_unreadable",
    // the developer controls' render and size probes, named in DevControls.tsx's RENDER_PROBES
    "panel.dev.renderAbap", "panel.dev.renderText", "panel.dev.renderNone", "panel.dev.renderProfile", "panel.dev.renderPlain", "panel.dev.sizeBytes",
    "panel.dev.sizeProbe",
    // plan 3, Task 4: the Context tab, the keys contextView chooses included
    "tab.context", "context.loading", "context.not_searched", "context.issues_heading", "context.issues_none", "context.jira_failed",
    "context.pages_heading", "context.pages_none", "context.pages_failed", "context.confluence_not_connected", "context.updated", "context.hint",
    "refuse.no_user",
  ];

  test.each(KEYS)("%s has a text in both languages", (k) => {
    expect((en[k] ?? "").trim(), k).not.toBe("");
    expect((de[k] ?? "").trim(), k).not.toBe("");
  });

  test("every key of the settings page's code exists, and the page's file is scanned", () => {
    const file = join("src", "frontend", "settings", "index.tsx");
    expect(listFiles(join("src", "frontend"))).toContain(file);
    const src = readFileSync(file, "utf8");
    const named = [...src.matchAll(/"((?:settings|notice|action|panel)\.[a-z_]+)"/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(15);
    expect(named.filter((k) => !Object.hasOwn(en, k) || !Object.hasOwn(de, k))).toEqual([]);
  });

  test("a refused record request has a text for every reason; not_permitted says that editing is what it needs", () => {
    const reasons: Readonly<Record<RecordRefusal | "unknown_run" | "invalid_input", true>> = {
      not_permitted: true, run_superseded: true, run_not_done: true, unknown_run: true, invalid_input: true,
    };
    for (const r of Object.keys(reasons)) {
      const k = recordRefusalKey(r);
      expect((en[k] ?? "").trim(), k).not.toBe("");
      expect((de[k] ?? "").trim(), k).not.toBe("");
    }
    expect(recordRefusalKey("not_permitted")).toBe("record.not_permitted");
    expect(en["record.not_permitted"]).toMatch(/edit this work item/);
    expect(en["record.not_permitted"]).not.toMatch(/transition/);
  });

  test("the toggle's texts", () => {
    expect(en["settings.independent_label"]).toBe("Independent approval");
    expect(de["settings.independent_label"]).toBe("Unabh\u00e4ngige Freigabe");
    expect(en["settings.independent_default"]).toBe("On by default.");
    expect(en["settings.independent_off"]).toMatch(/self-approval/);
    expect(de["settings.independent_off"]).toMatch(/Selbstfreigabe/);
    // ruling P22: a project admin or a Jira admin
    expect(en["settings.not_admin"]).toBe("Only a person who may administer this project in Jira (a project admin or a Jira admin) can change these settings.");
    expect(de["settings.not_admin"]).toMatch(/Projekt- oder Jira-Administrator/);
    expect(en["action.record"]).toBe("Attach the acceptance record");
    // the second toggle (final fix wave, I1)
    expect(en["settings.demo_label"]).toBe("Allow demo runs");
    expect(de["settings.demo_label"]).toBe("Demol\u00e4ufe erlauben");
    expect(en["settings.demo_off"]).toMatch(/never clears the gate/);
    expect(de["settings.demo_off"]).toMatch(/gibt das Gate nie frei/);
  });

  test("the space's texts say what the page holds and who can change it, that the app needs page permission, and that the file is always attached (ruling F21)", () => {
    expect(en["settings.space_help"]).toMatch(/code excerpts/);
    expect(en["settings.space_help"]).toMatch(/editors can change the page, whose history is the record's trail/);
    expect(en["settings.space_help"]).toMatch(/restricted access the app needs permission to add pages/);
    expect(en["settings.space_help"]).toMatch(/The Markdown file is always attached\./);
    expect(de["settings.space_help"]).toMatch(/Code-Ausz\u00fcge/);
    expect(en["notice.confluence_no_space"]).toMatch(/Markdown file alone/);
    expect(en["settings.space_saved"]).toContain("{space}");
    expect(de["settings.space_saved"]).toContain("{space}");
    expect(en["settings.space_hidden"]).toContain("{id}");
    // the cut B exit check: a saved space can be cleared while the spaces cannot be read
    expect(en["settings.space_chosen_unreadable"]).toBe("A space is chosen (id {id}). To clear it, choose \"No space\".");
    expect(de["settings.space_chosen_unreadable"]).toBe("Ein Bereich ist gew\u00e4hlt (ID {id}). Um ihn zu entfernen, w\u00e4hle \u201eKein Bereich\u201c.");
    expect(en["settings.space_none"]!.startsWith("No space")).toBe(true);
    expect(de["settings.space_none"]!.startsWith("Kein Bereich")).toBe(true);
    // the security fix's refusal (the commit hook's finding)
    expect(en["settings.space_not_writable"]).toBe("You may not create pages in this space.");
    expect(de["settings.space_not_writable"]).toBe("Du darfst in diesem Bereich keine Seiten anlegen.");
  });

  test("the record's polls outlast a slow record job", () => {
    expect(RECORD_MAX_POLLS * POLL_MS).toBeGreaterThanOrEqual(60_000);
    // plan 3, Task 3 (ruling F9): the site's 1,000-object record (a 2.7 MB page) took 39 s in the job and 66 s to the panel's link;
    // a page at the 4.5 MB budget gets three minutes of polls
    expect(RECORD_MAX_POLLS * POLL_MS).toBeGreaterThanOrEqual(180_000);
  });
});

// The brief's texts; the final fix wave's German pass changed two of them (M13: the du-form of
// gate.fail_objects; "Reload the page" where the loaded panel has no reload control).
describe("the brief's texts (plan 2, Task 10)", () => {
  const BRIEF: [string, string, string][] = [
    ["panel.title", "Drift Gate", "Drift Gate"],
    ["panel.honesty", "Deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness.",
      "Deterministisches Heuristik-Audit mit REVIEW-Eskalation. Kein Korrektheitsbeweis."],
    ["panel.empty", "Attach two abapGit exports of the same package to this work item: the state before and the state after the AI change. Then start an acceptance run.",
      "H\u00e4nge zwei abapGit-Exporte desselben Pakets an diesen Vorgang: den Stand vor und den Stand nach der KI-\u00c4nderung. Starte dann einen Abnahmelauf."],
    ["gate.no_run", "No acceptance run yet.", "Noch kein Abnahmelauf."],
    ["gate.run_in_progress", "An acceptance run is in progress.", "Ein Abnahmelauf l\u00e4uft."],
    ["gate.run_failed", "The last acceptance run failed. Start a new run.", "Der letzte Abnahmelauf ist fehlgeschlagen. Starte einen neuen Lauf."],
    ["gate.fail_objects", "Blocked: {fails} object(s) failed. Correct the code and run again.",
      "Gesperrt: {fails} Objekt(e) nicht bestanden. Korrigiere den Code und starte einen neuen Lauf."],
    ["gate.review_rejected", "Blocked: {rejected} review(s) rejected.", "Gesperrt: {rejected} Pr\u00fcfung(en) abgelehnt."],
    ["gate.reviews_open", "Blocked: {open} review(s) waiting for a decision.", "Gesperrt: {open} Pr\u00fcfung(en) warten auf eine Entscheidung."],
    ["gate.cleared", "Cleared: every object passed or was approved.", "Freigegeben: Alle Objekte haben bestanden oder wurden freigegeben."],
    ["refuse.not_permitted", "You need permission to edit and transition this work item.",
      "Du brauchst f\u00fcr diesen Vorgang die Berechtigungen \u201eVorg\u00e4nge bearbeiten\u201c und \u201eVorg\u00e4nge im Workflow weitergeben\u201c."],
    ["refuse.run_in_progress", "A run is already in progress for this work item.", "F\u00fcr diesen Vorgang l\u00e4uft bereits ein Lauf."],
    ["refuse.attachment_not_on_issue", "Choose two attachments of this work item.", "W\u00e4hle zwei Anh\u00e4nge dieses Vorgangs."],
    ["refuse.not_a_zip", "Both attachments must be .zip files exported with abapGit.", "Beide Anh\u00e4nge m\u00fcssen mit abapGit exportierte .zip-Dateien sein."],
    ["refuse.too_large", "An attachment is larger than the limit of 20 MiB per archive. Attach a smaller export and start the run again.",
      "Ein Anhang ist gr\u00f6\u00dfer als das Limit von 20 MiB je Archiv. H\u00e4nge einen kleineren Export an und starte den Lauf erneut."],
    ["refuse.independent_approval_required", "Independent approval is on: the person who started the run cannot decide on it.",
      "Unabh\u00e4ngige Freigabe ist aktiv: Wer den Lauf gestartet hat, kann nicht dar\u00fcber entscheiden."],
    ["refuse.not_a_review_object", "Only REVIEW objects are decided. A FAIL is resolved by a new run with corrected code.",
      "Entschieden wird nur \u00fcber REVIEW-Objekte. Ein FAIL wird durch einen neuen Lauf mit korrigiertem Code aufgel\u00f6st."],
    ["refuse.run_superseded", "A newer run exists. Reload the page.", "Es gibt einen neueren Lauf. Lade die Seite neu."],
    ["refuse.run_not_done", "The run has not finished yet.", "Der Lauf ist noch nicht abgeschlossen."],
    ["notice.demo_data", "Demo data: bundled sample archives, not your code.", "Demodaten: mitgelieferte Beispielarchive, nicht dein Code."],
    ["notice.identical_inputs", "The before and after archives are identical. Nothing was changed between them.",
      "Vorher- und Nachher-Archiv sind identisch. Zwischen beiden wurde nichts ge\u00e4ndert."],
    ["notice.self_approval", "Decided by the person who started the run.", "Entschieden von der Person, die den Lauf gestartet hat."],
    ["notice.setting_up", "Storage is being set up. Reload in a moment.", "Der Speicher wird eingerichtet. Lade gleich neu."],
    ["notice.truncated", "Long code excerpts of this object were shortened for storage. Verdict and locations are complete.",
      "Lange Code-Ausz\u00fcge dieses Objekts wurden f\u00fcr die Speicherung gek\u00fcrzt. Urteil und Fundstellen sind vollst\u00e4ndig."],
    // the brief's German closes the quotation with a straight quote after a German opening one; the
    // panel writes the German closing quote (recorded in the build record, plan 2, Task 10)
    ["notice.validator", "To enforce the block, a Jira admin adds the rule \"Drift Gate: acceptance cleared\" to a workflow transition.",
      "Damit die Sperre greift, f\u00fcgt ein Jira-Admin die Regel \u201eDrift Gate: acceptance cleared\u201c zu einem Workflow-\u00dcbergang hinzu."],
    // ruling F4a's two demo actions
    ["action.demo", "Run the demo (step 1: the AI change)", "Demo ausf\u00fchren (Schritt 1: die KI-\u00c4nderung)"],
    ["action.demo_step2", "Run the demo (step 2: corrected code)", "Demo ausf\u00fchren (Schritt 2: korrigierter Code)"],
    // ruling F1's acknowledgement
    ["action.acknowledge", "Acknowledge the run", "Den Lauf best\u00e4tigen"],
  ];
  test.each(BRIEF)("%s", (key, wantEn, wantDe) => {
    expect(en[key]).toBe(wantEn);
    expect(de[key]).toBe(wantDe);
  });

  test("the Context tab says why a name is not searched, and that the work item's own record pages are left out (cut B exit check)", () => {
    // searchTerm's bounds: MIN_TERM 4 and MAX_TERM 120 code points
    expect(en["context.not_searched"]).toBe(
      "This name is not searched for: it is shorter than four or longer than 120 characters, has no letter or digit, or the entry is no ABAP object.",
    );
    expect(de["context.not_searched"]).toBe(
      "Nach diesem Namen wird nicht gesucht: Er ist k\u00fcrzer als vier oder l\u00e4nger als 120 Zeichen, enth\u00e4lt weder Buchstaben noch Ziffern, oder der Eintrag ist kein ABAP-Objekt.",
    );
    // ruling P3-7 leaves the work item's own record pages out of the hits
    expect(en["context.pages_none"]).toBe("No Confluence page you may view mentions this object, apart from this work item's own record pages.");
    expect(de["context.pages_none"]).toBe("Keine Confluence-Seite, die du sehen darfst, erw\u00e4hnt dieses Objekt, au\u00dfer den Protokollseiten dieses Vorgangs.");
  });

  test("a carried self-approval names the run it was made in, not this run's starter (cut B exit check, the Task 5 review's minor)", () => {
    expect(en["decision.self_carried"]).toBe("Self-approval in run {id}.");
    expect(de["decision.self_carried"]).toBe("Selbstfreigabe in Lauf {id}.");
  });

  test("the mark of a carried decision is the dispatch's text, the same in the panel and in the records (plan 3, Task 5, ruling F14)", () => {
    expect(en["decision.carried"]).toBe("carried over from run {id}");
    expect(de["decision.carried"]).toBe("\u00fcbernommen aus Lauf {id}");
    // the records' copy of the text (domain/record.ts TEXTS) is pinned to these in test/app/record.test.ts
    // the demo's step-2 hint no longer says that both REVIEW objects wait: step-1 decisions carry over (ruling F13 (a))
    expect(en["start.demo_step2_hint"]).toMatch(/carries over/);
    expect(de["start.demo_step2_hint"]).toMatch(/\u00fcbernommen/);
    // since ruling CB-10 the new class carries too: neither text says that a decision on a new object is made again
    expect(en["start.demo_step2_hint"]).not.toMatch(/made again/);
    expect(en["start.demo_step2_hint"]).toMatch(/new class[^.]*carries over too/);
    expect(de["start.demo_step2_hint"]).not.toMatch(/neu entschieden/);
    expect(de["start.demo_step2_hint"]).toMatch(/neue Klasse.*auch eine Entscheidung dar\u00fcber \u00fcbernommen/);
  });

  test("verdicts are the words PASS, REVIEW and FAIL in both languages", () => {
    for (const [v, word] of [["pass", "PASS"], ["review", "REVIEW"], ["fail", "FAIL"]]) {
      expect(en[`verdict.${v}`]).toBe(word);
      expect(de[`verdict.${v}`]).toBe(word);
    }
  });
});

describe("wording rules (handoff section 7)", () => {
  const all = [...Object.entries(en), ...Object.entries(de)];
  test("no text claims a guarantee, a verified correctness or an AI-powered product", () => {
    const banned = /guarantee|garantie|verified correct|nachweislich korrekt|ai-powered|ai powered|ki-gest\u00fctzt|ki-basiert|powered by ai/i;
    expect(all.filter(([, v]) => banned.test(v)).map(([k]) => k)).toEqual([]);
  });
  test("'proof' appears only in the honesty line, which denies it", () => {
    expect(all.filter(([, v]) => /proof|beweis/i.test(v) && !/not a proof|kein korrektheitsbeweis|does not prove|beweist nicht/i.test(v)).map(([k]) => k)).toEqual([]);
  });
  test("the method line says rule-based, deterministic and without an LLM", () => {
    expect(en["panel.method"]).toMatch(/rule-based.*deterministic.*without an LLM/i);
    expect(de["panel.method"]).toMatch(/regelbasiert.*deterministisch.*ohne LLM/i);
  });
});

describe("the frontend's copies of domain numbers, and its imports", () => {
  test("the limits equal the domain's", () => {
    expect(WAVE_NAME_MAX).toBe(MAX_WAVE_NAME);
    expect(COMMENT_MAX).toBe(MAX_COMMENT);
    // the polls outlast the time after which a run that never reports back shows as failed
    expect(MAX_POLLS * POLL_MS).toBeGreaterThan(STALE_RUN_MS);
    expect(POLL_MS).toBe(2000);
    // the acknowledgement's payload names the domain's key (final fix wave, M2)
    expect([WAVE_ACK_TYPE, WAVE_ACK_NAME]).toEqual([WAVE_ACK_OBJ_TYPE, WAVE_ACK_OBJ_NAME]);
    expect(waveAckPayload("r1", "ok")).toEqual({ runId: "r1", objType: WAVE_ACK_OBJ_TYPE, objName: WAVE_ACK_OBJ_NAME, decision: "approved", comment: "ok" });
  });

  test("the frontend imports src/app and src/engine for types only, so the bundle holds no engine code", () => {
    const files = listFiles(join("src", "frontend")).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/^\s*(import|export)\s+(type\s+)?[^;]*?from\s*["']([^"']+)["']/gms)) {
        const spec = m[3]!;
        if (/^(\.\.\/)+(app|engine)(\/|$)/.test(spec) && !m[2]) offenders.push(`${f}: ${spec}`);
      }
      for (const m of src.matchAll(/\b(?:require|import)\s*\(\s*["']([^"']+)["']/g)) {
        if (/^(\.\.\/)+(app|engine)(\/|$)/.test(m[1]!)) offenders.push(`${f}: ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("the final fix wave's texts", () => {
  test("the trademark line names other products' owners in both languages (M12)", () => {
    expect(en["panel.trademark"]).toBe(
      "SAP and ABAP are trademarks or registered trademarks of SAP SE. Other product names are trademarks of their respective owners. Drift Gate is an independent app.",
    );
    expect(de["panel.trademark"]).toContain("Andere Produktnamen sind Marken ihrer jeweiligen Inhaber.");
  });

  test("the German pass (M13 and the Task 10 review)", () => {
    expect(Object.values(de).filter((v) => /entscheidenden Personen/.test(v))).toEqual([]);
    expect(de["producer.unknown"]).toBe("Nicht angegeben");
    expect(de["label.producer"]).toMatch(/angegeben/);
    expect(de["producer.other"]).toBe("Anderes Werkzeug");
    expect(de["gate.fail_objects"]).toBe("Gesperrt: {fails} Objekt(e) nicht bestanden. Korrigiere den Code und starte einen neuen Lauf.");
    expect(de["refuse.invalid_input"]).not.toMatch(/halte|beschr\u00e4nke/);
    // "Reload the panel" only where the panel shows a Reload control with the text
    expect(Object.keys(en).filter((k) => /Reload the panel/.test(en[k]!))).toEqual(["panel.unavailable_detail"]);
    expect(Object.keys(de).filter((k) => /Lade das Panel neu/.test(de[k]!))).toEqual(["panel.unavailable_detail"]);
  });

  test("not compared, the acknowledged state and the independent-approval line have texts (M5, M2, M9)", () => {
    expect(en["change.not_compared"]).toBe("not compared");
    expect(de["change.not_compared"]).toBe("nicht verglichen");
    expect(placeholders(en["summary.changes"]!)).toContain("notCompared");
    expect(placeholders(en["notice.acknowledged"]!)).toEqual([]);
    expect(en["notice.independent_approval"]).toMatch(/project settings/);
    expect(de["notice.independent_approval"]).toMatch(/Projekteinstellungen/);
  });
});
