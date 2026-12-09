// The acceptance record (plan 2, Task 13; spec 5.7, its A fallback: a Markdown file attached to the
// work item): who may ask for one, its file name, and its text. Pure; no Forge import
// (test/app/layering.test.ts). The use case that reads the store and attaches the file is
// usecases/record.ts, which re-exports buildRecordMarkdown.
//
// Plan 3, Task 2 (preflight ruling F1): the record's own content is one format-neutral model,
// buildRecordModel: the notices, the run lines, the gate line (from the one gate computation), the
// decision rows with their notes and the input hashes, all from the one TEXTS table below. Two
// renderers read it: buildRecordMarkdown here, and buildRecordPage (domain/recordPage.ts), the
// Confluence page. The model holds raw values; each renderer escapes them for its format. The
// Markdown record is byte-identical to the one before the model existed (test/app/record-page.test.ts
// pins its digest over fixed scenarios).
//
// Ruling F9: the engine's report escapes nothing and quotes text from the archives, so it is
// untrusted text. The record therefore writes the app's own sections first (the demo marker, the
// notices, the gate status, the decisions table and the input hashes), then one line that says what
// follows, then the engine report as renderMarkdown wrote it, and nothing after it: a broken code
// fence or table in the report spoils only what follows it in Markdown, which is the report itself.
// A renderer that renders raw HTML is another matter: HTML in the report (a <style> element, for
// example) can change how the whole file looks, the app's sections included. That residual risk is
// accepted (ruling F9) and listed in SETUP's known limits. Every value the app writes into its own
// sections (object names, comments, account ids, file and wave names, the stored error texts of a
// run) goes through escapeRecordText. The cut header of ruling F8 needs nothing here: its count lines
// are rendered by the engine as entries of its lists, and no rule id of `policy_result.dropped`
// (the cut's pseudo entry has the rule id "\u2026") is ever looked up as a rule.
//
// The engine report is reproduced without its opening scope line (the user's decision of
// 2026-11-23; the engine is not changed): renderMarkdown always starts with its title, a blank line,
// the catalog's report_intro in italics and a blank line, and that intro names the author's internal
// toolkit numbering. withoutScopeLine removes exactly that prefix, by position, and keeps the title;
// a test pins that renderMarkdown starts with it in both languages, so a catalog change fails the test
// instead of leaving the line in or cutting archive text. The Confluence page never uses the report's
// Markdown: it renders the audit's fields itself and takes the engine's methodology and "Verify before
// acceptance" texts from REPORT_TEXTS by key (ruling P3-1), never the report_intro.
import { renderMarkdown } from "../../engine";
import type { Finding, FindingSeverity, Language, ObjectVerdict, Producer, WaveAudit } from "../../engine";
import type { AgentChange } from "./agentViews";
import { approvalNotCounted, auditedSomething, computeGate, hasReaderWarnings, latestDecisions, objectKey, WAVE_ACK_OBJ_NAME, WAVE_ACK_OBJ_TYPE } from "./gate";
import type { GateRules } from "./gate";
import type { Actor, Decision, DecisionKind, GateReason, GateState, GateStatus, ObjectResult, RecordVersion, Run } from "./types";

/** Why a record is refused: the same codes, and texts, as the decide rules'. */
export type RecordRefusal = "not_permitted" | "run_superseded" | "run_not_done";

/**
 * Whether `actor` may have the record of `run` attached, `run` being a run of the work item whose
 * latest run is `latestRunId` (ruling F10). Attaching needs the permission to edit the work item; the
 * run must be the work item's current run, so that the record's gate status is the work item's; and
 * the run must be done, so that there is a result to record.
 */
export function checkRecord(actor: Actor, run: Pick<Run, "id" | "status">, latestRunId: string): { ok: true } | { ok: false; reason: RecordRefusal } {
  if (!actor.canEdit) return { ok: false, reason: "not_permitted" };
  if (run.id !== latestRunId) return { ok: false, reason: "run_superseded" };
  if (run.status !== "done") return { ok: false, reason: "run_not_done" };
  return { ok: true };
}

/** The record's file name: `drift-gate-record-` and the first eight characters of the run id. */
export function recordFilename(runId: string): string {
  return `drift-gate-record-${runId.slice(0, 8)}.md`;
}

/**
 * `text` without the bidirectional embedding, override and isolate controls (U+202A to U+202E,
 * U+2066 to U+2069; final fix wave), so that an archive's name cannot reorder what a reader sees
 * around it. Both renderers of the record apply it to every value.
 */
export function withoutBidiControls(text: string): string {
  return text.replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
}

/**
 * `text` as the app writes it into the record (ruling F9): a line break (CR, LF, CRLF, and the line
 * and paragraph separators) becomes one space, so that a value stays on its table row or list line;
 * the bidirectional controls are left out (withoutBidiControls); a backslash, a pipe, a backtick and a
 * square bracket get a backslash, so that a value can neither end its table cell, open a code span or
 * fence, nor make a link or an image; and `<` is written as `&lt;`, so that a value cannot be HTML or
 * an autolink. Every other character stays as it is.
 */
