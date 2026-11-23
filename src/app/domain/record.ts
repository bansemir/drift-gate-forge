// The acceptance record (plan 2, Task 13; spec 5.7, its A fallback: a Markdown file attached to the
// work item): who may ask for one, its file name, and its text. Pure; no Forge import
// (test/app/layering.test.ts). The use case that reads the store and attaches the file is
// usecases/record.ts, which re-exports buildRecordMarkdown.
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
// instead of leaving the line in or cutting archive text. Plan 3's Confluence page reuses the helper.
import { renderMarkdown } from "../../engine";
import type { Language, WaveAudit } from "../../engine";
import { auditedSomething, computeGate, latestDecisions, objectKey, WAVE_ACK_OBJ_NAME, WAVE_ACK_OBJ_TYPE } from "./gate";
import type { GateRules } from "./gate";
import type { Actor, Decision, GateReason, GateStatus, ObjectResult, Run } from "./types";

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
 * `text` as the app writes it into the record (ruling F9): a line break (CR, LF, CRLF, and the line
 * and paragraph separators) becomes one space, so that a value stays on its table row or list line;
 * the bidirectional embedding, override and isolate controls (U+202A to U+202E, U+2066 to U+2069) are
 * left out (final fix wave), so that an archive's name cannot reorder what a reader sees around it;
 * a backslash, a pipe, a backtick and a square bracket get a backslash, so that a value can neither
 * end its table cell, open a code span or fence, nor make a link or an image; and `<` is written as
 * `&lt;`, so that a value cannot be HTML or an autolink. Every other character stays as it is.
 */
