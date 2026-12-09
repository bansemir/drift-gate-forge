// The acceptance record as a Confluence page in storage format (plan 3, Task 2; spec 5.7). Pure; no
// Forge import (test/app/layering.test.ts). Task 3's record job writes it as the app.
//
// The page renders the same record model as the Markdown record (domain/record.ts buildRecordModel,
// preflight ruling F1): the same notices, gate line (from the one gate computation, so ruling P23's
// demo rule holds), decision rows and hashes, from the one TEXTS table. Unlike the Markdown record it
// does not reproduce the engine's Markdown report: it renders the audit's fields itself (ruling F2:
// the executive summary, the wave statistics, the verdict overview, the findings of every object that
// has findings with their evidence and documentation anchors, the format-drift notes, the not-audited
// objects, the policy result, the serializer warnings and the audit time), and never the engine's
// report_intro (the user's decision of 2026-11-23: no scope line). Where the page says what the engine's
// report says in prose, the methodology (the heuristic disclaimer and the closing sentence, key
// disclaimer_art4: a record of the human review for internal AI governance, no statement of compliance)
// and "Verify before acceptance", it takes the engine's own texts by key from REPORT_TEXTS (ruling
// P3-1), never a copy, and only when the run has an engine report, as the Markdown record does.
// The cut header's pseudo entry of
// `policy_result.dropped` (rule id "\u2026", storageFit.ts) is rendered as an entry like any other and is
// never looked up as a rule.
//
// Storage format (checked against the live documentation on 2026-11-23; the build record names the
// pages): XML with Confluence's `ac:` and `ri:` elements. Every text the page writes, the app's own
// included, goes through xmlEscape; every code excerpt through cdata (ruling F3). Both replace the code
// points XML 1.0 forbids with U+FFFD, so that no archive can make the page unwritable. Outside code the
// bidirectional controls are left out, as the Markdown record does, so that no archive can reorder what
// a reader sees; inside code each one is shown as a visible marker such as <U+202E> (plan 3, Task 3,
// ruling P3-3, amending F3: an acceptance gate must show a hidden Trojan Source control to the person
// who decides), and the method section says so. The elements are h2, h3, h4, p, ul, li, table, tbody,
// tr, th, td, strong, em, code, a (documentation links from the engine's catalog), the status macro
// (colour and title), the code macro (a CDATA plain-text body; its `language` is the style's: `abap` by
// default, ruling P3-5, although ABAP is not among the code macro's documented languages for Confluence
// Cloud, because the site accepted it and highlights ABAP; plan 3, Task 3's render probe) and the
// person: by default the user mention `<ac:link><ri:user ri:account-id="..."/></ac:link>`, or by the
// style the profile macro or the account id as text (PageStyle; the render probe tried each). Ruling
// P3-4 keeps the mention: it shows the person's name, and Confluence notifies every person it names
// when the page is created and when it is updated (the site check; SETUP's Known limits say so).
//
// Size (ruling F4): Confluence refuses a page create or update whose request is over 5 MB (413). The
// page is budgeted as that request: the UTF-8 bytes of the write's JSON body (pageRequestBytes), at
// most MAX_PAGE_REQUEST_BYTES. When the full page does not fit, it is rendered without the code
// excerpts, then with the findings as rule, severity and location only; when even that does not fit,
// there is no page, and buildRecordPage says so. The Markdown record attached to the work item always
// holds everything; the shortened page says where to find it.
import { DOC_REFERENCES, REPORT_TEXTS } from "../../engine";
import type { Finding, Language, ObjectAudit, ObjectVerdict, WaveAudit } from "../../engine";
import { agentChange } from "./agentViews";
import { buildRecordModel, fillTemplate, withoutBidiControls } from "./record";
import type { RecordModel, RecordNotice, RecordOptions, RecordPart, RecordTexts } from "./record";
import { jsonBytes } from "./storageFit";
import type { Decision, DecisionKind, GateStatus, ObjectResult, Run } from "./types";

