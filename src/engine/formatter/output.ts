// WaveAudit -> Markdown report assembly (app/formatter/output.py, spec 5e).
//
// Deterministic: rendering the same WaveAudit twice produces the same string, and the audit is only
// read, never changed. Nothing is sorted here that the upstream model does not already order:
// objects, findings, anchors, dropped findings and serializer warnings are rendered in the order the
// audit gives them. Every report, in both languages, carries the heuristic-audit disclaimer and the
// neutral closing sentence (key `disclaimer_art4`: a record of the human review for internal AI
// governance, not a compliance statement); the engine is a deterministic heuristic audit, never a proof.
//
// What the report does NOT do (as in the reference, and the port reproduces it): it escapes nothing.
// An object name, a wave name, a file name, a detail text, a warning or an excerpt that contains
// `|`, a backtick, a leading `#`, HTML or a line break is written into the Markdown as it is. A
// code fence is always three backticks, whatever the excerpt contains, and an excerpt is written
// without a trailing-newline normalisation. A later layer that displays this string must treat it as
// untrusted text.
//
// Python semantics kept on purpose:
// - `_TEXTS[key]` raises KeyError for an unknown key: `t` throws an Error (a programming error, the
//   catalog is fixed). `DOC_REFERENCES.get(key)` is None for an unknown anchor: the report then
//   renders its "unknown anchor" line. The label tables that are looked up with `[...]`
//   (`_VERDICT_KEYS`, `_SEVERITY_KEYS`, `_CHANGE_KEYS`, `_CONFIDENCE_KEYS`) throw for a value that
//   is not in the table; `_OBJTYPE_KEYS` and `_PRODUCER_KEYS` use `.get(...)` and fall back to the
//   value itself. All tables are Maps, so a value such as `constructor` cannot hit a prototype key;
// - `lang is Language.EN` is `lang === "en"`: every other value takes the German branch;
// - `x or y`, `if x:` on a str or an int are JavaScript's `||` and truthiness (both treat "" and 0 as
//   false, and null as false); a list is tested by its length, never by the array itself;
// - `"\n".join(lines)` is `lines.join("\n")`; the one `.rstrip()` (Python's whitespace set, right
//   end only) is pyRstrip, applied to `findings` and `format_drift` sections exactly where Python
//   applies it;
// - the f-strings only hold str and int values (an int renders in decimal), so a template literal
//   renders them as Python does; no float, enum member, None or list is formatted anywhere;
// - `lines.extend(xs)` is a loop of pushes: a spread would pass every element as a call argument;
// - the counts of `_severity_counts` are three `sum(...)`; one pass over the findings is the same.

import type { DroppedFinding, Finding, ObjectAudit, WaveAudit } from "../models/audit";
import type { FindingSeverity, Language, MatchConfidence, ObjectChange, ObjectVerdict, ObjType } from "../models/enums";
import { DOC_REFERENCES, REPORT_TEXTS } from "../rules/catalogs";
import { pyRstrip } from "../util/pycompat";

const DASH = "\u2014"; // em dash, language-neutral placeholder for "no value"

// Enum member -> report_texts.py key. Every rendered enum value goes through one of these lookups so
// the DE report never leaks a raw English wire value.
const VERDICT_KEYS: ReadonlyMap<ObjectVerdict, string> = new Map<ObjectVerdict, string>([
  ["pass", "verdict_pass"],
  ["review", "verdict_review"],
  ["fail", "verdict_fail"],
]);
const SEVERITY_KEYS: ReadonlyMap<FindingSeverity, string> = new Map<FindingSeverity, string>([
  ["info", "severity_info"],
  ["review", "severity_review"],
  ["fail", "severity_fail"],
]);
const CHANGE_KEYS: ReadonlyMap<ObjectChange, string> = new Map<ObjectChange, string>([
  ["changed", "change_changed"],
  ["new", "change_new"],
  ["deleted", "change_deleted"],
  ["unchanged", "change_unchanged"],
]);
const CONFIDENCE_KEYS: ReadonlyMap<MatchConfidence, string> = new Map<MatchConfidence, string>([
  ["exact", "confidence_exact"],
  ["unique", "confidence_unique"],
  ["ambiguous", "confidence_ambiguous"],
  ["unmatched", "confidence_unmatched"],
]);
// ObjType codes (CLAS/INTF/PROG/FUGR) are SAP object-type identifiers, not prose, and are rendered
// as-is in every language. UNKNOWN is our own placeholder value, so it gets a translated label.
const OBJTYPE_KEYS: ReadonlyMap<ObjType, string> = new Map<ObjType, string>([["UNKNOWN", "objtype_unknown"]]);
// Producer is carried on WaveAudit as a plain str (the declaration is echoed, never verified), so
// this maps wire value -> catalog key, and an unrecognised value falls through to itself.
const PRODUCER_KEYS: ReadonlyMap<string, string> = new Map<string, string>([
  ["sap_ccm_agent", "producer_sap_ccm_agent"],
  ["joule_abap_ai", "producer_joule_abap_ai"],
  ["smartshift", "producer_smartshift"],
  ["panaya", "producer_panaya"],
  ["copilot_generic", "producer_copilot_generic"],
  ["other", "producer_other"],
  ["unknown", "producer_unknown"],
]);
// The three severities, in the fixed order the statistics table and the verdict-overview
// "fail/review/info" column both render them.
const SEVERITY_ORDER: readonly FindingSeverity[] = ["fail", "review", "info"];