export function escapeRecordText(text: string): string {
  return text
    .replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, " ")
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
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
      "_Scope (SAP toolkit app #2 vs. app #8): #2 reviews one artifact and yields findings for developers; #8 compares two states and yields " +
      "an acceptance verdict for QS/transport owners. This report is an app-#8 acceptance audit of one AI-remediation wave._",
  },
  de: {
    title: "# SAP ABAP KI-Remediierungs-Drift-Audit",
    scope:
      "_Abgrenzung (SAP-Toolkit-App #2 vs. App #8): #2 pr\u00fcft ein einzelnes Artefakt und liefert Befunde f\u00fcr Entwickler; #8 vergleicht " +
      "zwei St\u00e4nde und liefert ein Abnahme-Verdikt f\u00fcr QS-/Transport-Verantwortliche. Dieser Report ist ein Abnahme-Audit der App #8 " +
      "f\u00fcr eine KI-Remediierungs-Welle._",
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

interface RecordTexts {
  title: string; intro: string; demo: string; superseded: string; identical: string; nothingAudited: string; truncated: string; notDone: string;
  runHeading: string; workItem: string; run: string; demoStep: string; wave: string; before: string; after: string;
  started: string; finished: string; versions: string; written: string;
  gateHeading: string; status: Record<GateStatus, string>; reasons: Record<GateReason, string>; counts: string;
  decisionsHeading: string; decisionsNote: string; columns: string[]; decision: Record<Decision["decision"], string>;
  waveAck: string; selfApproval: string; replaced: string; noDecisions: string;
  hashesHeading: string; hashColumns: string[]; trademark: string; noReport: string;
}

const TEXTS: Readonly<Record<Language, RecordTexts>> = {
  en: {
    title: "# Drift Gate acceptance record",
    intro:
      "Drift Gate is a deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness. The gate records " +
      "the run, the decisions and the people who made them, and the hashes of both archives. It does not prove that the archives " +
      "are the true before and after states: like the producer, they are declared, not verified.",
    demo:
      "**Demo data:** the bundled sample archives, not your code. The demo run is exempt from independent approval, so the " +
      "person who started it may decide on it; such decisions are marked as self-approval.",
    superseded:
      "**Superseded:** a newer run was started on this work item after this record was requested. The gate status below is this " +
      "run's, not the work item's.",
    identical: "**Before and after are identical.** Both archives have the same SHA-256. Nothing was changed between them; the engine's verdict stands.",
    nothingAudited:
      "**Nothing was audited.** The archives hold no class, interface, program or function group that the engine audits. " +
      "The gate stays blocked until a person who may decide acknowledges the run.",
    truncated: "**Shortened for storage:** long code excerpts of these objects were shortened or left out when the run was stored; verdicts and locations are complete:",
    notDone: "**The run did not finish (status {status}).** It is not accepted.",
    runHeading: "## Run",
    workItem: "Work item", run: "Run", demoStep: "demo step {step}", wave: "Wave", before: "Before", after: "After",
    started: "Started: {time} by {account}", finished: "Finished", versions: "Rule catalog {catalog} \u00b7 engine {engine}", written: "Record written",
    gateHeading: "## Gate status",
    status: { none: "NO RUN", blocked: "BLOCKED", cleared: "CLEARED" },
    reasons: {
      no_run: "No acceptance run.",
      run_in_progress: "The run is still in progress.",
      run_failed: "The run failed; it is not accepted.",
      run_inconsistent: "The stored result of the run is incomplete; it is not accepted. Start a new run.",
      demo_disabled: "The run is a demo run, and demo runs are switched off for this project. Start a run on your own archives.",
      nothing_audited: "The run audited no object and has not been acknowledged.",
      fail_objects: "FAIL objects remain. A FAIL is resolved by a new run with corrected code.",
      review_rejected: "A REVIEW object was rejected.",
      reviews_open: "REVIEW objects wait for a decision.",
      cleared: "Every object passed or was approved.",
    },
    counts: "{fails} FAIL object(s), {rejected} rejected review(s), {open} open review(s).",
    decisionsHeading: "## Decisions",
    decisionsNote: "Only REVIEW objects are decided. Decisions are kept as they were made; the latest decision of an object counts.",
    columns: ["Object", "Decision", "Person (account id)", "Time (UTC)", "Comment", "Note"],
    decision: { approved: "APPROVED", rejected: "REJECTED" },
    waveAck: "Run acknowledged (nothing audited)",
    selfApproval: "self-approval",
    replaced: "replaced by a later decision",
    noDecisions: "No decisions were recorded in this run.",
    hashesHeading: "## Input hashes",
    hashColumns: ["Archive", "File", "SHA-256"],
    trademark:
      "SAP and ABAP are trademarks or registered trademarks of SAP SE. Other product names are trademarks of their respective owners. " +
      "Drift Gate is an independent app.",
    noReport: "No engine report is stored for this run.",
  },
  de: {
    title: "# Drift Gate: Abnahmeprotokoll",
    intro:
      "Drift Gate ist ein deterministisches Heuristik-Audit mit REVIEW-Eskalation. Es ist kein Korrektheitsbeweis. Das Gate h\u00e4lt " +
      "den Lauf fest, die Entscheidungen und die Personen, die entschieden haben, sowie die Hashwerte beider Archive. Es beweist nicht, dass " +
      "die Archive die tats\u00e4chlichen Vorher- und Nachher-St\u00e4nde sind: Wie der Erzeuger sind sie angegeben, nicht gepr\u00fcft.",
    demo:
      "**Demodaten:** die mitgelieferten Beispielarchive, nicht dein Code. Der Demolauf ist von der unabh\u00e4ngigen Freigabe " +
      "ausgenommen: Wer ihn gestartet hat, darf \u00fcber ihn entscheiden; solche Entscheidungen sind als Selbstfreigabe markiert.",
    superseded:
      "**Abgel\u00f6st:** Nachdem dieses Protokoll angefordert wurde, wurde an diesem Vorgang ein neuerer Lauf gestartet. Der Gate-Status " +
      "unten ist der dieses Laufs, nicht der des Vorgangs.",
    identical:
      "**Vorher und Nachher sind identisch.** Beide Archive haben denselben SHA-256-Wert. Zwischen ihnen wurde nichts ge\u00e4ndert; " +
      "das Urteil der Engine gilt.",
    nothingAudited:
      "**Es wurde nichts gepr\u00fcft.** Die Archive enthalten keine Klasse, kein Interface, kein Programm und keine Funktionsgruppe, " +
      "die die Engine pr\u00fcft. Das Gate bleibt gesperrt, bis eine entscheidungsberechtigte Person den Lauf best\u00e4tigt.",
    truncated:
      "**F\u00fcr die Speicherung gek\u00fcrzt:** Lange Code-Ausz\u00fcge dieser Objekte wurden beim Speichern des Laufs gek\u00fcrzt oder " +
      "weggelassen; Urteile und Fundstellen sind vollst\u00e4ndig:",
    notDone: "**Der Lauf ist nicht abgeschlossen (Status {status}).** Er gilt nicht als abgenommen.",
    runHeading: "## Lauf",
    workItem: "Vorgang", run: "Lauf", demoStep: "Demo-Schritt {step}", wave: "Welle", before: "Vorher", after: "Nachher",
    started: "Gestartet: {time} von {account}", finished: "Abgeschlossen", versions: "Regelkatalog {catalog} \u00b7 Engine {engine}", written: "Protokoll geschrieben",
    gateHeading: "## Gate-Status",
    status: { none: "KEIN LAUF", blocked: "GESPERRT", cleared: "FREIGEGEBEN" },
    reasons: {
      no_run: "Kein Abnahmelauf.",
      run_in_progress: "Der Lauf l\u00e4uft noch.",
      run_failed: "Der Lauf ist fehlgeschlagen; er gilt nicht als abgenommen.",
      run_inconsistent: "Das gespeicherte Ergebnis des Laufs ist unvollst\u00e4ndig; er gilt nicht als abgenommen. Starte einen neuen Lauf.",
      demo_disabled: "Der Lauf ist ein Demolauf, und Demol\u00e4ufe sind f\u00fcr dieses Projekt ausgeschaltet. Starte einen Lauf mit deinen eigenen Archiven.",
      nothing_audited: "Der Lauf hat kein Objekt gepr\u00fcft und ist nicht best\u00e4tigt.",
      fail_objects: "Es gibt FAIL-Objekte. Ein FAIL wird durch einen neuen Lauf mit korrigiertem Code aufgel\u00f6st.",
      review_rejected: "Ein REVIEW-Objekt wurde abgelehnt.",
      reviews_open: "REVIEW-Objekte warten auf eine Entscheidung.",
      cleared: "Alle Objekte haben bestanden oder wurden freigegeben.",
    },
    counts: "{fails} FAIL-Objekt(e), {rejected} abgelehnte Pr\u00fcfung(en), {open} offene Pr\u00fcfung(en).",
    decisionsHeading: "## Entscheidungen",
    decisionsNote:
      "Entschieden wird nur \u00fcber REVIEW-Objekte. Entscheidungen bleiben so erhalten, wie sie getroffen wurden; es z\u00e4hlt die " +
      "letzte Entscheidung eines Objekts.",
    columns: ["Objekt", "Entscheidung", "Person (Konto-ID)", "Zeit (UTC)", "Kommentar", "Hinweis"],
    decision: { approved: "FREIGEGEBEN", rejected: "ABGELEHNT" },
    waveAck: "Lauf best\u00e4tigt (nichts gepr\u00fcft)",
    selfApproval: "Selbstfreigabe",
    replaced: "durch eine sp\u00e4tere Entscheidung ersetzt",
    noDecisions: "In diesem Lauf wurden keine Entscheidungen festgehalten.",
    hashesHeading: "## Hashwerte der Eingaben",
    hashColumns: ["Archiv", "Datei", "SHA-256"],
    trademark:
      "SAP und ABAP sind Marken oder eingetragene Marken der SAP SE. Andere Produktnamen sind Marken ihrer jeweiligen Inhaber. " +
      "Drift Gate ist eine unabh\u00e4ngige App.",
    noReport: "F\u00fcr diesen Lauf ist kein Bericht der Engine gespeichert.",
  },
};

const DASH = "\u2014";

/** `template` with each `{name}` replaced by its value (the record's few placeholders). */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-z]+)\}/g, (whole: string, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

/** An escaped value, or a dash for an empty one. */
const value = (text: string): string => (text === "" ? DASH : escapeRecordText(text));
const row = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;

/**
 * What the record needs besides the run's data: the gate's rules (the project's "Allow demo runs",
 * final fix wave I1: the record's gate status is the one gate computation's), the time it is written,
 * when given, and whether a newer run of the work item exists (final fix wave, M4: the record then
 * says that its gate status is not the work item's).
 */
export interface RecordOptions { rules: GateRules; writtenAt?: string; superseded?: boolean }

/**
 * The record of `run` (spec 5.7; ruling F9's order) in `lang` (`de` German, anything else English):
 * the title and the honesty boundary; the superseded notice, the demo marker, the identical-inputs, nothing-audited and
 * shortened-for-storage notices that apply (and, for a run that is not done, its status and stored
 * error text); the run; the gate status computed from `objects` and `decisions` under `options.rules`
 * (computeGate: apply effectiveRun to `run` first); the decisions table (every decision of the run in the given order,
 * the store's: object, decision, person, time, comment, and a note for a self-approval or a decision
 * that a later one replaced); the input hashes; the trademark line; then RECORD_ENGINE_LINE and the
 * engine's renderMarkdown over the run's header and `objects` (in `seq` order) without its scope line
 * (withoutScopeLine; whole, with RECORD_ENGINE_LINE_WHOLE, if it does not start as pinned), or a line that no
 * report is stored. `options.writtenAt`, when given, is the time the record was written. `run` carries
 * its header (Store.getRunHeader; getRun answers it as null).
 */
export function buildRecordMarkdown(run: Run, objects: readonly ObjectResult[], decisions: readonly Decision[], lang: Language, options: RecordOptions): string {
  const writtenAt = options.writtenAt;
  const language: Language = lang === "de" ? "de" : "en";
  const x = TEXTS[language];
  const ordered = [...objects].sort((a, b) => a.seq - b.seq);
  const own = decisions.filter((d) => d.runId === run.id);
  const done = run.status === "done";
  const parts: string[] = [x.title, x.intro];

  // the notices
  if (options.superseded === true) parts.push(x.superseded);
  if (run.isDemo) parts.push(x.demo);
  if (!done) {
    const error = language === "de" && run.errorDe !== "" ? run.errorDe : run.errorEn;
    parts.push(error === "" ? fill(x.notDone, { status: run.status }) : `${fill(x.notDone, { status: run.status })} ${escapeRecordText(error)}`);
  }
  if (done && run.identicalInputs) parts.push(x.identical);
  if (done && !auditedSomething(ordered)) parts.push(x.nothingAudited);
  const shortened = ordered.filter((o) => o.truncated);
  if (shortened.length > 0) parts.push([x.truncated, ...shortened.map((o) => `- ${escapeRecordText(`${o.objType} ${o.objName}`)}`)].join("\n"));

  // the run
  const demoStep = run.isDemo && run.demoStep !== null ? ` (${fill(x.demoStep, { step: run.demoStep })})` : "";
  const runLines = [
    `- ${x.workItem}: ${value(run.issueKey)}`,
    `- ${x.run}: ${value(run.id)}${demoStep}`,
    `- ${x.wave}: ${value(run.config.wave_name)}`,
    `- ${x.before}: ${value(run.oldName)} \u00b7 ${x.after}: ${value(run.newName)}`,
    `- ${fill(x.started, { time: value(run.startedAt), account: value(run.startedBy) })}`,
    `- ${x.finished}: ${value(run.finishedAt ?? "")}`,
    `- ${fill(x.versions, { catalog: value(run.catalogVersion), engine: value(run.engineVersion) })}`,
  ];
  if (writtenAt !== undefined) runLines.push(`- ${x.written}: ${value(writtenAt)}`);
  parts.push(x.runHeading, runLines.join("\n"));

  // the gate status
  const gate = computeGate(run, ordered, own, options.rules);
  parts.push(
    x.gateHeading,
    `**${x.status[gate.status]}.** ${x.reasons[gate.reason]} ${fill(x.counts, { fails: gate.fails, rejected: gate.rejected, open: gate.openReviews })}`,
  );

  // the decisions
  parts.push(x.decisionsHeading, x.decisionsNote);
  if (own.length === 0) {
    parts.push(x.noDecisions);
  } else {
    const latest = latestDecisions(own);
    const table = [row(x.columns), row(x.columns.map(() => "---"))];
    for (const d of own) {
      const object = d.objType === WAVE_ACK_OBJ_TYPE && d.objName === WAVE_ACK_OBJ_NAME ? x.waveAck : escapeRecordText(`${d.objType} ${d.objName}`);
      const notes: string[] = [];
      if (d.selfApproval) notes.push(x.selfApproval);
      if (latest.get(objectKey(d.objType, d.objName)) !== d) notes.push(x.replaced);
      // a stored decision outside the type is written as it is, escaped
      const word = Object.hasOwn(x.decision, d.decision) ? x.decision[d.decision] : value(String(d.decision));
      table.push(row([object, word, value(d.accountId), value(d.decidedAt), value(d.comment), notes.join("; ") || DASH]));
    }
    parts.push(table.join("\n"));
  }

  // the input hashes
  parts.push(
    x.hashesHeading,
    [
      row(x.hashColumns),
      row(x.hashColumns.map(() => "---")),
      row([x.before, value(run.oldName), value(run.sha256Old)]),
      row([x.after, value(run.newName), value(run.sha256New)]),
    ].join("\n"),
  );
  parts.push(x.trademark, "---");

  // the engine report, untrusted, last, without its scope line
  if (done && run.auditHeader !== null) {
    const audit: WaveAudit = { ...run.auditHeader, objects: ordered.map((o) => o.audit) };
    const report = renderMarkdown(audit, language);
    const cut = withoutScopeLine(report, language);
    parts.push(cut === null ? RECORD_ENGINE_LINE_WHOLE[language] : RECORD_ENGINE_LINE[language], cut ?? report);
  } else {
    parts.push(x.noReport);
  }
  return `${parts.join("\n\n").replace(/\n+$/, "")}\n`;
}