/**
 * The most bytes a write of the record page may take as its request, as pageRequestBytes counts them:
 * a tenth below the 5 MB Confluence documents for a page create or update (413), for what the estimate
 * does not see.
 */
export const MAX_PAGE_REQUEST_BYTES = 4_500_000;
/**
 * The bytes pageRequestBytes adds for the rest of a write's body: the space or page id, the status, the
 * version number and the version message of an update. Task 3's version message must stay well within it.
 */
export const PAGE_REQUEST_RESERVE = 2_048;

/** The UTF-8 bytes of a page write's JSON body with `title` and the storage-format `body` (the adapter's createPage and updatePage), plus PAGE_REQUEST_RESERVE. */
export function pageRequestBytes(title: string, body: string): number {
  return jsonBytes({ title, body: { representation: "storage", value: body } }) + PAGE_REQUEST_RESERVE;
}

/**
 * The code points XML 1.0 does not allow in a document, not even as a character reference: the C0
 * controls but TAB, LF and CR, U+FFFE and U+FFFF, and half a surrogate pair.
 */
const XML_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const REPLACEMENT = "\ufffd";

/** `s` without the bidirectional controls, each code point XML forbids replaced by U+FFFD. */
function xmlChars(s: string): string {
  return withoutBidiControls(s).replace(XML_FORBIDDEN, REPLACEMENT);
}

/** The bidirectional controls withoutBidiControls leaves out (U+202A to U+202E, U+2066 to U+2069). */
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/g;