/** `table[key]` of Python: a miss is a KeyError. */
function lookup<K, V>(table: ReadonlyMap<K, V>, key: K): V {
  const value = table.get(key);
  if (value === undefined) throw new Error(`KeyError: ${String(key)}`);
  return value;
}

function t(key: string, lang: Language): string {
  const entry = lookup(REPORT_TEXTS, key); // _TEXTS[key]
  return lang === "en" ? entry.text_en : entry.text_de; // lang is Language.EN
}

function pick(lang: Language, en: string, de: string): string {
  return lang === "en" ? en : de;
}

function pickList(lang: Language, en: string[], de: string[]): string[] {
  return lang === "en" ? en : de;
}

function h2(key: string, lang: Language): string {
  return `## ${t(key, lang)}`;
}

function verdictLabel(v: ObjectVerdict, lang: Language): string {
  return t(lookup(VERDICT_KEYS, v), lang);
}

function severityLabel(s: FindingSeverity, lang: Language): string {
  return t(lookup(SEVERITY_KEYS, s), lang);
}

function changeLabel(c: ObjectChange, lang: Language): string {
  return t(lookup(CHANGE_KEYS, c), lang);
}

function confidenceLabel(m: MatchConfidence, lang: Language): string {
  return t(lookup(CONFIDENCE_KEYS, m), lang);
}

function objtypeLabel(objType: ObjType, lang: Language): string {
  const key = OBJTYPE_KEYS.get(objType);
  return key ? t(key, lang) : objType; // `t.value`: the enum value is the string itself
}

function producerLabel(value: string, lang: Language): string {
  // The declared producer as prose; an unrecognised value is echoed verbatim.
  const key = PRODUCER_KEYS.get(value);
  return key ? t(key, lang) : value;
}

function findingsStatLabel(s: FindingSeverity, lang: Language): string {
  // `Findings - FAIL` / `Befunde - FEHLGESCHLAGEN`.
  return `${t("findings_label", lang)} \u2014 ${severityLabel(s, lang)}`;
}

function findingsColumnHeader(lang: Language): string {
  // `Findings (FAIL/REVIEW/INFO)`: the legend for the `1/0/0` overview cells.
  const legend = SEVERITY_ORDER.map((s) => severityLabel(s, lang)).join("/");
  return `${t("findings_label", lang)} (${legend})`;
}

function renderExecSummary(audit: WaveAudit, lang: Language): string {
  const lines = [h2("exec_summary", lang), ""];
  lines.push(`- ${t("wave_name_label", lang)}: ${audit.wave_name || DASH}`);
  const producer = audit.producer_declared ? producerLabel(audit.producer_declared, lang) : DASH;
  lines.push(`- ${t("producer_declared_label", lang)}: ${producer} ` + `(_${t("producer_declared_note", lang)}_)`);
  const qualifier = `${t("verdict_qualifier_prefix", lang)} ${t("methodology", lang)}`;
  lines.push(
    `- ${t("wave_verdict_label", lang)}: **${verdictLabel(audit.wave_verdict, lang)}** ` + `(_${qualifier}_)`,
  );
  return lines.join("\n");
}

function renderWaveStats(audit: WaveAudit, lang: Language): string {
  const s = audit.stats;
  const rows: [string, number][] = [
    [t("stat_objects_total", lang), s.objects_total],
    [t("stat_objects_changed", lang), s.objects_changed],
    [t("stat_objects_new", lang), s.objects_new],
    [t("stat_objects_deleted", lang), s.objects_deleted],
    [t("stat_objects_unchanged", lang), s.objects_unchanged],
    [t("stat_objects_not_audited", lang), s.objects_not_audited],
    [findingsStatLabel("fail", lang), s.findings_fail],
    [findingsStatLabel("review", lang), s.findings_review],
    [findingsStatLabel("info", lang), s.findings_info],
  ];
  const lines = [
    h2("wave_stats", lang),
    "",
    `| ${t("table_metric_header", lang)} | ${t("table_count_header", lang)} |`,
    "|---|---|",
  ];
  for (const [label, value] of rows) {
    lines.push(`| ${label} | ${value} |`);
  }
  return lines.join("\n");
}

