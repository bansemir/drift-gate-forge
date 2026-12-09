// Texts the domain owns: what a failed run tells the user to do next, and the workflow validator's
// message. The panel's own texts are translation keys in locales/ (plan 2, Task 10).
import type { EngineInputErrorCode } from "../../engine";
import type { GateState } from "./types";

/** Every code a failed run can carry: the engine's input errors and the app's own six. */
export type RunErrorCode =
  | EngineInputErrorCode | "attachment_unavailable" | "internal_error" | "run_interrupted" | "run_not_started" | "result_too_large"
  | "object_name_too_long";

const ARCHIVE_PARTS = { en: " ('old' is the before archive, 'new' the after archive.)", de: " ('old' ist das Vorher-Archiv, 'new' das Nachher-Archiv.)" };
const SMALLER = {
  en: "Audit a smaller package, for example one sub-package per run: export its before and after states with abapGit, attach both to this work item and start a new run." + ARCHIVE_PARTS.en,
  de: "Pr\u00fcfe ein kleineres Paket, zum Beispiel ein Unterpaket je Lauf: Exportiere seinen Vorher- und Nachher-Stand mit abapGit, h\u00e4nge beide an diesen Vorgang an und starte einen neuen Lauf." + ARCHIVE_PARTS.de,
};

/**
 * What the user should do after a failed run, per error code (ruling F6). The type lists every code,
 * so the compiler reports a code without a text. For an engine code the text follows the engine's own
 * message, which says what is wrong (executeRun stores `message_en + " " + en`, the same in German);
 * the engine names the archives 'old' and 'new', so the archive texts say which is which. For the
 * app's six codes there is no engine message: the text is the whole message (executeRun adds the
 * object to `result_too_large` when one object is too large, and to `object_name_too_long`). `run_not_started` is a
 * queued run whose job never began (ledger ruling P12): its job was lost, or could not be queued.
 * `result_too_large` names no single cause (final fix wave, I2): one object's result, the run's header,
 * the object listing or the panel's answer may be what is too large to read back.
 */
export const RUN_ERROR_ACTIONS: Readonly<Record<RunErrorCode, Readonly<{ en: string; de: string }>>> = {
  invalid_zip: {
    en: "Export the package again with abapGit as a ZIP file without a password, attach it to this work item and start a new run." + ARCHIVE_PARTS.en,
    de: "Exportiere das Paket erneut mit abapGit als ZIP-Datei ohne Passwort, h\u00e4nge sie an diesen Vorgang an und starte einen neuen Lauf." + ARCHIVE_PARTS.de,
  },
  upload_too_large: SMALLER,
  decompressed_too_large: SMALLER,
  too_many_members: SMALLER,
  xml_doctype: {
    en: "abapGit does not write DOCTYPE declarations. Export the package again with abapGit, attach it and start a new run." + ARCHIVE_PARTS.en,
    de: "abapGit schreibt keine DOCTYPE-Deklarationen. Exportiere das Paket erneut mit abapGit, h\u00e4nge es an und starte einen neuen Lauf." + ARCHIVE_PARTS.de,
  },
  invalid_config: {
    en: "Check the wave name and the producer (the tool that made the change), then start a new run.",
    de: "Pr\u00fcfe den Namen der Welle und die Angabe, welches Werkzeug die \u00c4nderung erzeugt hat, und starte einen neuen Lauf.",
  },
  unsupported_object_type: {
    en: "Give the source of a PROG, CLAS or INTF object and check again. A function group (FUGR) is audited only from two abapGit archives; other object types are not audited.",
    de: "Gib den Quelltext eines PROG-, CLAS- oder INTF-Objekts an und pr\u00fcfe erneut. Eine Funktionsgruppe (FUGR) wird nur aus zwei abapGit-Archiven gepr\u00fcft; andere Objekttypen werden nicht gepr\u00fcft.",
  },
  invalid_object_name: {
    en: "Give the object name as SAP shows it, for example ZCL_EXAMPLE or /NS/ZCL_EXAMPLE, and check again.",
    de: "Gib den Objektnamen so an, wie SAP ihn anzeigt, zum Beispiel ZCL_EXAMPLE oder /NS/ZCL_EXAMPLE, und pr\u00fcfe erneut.",
  },
  invalid_source: {
    en: "Give the before and the after source as text and check again.",
    de: "Gib den Vorher- und den Nachher-Quelltext als Text an und pr\u00fcfe erneut.",
  },
  attachment_unavailable: {
    en: "An attachment could not be read. It may have been deleted or replaced. Choose the attachments again and start a new run.",
    de: "Ein Anhang konnte nicht gelesen werden. Er wurde m\u00f6glicherweise gel\u00f6scht oder ersetzt. W\u00e4hle die Anh\u00e4nge erneut und starte einen neuen Lauf.",
  },
  internal_error: {
    en: "The run stopped because of an unexpected error. Start a new run; if it fails again, the archive pair may contain something the engine does not handle.",
    de: "Der Lauf wurde wegen eines unerwarteten Fehlers abgebrochen. Starte einen neuen Lauf; schl\u00e4gt er erneut fehl, enth\u00e4lt das Archivpaar m\u00f6glicherweise etwas, das die Engine nicht verarbeitet.",
  },
  run_interrupted: {
    en: "The run did not finish, probably because the archives exceeded the platform's time or memory limit. It is not accepted. Check the archives and start a new run.",
    de: "Der Lauf wurde nicht abgeschlossen, vermutlich weil die Archive das Zeit- oder Speicherlimit der Plattform \u00fcberschritten haben. Er gilt nicht als abgenommen. Pr\u00fcfe die Archive und starte einen neuen Lauf.",
  },
  run_not_started: {
    en: "The platform never started the run, so nothing was audited. It is not accepted. Start a new run.",
    de: "Die Plattform hat den Lauf nie gestartet, daher wurde nichts gepr\u00fcft. Er gilt nicht als abgenommen. Starte einen neuen Lauf.",
  },
  object_name_too_long: {
    en: "An object name or file path in the archives is longer than 1,024 characters, which the app cannot store. abapGit does not write names that long. Check both archives, export the package again with abapGit, attach both to this work item and start a new run.",
    de: "Ein Objektname oder Dateipfad in den Archiven ist l\u00e4nger als 1.024 Zeichen; das kann die App nicht speichern. abapGit schreibt keine so langen Namen. Pr\u00fcfe beide Archive, exportiere das Paket erneut mit abapGit, h\u00e4nge beide an diesen Vorgang an und starte einen neuen Lauf.",
  },
  result_too_large: {
    en: "The result of this run is too large to store so that it can be read back: an object has very many findings, or the archives hold very many objects or very long names. The run is not accepted. Split the change into smaller steps, attach the before and after archives of each step to this work item and audit each step in its own run.",
    de: "Das Ergebnis dieses Laufs ist zu gro\u00df, um es so zu speichern, dass es wieder gelesen werden kann: Ein Objekt hat sehr viele Befunde, oder die Archive enthalten sehr viele Objekte oder sehr lange Namen. Der Lauf gilt nicht als abgenommen. Teile die \u00c4nderung in kleinere Schritte auf, h\u00e4nge f\u00fcr jeden Schritt das Vorher- und das Nachher-Archiv an diesen Vorgang an und pr\u00fcfe jeden Schritt in einem eigenen Lauf.",
  },
};