/** `s` with each bidirectional control as a visible marker `<U+XXXX>` and each code point XML forbids as U+FFFD: the text of a code body. */
function codeChars(s: string): string {
  return s.replace(BIDI_CONTROLS, (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase()}>`).replace(XML_FORBIDDEN, REPLACEMENT);
}

const ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/**
 * `s` as XML character data or a double-quoted attribute value: `&`, `<`, `>` and `"` as entity
 * references, the bidirectional controls left out, each code point XML 1.0 forbids replaced by U+FFFD.
 * Every other character, TAB, LF and CR included, stays as it is.
 */
export function xmlEscape(s: string): string {
  return xmlChars(s).replace(/[&<>"]/g, (c) => ENTITIES[c]!);
}

/**
 * `s` as one or more CDATA sections, which a parser reads back as `s` with each code point XML forbids
 * replaced by U+FFFD, each bidirectional control shown as a visible marker such as `<U+202E>` (ruling
 * P3-3, amending F3: in code it is shown, not left out) and line ends as XML reads them: every `]]>`
 * is split between two sections, so that nothing in `s` can end its section.
 */
export function cdata(s: string): string {
  return `<![CDATA[${codeChars(s).replace(/\]\]>/g, "]]]]><![CDATA[>")}]]>`;
}

/**
 * The most UTF-16 code units a record page's title has: Confluence's title limit of 255 characters.
 * The live Confluence references (REST v2 OpenAPI, checked 2026-11-27) give the page title no length,
 * and no live page names the unit; the 255 rests on Atlassian's issue tracker and community answers
 * (the title column holds 255 characters). Counting UTF-16 code units is the stricter of the two
 * readings (a Java string's length, or code points): a code point is one unit or two, so a title of at
 * most 255 units has at most 255 code points as well (cut B exit check, the Task 3 review's minor: the
 * bound was in code points before).
 */
export const MAX_TITLE_UNITS = 255;

/** Whether the UTF-16 code unit `u` is a high (leading) surrogate. */
const isHighSurrogate = (u: number): boolean => u >= 0xd800 && u <= 0xdbff;

/**
 * `s` cut to at most `units` UTF-16 code units: unchanged when it fits; else its start, never ending
 * inside a surrogate pair, and an ellipsis (one unit, counted) that shows the cut; "" when `units` is 0
 * or less.
 */
function cutUnits(s: string, units: number): string {
  if (s.length <= units) return s;
  if (units <= 0) return "";
  let end = units - 1;
  if (end > 0 && isHighSurrogate(s.charCodeAt(end - 1))) end -= 1;
  return `${s.slice(0, end)}\u2026`;
}

/** `s` on one line for a page title: XML's cleaning, and each tab or line break a space. */
function titleText(s: string): string {
  return xmlChars(s).replace(/\r\n|[\t\n\r\u0085\u2028\u2029]/g, " ");
}

/** What joins the parts of a record page's title. */
const TITLE_SEPARATOR = " \u2014 ";

/**
 * The record page's title: "Drift Gate record", the work item's key, the wave name and the first
 * eight characters of the run id, joined by em dashes, the same in every language. A title is unique in
 * its space, so one run's page keeps one title. At most MAX_TITLE_UNITS UTF-16 code units: the wave
 * name has at most 120 code points (inputs.ts), which can be 240 units, so a title that would be longer
 * has its wave name cut (cutUnits, with an ellipsis), and, should the key alone leave no room, its key
 * as well. The run id is never cut, so the title stays the same for every record of a run.
 */
export function recordTitle(run: Pick<Run, "id" | "issueKey" | "config">): string {
  const [head, key, wave, id] = ["Drift Gate record", run.issueKey, run.config.wave_name, run.id.slice(0, 8)].map(titleText) as [string, string, string, string];
  const room = MAX_TITLE_UNITS - (head.length + id.length + 3 * TITLE_SEPARATOR.length);
  const waveCut = cutUnits(wave, room - key.length);
  const keyCut = cutUnits(key, room - waveCut.length);
  return [head, keyCut, waveCut, id].join(TITLE_SEPARATOR);
}

/**
 * How the page writes two things the live documentation leaves open, which the dev-only render probe
 * tries on the site (plan 3, Task 3): the code macro's `language` (none, `abap` or `text`) and the
 * person of a decision and of the run's start (`mention`: the user mention; `profile`: the profile
 * macro; `text`: the account id as text).
 */
export interface PageStyle { codeLanguage: "abap" | "text" | null; person: "mention" | "profile" | "text" }
/** The record job's style after the site check (plan 3, Task 3): ABAP highlighting (ruling P3-5) and the user mention (rulings P3-2, P3-4). */
export const PAGE_STYLE: PageStyle = Object.freeze({ codeLanguage: "abap", person: "mention" });

/** How much of the findings a page holds: all, all but the code excerpts, or rule, severity and location only. */
export type RecordPageLevel = "full" | "without_excerpts" | "findings_only";
const LEVELS: readonly RecordPageLevel[] = ["full", "without_excerpts", "findings_only"];

/** The record page, or, when even its shortest form is over MAX_PAGE_REQUEST_BYTES, why there is none. */
export type RecordPage =
  | { ok: true; title: string; body: string; level: RecordPageLevel }
  | { ok: false; title: string; reason: "page_too_large" };

/**
 * The record of `run` as a Confluence page in `lang` (`de` German, anything else English), with its
 * gate computed as buildRecordMarkdown computes it (`options`, ruling F1), written in `style`. The body
 * is the first of the levels full, without_excerpts and findings_only whose write fits
 * MAX_PAGE_REQUEST_BYTES (pageRequestBytes); `level` says which, so that the caller can tell the
 * reader. If none fits: no page.
 */
export function buildRecordPage(
  run: Run, objects: readonly ObjectResult[], decisions: readonly Decision[], lang: Language, options: RecordOptions, style: PageStyle = PAGE_STYLE,
): RecordPage {
  const model = buildRecordModel(run, objects, decisions, lang, options);
  const title = recordTitle(run);
  for (const level of LEVELS) {
    const body = renderPage(model, level, style);
    if (pageRequestBytes(title, body) <= MAX_PAGE_REQUEST_BYTES) return { ok: true, title, body, level };
  }
  return { ok: false, title, reason: "page_too_large" };
}

/**
 * The record page at `level` whatever its size: the dev-only render probe's way to write a page near
 * Confluence's request limit (plan 3, Task 3, ruling F4's site check). The record job uses
 * buildRecordPage, which keeps to the budget.
 */
export function renderRecordPageAt(
  run: Run, objects: readonly ObjectResult[], decisions: readonly Decision[], lang: Language, options: RecordOptions, level: RecordPageLevel, style: PageStyle = PAGE_STYLE,
): { title: string; body: string } {
  return { title: recordTitle(run), body: renderPage(buildRecordModel(run, objects, decisions, lang, options), level, style) };
}

// ---- storage-format pieces -----------------------------------------------------------------------------

const DASH = "\u2014";
/** A status macro's colour (the documented values). */
type Colour = "Grey" | "Red" | "Yellow" | "Green" | "Blue";
const GATE_COLOURS: Readonly<Record<GateStatus, Colour>> = { none: "Grey", blocked: "Red", cleared: "Green" };
const VERDICT_COLOURS: Readonly<Record<ObjectVerdict, Colour>> = { pass: "Green", review: "Yellow", fail: "Red" };
const DECISION_COLOURS: Readonly<Record<DecisionKind, Colour>> = { approved: "Green", rejected: "Red" };

/**
 * The colour `colours` has for `key`, or Grey for a key outside the type, a prototype key such as
 * `constructor` included (ruling P3-3: only the documented constants reach the body).
 */
function colourOf(colours: Readonly<Record<string, Colour>>, key: unknown): Colour {
  return typeof key === "string" && Object.hasOwn(colours, key) ? colours[key]! : "Grey";
}

/** A value as page text: escaped, or a dash when it is empty. */
const valueXml = (v: string): string => (v === "" ? DASH : xmlEscape(v));
const h2 = (t: string): string => `<h2>${xmlEscape(t)}</h2>`;
const h3 = (t: string): string => `<h3>${xmlEscape(t)}</h3>`;
const para = (t: string): string => `<p>${xmlEscape(t)}</p>`;
const list = (items: readonly string[]): string => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
/** A table with a header row of `headers` (texts) and rows of cells (storage format already). */
const table = (headers: readonly string[], rows: readonly (readonly string[])[]): string =>
  `<table><tbody><tr>${headers.map((h) => `<th>${xmlEscape(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

/** A status lozenge (the status macro: `colour` one of Grey, Red, Yellow, Green and Blue; `title` its word). */
function status(colour: Colour, title: string): string {
  return `<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${valueXml(title)}</ac:parameter></ac:structured-macro>`;
}

/** A code block (the code macro) whose body is `excerpt`, as CDATA, with the style's language parameter (none for null). */
function codeBlock(excerpt: string, style: PageStyle): string {
  const language = style.codeLanguage === null ? "" : `<ac:parameter ac:name="language">${xmlEscape(style.codeLanguage)}</ac:parameter>`;
  return `<ac:structured-macro ac:name="code">${language}<ac:plain-text-body>${cdata(excerpt)}</ac:plain-text-body></ac:structured-macro>`;
}

/** The person with `accountId` in the style: a mention, a profile macro, or the account id as text; a dash for none. */
function person(accountId: string, style: PageStyle): string {
  if (accountId === "") return DASH;
  const user = `<ri:user ri:account-id="${xmlEscape(accountId)}"/>`;
  if (style.person === "profile") return `<ac:structured-macro ac:name="profile"><ac:parameter ac:name="user">${user}</ac:parameter></ac:structured-macro>`;
  return style.person === "text" ? xmlEscape(accountId) : `<ac:link>${user}</ac:link>`;
}

const partXml = (p: RecordPart, style: PageStyle): string => ("text" in p ? xmlEscape(p.text) : p.account === true ? person(p.value, style) : valueXml(p.value));

/** The label `labels` has for `key`, or the key itself when it is outside the type (a stored value is shown, never hidden), escaped. */
function label(labels: Readonly<Record<string, string>>, key: string): string {
  return Object.hasOwn(labels, key) ? xmlEscape(labels[key]!) : valueXml(key);
}

function noticeXml(n: Pick<RecordNotice, "lead" | "text"> & Partial<RecordNotice>): string {
  const detail = n.detail !== undefined && n.detail !== "" ? ` ${xmlEscape(n.detail)}` : "";
  const items = n.items !== undefined && n.items.length > 0 ? list(n.items.map(valueXml)) : "";
  return `<p><strong>${xmlEscape(n.lead)}</strong> ${xmlEscape(n.text)}${detail}</p>${items}`;
}

const objectName = (o: Pick<ObjectAudit, "obj_type" | "obj_name">): string => `${o.obj_type} ${o.obj_name}`;

/**
 * The engine's report text `key` in `lang` (REPORT_TEXTS, the texts renderMarkdown uses; ruling P3-1:
 * the page names the key, it never copies the text). A key the catalog does not hold is a programming
 * error and throws, as renderMarkdown's lookup does.
 */
function engineText(key: string, lang: Language): string {
  const entry = REPORT_TEXTS.get(key);
  if (entry === undefined) throw new Error(`The engine's report texts hold no ${key}`);
  return lang === "de" ? entry.text_de : entry.text_en;
}

// ---- the sections ------------------------------------------------------------------------------------

/** The page's body for `model` at `level` in `style`, in the order of the plan's brief with ruling F2's sections. */
function renderPage(m: RecordModel, level: RecordPageLevel, style: PageStyle): string {
  const x = m.texts;
  const p = x.page;
  const out: string[] = [h2(p.summary)];
  for (const n of m.notices) out.push(noticeXml(n));
  out.push(`<p>${status(colourOf(GATE_COLOURS, m.gate.status), m.gateLine.status)} ${xmlEscape(m.gateLine.reason)} ${xmlEscape(m.gateLine.counts)}</p>`);
  if (m.report !== null) out.push(summaryOf(m.report, m.lang, x));

  out.push(h2(x.decisionsHeading), para(x.decisionsNote));
  out.push(
    m.decisions.length === 0
      ? para(x.noDecisions)
      : table(
        // the person cell names the person: "Person"; as the account id it is the shared header (ruling P3-3)
        style.person === "text" ? x.columns : p.decisionColumns,
        m.decisions.map((d) => [
          partXml(d.object, style),
          status(d.kind === null ? "Grey" : colourOf(DECISION_COLOURS, d.kind), "text" in d.decision ? d.decision.text : d.decision.value),
          person(d.accountId, style),
          valueXml(d.decidedAt),
          valueXml(d.comment),
          d.notes.length === 0 ? DASH : xmlEscape(d.notes.join("; ")),
        ]),
      ),
  );

  if (m.report !== null) {
    out.push(h2(p.objects), objectsOf(m.report, x));
    out.push(h2(p.findings), findingsOf(m.report, m.lang, x, level, style));
    out.push(h2(p.formatDrift), formatDriftOf(m.report, m.lang, x));
    out.push(h2(p.notAudited), notAuditedOf(m.report, m.lang, x));
    out.push(h2(p.policy), policyOf(m.report, x));
    // the engine report's "Verify before acceptance", in its place after the policy result
    out.push(h2(engineText("vor_abnahme", m.lang)), list(["vor_abnahme_sap_roadmap", "vor_abnahme_onapsis"].map((k) => xmlEscape(engineText(k, m.lang)))));
  } else {
    out.push(para(x.noReport));
  }

  // the app's honesty boundary and the code marker's line, then the engine report's methodology (the heuristic disclaimer and the closing sentence, key disclaimer_art4), then the trademark line
  const methodology = m.report === null ? [] : ["disclaimer_heuristic", "disclaimer_art4"].map((k) => para(engineText(k, m.lang)));
  out.push(h2(p.method), para(x.intro), para(p.bidiMarker), ...methodology, para(x.trademark));

  const lines = m.runLines.map((line) => line.map((part) => partXml(part, style)).join(""));
  if (m.report !== null) lines.push(`${xmlEscape(p.auditTime)}: ${valueXml(m.report.footer.timestamp_utc)}`);
  // the record chain (plan 3, Task 7): the version, its digest and the previous digest, then what they are
  if (m.chain !== null) lines.push(...m.chain.lines.map((line) => line.map((part) => partXml(part, style)).join("")));
  out.push(h2(x.dataHeading), list(lines));
  if (m.chain !== null) out.push(para(m.chain.note));
  out.push(h3(x.hashesHeading), table(x.hashColumns, m.hashes.map((h) => [xmlEscape(h.label), valueXml(h.file), valueXml(h.sha256)])));
  if (m.report !== null) {
    const f = m.report.footer;
    const warnings = m.lang === "de" ? f.serializer_warnings_de : f.serializer_warnings_en;
    out.push(`<p>${xmlEscape(p.warnings)}:</p>`, warnings.length === 0 ? para(p.noWarnings) : list(warnings.map(valueXml)));
  }
  return out.join("");
}

/** A verdict's lozenge: its colour and word, or a grey lozenge with the stored value for a verdict outside the type. */
function verdictLozenge(verdict: string, x: RecordTexts): string {
  return status(colourOf(VERDICT_COLOURS, verdict), Object.hasOwn(x.page.verdict, verdict) ? x.page.verdict[verdict as ObjectVerdict] : verdict);
}

/**
 * The executive summary: the wave verdict with the engine's qualifier (its `verdict_qualifier_prefix`
 * by key, then the page's method heading, as the engine's report points to its methodology; ruling
 * P3-3) and the declared producer, then the wave statistics.
 */
function summaryOf(report: WaveAudit, lang: Language, x: RecordTexts): string {
  const p = x.page;
  const qualifier = `(<em>${xmlEscape(engineText("verdict_qualifier_prefix", lang))} ${xmlEscape(p.method)}</em>)`;
  const producer = report.producer_declared === "" ? DASH : label(p.producers, report.producer_declared);
  const stats = report.stats;
  const rows = (Object.keys(p.stats) as (keyof WaveAudit["stats"])[]).map((k) => [xmlEscape(p.stats[k]), xmlEscape(String(stats[k]))]);
  return list([`${xmlEscape(p.waveVerdict)}: ${verdictLozenge(report.wave_verdict, x)} ${qualifier}`, `${xmlEscape(p.producer)}: ${producer}`]) + table(p.statColumns, rows);
}

/** The verdict overview: type, name, change, verdict (a status lozenge) and the finding counts of every object. */
function objectsOf(report: WaveAudit, x: RecordTexts): string {
  const p = x.page;
  if (report.objects.length === 0) return para(p.noObjects);
  return table(
    p.objectColumns,
    report.objects.map((o) => {
      const count = (s: Finding["severity"]): number => o.findings.filter((f) => f.severity === s).length;
      return [valueXml(o.obj_type), valueXml(o.obj_name), label(p.change, agentChange(o.obj_type, o.change)), verdictLozenge(o.verdict, x), `${count("fail")}/${count("review")}/${count("info")}`];
    }),
  );
}

/** Where a finding points: its file and its line or lines (as the engine's report gives them), or "" when neither is known. */
function locationOf(f: Finding, x: RecordTexts): string {
  const ev = f.evidence;
  const parts: string[] = [];
  if (ev.file) parts.push(`<code>${xmlEscape(ev.file)}</code>`);
  if (ev.line_start) {
    parts.push(xmlEscape(ev.line_end && ev.line_end !== ev.line_start
      ? fillTemplate(x.page.lines, { start: ev.line_start, end: ev.line_end })
      : fillTemplate(x.page.line, { line: ev.line_start })));
  }
  return parts.join(", ");
}

/** One finding in full: rule and title, severity, derived marker, match confidence, location, detail, both excerpts (or the line that points to the Markdown record), documentation. */
function findingXml(f: Finding, lang: Language, x: RecordTexts, excerpts: boolean, style: PageStyle): string {
  const p = x.page;
  const items = [`${xmlEscape(p.severityLabel)}: <strong>${label(p.severity, f.severity)}</strong>`];
  if (f.derived_rule) items.push(`<em>${xmlEscape(p.derived)}</em>`);
  if (f.match_confidence !== null) items.push(`${xmlEscape(p.match)}: ${label(p.confidence, f.match_confidence)}`);
  const location = locationOf(f, x);
  if (location !== "") items.push(`${xmlEscape(p.location)}: ${location}`);
  const out = [`<h4>${xmlEscape(f.rule_id)} ${DASH} ${xmlEscape(lang === "de" ? f.title_de : f.title_en)}</h4>`, list(items)];
  const detail = lang === "de" ? f.detail_de : f.detail_en;
  if (detail) out.push(para(detail));
  for (const [side, excerpt] of [[x.before, f.evidence.old_excerpt], [x.after, f.evidence.new_excerpt]] as const) {
    if (!excerpt) continue;
    out.push(excerpts ? `<p><strong>${xmlEscape(side)}:</strong></p>${codeBlock(excerpt, style)}` : `<p><strong>${xmlEscape(side)}:</strong> ${xmlEscape(p.excerptLeftOut)}</p>`);
  }
  if (f.anchors.length > 0) {
    out.push(`<p>${xmlEscape(p.docs)}:</p>`, list(f.anchors.map((key) => {
      const ref = DOC_REFERENCES.get(key);
      return ref === undefined
        ? xmlEscape(fillTemplate(p.unknownDoc, { key }))
        : `<a href="${xmlEscape(ref.url)}">${xmlEscape(lang === "de" ? ref.label_de : ref.label_en)}</a>`;
    })));
  }
  return out.join("");
}

/** The findings of every object that has findings, INFO included (as the engine's renderFindings), at `level`. */
function findingsOf(report: WaveAudit, lang: Language, x: RecordTexts, level: RecordPageLevel, style: PageStyle): string {
  const p = x.page;
  const withFindings = report.objects.filter((o) => o.findings.length > 0);
  if (withFindings.length === 0) return para(p.noFindings);
  if (level === "findings_only") {
    const rows = withFindings.flatMap((o) => o.findings.map((f) => [valueXml(objectName(o)), valueXml(f.rule_id), label(p.severity, f.severity), locationOf(f, x) || DASH]));
    return noticeXml(p.findingsOnly) + table(p.findingColumns, rows);
  }
  const body = withFindings.map((o) => h3(objectName(o)) + o.findings.map((f) => findingXml(f, lang, x, level === "full", style)).join("")).join("");
  return level === "full" ? body : noticeXml(p.withoutExcerpts) + body;
}

/** The format-drift notes of every object that has some. */
function formatDriftOf(report: WaveAudit, lang: Language, x: RecordTexts): string {
  const p = x.page;
  const objects = report.objects.filter((o) => o.format_drift.length > 0);
  if (objects.length === 0) return para(p.noFormatDrift);
  return objects.map((o) => h3(objectName(o)) + list(o.format_drift.map((n) => {
    const note = `<code>${valueXml(n.file)}</code>: ${xmlEscape(lang === "de" ? n.note_de : n.note_en)}`;
    return n.downgrade ? `${note} (${xmlEscape(p.downgraded)})` : note;
  }))).join("");
}

/** Every object the engine inventoried but did not audit, with its reason. */
function notAuditedOf(report: WaveAudit, lang: Language, x: RecordTexts): string {
  const items = report.objects
    .map((o) => ({ o, reason: lang === "de" ? o.not_audited_reason_de : o.not_audited_reason_en }))
    .filter(({ reason }) => reason !== "")
    .map(({ o, reason }) => `<strong>${xmlEscape(objectName(o))}</strong>: ${xmlEscape(reason)}`);
  return items.length === 0 ? para(x.page.noNotAudited) : list(items);
}

/** The policy profile and the findings it dropped, the cut's count line included as an entry (never looked up as a rule). */
function policyOf(report: WaveAudit, x: RecordTexts): string {
  const p = x.page;
  const pr = report.policy_result;
  const profile = `<p>${xmlEscape(p.profile)}: ${valueXml(pr.profile_name)}</p>`;
  if (pr.dropped.length === 0) return profile + para(p.noDropped);
  return profile + table(p.droppedColumns, pr.dropped.map((d) => [valueXml(d.rule_id), valueXml(d.tag), valueXml(d.obj_name)])) + `<p><em>${xmlEscape(p.droppedNote)}</em></p>`;
}