function severityCounts(obj: ObjectAudit): [number, number, number] {
  let fail = 0;
  let review = 0;
  let info = 0;
  for (const f of obj.findings) {
    if (f.severity === "fail") fail++;
    else if (f.severity === "review") review++;
    else if (f.severity === "info") info++;
  }
  return [fail, review, info];
}

function renderVerdictOverview(audit: WaveAudit, lang: Language): string {
  const lines = [h2("verdict_overview", lang), ""];
  if (audit.objects.length === 0) {
    lines.push(t("no_objects", lang));
    return lines.join("\n");
  }
  lines.push(
    `| ${t("table_object_header", lang)} | ${t("table_type_header", lang)} | ` +
      `${t("table_change_header", lang)} | ${t("table_verdict_header", lang)} | ` +
      `${findingsColumnHeader(lang)} |`,
  );
  lines.push("|---|---|---|---|---|");
  for (const obj of audit.objects) {
    const [fail, review, info] = severityCounts(obj);
    lines.push(
      `| ${obj.obj_name} | ${objtypeLabel(obj.obj_type, lang)} | ` +
        `${changeLabel(obj.change, lang)} | ${verdictLabel(obj.verdict, lang)} | ` +
        `${fail}/${review}/${info} |`,
    );
  }
  return lines.join("\n");
}

function renderAnchors(finding: Finding, lang: Language): string[] {
  if (finding.anchors.length === 0) return [];
  const out = [`- ${t("anchors_label", lang)}:`];
  for (const key of finding.anchors) {
    const ref = DOC_REFERENCES.get(key);
    if (ref === undefined) {
      out.push(`  - ${t("unknown_anchor", lang)} (${key})`);
    } else {
      const label = pick(lang, ref.label_en, ref.label_de);
      out.push(`  - ${label} (${ref.url})`);
    }
  }
  return out;
}

function locationLine(finding: Finding, lang: Language): string {
  // `- Location: `file`, line 10` / `... lines 10-12`: "" when neither is known.
  const ev = finding.evidence;
  const parts: string[] = [];
  if (ev.file) {
    parts.push(`\`${ev.file}\``);
  }
  if (ev.line_start) {
    if (ev.line_end && ev.line_end !== ev.line_start) {
      parts.push(`${t("evidence_lines_label", lang)} ` + `${ev.line_start}\u2013${ev.line_end}`);
    } else {
      parts.push(`${t("evidence_line_label", lang)} ${ev.line_start}`);
    }
  }
  if (parts.length === 0) return "";
  return `- ${t("evidence_location_label", lang)}: ${parts.join(", ")}`;
}

function renderFinding(finding: Finding, lang: Language): string {
  const title = pick(lang, finding.title_en, finding.title_de);
  const lines = [`#### ${finding.rule_id} \u2014 ${title}`, ""];
  lines.push(`- ${t("severity_label", lang)}: **${severityLabel(finding.severity, lang)}**`);
  if (finding.derived_rule) {
    lines.push(`- _${t("derived_marker", lang)}_`);
  }
  if (finding.match_confidence !== null) {
    lines.push(`- ${t("confidence_label", lang)}: ` + `${confidenceLabel(finding.match_confidence, lang)}`);
  }
  const location = locationLine(finding, lang);
  if (location) {
    lines.push(location);
  }
  const detail = pick(lang, finding.detail_en, finding.detail_de);
  if (detail) {
    lines.push("");
    lines.push(detail);
  }

  const ev = finding.evidence;
  if (ev.old_excerpt || ev.new_excerpt) {
    lines.push("");
    if (ev.old_excerpt) {
      lines.push(`${t("evidence_old_label", lang)}:`);
      lines.push("```abap");
      lines.push(ev.old_excerpt);
      lines.push("```");
    }
    if (ev.new_excerpt) {
      lines.push(`${t("evidence_new_label", lang)}:`);
      lines.push("```abap");
      lines.push(ev.new_excerpt);
      lines.push("```");
    }
  }

  const anchorLines = renderAnchors(finding, lang);
  if (anchorLines.length > 0) {
    lines.push("");
    for (const line of anchorLines) lines.push(line); // lines.extend(anchor_lines)
  }
  return lines.join("\n");
}

function renderFindings(audit: WaveAudit, lang: Language): string {
  const lines = [h2("findings", lang), ""];
  let renderedAny = false;
  for (const obj of audit.objects) {
    if (obj.findings.length === 0) continue;
    renderedAny = true;
    lines.push(`### ${objtypeLabel(obj.obj_type, lang)} ${obj.obj_name}`);
    lines.push("");
    for (const finding of obj.findings) {
      lines.push(renderFinding(finding, lang));
      lines.push("");
    }
  }
  if (!renderedAny) {
    lines.push(t("findings_none", lang));
  }
  return pyRstrip(lines.join("\n"));
}