/**
 * The workflow validator's error message for a gate that is not cleared, or null when it is. English
 * only: the validator's payload carries no locale (ruling F24). Since Atlassian's documentation of 2026-12-01 it carries the
 * account id of the user making the transition, which the app does not use; it still carries no language.
 */
export function validatorMessage(gate: GateState, uncountedApprovals = 0): string | null {
  const base = validatorBaseMessage(gate);
  if (base === null || !(uncountedApprovals > 0)) return base;
  // the reason an object the starter approved is still open (fix round of 2026-12, G2); English only, as the message
  return `${base} ${uncountedApprovals} approval(s) by the person who started the run do not count while independent approval is on; another person has to approve.`;
}

function validatorBaseMessage(gate: GateState): string | null {
  switch (gate.reason) {
    case "cleared":
      return null;
    case "no_run":
      return "Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run.";
    case "run_in_progress":
      return "Drift Gate: an acceptance run is still in progress.";
    case "run_failed":
      return "Drift Gate: the last acceptance run failed. Start a new run.";
    case "run_inconsistent":
      return "Drift Gate: the stored result of the last acceptance run is incomplete, so the transition is blocked. Start a new run.";
    case "demo_disabled":
      return "Drift Gate: the last acceptance run is a demo run, and demo runs are switched off for this project. Start a run on your own archives.";
    case "nothing_audited":
      return "Drift Gate: the last acceptance run audited no object. Open the Drift Gate panel on this work item: check the archives, or acknowledge the run.";
    case "reader_warnings":
      return "Drift Gate: the archive reader left files out or could not read them, so code in them was not audited, and nobody has acknowledged that. Open the Drift Gate panel on this work item: check the archives, or acknowledge the run.";
    case "fail_objects":
    case "review_rejected":
    case "reviews_open":
      return `Drift Gate: blocked \u2014 ${gate.fails} failed, ${gate.rejected} rejected, ${gate.openReviews} open review(s). Open the Drift Gate panel on this work item.`;
    default: {
      const unknown: never = gate.reason;
      return `Drift Gate: blocked (${String(unknown)}). Open the Drift Gate panel on this work item.`;
    }
  }
}

/**
 * The validator's messages when the gate cannot be read (ruling F11, fail closed): the work item could
 * not be identified, or the store (or anything else) failed. English only (ruling F24).
 */
export const VALIDATOR_NO_ISSUE_MESSAGE = "Drift Gate: the work item could not be identified, so the transition is blocked. Try again.";
export const VALIDATOR_UNREADABLE_MESSAGE = "Drift Gate: the gate state could not be read. Try again.";