export function escapeRecordText(text: string): string {
  return withoutBidiControls(text.replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, " "))
    .replace(/[\\|`[\]]/g, (c) => `\\${c}`)
    .replace(/</g, "&lt;");
}

/** The line between the app's sections and the engine report (ruling F9), which is reproduced without its scope line. */
export const RECORD_ENGINE_LINE: Readonly<Record<Language, string>> = {
  en: "The engine report below is reproduced verbatim, without its opening scope line, and quotes text from the archives.",
  de: "Der folgende Bericht der Engine ist unver\u00e4ndert wiedergegeben, ohne seine einleitende Abgrenzungszeile, und zitiert Text aus den Archiven.",
};
/** The line when the report does not start as expected and is reproduced whole (never on the pinned catalog). */
export const RECORD_ENGINE_LINE_WHOLE: Readonly<Record<Language, string>> = {
  en: "The engine report below is reproduced verbatim and quotes text from the archives.",
  de: "Der folgende Bericht der Engine ist unver\u00e4ndert wiedergegeben und zitiert Text aus den Archiven.",
};

/** How renderMarkdown starts (src/engine/formatter/output.ts): the title and the catalog's report_intro in italics, each followed by a blank line. */
export const ENGINE_REPORT_START: Readonly<Record<Language, { title: string; scope: string }>> = {
  en: {
    title: "# SAP ABAP AI-Remediation Drift Audit",
    scope:
      "_Scope: this is not a code review of a single artifact, which yields findings for developers. It compares two states of the code and " +
      "yields an acceptance verdict for QA and transport owners. This report is an acceptance audit of one AI-remediation wave._",
  },
  de: {
    title: "# SAP ABAP KI-Remediierungs-Drift-Audit",
    scope:
      "_Abgrenzung: Dies ist kein Code-Review eines einzelnen Artefakts, das Befunde f\u00fcr Entwickler liefert. Der Audit vergleicht zwei " +
      "St\u00e4nde und liefert ein Abnahme-Verdikt f\u00fcr QS-/Transport-Verantwortliche. Dieser Report ist ein Abnahme-Audit einer " +
      "KI-Remediierungs-Welle._",
  },
};

/**
 * `report` (renderMarkdown's text in `lang`) without its opening scope line: the title is kept, the
 * blank line, the scope line and the blank line after it are removed, by position. Null when the
 * report does not start with exactly ENGINE_REPORT_START[lang], so that nothing else can be cut.
 */
export function withoutScopeLine(report: string, lang: Language): string | null {
  const start = ENGINE_REPORT_START[lang === "de" ? "de" : "en"];
  const prefix = `${start.title}\n\n${start.scope}\n\n`;
  return report.startsWith(prefix) ? `${start.title}\n\n${report.slice(prefix.length)}` : null;
}

/** A notice's text: its lead, which both renderers set in bold, and the rest. */
export interface NoticeText { lead: string; text: string }

/** What only the Confluence page says (domain/recordPage.ts): its headings and the labels of the audit's fields, which the Markdown record takes from the engine report. */
export interface RecordPageTexts {
  summary: string; objects: string; findings: string; formatDrift: string; notAudited: string; policy: string; method: string;
  waveVerdict: string; producer: string; producers: Record<Producer, string>;
  statColumns: string[]; stats: Record<keyof WaveAudit["stats"], string>;
  objectColumns: string[]; noObjects: string;
  change: Record<AgentChange, string>; verdict: Record<ObjectVerdict, string>; severity: Record<FindingSeverity, string>;
  severityLabel: string; derived: string; match: string; confidence: Record<NonNullable<Finding["match_confidence"]>, string>;
  location: string; line: string; lines: string; docs: string; unknownDoc: string;
  noFindings: string; noFormatDrift: string; downgraded: string; noNotAudited: string;
  profile: string; droppedColumns: string[]; droppedNote: string; noDropped: string;
  auditTime: string; warnings: string; noWarnings: string;
  withoutExcerpts: NoticeText; excerptLeftOut: string; findingsOnly: NoticeText; findingColumns: string[];
  /** The decisions table's header when the person cell names the person (a mention), not the account id (plan 3, Task 3, ruling P3-3). */
  decisionColumns: string[];
  /** The method section's line on the visible marker of a bidirectional control in code (ruling P3-3, amending F3). */
  bidiMarker: string;
}

/** Every text of the record in one language: the Markdown record's and the page's, and in `page` what only the page says. No markup. */
export interface RecordTexts {
  title: string; intro: string;
  demo: NoticeText; superseded: NoticeText; identical: NoticeText; nothingAudited: NoticeText; readerWarnings: NoticeText; truncated: NoticeText; notDone: NoticeText;
  runHeading: string; workItem: string; run: string; demoStep: string; wave: string; before: string; after: string;
  started: string; finished: string; versions: string; written: string;
  gateHeading: string; status: Record<GateStatus, string>; reasons: Record<GateReason, string>; counts: string;
  decisionsHeading: string; decisionsNote: string; columns: string[]; decision: Record<DecisionKind, string>;
  waveAck: string; selfApproval: string; approvalNotCounted: string; replaced: string; noDecisions: string;
  /** The note of a decision carried over from an earlier run (plan 3, Task 5, ruling F14); `{id}` is that run's id. */
  carried: string;
  hashesHeading: string; hashColumns: string[]; trademark: string; noReport: string;
  /**
   * The section "Record data" (the page's since plan 3, Task 2; the Markdown record's too since Task 7,
   * where it holds the chain alone) and the record chain's lines and note (plan 3, Task 7): the version,
   * its digest and the previous digest (`chainFirst` for version 1, which has none).
   */
  dataHeading: string; chainVersion: string; chainDigest: string; chainPrev: string; chainFirst: string; chainNote: string;
  page: RecordPageTexts;
}

const TEXTS: Readonly<Record<Language, RecordTexts>> = {
  en: {
    title: "Drift Gate acceptance record",
    intro:
      "Drift Gate is a deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness. The gate records " +
      "the run, the decisions and the people who made them, and the hashes of both archives. It does not prove that the archives " +
      "are the true before and after states: like the producer, they are declared, not verified.",
    demo: {
      lead: "Demo data:",
      text:
        "the bundled sample archives, not your code. The demo run is exempt from independent approval, so the " +
        "person who started it may decide on it; such decisions are marked as self-approval.",
    },
    superseded: {
      lead: "Superseded:",
      text: "a newer run was started on this work item after this record was requested. The gate status below is this run's, not the work item's.",
    },
    identical: { lead: "Before and after are identical.", text: "Both archives have the same SHA-256. Nothing was changed between them; the engine's verdict stands." },
    nothingAudited: {
      lead: "Nothing was audited.",
      text:
        "The archives hold no class, interface, program or function group that the engine audits. " +
        "The gate stays blocked until a person who may decide acknowledges the run.",
    },
    readerWarnings: {
      lead: "The archive reader reported warnings.",
      text:
        "It left files out or could not read them, so the objects in them were not audited (see the serializer warnings below). " +
        "The gate stays blocked until a person who may decide acknowledges the run.",
    },
    truncated: {
      lead: "Shortened for storage:",
      text: "long code excerpts of these objects were shortened or left out when the run was stored; verdicts and locations are complete:",
    },
    notDone: { lead: "The run did not finish (status {status}).", text: "It is not accepted." },
    runHeading: "Run",
    workItem: "Work item", run: "Run", demoStep: "demo step {step}", wave: "Wave", before: "Before", after: "After",
    started: "Started: {time} by {account}", finished: "Finished", versions: "Rule catalog {catalog} \u00b7 engine {engine}", written: "Record written",
    gateHeading: "Gate status",
    status: { none: "NO RUN", blocked: "BLOCKED", cleared: "CLEARED" },
    reasons: {
      no_run: "No acceptance run.",
      run_in_progress: "The run is still in progress.",
      run_failed: "The run failed; it is not accepted.",
      run_inconsistent: "The stored result of the run is incomplete; it is not accepted. Start a new run.",
      demo_disabled: "The run is a demo run, and demo runs are switched off for this project. Start a run on your own archives.",
      nothing_audited: "The run audited no object and has not been acknowledged.",
      reader_warnings: "The archive reader left files out or could not read them, and the run has not been acknowledged.",
      fail_objects: "FAIL objects remain. A FAIL is resolved by a new run with corrected code.",
      review_rejected: "A REVIEW object was rejected.",
      reviews_open: "REVIEW objects wait for a decision.",
      cleared: "Every object passed or was approved.",
    },
    counts: "{fails} FAIL object(s), {rejected} rejected review(s), {open} open review(s).",
    decisionsHeading: "Decisions",
    decisionsNote: "Only REVIEW objects are decided. Decisions are kept as they were made; the latest decision of an object counts.",
    columns: ["Object", "Decision", "Person (account id)", "Time (UTC)", "Comment", "Note"],
    decision: { approved: "APPROVED", rejected: "REJECTED" },
    waveAck: "Run acknowledged (nothing audited, or archive reader warnings)",
    selfApproval: "self-approval",
    approvalNotCounted: "approval not counted: independent approval is on and this person started the run",
    replaced: "replaced by a later decision",
    noDecisions: "No decisions were recorded in this run.",
    carried: "carried over from run {id}",
    hashesHeading: "Input hashes",
    hashColumns: ["Archive", "File", "SHA-256"],
    trademark:
      "SAP and ABAP are trademarks or registered trademarks of SAP SE. Other product names are trademarks of their respective owners. " +
      "Drift Gate is an independent app.",
    noReport: "No engine report is stored for this run.",
    dataHeading: "Record data",
    chainVersion: "Record version", chainDigest: "Record digest (SHA-256)", chainPrev: "Previous record digest", chainFirst: "none, this is the first version",
    chainNote:
      "Each record of this run is one version in a digest chain: the record digest is a SHA-256 over the run id, the version, the " +
      "previous record digest and the run's decisions. The chain is tamper-evident, not tamper-proof: it is stored with the run's data, " +
      "so the evidence against a later change is the copies, the earlier records attached to the work item and the page history.",
    page: {
      summary: "Summary", objects: "Objects", findings: "Findings", formatDrift: "Format drift notes", notAudited: "Not audited",
      policy: "Policy result", method: "Method and limits",
      waveVerdict: "Wave verdict", producer: "Producer (declared, not verified)",
      producers: {
        sap_ccm_agent: "SAP CCM agent", joule_abap_ai: "Joule ABAP AI", smartshift: "SmartShift", panaya: "Panaya",
        copilot_generic: "Generic AI coding assistant", other: "Other", unknown: "Not declared",
      },
      statColumns: ["Metric", "Count"],
      stats: {
        objects_total: "Objects in total", objects_changed: "Changed", objects_new: "New", objects_deleted: "Deleted", objects_unchanged: "Unchanged",
        objects_not_audited: "Not audited", findings_fail: "FAIL findings", findings_review: "REVIEW findings", findings_info: "INFO findings",
      },
      objectColumns: ["Type", "Object", "Change", "Verdict", "Findings (FAIL/REVIEW/INFO)"],
      noObjects: "The run holds no object.",
      change: { changed: "changed", new: "new", deleted: "deleted", unchanged: "unchanged", not_compared: "not compared" },
      verdict: { pass: "PASS", review: "REVIEW", fail: "FAIL" },
      severity: { fail: "FAIL", review: "REVIEW", info: "INFO" },
      severityLabel: "Severity", derived: "derived rule", match: "Match confidence",
      confidence: { exact: "exact", unique: "unique", ambiguous: "ambiguous", unmatched: "not matched" },
      location: "Location", line: "line {line}", lines: "lines {start} to {end}", docs: "Documentation", unknownDoc: "unknown reference ({key})",
      noFindings: "No findings in this run.", noFormatDrift: "No format-drift notes.", downgraded: "FAIL downgraded to REVIEW",
      noNotAudited: "No object is listed as not audited.",
      profile: "Profile", droppedColumns: ["Rule", "Tag", "Object"],
      droppedNote: "The policy profile suppressed these findings; check the profile.", noDropped: "The policy profile dropped no finding.",
      auditTime: "Audit time (UTC)", warnings: "Serializer warnings", noWarnings: "None.",
      withoutExcerpts: {
        lead: "Shortened for Confluence:",
        text: "the code excerpts are left out to keep this page within Confluence's size limit; the Markdown record attached to the work item holds them.",
      },
      excerptLeftOut: "See the Markdown record attached to the work item.",
      findingsOnly: {
        lead: "Shortened for Confluence:",
        text:
          "the findings are shown as rule, severity and location only, to keep this page within Confluence's size limit; the full findings " +
          "are in the Markdown record attached to the work item.",
      },
      findingColumns: ["Object", "Rule", "Severity", "Location"],
      decisionColumns: ["Object", "Decision", "Person", "Time (UTC)", "Comment", "Note"],
      bidiMarker:
        "In code excerpts, an invisible bidirectional control character, which can make code read differently from how it runs, is shown " +
        "as a visible marker such as <U+202E>. Elsewhere on this page such characters are left out.",
    },
  },
  de: {
    title: "Drift Gate: Abnahmeprotokoll",
    intro:
      "Drift Gate ist ein deterministisches Heuristik-Audit mit REVIEW-Eskalation. Es ist kein Korrektheitsbeweis. Das Gate h\u00e4lt " +
      "den Lauf fest, die Entscheidungen und die Personen, die entschieden haben, sowie die Hashwerte beider Archive. Es beweist nicht, dass " +
      "die Archive die tats\u00e4chlichen Vorher- und Nachher-St\u00e4nde sind: Wie der Erzeuger sind sie angegeben, nicht gepr\u00fcft.",
    demo: {
      lead: "Demodaten:",
      text:
        "die mitgelieferten Beispielarchive, nicht dein Code. Der Demolauf ist von der unabh\u00e4ngigen Freigabe " +
        "ausgenommen: Wer ihn gestartet hat, darf \u00fcber ihn entscheiden; solche Entscheidungen sind als Selbstfreigabe markiert.",
    },
    superseded: {
      lead: "Abgel\u00f6st:",
      text:
        "Nachdem dieses Protokoll angefordert wurde, wurde an diesem Vorgang ein neuerer Lauf gestartet. Der Gate-Status " +
        "unten ist der dieses Laufs, nicht der des Vorgangs.",
    },
    identical: {
      lead: "Vorher und Nachher sind identisch.",
      text: "Beide Archive haben denselben SHA-256-Wert. Zwischen ihnen wurde nichts ge\u00e4ndert; das Urteil der Engine gilt.",
    },
    nothingAudited: {
      lead: "Es wurde nichts gepr\u00fcft.",
      text:
        "Die Archive enthalten keine Klasse, kein Interface, kein Programm und keine Funktionsgruppe, " +
        "die die Engine pr\u00fcft. Das Gate bleibt gesperrt, bis eine entscheidungsberechtigte Person den Lauf best\u00e4tigt.",
    },
    readerWarnings: {
      lead: "Der Archivleser hat Warnungen gemeldet.",
      text:
        "Er hat Dateien ausgelassen oder konnte sie nicht lesen, daher wurden die Objekte darin nicht gepr\u00fcft (siehe die Serializer-Warnungen unten). " +
        "Das Gate bleibt gesperrt, bis eine entscheidungsberechtigte Person den Lauf best\u00e4tigt.",
    },
    truncated: {
      lead: "F\u00fcr die Speicherung gek\u00fcrzt:",
      text:
        "Lange Code-Ausz\u00fcge dieser Objekte wurden beim Speichern des Laufs gek\u00fcrzt oder " +
        "weggelassen; Urteile und Fundstellen sind vollst\u00e4ndig:",
    },
    notDone: { lead: "Der Lauf ist nicht abgeschlossen (Status {status}).", text: "Er gilt nicht als abgenommen." },
    runHeading: "Lauf",
    workItem: "Vorgang", run: "Lauf", demoStep: "Demo-Schritt {step}", wave: "Welle", before: "Vorher", after: "Nachher",
    started: "Gestartet: {time} von {account}", finished: "Abgeschlossen", versions: "Regelkatalog {catalog} \u00b7 Engine {engine}", written: "Protokoll geschrieben",
    gateHeading: "Gate-Status",
    status: { none: "KEIN LAUF", blocked: "GESPERRT", cleared: "FREIGEGEBEN" },
    reasons: {
      no_run: "Kein Abnahmelauf.",
      run_in_progress: "Der Lauf l\u00e4uft noch.",
      run_failed: "Der Lauf ist fehlgeschlagen; er gilt nicht als abgenommen.",
      run_inconsistent: "Das gespeicherte Ergebnis des Laufs ist unvollst\u00e4ndig; er gilt nicht als abgenommen. Starte einen neuen Lauf.",
      demo_disabled: "Der Lauf ist ein Demolauf, und Demol\u00e4ufe sind f\u00fcr dieses Projekt ausgeschaltet. Starte einen Lauf mit deinen eigenen Archiven.",
      nothing_audited: "Der Lauf hat kein Objekt gepr\u00fcft und ist nicht best\u00e4tigt.",
      reader_warnings: "Der Archivleser hat Dateien ausgelassen oder nicht lesen k\u00f6nnen, und der Lauf ist nicht best\u00e4tigt.",
      fail_objects: "Es gibt FAIL-Objekte. Ein FAIL wird durch einen neuen Lauf mit korrigiertem Code aufgel\u00f6st.",
      review_rejected: "Ein REVIEW-Objekt wurde abgelehnt.",
      reviews_open: "REVIEW-Objekte warten auf eine Entscheidung.",
      cleared: "Alle Objekte haben bestanden oder wurden freigegeben.",
    },
    counts: "{fails} FAIL-Objekt(e), {rejected} abgelehnte Pr\u00fcfung(en), {open} offene Pr\u00fcfung(en).",
    decisionsHeading: "Entscheidungen",
    decisionsNote:
      "Entschieden wird nur \u00fcber REVIEW-Objekte. Entscheidungen bleiben so erhalten, wie sie getroffen wurden; es z\u00e4hlt die " +
      "letzte Entscheidung eines Objekts.",
    columns: ["Objekt", "Entscheidung", "Person (Konto-ID)", "Zeit (UTC)", "Kommentar", "Hinweis"],
    decision: { approved: "FREIGEGEBEN", rejected: "ABGELEHNT" },
    waveAck: "Lauf best\u00e4tigt (nichts gepr\u00fcft, oder Warnungen des Archivlesers)",
    selfApproval: "Selbstfreigabe",
    approvalNotCounted: "Freigabe nicht gewertet: Unabh\u00e4ngige Freigabe ist an, und diese Person hat den Lauf gestartet",
    replaced: "durch eine sp\u00e4tere Entscheidung ersetzt",
    noDecisions: "In diesem Lauf wurden keine Entscheidungen festgehalten.",
    carried: "\u00fcbernommen aus Lauf {id}",
    hashesHeading: "Hashwerte der Eingaben",
    hashColumns: ["Archiv", "Datei", "SHA-256"],
    trademark:
      "SAP und ABAP sind Marken oder eingetragene Marken der SAP SE. Andere Produktnamen sind Marken ihrer jeweiligen Inhaber. " +
      "Drift Gate ist eine unabh\u00e4ngige App.",
    noReport: "F\u00fcr diesen Lauf ist kein Bericht der Engine gespeichert.",
    dataHeading: "Protokolldaten",
    chainVersion: "Protokollversion", chainDigest: "Protokoll-Digest (SHA-256)", chainPrev: "Vorheriger Protokoll-Digest",
    chainFirst: "keiner, dies ist die erste Version",
    chainNote:
      "Jedes Protokoll dieses Laufs ist eine Version in einer Digest-Kette: Der Protokoll-Digest ist ein SHA-256-Wert \u00fcber die Lauf-ID, " +
      "die Version, den vorherigen Protokoll-Digest und die Entscheidungen des Laufs. Die Kette macht eine \u00c4nderung erkennbar, " +
      "verhindert sie aber nicht: Sie ist mit den Daten des Laufs gespeichert, den Nachweis gegen eine sp\u00e4tere \u00c4nderung liefern " +
      "daher die Kopien, die fr\u00fcheren Protokolle am Vorgang und die Seitenhistorie.",
    page: {
      summary: "Zusammenfassung", objects: "Objekte", findings: "Befunde", formatDrift: "Format-Drift-Hinweise", notAudited: "Nicht gepr\u00fcft",
      policy: "Policy-Ergebnis", method: "Methode und Grenzen",
      waveVerdict: "Urteil der Welle", producer: "Erzeuger (angegeben, nicht gepr\u00fcft)",
      producers: {
        sap_ccm_agent: "SAP-CCM-Agent", joule_abap_ai: "Joule ABAP AI", smartshift: "SmartShift", panaya: "Panaya",
        copilot_generic: "Generischer KI-Coding-Assistent", other: "Anderes Werkzeug", unknown: "Nicht angegeben",
      },
      statColumns: ["Kennzahl", "Anzahl"],
      stats: {
        objects_total: "Objekte gesamt", objects_changed: "Ge\u00e4ndert", objects_new: "Neu", objects_deleted: "Gel\u00f6scht", objects_unchanged: "Unver\u00e4ndert",
        objects_not_audited: "Nicht gepr\u00fcft", findings_fail: "FAIL-Befunde", findings_review: "REVIEW-Befunde", findings_info: "INFO-Befunde",
      },
      objectColumns: ["Typ", "Objekt", "\u00c4nderung", "Urteil", "Befunde (FAIL/REVIEW/INFO)"],
      noObjects: "Der Lauf enth\u00e4lt kein Objekt.",
      change: { changed: "ge\u00e4ndert", new: "neu", deleted: "gel\u00f6scht", unchanged: "unver\u00e4ndert", not_compared: "nicht verglichen" },
      verdict: { pass: "PASS", review: "REVIEW", fail: "FAIL" },
      severity: { fail: "FAIL", review: "REVIEW", info: "INFO" },
      severityLabel: "Schweregrad", derived: "abgeleitete Regel", match: "Zuordnungssicherheit",
      confidence: { exact: "exakt", unique: "eindeutig", ambiguous: "mehrdeutig", unmatched: "nicht zugeordnet" },
      location: "Fundstelle", line: "Zeile {line}", lines: "Zeilen {start} bis {end}", docs: "Dokumentation", unknownDoc: "unbekannte Referenz ({key})",
      noFindings: "Keine Befunde in diesem Lauf.", noFormatDrift: "Keine Format-Drift-Hinweise.", downgraded: "FAIL zu REVIEW herabgestuft",
      noNotAudited: "Kein Objekt ist als nicht gepr\u00fcft aufgef\u00fchrt.",
      profile: "Profil", droppedColumns: ["Regel", "Tag", "Objekt"],
      droppedNote: "Diese Befunde hat das Policy-Profil unterdr\u00fcckt; pr\u00fcfe das Profil.", noDropped: "Das Policy-Profil hat keinen Befund verworfen.",
      auditTime: "Zeitpunkt des Audits (UTC)", warnings: "Serializer-Warnungen", noWarnings: "Keine.",
      withoutExcerpts: {
        lead: "F\u00fcr Confluence gek\u00fcrzt:",
        text: "Die Code-Ausz\u00fcge sind weggelassen, damit diese Seite in die Gr\u00f6\u00dfengrenze von Confluence passt; das Markdown-Protokoll am Vorgang enth\u00e4lt sie.",
      },
      excerptLeftOut: "Siehe das Markdown-Protokoll am Vorgang.",
      findingsOnly: {
        lead: "F\u00fcr Confluence gek\u00fcrzt:",
        text:
          "Die Befunde sind nur mit Regel, Schweregrad und Fundstelle aufgef\u00fchrt, damit diese Seite in die Gr\u00f6\u00dfengrenze von Confluence passt; " +
          "die vollst\u00e4ndigen Befunde stehen im Markdown-Protokoll am Vorgang.",
      },
      findingColumns: ["Objekt", "Regel", "Schweregrad", "Fundstelle"],
      decisionColumns: ["Objekt", "Entscheidung", "Person", "Zeit (UTC)", "Kommentar", "Hinweis"],
      bidiMarker:
        "In Code-Ausz\u00fcgen ist ein unsichtbares bidirektionales Steuerzeichen, mit dem Code anders gelesen werden kann, als er ausgef\u00fchrt " +
        "wird, als sichtbare Markierung wie <U+202E> dargestellt. Sonst sind solche Zeichen auf dieser Seite weggelassen.",
    },
  },
};

const DASH = "\u2014";

/** `template` with each `{name}` replaced by its value (the record's few placeholders); a name without a value stays as it is. */
export function fillTemplate(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-z]+)\}/g, (whole: string, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

/**
 * A piece of a line of the record: the app's own text, or a value (from the run, a person or the
 * archives), which each renderer escapes in its own way and shows as a dash when it is empty. `account`
 * marks a value that is a person's account id (the page mentions the person).
 */
export type RecordPart = { text: string } | { value: string; account?: true };

/** `template` cut at its `{name}` placeholders into text and the given parts, as fillTemplate fills it. */
function fillParts(template: string, values: Readonly<Record<string, RecordPart>>): RecordPart[] {
  const parts: RecordPart[] = [];
  let at = 0;
  for (const m of template.matchAll(/\{([a-z]+)\}/g)) {
    if (!Object.hasOwn(values, m[1]!)) continue; // stays in the text around it
    if (m.index > at) parts.push({ text: template.slice(at, m.index) });
    parts.push(values[m[1]!]!);
    at = m.index + m[0].length;
  }
  if (at < template.length) parts.push({ text: template.slice(at) });
  return parts;
}

/** A notice of the record: its lead and text, then a value that follows them ("" for none) and a list of values. */
export interface RecordNotice { lead: string; text: string; detail: string; items: string[] }

/** One row of the decisions table: the object (or the wave-ack label), the decision's word (or its stored value outside the type, `kind` null), the person, the time, the comment and the notes. */
export interface RecordDecisionRow {
  object: RecordPart; decision: RecordPart; kind: DecisionKind | null; accountId: string; decidedAt: string; comment: string; notes: string[];
}

/**
 * The record's own content in one language, before any format (ruling F1). `notices` in their order:
 * superseded, demo, not done (with the run's stored error text as its detail), identical inputs,
 * nothing audited, shortened for storage (the objects as items). `runLines`: work item, run (and demo
 * step), wave, the two file names, started, finished, the versions, and the time the record was
 * written when the options give it. `gate` and `gateLine`: the one gate computation's state and its
 * words. `decisions`: every decision of the run, in the given order. `hashes`: before and after.
 * `report`: the run's header over its objects in `seq` order, for a done run whose header is stored;
 * otherwise null. `chain` (plan 3, Task 7): the record chain's lines (version, digest, previous digest)
 * and its note when the options give the record's version, else null.
 */
export interface RecordModel {
  lang: Language; texts: RecordTexts;
  notices: RecordNotice[];
  runLines: RecordPart[][];
  gate: GateState;
  gateLine: { status: string; reason: string; counts: string };
  decisions: RecordDecisionRow[];
  hashes: { label: string; file: string; sha256: string }[];
  report: WaveAudit | null;
  chain: { lines: RecordPart[][]; note: string } | null;
}

/** What a record shows of its version in the run's record chain (plan 3, Task 7; domain/recordChain.ts). */
export type RecordChainFields = Pick<RecordVersion, "version" | "digest" | "prevDigest">;

/**
 * What the record needs besides the run's data: the gate's rules (the project's "Allow demo runs",
 * final fix wave I1: the record's gate status is the one gate computation's), the time it is written,
 * when given, and whether a newer run of the work item exists (final fix wave, M4: the record then
 * says that its gate status is not the work item's). `chain` (plan 3, Task 7, preflight ruling F1): the
 * record's version in the run's record chain, which both renderers print in the section "Record data";
 * without it there is no such section in the Markdown record and no chain line on the page.
 */
export interface RecordOptions { rules: GateRules; writtenAt?: string; superseded?: boolean; chain?: RecordChainFields }

/**
 * The record model of `run` in `lang` (`de` German, anything else English), its gate computed from
 * `objects` and `decisions` under `options.rules` (computeGate; apply effectiveRun to `run` first).
 * Only the run's own decisions count. `run` carries its header (Store.getRunHeader; getRun answers it as
 * null).
 */
export function buildRecordModel(run: Run, objects: readonly ObjectResult[], decisions: readonly Decision[], lang: Language, options: RecordOptions): RecordModel {
  const language: Language = lang === "de" ? "de" : "en";
  const x = TEXTS[language];
  const ordered = [...objects].sort((a, b) => a.seq - b.seq);
  const own = decisions.filter((d) => d.runId === run.id);
  const done = run.status === "done";
  const text = (t: string): RecordPart => ({ text: t });
  const val = (v: string): RecordPart => ({ value: v });
  const notice = (t: NoticeText, detail = "", items: string[] = []): RecordNotice => ({ lead: t.lead, text: t.text, detail, items });

  const notices: RecordNotice[] = [];
  if (options.superseded === true) notices.push(notice(x.superseded));
  if (run.isDemo) notices.push(notice(x.demo));
  if (!done) {
    const error = language === "de" && run.errorDe !== "" ? run.errorDe : run.errorEn;
    notices.push({ ...notice(x.notDone, error), lead: fillTemplate(x.notDone.lead, { status: run.status }) });
  }
  if (done && run.identicalInputs) notices.push(notice(x.identical));
  if (done && !auditedSomething(ordered)) notices.push(notice(x.nothingAudited));
  else if (done && hasReaderWarnings(run)) notices.push(notice(x.readerWarnings));
  const shortened = ordered.filter((o) => o.truncated);
  if (shortened.length > 0) notices.push(notice(x.truncated, "", shortened.map((o) => `${o.objType} ${o.objName}`)));

  const demoStep = run.isDemo && run.demoStep !== null ? [text(` (${fillTemplate(x.demoStep, { step: run.demoStep })})`)] : [];
  const runLines: RecordPart[][] = [
    [text(`${x.workItem}: `), val(run.issueKey)],
    [text(`${x.run}: `), val(run.id), ...demoStep],
    [text(`${x.wave}: `), val(run.config.wave_name)],
    [text(`${x.before}: `), val(run.oldName), text(` \u00b7 ${x.after}: `), val(run.newName)],
    fillParts(x.started, { time: val(run.startedAt), account: { value: run.startedBy, account: true } }),
    [text(`${x.finished}: `), val(run.finishedAt ?? "")],
    fillParts(x.versions, { catalog: val(run.catalogVersion), engine: val(run.engineVersion) }),
  ];
  if (options.writtenAt !== undefined) runLines.push([text(`${x.written}: `), val(options.writtenAt)]);

  const gate = computeGate(run, ordered, own, options.rules);
  const latest = latestDecisions(own);
  return {
    lang: language,
    texts: x,
    notices,
    runLines,
    gate,
    gateLine: { status: x.status[gate.status], reason: x.reasons[gate.reason], counts: fillTemplate(x.counts, { fails: gate.fails, rejected: gate.rejected, open: gate.openReviews }) },
    decisions: own.map((d) => {
      const ack = d.objType === WAVE_ACK_OBJ_TYPE && d.objName === WAVE_ACK_OBJ_NAME;
      const notes: string[] = [];
      if (d.selfApproval) notes.push(x.selfApproval);
      if (approvalNotCounted(run, d, options.rules)) notes.push(x.approvalNotCounted);
      // a carried decision is never shown as one made in this run (plan 3, Task 5, ruling F14)
      if (d.carriedFrom !== null && d.carriedFrom !== "") notes.push(fillTemplate(x.carried, { id: d.carriedFrom }));
      if (latest.get(objectKey(d.objType, d.objName)) !== d) notes.push(x.replaced);
      // a stored decision outside the type is shown as it is, as a value
      const known = Object.hasOwn(x.decision, d.decision);
      return {
        object: ack ? text(x.waveAck) : val(`${d.objType} ${d.objName}`),
        decision: known ? text(x.decision[d.decision]) : val(String(d.decision)),
        kind: known ? d.decision : null,
        accountId: d.accountId, decidedAt: d.decidedAt, comment: d.comment, notes,
      };
    }),
    hashes: [
      { label: x.before, file: run.oldName, sha256: run.sha256Old },
      { label: x.after, file: run.newName, sha256: run.sha256New },
    ],
    report: done && run.auditHeader !== null ? { ...run.auditHeader, objects: ordered.map((o) => o.audit) } : null,
    chain: options.chain === undefined ? null : {
      lines: [
        [text(`${x.chainVersion}: `), val(String(options.chain.version))],
        [text(`${x.chainDigest}: `), val(options.chain.digest)],
        [text(`${x.chainPrev}: `), options.chain.prevDigest === "" ? text(x.chainFirst) : val(options.chain.prevDigest)],
      ],
      note: x.chainNote,
    },
  };
}

// ---- the Markdown record -------------------------------------------------------------------------------

/** An escaped value, or a dash for an empty one. */
const value = (text: string): string => (text === "" ? DASH : escapeRecordText(text));
const markdownPart = (p: RecordPart): string => ("text" in p ? p.text : value(p.value));
const row = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;

function markdownNotice(n: RecordNotice): string {
  const head = `**${n.lead}** ${n.text}`;
  return [n.detail === "" ? head : `${head} ${escapeRecordText(n.detail)}`, ...n.items.map((i) => `- ${escapeRecordText(i)}`)].join("\n");
}

/**
 * The record of `run` as Markdown (spec 5.7; ruling F9's order) in `lang`: the title and the honesty
 * boundary; the model's notices; the run; the gate status; the decisions table (object, decision,
 * person, time, comment, and the notes, or a dash); the input hashes; the record chain in the section
 * "Record data" when the options give it (plan 3, Task 7); the trademark line; then
 * RECORD_ENGINE_LINE and the engine's renderMarkdown over the model's report without its scope line
 * (withoutScopeLine; whole, with RECORD_ENGINE_LINE_WHOLE, if it does not start as pinned), or a line
 * that no report is stored.
 */
export function buildRecordMarkdown(run: Run, objects: readonly ObjectResult[], decisions: readonly Decision[], lang: Language, options: RecordOptions): string {
  const m = buildRecordModel(run, objects, decisions, lang, options);
  const x = m.texts;
  const parts: string[] = [`# ${x.title}`, x.intro, ...m.notices.map(markdownNotice)];
  parts.push(`## ${x.runHeading}`, m.runLines.map((line) => `- ${line.map(markdownPart).join("")}`).join("\n"));
  parts.push(`## ${x.gateHeading}`, `**${m.gateLine.status}.** ${m.gateLine.reason} ${m.gateLine.counts}`);
  parts.push(`## ${x.decisionsHeading}`, x.decisionsNote);
  if (m.decisions.length === 0) {
    parts.push(x.noDecisions);
  } else {
    const table = [row(x.columns), row(x.columns.map(() => "---"))];
    for (const d of m.decisions) {
      // a note can hold a value (the run a carried decision was made in), so the notes are escaped too
      const notes = d.notes.length === 0 ? DASH : d.notes.map(escapeRecordText).join("; ");
      table.push(row([markdownPart(d.object), markdownPart(d.decision), value(d.accountId), value(d.decidedAt), value(d.comment), notes]));
    }
    parts.push(table.join("\n"));
  }
  parts.push(
    `## ${x.hashesHeading}`,
    [row(x.hashColumns), row(x.hashColumns.map(() => "---")), ...m.hashes.map((h) => row([h.label, value(h.file), value(h.sha256)]))].join("\n"),
  );
  // the record chain (plan 3, Task 7), only when the record has a version
  if (m.chain !== null) parts.push(`## ${x.dataHeading}`, m.chain.note, m.chain.lines.map((line) => `- ${line.map(markdownPart).join("")}`).join("\n"));
  parts.push(x.trademark, "---");

  // the engine report, untrusted, last, without its scope line
  if (m.report !== null) {
    const report = renderMarkdown(m.report, m.lang);
    const cut = withoutScopeLine(report, m.lang);
    parts.push(cut === null ? RECORD_ENGINE_LINE_WHOLE[m.lang] : RECORD_ENGINE_LINE[m.lang], cut ?? report);
  } else {
    parts.push(x.noReport);
  }
  return `${parts.join("\n\n").replace(/\n+$/, "")}\n`;
}