function renderFormatDrift(audit: WaveAudit, lang: Language): string {
  const lines = [h2("format_drift", lang), ""];
  let renderedAny = false;
  for (const obj of audit.objects) {
    if (obj.format_drift.length === 0) continue;
    renderedAny = true;
    lines.push(`### ${objtypeLabel(obj.obj_type, lang)} ${obj.obj_name}`);
    for (const note of obj.format_drift) {
      const noteText = pick(lang, note.note_en, note.note_de);
      let line = `- \`${note.file}\`: ${noteText}`;
      if (note.downgrade) {
        line += ` (${t("format_drift_downgrade_marker", lang)})`;
      }
      lines.push(line);
    }
    lines.push("");
  }
  if (!renderedAny) {
    lines.push(t("format_drift_none", lang));
  }
  return pyRstrip(lines.join("\n"));
}

function renderNotAudited(audit: WaveAudit, lang: Language): string {
  const lines = [h2("not_audited", lang), ""];
  let renderedAny = false;
  for (const obj of audit.objects) {
    const reason = pick(lang, obj.not_audited_reason_en, obj.not_audited_reason_de);
    if (!reason) continue;
    renderedAny = true;
    lines.push(`- **${objtypeLabel(obj.obj_type, lang)} ${obj.obj_name}**: ${reason}`);
  }
  if (!renderedAny) {
    lines.push(t("not_audited_none", lang));
  }
  return lines.join("\n");
}

function renderDroppedRow(d: DroppedFinding): string {
  return `| ${d.rule_id} | ${d.tag} | ${d.obj_name} |`;
}

function renderPolicyResult(audit: WaveAudit, lang: Language): string {
  const pr = audit.policy_result;
  const lines = [h2("policy_result", lang), "", `- ${t("policy_profile_label", lang)}: ${pr.profile_name}`, ""];
  if (pr.dropped.length === 0) {
    lines.push(t("policy_dropped_none", lang));
    return lines.join("\n");
  }
  lines.push(
    `| ${t("policy_table_rule_id", lang)} | ${t("policy_table_tag", lang)} | ` +
      `${t("policy_table_object", lang)} |`,
  );
  lines.push("|---|---|---|");
  for (const d of pr.dropped) {
    lines.push(renderDroppedRow(d));
  }
  lines.push("");
  lines.push(`_${t("policy_dropped_note", lang)}_`);
  return lines.join("\n");
}

function renderVorAbnahme(lang: Language): string {
  const lines = [
    h2("vor_abnahme", lang),
    "",
    `- ${t("vor_abnahme_sap_roadmap", lang)}`,
    `- ${t("vor_abnahme_onapsis", lang)}`,
  ];
  return lines.join("\n");
}

function renderMethodology(lang: Language): string {
  const lines = [h2("methodology", lang), "", t("disclaimer_heuristic", lang), "", t("disclaimer_art4", lang)];
  return lines.join("\n");
}

function renderFooter(audit: WaveAudit, lang: Language): string {
  const f = audit.footer;
  const lines = [
    h2("footer_title", lang),
    "",
    `| ${t("table_field_header", lang)} | ${t("table_value_header", lang)} |`,
    "|---|---|",
    `| ${t("footer_app_version", lang)} | ${f.app_version} |`,
    `| ${t("footer_catalog_version", lang)} | ${f.rule_catalog_version || DASH} |`,
    `| ${t("footer_sha_old", lang)} | ${f.input_sha256_old || DASH} |`,
    `| ${t("footer_sha_new", lang)} | ${f.input_sha256_new || DASH} |`,
    `| ${t("footer_timestamp", lang)} | ${f.timestamp_utc || DASH} |`,
    "",
  ];
  const warnings = pickList(lang, f.serializer_warnings_en, f.serializer_warnings_de);
  lines.push(`${t("footer_serializer_warnings", lang)}:`);
  if (warnings.length === 0) {
    lines.push(`- ${t("footer_none", lang)}`);
  } else {
    for (const w of warnings) {
      lines.push(`- ${w}`);
    }
  }
  return lines.join("\n");
}

export function renderMarkdown(audit: WaveAudit, lang: Language): string {
  const sections = [
    `# ${t("title", lang)}`,
    `_${t("report_intro", lang)}_`,
    renderExecSummary(audit, lang),
    renderWaveStats(audit, lang),
    renderVerdictOverview(audit, lang),
    renderFindings(audit, lang),
    renderFormatDrift(audit, lang),
    renderNotAudited(audit, lang),
    renderPolicyResult(audit, lang),
    renderVorAbnahme(lang),
    renderMethodology(lang),
    renderFooter(audit, lang),
  ];
  return sections.join("\n\n") + "\n";
}
