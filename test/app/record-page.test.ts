import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { SaxesParser } from "saxes";
import { describe, expect, test } from "vitest";
import { buildRecordMarkdown, buildRecordModel } from "../../src/app/domain/record";
import type { RecordOptions } from "../../src/app/domain/record";
import { buildRecordPage, cdata, MAX_PAGE_REQUEST_BYTES, MAX_TITLE_UNITS, PAGE_STYLE, pageRequestBytes, recordTitle, xmlEscape } from "../../src/app/domain/recordPage";
import type { PageStyle, RecordPage } from "../../src/app/domain/recordPage";
import { fitHeaderForStorage } from "../../src/app/domain/storageFit";
import type { Decision, ObjectResult, Run } from "../../src/app/domain/types";
import { decide } from "../../src/app/usecases/decide";
import { getPanelState } from "../../src/app/usecases/panel";
import { defaultWaveConfig, DOC_REFERENCES, REPORT_TEXTS, runAudit } from "../../src/engine";
import type { Language, ObjectAudit, WaveAudit } from "../../src/engine";
import { buildZip, progFiles } from "../engine/helpers/fixtureBuilder";
import { demoRun, recordScenarios, storedRun, unknownObject } from "../helpers/recordScenarios";

// Plan 3, Task 2: the acceptance record as a Confluence page in storage format, with the preflight
// rulings F1 (one record model under the Markdown and the page; the page computes its own gate), F2
// (the page holds what the reference report holds), F3 (XML safety, proved by a parser) and F4 (the
// page is budgeted as the request that writes it, with two fallbacks and no page as the last).

const ALLOWED: RecordOptions = { rules: { demoRunsAllowed: true, independentApproval: true } };
const CONTROL = "\u0001";
const ELLIPSIS = "\u2026";

// The brief's fixture (F8: demoStep and objectsTotal set, the header stored), and an excerpt holding
// `<`, `&` and a control character (F3) besides the CDATA end marker.
const OLD = buildZip(progFiles("ZDEMO", `REPORT zdemo.\nAUTHORITY-CHECK OBJECT 'Z<&${CONTROL}' ID 'ACTVT' FIELD '03'.\nIF a < b AND c > d.\n  WRITE ']]>'.\nENDIF.\n`));
const NEW = buildZip(progFiles("ZDEMO", "REPORT zdemo.\nIF a < b.\n  WRITE ']]>'. \"#EC CI_SUBRC\nENDIF.\n"));
const audit = runAudit(OLD, NEW, defaultWaveConfig());

function headerOf(a: WaveAudit): Run["auditHeader"] {
  return { wave_name: a.wave_name, producer_declared: a.producer_declared, wave_verdict: a.wave_verdict, stats: a.stats, policy_result: a.policy_result, footer: a.footer };
}

function resultsOf(runId: string, audits: readonly ObjectAudit[]): ObjectResult[] {
  return audits.map((o, i) => ({
    runId, seq: i, objType: o.obj_type, objName: o.obj_name, change: o.change, verdict: o.verdict,
    fails: o.findings.filter((f) => f.severity === "fail").length, reviews: o.findings.filter((f) => f.severity === "review").length,
    infos: o.findings.filter((f) => f.severity === "info").length, notAudited: false, fileHashOld: "", fileHashNew: "", findingsHash: "", audit: o, truncated: false,
  }));
}

const run: Run = {
  id: "0123456789abcdef0123456789abcdef", issueId: "1", issueKey: "SAP-7", projectId: "10000", status: "done", isDemo: false, demoStep: null,
  startedBy: "acc-alice", startedAt: "2026-12-01T10:00:00.000Z", claimedAt: null, finishedAt: "2026-12-01T10:00:05.000Z",
  config: { ...defaultWaveConfig(), wave_name: "Wave <3> & co" }, oldAttachmentId: "1", newAttachmentId: "2", oldName: "old.zip", newName: "new.zip",
  sha256Old: audit.footer.input_sha256_old, sha256New: audit.footer.input_sha256_new, identicalInputs: false, catalogVersion: "2026-08-17.1",
  engineVersion: "0.1.0", waveVerdict: audit.wave_verdict, auditHeader: headerOf(audit), objectsTotal: audit.objects.length, readerWarnings: null,
  errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "",
};
const objects = resultsOf(run.id, audit.objects);
const decision: Decision = {
  id: "d1", runId: run.id, objType: "PROG", objName: "ZDEMO", decision: "rejected", accountId: "acc-bob",
  decidedAt: "2026-12-01T11:00:00.000Z", comment: "see <ticket> & \"note\"", selfApproval: false, carriedFrom: null,
};

// ---- helpers ---------------------------------------------------------------------------------------

/** The page, which must exist. */
function pageOf(
  r: Run, o: readonly ObjectResult[], d: readonly Decision[], lang: Language, options: RecordOptions = ALLOWED, style: PageStyle = PAGE_STYLE,
): Extract<RecordPage, { ok: true }> {
  const page = buildRecordPage(r, o, d, lang, options, style);
  if (!page.ok) throw new Error(`no page: ${page.reason}`);
  return page;
}

const AC = "http://atlassian.com/content";
const RI = "http://atlassian.com/resource/identifier";

/** The elements a record page may hold, and the attributes each may carry. */
const ALLOWED_ELEMENTS: Readonly<Record<string, readonly string[]>> = {
  root: ["xmlns:ac", "xmlns:ri"], h2: [], h3: [], h4: [], p: [], ul: [], li: [], table: [], tbody: [], tr: [], th: [], td: [], strong: [], em: [], code: [],
  a: ["href"], "ac:structured-macro": ["ac:name"], "ac:parameter": ["ac:name"], "ac:plain-text-body": [], "ac:link": [], "ri:user": ["ri:account-id"],
};

interface Parsed {
  /** Every element's name, in document order. */
  elements: string[];
  /** The text of each ac:plain-text-body, in order. */
  codeBodies: string[];
  /** The text of the whole page (character data and CDATA, entities resolved), one space between blocks. */
  text: string;
  /** The macros: name and parameters. */
  macros: { name: string; params: Record<string, string> }[];
  links: { href: string; text: string }[];
  mentions: string[];
}

const BLOCKS = new Set(["h2", "h3", "h4", "p", "li", "th", "td"]);

/**
 * `body` parsed as XML by saxes inside a root that declares Confluence's two prefixes, so that an
 * undeclared prefix is an error too. Throws on anything that is not well-formed, on an element or an
 * attribute outside ALLOWED_ELEMENTS, and on anything inside a code body but one or more CDATA sections.
 */
function parse(body: string): Parsed {
  const parser = new SaxesParser({ xmlns: true });
  const out: Parsed = { elements: [], codeBodies: [], text: "", macros: [], links: [], mentions: [] };
  const stack: string[] = [];
  let code: string | null = null;
  let param: { name: string; value: string } | null = null;
  let link: { href: string; text: string } | null = null;
  parser.on("error", (e) => {
    throw e;
  });
  parser.on("opentag", (tag) => {
    const allowed = ALLOWED_ELEMENTS[tag.name];
    if (!Object.hasOwn(ALLOWED_ELEMENTS, tag.name) || allowed === undefined) throw new Error(`element ${tag.name}`);
    for (const a of Object.keys(tag.attributes)) if (!allowed.includes(a)) throw new Error(`attribute ${a} on ${tag.name}`);
    if (code !== null) throw new Error(`element ${tag.name} inside a code body`);
    const attr = (n: string): string => {
      const v = tag.attributes[n];
      return typeof v === "string" ? v : (v?.value ?? "");
    };
    out.elements.push(tag.name);
    stack.push(tag.name);
    if (tag.name === "ac:plain-text-body") code = "";
    if (tag.name === "ac:structured-macro") out.macros.push({ name: attr("ac:name"), params: {} });
    if (tag.name === "ac:parameter") param = { name: attr("ac:name"), value: "" };
    if (tag.name === "a") link = { href: attr("href"), text: "" };
    if (tag.name === "ri:user") out.mentions.push(attr("ri:account-id"));
  });
  parser.on("closetag", (tag) => {
    stack.pop();
    if (tag.name === "ac:plain-text-body" && code !== null) {
      out.codeBodies.push(code);
      code = null;
    }
    if (tag.name === "ac:parameter" && param !== null) {
      out.macros.at(-1)!.params[param.name] = param.value;
      // a macro's title is what the reader sees of it (a status lozenge's word, a code block's caption)
      if (param.name === "title") out.text += ` ${param.value} `;
      param = null;
    }
    if (tag.name === "a" && link !== null) {
      out.links.push(link);
      link = null;
    }
    if (BLOCKS.has(tag.name)) out.text += " ";
  });
  parser.on("text", (t) => {
    if (code !== null) throw new Error("text outside CDATA inside a code body");
    if (param !== null) {
      param.value += t;
      return;
    }
    if (link !== null) link.text += t;
    out.text += t;
  });
  parser.on("cdata", (t) => {
    if (code === null) throw new Error("CDATA outside a code body");
    code += t;
    out.text += t;
  });
  parser.write(`<root xmlns:ac="${AC}" xmlns:ri="${RI}">${body}</root>`).close();
  out.text = out.text.replace(/ +/g, " ");
  return out;
}

/** The bidirectional controls (the record's withoutBidiControls). */
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;

/** What XML can carry of `s` as page text: what the record page promises to write (F3), and what a parser reads back. */
function xmlReadable(s: string): string {
  return xmlChars(s.replace(BIDI, ""));
}

/** What a code body reads back as: XML's replacements, and each bidirectional control as its visible marker (ruling P3-3, amending F3). */
function codeReadable(s: string): string {
  return xmlChars(s.replace(BIDI, (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase()}>`));
}

function xmlChars(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd")
    .replace(/\r\n?/g, "\n");
}

/** The engine's report text `key` in `lang`, from its catalog. */
function engineText(key: string, lang: Language): string {
  const e = REPORT_TEXTS.get(key);
  if (!e) throw new Error(`no report text ${key}`);
  return lang === "de" ? e.text_de : e.text_en;
}
/** The engine's prose that the page shows when the run has a report (ruling P3-1). */
const ENGINE_PROSE = ["vor_abnahme", "vor_abnahme_sap_roadmap", "vor_abnahme_onapsis", "disclaimer_heuristic", "disclaimer_art4"] as const;

function excerpts(o: readonly ObjectResult[]): string[] {
  return o.flatMap((x) => x.audit.findings.flatMap((f) => [f.evidence.old_excerpt, f.evidence.new_excerpt].filter((e) => e !== "")));
}

// ---- F1: one record model ----------------------------------------------------------------------------

describe("one record model under the Markdown record and the page (F1)", () => {
  test("the Markdown record of every scenario is byte-identical to the one before the model was factored out (digest pinned)", async () => {
    const scenarios = await recordScenarios();
    expect(scenarios).toHaveLength(23);
    const h = createHash("sha256");
    for (const s of scenarios) h.update(`${s.name}\n${buildRecordMarkdown(s.run, s.objects, s.decisions, s.lang, s.options)}\n`);
    // First computed from domain/record.ts at bba8806, before plan 3 Task 2 changed it
    // (574441da...). Pinned again for catalog 2026-11-29.1 (reference 039ed42): the scenarios' audits
    // changed (catalog version in the footer, DR-OBJ-002 on the demo's new class), the record code
    // did not. Pinned again for reference d4a0ea1: the engine report's two "Verify before acceptance"
    // lines (vor_abnahme_sap_roadmap, vor_abnahme_onapsis) are worded without third parties; with the
    // previous pin and the old texts the digest was unchanged by the re-recorded corpus. Pinned again for
    // the fix round of 2026-12: the wave acknowledgement's row reads "Run acknowledged (nothing audited, or
    // archive reader warnings)" (and the German one) since the acknowledgement also covers reader warnings;
    // with that one text restored the digest was the previous one, so nothing else in the 23 records changed.
    // Pinned again for catalog 2026-12-09.1 (reference round of 2026-12-09): the engine's closing sentence
    // (disclaimer_art4) is neutral and names no regulation, the German producer label and four documentation
    // labels changed, the catalog version moved, and the removal sentence of DR-AUTH-001 / DR-LCK-001 says
    // "in the production code of the new export". With the data of the previous catalog (report texts, doc
    // references, catalog version) and that one sentence restored, the digest was the previous pin, so
    // nothing else in the 23 records changed. Pinned again for the engine version 0.2.0 (the reference's
    // package version of that round): the footer's "App version" row and the "engine 0.2.0" line of the run
    // data; with 0.1.0 restored the digest was 09bb7efd..., so nothing else changed.
    // Pinned again for the reworded German closing sentence (disclaimer_art4: "einer mit KI-Unterst\u00fctzung
    // vorgenommenen Code-\u00c4nderung", ruling R-12 of the reference): the seven German records changed on that
    // one line; with the previous sentence restored the digest was e4b5a7e7..., so nothing else changed.
    // Pinned again for the corpus recorded from reference 3e41469: the reference's demo archive has a fixed member
    // timestamp now, so the bundled demo (src/app/demo/demoWave.ts, rebuilt from the corpus) has other bytes and
    // other input hashes in the records that use it; with the previous bundled demo the digest was c60a86e8...,
    // so nothing else changed.
    expect(h.digest("hex")).toBe("a3c4f5e46982ba59076cc3f3d00b011ff954c054cc297bbf3fd56a82dcfaee2b");
  });

  test("the page and the Markdown say the same: every notice, the gate line, the decisions' notes, the honesty boundary and the trademark line", async () => {
    for (const s of await recordScenarios()) {
      const model = buildRecordModel(s.run, s.objects, s.decisions, s.lang, s.options);
      const markdown = buildRecordMarkdown(s.run, s.objects, s.decisions, s.lang, s.options);
      const text = parse(pageOf(s.run, s.objects, s.decisions, s.lang, s.options).body).text;
      for (const n of model.notices) {
        expect(markdown, s.name).toContain(`**${n.lead}** ${n.text}`);
        expect(text, s.name).toContain(`${n.lead} ${n.text}`);
      }
      const g = model.gateLine;
      expect(markdown, s.name).toContain(`**${g.status}.** ${g.reason} ${g.counts}`);
      expect(text, s.name).toContain(`${g.status} ${g.reason} ${g.counts}`);
      for (const note of model.decisions.flatMap((d) => d.notes)) expect(text, s.name).toContain(note);
      expect(text, s.name).toContain(model.texts.intro);
      expect(text, s.name).toContain(model.texts.trademark);
      expect(markdown, s.name).toContain(model.texts.trademark);
      // the engine's prose is on the page exactly when the Markdown record has it (a run with a report); the scope line never
      for (const key of ENGINE_PROSE) expect(text.includes(engineText(key, s.lang)), `${s.name}: ${key}`).toBe(markdown.includes(engineText(key, s.lang)));
      for (const lang of ["en", "de"] as const) {
        expect(text, s.name).not.toContain(engineText("report_intro", lang));
        expect(markdown, s.name).not.toContain(engineText("report_intro", lang));
      }
    }
  });

  test("the page computes its gate as the Markdown does: a demo run in a project with demo runs off never clears (P23)", async () => {
    const { deps, runId } = await demoRun(2);
    for (const o of (await getPanelState(deps, { accountId: "bob", canEdit: true, canTransition: true }, { id: "10001", key: "SAP-1", projectId: "10000" })).objects) {
      if (o.verdict !== "review") continue;
      await decide(deps, { accountId: "bob", canEdit: true, canTransition: true }, { id: "10001", key: "SAP-1", projectId: "10000" },
        { runId, objType: o.objType, objName: o.objName, decision: "approved", comment: "" });
    }
    const s = await storedRun(deps, runId);
    const on = parse(pageOf(s.run, s.objects, s.decisions, "en").body);
    expect(on.macros[0]).toEqual({ name: "status", params: { colour: "Green", title: "CLEARED" } });
    const off = parse(pageOf(s.run, s.objects, s.decisions, "en", { rules: { demoRunsAllowed: false, independentApproval: true } }).body);
    expect(off.macros[0]).toEqual({ name: "status", params: { colour: "Red", title: "BLOCKED" } });
    expect(off.text).toContain("The run is a demo run, and demo runs are switched off for this project.");
    expect(buildRecordMarkdown(s.run, s.objects, s.decisions, "en", { rules: { demoRunsAllowed: false, independentApproval: true } })).toContain("**BLOCKED.** The run is a demo run");
  });
});

// ---- F3: XML safety ------------------------------------------------------------------------------------

describe("XML safety (F3)", () => {
  test("xmlEscape: the four markup characters, forbidden code points as U+FFFD, bidi controls left out", () => {
    expect(xmlEscape(`a < b & "c" > d`)).toBe("a &lt; b &amp; &quot;c&quot; &gt; d");
    expect(xmlEscape("tab\tlf\ncr\r")).toBe("tab\tlf\ncr\r");
    expect(xmlEscape(`x${CONTROL}y\u0000z\u001f\u000b\u000c`)).toBe("x\ufffdy\ufffdz\ufffd\ufffd\ufffd");
    expect(xmlEscape("a\ufffeb\uffffc")).toBe("a\ufffdb\ufffdc");
    expect(xmlEscape("lone \ud800 high, lone \udc00 low, a pair \ud83d\ude00 kept")).toBe("lone \ufffd high, lone \ufffd low, a pair \ud83d\ude00 kept");
    expect(xmlEscape("src/\u202etxt.exe \u2066x\u2069")).toBe("src/txt.exe x");
    expect(xmlEscape("a\u0085b\u007fc\u00e4")).toBe("a\u0085b\u007fc\u00e4");
  });

  test("cdata: every CDATA end marker is split, and the same code points are replaced", () => {
    expect(cdata("x]]>y")).toBe("<![CDATA[x]]]]><![CDATA[>y]]>");
    expect(cdata("")).toBe("<![CDATA[]]>");
    expect(cdata("]]>]]>")).toBe("<![CDATA[]]]]><![CDATA[>]]]]><![CDATA[>]]>");
    // a bidirectional control in code is shown, not hidden: a visible marker (ruling P3-3, amending F3)
    expect(cdata(`a${CONTROL}<&\u202e`)).toBe("<![CDATA[a\ufffd<&<U+202E>]]>");
    for (const s of ["x]]>y", "]]>]]>", "ends with ]]", "]]", "]", "a]]]>b", `IF a < b. "]]>${CONTROL}`, "\ud800]]>\udfff", "x\u2067y]]>\u2069"]) {
      const p = parse(`<ac:structured-macro ac:name="code"><ac:plain-text-body>${cdata(s)}</ac:plain-text-body></ac:structured-macro>`);
      expect(p.codeBodies, s).toEqual([codeReadable(s)]);
    }
  });

  test("the fixture's excerpts hold <, &, a control character and the CDATA end marker", () => {
    const all = excerpts(objects).join("\n");
    for (const c of ["<", "&", CONTROL, "]]>"]) expect(all).toContain(c);
  });

  test("every code block reads back as its excerpt: nothing leaves its CDATA (round trip)", () => {
    const page = pageOf(run, objects, [], "en");
    const p = parse(page.body);
    expect(p.codeBodies).toEqual(excerpts(objects).map(codeReadable));
    expect(p.codeBodies.length).toBe(3);
    // the excerpt with the control character reads back with U+FFFD in its place, and nothing else changed
    expect(p.codeBodies[0]).toBe("AUTHORITY-CHECK OBJECT 'Z<&\ufffd' ID 'ACTVT' FIELD '03'.");
    // each code block is labelled by the paragraph before it, and has the language abap (ruling P3-5: the site accepted it and highlights it)
    expect(p.macros.filter((m) => m.name === "code").map((m) => m.params)).toEqual([{ language: "abap" }, { language: "abap" }, { language: "abap" }]);
    expect([...page.body.matchAll(/<p><strong>(\w+):<\/strong><\/p><ac:structured-macro ac:name="code">/g)].map((x) => x[1])).toEqual(["Before", "Before", "After"]);
  });

  test("hostile names, comments and account ids stay text in every scenario; only known elements and attributes appear", async () => {
    for (const s of await recordScenarios()) {
      const p = parse(pageOf(s.run, s.objects, s.decisions, s.lang, s.options).body);
      expect(p.elements[0], s.name).toBe("root");
      for (const m of p.macros) expect(["status", "code"], s.name).toContain(m.name);
      for (const m of p.macros.filter((x) => x.name === "status")) expect(["Grey", "Red", "Yellow", "Green", "Blue"], s.name).toContain(m.params.colour);
      if (s.name.startsWith("hostile")) {
        const evil = s.objects.find((o) => o.objName.startsWith("ZCL_```EVIL"))!.objName;
        expect(evil).toContain("\u202e");
        expect(p.text).toContain(xmlReadable(evil));
        expect(p.text).toContain(xmlReadable(s.decisions[0]!.comment));
        // the decisions come before the record data, which names who started the run; an empty account id is no mention
        expect(p.mentions).toEqual(["bob|`x`", "alice"]);
        expect(p.macros).toContainEqual({ name: "status", params: { colour: "Grey", title: "maybe" } });
        expect(p.text).not.toContain("\u202e");
        expect(p.text).not.toContain("not this run");
      }
    }
  });
});

// ---- the page's content (the brief, F2) ------------------------------------------------------------------

describe("the page's content", () => {
  test("the title, the sections in order, the mention, the escaped values, the hashes and the honesty boundary", () => {
    const page = pageOf(run, objects, [decision], "en");
    expect(page.title).toBe("Drift Gate record \u2014 SAP-7 \u2014 Wave <3> & co \u2014 01234567");
    expect(recordTitle(run)).toBe(page.title);
    expect(page.level).toBe("full");
    const headings = [...page.body.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => m[1]);
    expect(headings).toEqual(["Summary", "Decisions", "Objects", "Findings", "Format drift notes", "Not audited", "Policy result", engineText("vor_abnahme", "en"), "Method and limits", "Record data"]);
    expect(page.body).toContain('<ac:link><ri:user ri:account-id="acc-bob"/></ac:link>');
    expect(page.body).toContain('<ac:link><ri:user ri:account-id="acc-alice"/></ac:link>');
    expect(page.body).toContain("see &lt;ticket&gt; &amp; &quot;note&quot;");
    expect(page.body).toContain("Wave &lt;3&gt; &amp; co");
    expect(page.body).toContain(run.sha256Old);
    expect(page.body).toContain(run.sha256New);
    const p = parse(page.body);
    expect(p.text).toContain("It is not a proof of correctness.");
    expect(p.text).toContain("declared, not verified");
    expect(p.text).toContain(audit.footer.timestamp_utc);
    expect(p.text).toContain("REJECTED");
    // the objects table: the verdict as a status macro
    expect(p.macros).toContainEqual({ name: "status", params: { colour: "Red", title: "FAIL" } });
    // documentation anchors as links, from the engine's catalog
    const ref = DOC_REFERENCES.get("abap_authority_check")!;
    expect(p.links).toContainEqual({ href: ref.url, text: ref.label_en });
  });

  test("findings of every object that has findings, INFO of a PASS object included; format-drift notes, not-audited objects, the policy result with the cut's count line, serializer warnings and the audit time", async () => {
    const { deps, runId } = await demoRun(2);
    const s = await storedRun(deps, runId);
    const notif = s.objects.find((o) => o.objName === "ZCL_PM_NOTIF")!;
    expect(notif.verdict).toBe("pass");
    expect(notif.audit.findings.map((f) => f.severity)).toEqual(["info"]);
    const drift = { file: "zcl_pm_auth.clas.xml", note_en: "Serializer <v2> & more", note_de: "Serializer <v2> & mehr", downgrade: true };
    const withDrift = s.objects.map((o) =>
      o.objName === "ZCL_PM_AUTH" ? { ...o, audit: { ...o.audit, format_drift: [drift] } }
        : o.objName === "ZCL_PM_UTIL" ? { ...o, audit: { ...o.audit, findings: o.audit.findings.map((f) => ({ ...f, anchors: [...f.anchors, "no_such_key"] })) } }
          : o);
    const extra = unknownObject(s.run.id, withDrift.length, "src/notes & <x>.txt");
    const all = [...withDrift, { ...extra, audit: { ...extra.audit, not_audited_reason_en: "Not an audited type & <x>." } }];
    const dropped = Array.from({ length: 1200 }, (_, i) => ({ rule_id: "DR-SUP-001", tag: `sup:${i}`, obj_name: `ZCL_${"X".repeat(900)}_${i}` }));
    const big = { ...s.run.auditHeader!, policy_result: { profile_name: "strict <p>", dropped } };
    const cut = fitHeaderForStorage({ ...big, footer: { ...big.footer, serializer_warnings_en: ["Warning <1> & \"q\""], serializer_warnings_de: ["Warnung <1>"] } });
    expect(cut.header.policy_result.dropped.at(-1)!.rule_id).toBe(ELLIPSIS);
    const r = { ...s.run, auditHeader: cut.header, objectsTotal: all.length };
    const page = pageOf(r, all, s.decisions, "en");
    const p = parse(page.body);
    const findings = page.body.slice(page.body.indexOf("<h2>Findings</h2>"), page.body.indexOf("<h2>Format drift notes</h2>"));
    expect(findings).toContain("<h3>CLAS ZCL_PM_NOTIF</h3>");
    expect(findings).toContain("DR-HYG-001");
    expect(findings).toContain("INFO");
    expect(findings).not.toContain("<h3>CLAS ZCL_PM_AUTH</h3>");
    expect(p.text).toContain("unknown reference (no_such_key)");
    expect(page.body).toContain("Serializer &lt;v2&gt; &amp; more");
    expect(p.text).toContain("FAIL downgraded to REVIEW");
    expect(page.body).toContain("Not an audited type &amp; &lt;x&gt;.");
    expect(page.body).toContain("src/notes &amp; &lt;x&gt;.txt");
    expect(page.body).toContain("strict &lt;p&gt;");
    // the cut's count line is an entry of the policy table, its rule id an ellipsis, never a rule's heading
    const left = cut.header.policy_result.dropped.at(-1)!;
    expect(page.body).toContain(`<tr><td>${ELLIPSIS}</td><td>${ELLIPSIS}</td><td>${xmlEscape(left.obj_name)}</td></tr>`);
    expect(page.body).not.toContain(`<h4>${ELLIPSIS}`);
    expect(page.body).toContain("Warning &lt;1&gt; &amp; &quot;q&quot;");
    expect(p.text).toContain(`Audit time (UTC): ${cut.header.footer.timestamp_utc}`);
    // no scope line of the engine's report, in either language (the user's decision of 2026-11-23)
    const de = parse(pageOf(r, all, s.decisions, "de").body);
    expect(de.text).toContain("Warnung <1>");
    for (const t of [p.text, de.text]) {
      expect(t).not.toContain("toolkit app #2");
      expect(t).not.toContain("App #8");
      expect(t).not.toContain("Scope: this is not a code review");
      expect(t).not.toContain("Abgrenzung: Dies ist kein Code-Review");
    }
  });

  test("German headings, the demo marker and the self-approval note", () => {
    const page = pageOf({ ...run, isDemo: true, demoStep: 1 }, objects, [{ ...decision, decision: "approved", selfApproval: true }], "de");
    const headings = [...page.body.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => m[1]);
    expect(headings).toEqual(["Zusammenfassung", "Entscheidungen", "Objekte", "Befunde", "Format-Drift-Hinweise", "Nicht gepr\u00fcft", "Policy-Ergebnis", engineText("vor_abnahme", "de"), "Methode und Grenzen", "Protokolldaten"]);
    const p = parse(page.body);
    expect(p.text).toContain("Demodaten:");
    expect(p.text).toContain("Selbstfreigabe");
    expect(p.text).toContain("(Demo-Schritt 1)");
    // an approval does not clear a FAIL object: the gate is blocked, the decision's own word is green
    expect(p.macros[0]).toEqual({ name: "status", params: { colour: "Red", title: "GESPERRT" } });
    expect(p.macros).toContainEqual({ name: "status", params: { colour: "Green", title: "FREIGEGEBEN" } });
  });

  test("the engine's 'Verify before acceptance' and methodology, in the page's language, from the engine's texts by key; never the scope line (P3-1)", () => {
    for (const lang of ["en", "de"] as const) {
      const other = lang === "en" ? "de" : "en";
      const x = buildRecordModel(run, objects, [decision], lang, ALLOWED).texts;
      const body = pageOf(run, objects, [decision], lang).body;
      const at = (heading: string): number => body.indexOf(`<h2>${xmlEscape(heading)}</h2>`);
      const verify = engineText("vor_abnahme", lang);
      // "Verify before acceptance" is its own section, after the policy result and before the method, as in the engine's report
      expect(at(x.page.policy)).toBeGreaterThan(0);
      expect(at(verify)).toBeGreaterThan(at(x.page.policy));
      expect(at(x.page.method)).toBeGreaterThan(at(verify));
      const verifyText = parse(body.slice(at(verify), at(x.page.method))).text;
      for (const key of ["vor_abnahme_sap_roadmap", "vor_abnahme_onapsis"]) {
        expect(verifyText, lang).toContain(engineText(key, lang));
        expect(verifyText, lang).not.toContain(engineText(key, other));
      }
      // the method: the app's honesty boundary, the heuristic disclaimer, the engine's closing sentence (disclaimer_art4), the trademark line, in this order
      const method = parse(body.slice(at(x.page.method), at(x.dataHeading))).text;
      const order = [x.intro, engineText("disclaimer_heuristic", lang), engineText("disclaimer_art4", lang), x.trademark].map((t) => method.indexOf(t));
      expect(order.every((i) => i >= 0), lang).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      for (const key of ["disclaimer_heuristic", "disclaimer_art4"]) expect(method, lang).not.toContain(engineText(key, other));
      // never the engine's scope line, in either language
      const all = parse(body).text;
      for (const l of ["en", "de"] as const) expect(all, lang).not.toContain(engineText("report_intro", l));
    }
    // a run without an engine report shows none of the engine's prose, as the Markdown record
    const failed = parse(pageOf({ ...run, status: "failed", auditHeader: null }, [], [], "de").body).text;
    for (const key of ENGINE_PROSE) expect(failed).not.toContain(engineText(key, "de"));
  });

  test("the wording rules (handoff section 7) in both languages", async () => {
    const { deps, runId } = await demoRun(1);
    const s = await storedRun(deps, runId);
    const en = parse(pageOf(s.run, s.objects, s.decisions, "en").body).text;
    const de = parse(pageOf(s.run, s.objects, s.decisions, "de").body).text;
    expect(en).toContain("deterministic heuristic audit with REVIEW escalation");
    expect(en).toContain("It does not prove that the archives are the true before and after states");
    expect(de).toContain("Heuristik-Audit mit REVIEW-Eskalation");
    expect(de).toContain("Es ist kein Korrektheitsbeweis.");
    const app = (t: string): string => t.slice(0, t.indexOf("CLAS ZCL_PM_AUTH")); // the app's text, before any archive text
    // the method section is the heading's last mention: the wave verdict's qualifier names it too (ruling P3-3)
    for (const t of [app(en), app(de), en.slice(en.lastIndexOf("Method and limits")), de.slice(de.lastIndexOf("Methode und Grenzen"))]) {
      expect(t).not.toMatch(/guarantee|garantie|verified correct|nachweislich korrekt|ai-powered|ki-gest\u00fctzt/i);
      expect(t.replace(/not a proof of correctness|kein Korrektheitsbeweis|does not prove|beweist nicht/g, "")).not.toMatch(/proof|beweis/i);
    }
  });

  test("a run that did not finish: its status and error text, no audit sections, still well-formed", async () => {
    const failed = (await recordScenarios()).find((x) => x.name === "failed with error (en)")!;
    const page = pageOf(failed.run, failed.objects, failed.decisions, "en");
    const p = parse(page.body);
    expect(p.text).toContain("The run did not finish (status failed). It is not accepted. Too large. Object: CLAS <Z|X>\nnext");
    expect(p.text).toContain("No engine report is stored for this run.");
    const headings = [...page.body.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => m[1]);
    expect(headings).toEqual(["Summary", "Decisions", "Method and limits", "Record data"]);
    expect(p.macros[0]).toEqual({ name: "status", params: { colour: "Red", title: "BLOCKED" } });
  });

  test("the title: one line, no bidi control, no code point XML or Confluence cannot hold", () => {
    expect(recordTitle({ ...run, config: { ...run.config, wave_name: "W\u202eave\tx\ny" + CONTROL } })).toBe("Drift Gate record \u2014 SAP-7 \u2014 Wave x y\ufffd \u2014 01234567");
  });

  // cut B exit check (the Task 3 review's minor): the wave name's bound counts code points (inputs.ts), so
  // 120 characters outside the BMP are 240 UTF-16 code units, and the title could pass Confluence's 255
  const loneSurrogate = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  test("the title is bounded in UTF-16 code units, the wave name cut first, never inside a surrogate pair", () => {
    expect(MAX_TITLE_UNITS).toBe(255);
    const title = (wave_name: string, issueKey = "SAP-7") => recordTitle({ ...run, issueKey, config: { ...run.config, wave_name } });
    const astral = "\u{1F600}".repeat(120);
    const t = title(astral);
    expect(t.length).toBeLessThanOrEqual(MAX_TITLE_UNITS);
    // 34 fixed units and the key's 5 leave 216 for the wave name: 107 pairs and the ellipsis (215 would split a pair)
    expect(t).toBe(`Drift Gate record \u2014 SAP-7 \u2014 ${"\u{1F600}".repeat(107)}\u2026 \u2014 01234567`);
    expect(t).not.toMatch(loneSurrogate);
    // a title within the bound is unchanged: 120 ASCII characters
    const ascii = "W".repeat(120);
    expect(title(ascii)).toBe(`Drift Gate record \u2014 SAP-7 \u2014 ${ascii} \u2014 01234567`);
    // exactly at the bound: kept; one unit more: cut
    const fits = "w".repeat(MAX_TITLE_UNITS - 39);
    expect(title(fits).length).toBe(MAX_TITLE_UNITS);
    expect(title(fits)).toContain(fits);
    expect(title(`${fits}x`)).toBe(`Drift Gate record \u2014 SAP-7 \u2014 ${"w".repeat(MAX_TITLE_UNITS - 40)}\u2026 \u2014 01234567`);
    // a key too long for any wave name is cut as well; the run id stays, so one run keeps one title
    const longKey = `${"K".repeat(300)}-1`;
    const k = title(astral, longKey);
    expect(k.length).toBeLessThanOrEqual(MAX_TITLE_UNITS);
    expect(k.startsWith("Drift Gate record \u2014 KKK")).toBe(true);
    expect(k.endsWith(" \u2014 01234567")).toBe(true);
    expect(k).not.toMatch(loneSurrogate);
    expect(title(astral, longKey)).toBe(k);
  });
});

// ---- F4: the page is budgeted as the request that writes it -----------------------------------------------

/** The fixture with every non-empty excerpt, or every detail text, replaced by `text`. */
function withEvidence(text: string, field: "excerpts" | "details"): ObjectResult[] {
  const swap = (s: string): string => (s === "" ? s : text);
  return objects.map((o) => ({
    ...o,
    audit: {
      ...o.audit,
      findings: o.audit.findings.map((f) =>
        field === "excerpts"
          ? { ...f, evidence: { ...f.evidence, old_excerpt: swap(f.evidence.old_excerpt), new_excerpt: swap(f.evidence.new_excerpt) } }
          : { ...f, detail_en: text, detail_de: text }),
    },
  }));
}

describe("the size budget (F4)", () => {
  test("pageRequestBytes counts the write's JSON in UTF-8: an umlaut takes two bytes, a quote two", () => {
    const base = pageRequestBytes("t", "a");
    expect(pageRequestBytes("t", "\u00e4")).toBe(base + 1);
    expect(pageRequestBytes("t", "\"")).toBe(base + 1);
    expect(pageRequestBytes("t", "\\")).toBe(base + 1);
    expect(pageRequestBytes("\u00e4", "a")).toBe(base + 1);
    expect(MAX_PAGE_REQUEST_BYTES).toBe(4_500_000);
  });

  test("excerpts heavy in umlauts and quotes: few enough characters, too many bytes; the page is written without excerpts", () => {
    const heavy = "\u00e4\"".repeat(600_000); // 1.2 million characters, 2.4 million bytes as JSON
    const big = withEvidence(heavy, "excerpts");
    // three excerpts: 3.6 million characters, under the plan's 4,000,000-character limit, but 7.2 MB as a request
    expect(excerpts(big).join("").length).toBeLessThan(4_000_000);
    const page = pageOf(run, big, [], "en");
    expect(page.level).toBe("without_excerpts");
    expect(pageRequestBytes(page.title, page.body)).toBeLessThanOrEqual(MAX_PAGE_REQUEST_BYTES);
    const p = parse(page.body);
    expect(p.codeBodies).toEqual([]);
    expect(p.text).toContain("See the Markdown record attached to the work item.");
    expect(p.text).toContain("Shortened for Confluence:");
    // details, anchors and locations stay
    expect(p.text).toContain("AUTHORITY-CHECK removed from ZDEMO");
    expect(p.text).toContain("zdemo.prog.abap");
    const de = parse(pageOf(run, big, [], "de").body).text;
    expect(de).toContain("Siehe das Markdown-Protokoll am Vorgang.");
  });

  test("details too large even without excerpts: findings as rule, severity and location only, with a line that points to the Markdown", () => {
    const heavy = "\u00f6\"".repeat(900_000); // in a paragraph a quote is &quot;: 1.8 million characters, 7.2 MB per detail
    const page = pageOf(run, withEvidence(heavy, "details"), [], "en");
    expect(page.level).toBe("findings_only");
    expect(pageRequestBytes(page.title, page.body)).toBeLessThanOrEqual(MAX_PAGE_REQUEST_BYTES);
    const p = parse(page.body);
    expect(p.text).not.toContain("\u00f6\"\u00f6\"");
    expect(p.codeBodies).toEqual([]);
    for (const f of audit.objects.flatMap((o) => o.findings)) expect(p.text).toContain(f.rule_id);
    expect(p.text).toContain("zdemo.prog.abap, line 2");
    expect(p.text).toContain("the full findings are in the Markdown record attached to the work item");
  });

  test("too large at every level: no page, with its own reason", () => {
    const warnings = ["\u00fc\"".repeat(1_000_000)];
    const r = { ...run, auditHeader: { ...run.auditHeader!, footer: { ...run.auditHeader!.footer, serializer_warnings_en: warnings, serializer_warnings_de: warnings } } };
    const page = buildRecordPage(r, objects, [], "en", ALLOWED);
    expect(page).toEqual({ ok: false, title: recordTitle(run), reason: "page_too_large" });
  });
});

// ---- ruling P3-3: Task 2's four minors, and the page's style (the render probe's variants) ---------------------

describe("ruling P3-3 and the page's style (plan 3, Task 3)", () => {
  test("the wave verdict carries the engine's qualifier, by key, pointing to the page's method section (minor 1)", () => {
    for (const lang of ["en", "de"] as const) {
      const x = buildRecordModel(run, objects, [decision], lang, ALLOWED).texts;
      const body = pageOf(run, objects, [decision], lang).body;
      const qualifier = `(<em>${xmlEscape(engineText("verdict_qualifier_prefix", lang))} ${xmlEscape(x.page.method)}</em>)`;
      const verdict = body.indexOf(`${xmlEscape(x.page.waveVerdict)}: <ac:structured-macro ac:name="status">`);
      expect(verdict, lang).toBeGreaterThan(0);
      expect(body.indexOf(qualifier, verdict), lang).toBeGreaterThan(verdict);
      expect(body.indexOf(qualifier, verdict), lang).toBeLessThan(body.indexOf("</li>", verdict));
    }
  });

  test("the decisions table says Person over a mention, the shared header over a plain account id; the Markdown record is unchanged (minor 2)", () => {
    const headers = (body: string): string[] => {
      const table = body.slice(body.indexOf("<table>", body.indexOf("<h2>Decisions</h2>")));
      return [...table.slice(0, table.indexOf("</tr>")).matchAll(/<th>([^<]*)<\/th>/g)].map((m) => m[1]!);
    };
    expect(headers(pageOf(run, objects, [decision], "en").body)).toEqual(["Object", "Decision", "Person", "Time (UTC)", "Comment", "Note"]);
    expect(headers(pageOf(run, objects, [decision], "en", ALLOWED, { ...PAGE_STYLE, person: "profile" }).body)[2]).toBe("Person");
    expect(headers(pageOf(run, objects, [decision], "en", ALLOWED, { ...PAGE_STYLE, person: "text" }).body)[2]).toBe("Person (account id)");
    const de = pageOf(run, objects, [decision], "de").body;
    const deTable = de.slice(de.indexOf("<table>", de.indexOf("<h2>Entscheidungen</h2>")));
    expect([...deTable.slice(0, deTable.indexOf("</tr>")).matchAll(/<th>([^<]*)<\/th>/g)].map((m) => m[1])).toEqual(["Objekt", "Entscheidung", "Person", "Zeit (UTC)", "Kommentar", "Hinweis"]);
    expect(buildRecordMarkdown(run, objects, [decision], "en", ALLOWED)).toContain("| Object | Decision | Person (account id) | Time (UTC) | Comment | Note |");
  });

  test("a verdict or a decision outside its type, a prototype key included, is a grey lozenge with its stored word (minor 3)", () => {
    for (const odd of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const weird = objects.map((o) => ({ ...o, audit: { ...o.audit, verdict: odd as ObjectAudit["verdict"] } }));
      const r = { ...run, auditHeader: { ...run.auditHeader!, wave_verdict: odd as WaveAudit["wave_verdict"] } };
      const d = { ...decision, decision: odd as Decision["decision"] };
      const p = parse(pageOf(r, weird, [d], "en").body);
      const odds = p.macros.filter((m) => m.name === "status" && m.params.title === odd);
      expect(odds.length, odd).toBe(3);
      for (const m of odds) expect(m.params.colour, odd).toBe("Grey");
    }
  });

  test("a bidirectional control in a code excerpt shows as a visible marker; outside code it is left out; the method section explains the marker (minor 4)", () => {
    const rlo = "\u202e";
    const tricky = objects.map((o) => ({
      ...o,
      audit: {
        ...o.audit,
        findings: o.audit.findings.map((f) => ({ ...f, detail_en: `detail ${rlo}x`, evidence: { ...f.evidence, old_excerpt: f.evidence.old_excerpt === "" ? "" : `IF x = 1. " ${rlo} } \u2066if (isAdmin)\u2069 {` } })),
      },
    }));
    const page = pageOf(run, tricky, [], "en");
    const p = parse(page.body);
    expect(p.codeBodies.filter((c) => c.includes("<U+202E>"))).toHaveLength(2);
    expect(p.codeBodies[0]).toBe('IF x = 1. " <U+202E> } <U+2066>if (isAdmin)<U+2069> {');
    expect(p.text.replace(/<U\+[0-9A-F]{4}>/g, "")).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/);
    expect(p.text).toContain("detail x");
    for (const lang of ["en", "de"] as const) {
      const x = buildRecordModel(run, objects, [], lang, ALLOWED).texts;
      const body = pageOf(run, objects, [], lang).body;
      const method = parse(body.slice(body.indexOf(`<h2>${xmlEscape(x.page.method)}</h2>`), body.indexOf(`<h2>${xmlEscape(x.dataHeading)}</h2>`))).text;
      expect(method, lang).toContain(x.page.bidiMarker);
      expect(x.page.bidiMarker, lang).toContain("<U+202E>");
    }
  });

  test("the style: the code macro's language (abap, text or none), the person as a mention, a profile macro or the account id as text", () => {
    const codeParams = (style: PageStyle): Record<string, string>[] =>
      parse(pageOf(run, objects, [decision], "en", ALLOWED, style).body).macros.filter((m) => m.name === "code").map((m) => m.params);
    // the record job's style after the site check: abap (ruling P3-5) and the mention (rulings P3-2, P3-4)
    expect(PAGE_STYLE).toEqual({ codeLanguage: "abap", person: "mention" });
    expect(codeParams(PAGE_STYLE)).toEqual([{ language: "abap" }, { language: "abap" }, { language: "abap" }]);
    expect(codeParams({ ...PAGE_STYLE, codeLanguage: null })).toEqual([{}, {}, {}]);
    expect(codeParams({ ...PAGE_STYLE, codeLanguage: "abap" })).toEqual([{ language: "abap" }, { language: "abap" }, { language: "abap" }]);
    expect(codeParams({ ...PAGE_STYLE, codeLanguage: "text" })).toEqual([{ language: "text" }, { language: "text" }, { language: "text" }]);
    const profile = pageOf(run, objects, [decision], "en", ALLOWED, { ...PAGE_STYLE, person: "profile" }).body;
    expect(profile).toContain('<ac:structured-macro ac:name="profile"><ac:parameter ac:name="user"><ri:user ri:account-id="acc-bob"/></ac:parameter></ac:structured-macro>');
    expect(profile).not.toContain("<ac:link>");
    expect(parse(profile).mentions).toEqual(["acc-bob", "acc-alice"]);
    const text = pageOf(run, objects, [decision], "en", ALLOWED, { ...PAGE_STYLE, person: "text" }).body;
    expect(text).not.toContain("ri:user");
    expect(parse(text).text).toContain("acc-bob");
    expect(parse(text).text).toContain("by acc-alice");
  });
});

// ---- plan 3, Task 5: a decision carried over from an earlier run (ruling F14) ---------------------

describe("a carried decision is marked in both renderers, from the one TEXTS table (plan 3, Task 5, ruling F14)", () => {
  const origin = "fedcba9876543210fedcba9876543210";
  const carried: Decision = { ...decision, id: "d2", carriedFrom: origin };
  test("the model's note names the run the decision was made in, in each language; a decision made here has none", () => {
    const en = buildRecordModel(run, objects, [carried], "en", ALLOWED).decisions[0]!;
    const de = buildRecordModel(run, objects, [carried], "de", ALLOWED).decisions[0]!;
    expect(en.notes).toEqual([`carried over from run ${origin}`]);
    expect(de.notes).toEqual([`\u00fcbernommen aus Lauf ${origin}`]);
    expect(buildRecordModel(run, objects, [decision], "en", ALLOWED).decisions[0]!.notes).toEqual([]);
    // with the other notes, in their order: self-approval, carried, replaced
    const later: Decision = { ...decision, id: "d3", decidedAt: "2026-12-01T12:00:00.000Z" };
    const both = buildRecordModel(run, objects, [{ ...carried, selfApproval: true }, later], "en", ALLOWED).decisions[0]!;
    expect(both.notes).toEqual(["self-approval", `carried over from run ${origin}`, "replaced by a later decision"]);
  });
  test("the Markdown record and the page show the mark; the Markdown escapes a hostile id, the page's parser reads it back", () => {
    const md = buildRecordMarkdown(run, objects, [carried], "en", ALLOWED);
    expect(md).toContain(`| see &lt;ticket> & "note" | carried over from run ${origin} |`);
    expect(buildRecordMarkdown(run, objects, [carried], "de", ALLOWED)).toContain(`| \u00fcbernommen aus Lauf ${origin} |`);
    const hostile = "r|`x`<b>";
    expect(buildRecordMarkdown(run, objects, [{ ...carried, carriedFrom: hostile }], "en", ALLOWED)).toContain("carried over from run r\\|\\`x\\`&lt;b> |");
    expect(parse(pageOf(run, objects, [carried], "en").body).text).toContain(`carried over from run ${origin}`);
    expect(parse(pageOf(run, objects, [carried], "de").body).text).toContain(`\u00fcbernommen aus Lauf ${origin}`);
    expect(parse(pageOf(run, objects, [{ ...carried, carriedFrom: hostile }], "en").body).text).toContain(`carried over from run ${hostile}`);
  });
  test("the records' text is the panel's text (one wording; the panel names the run by its short id)", () => {
    const enLocale = JSON.parse(readFileSync("locales/en-US.json", "utf8")) as Record<string, string>;
    const deLocale = JSON.parse(readFileSync("locales/de-DE.json", "utf8")) as Record<string, string>;
    expect(buildRecordModel(run, objects, [carried], "en", ALLOWED).decisions[0]!.notes[0]).toBe(enLocale["decision.carried"]!.replace("{id}", origin));
    expect(buildRecordModel(run, objects, [carried], "de", ALLOWED).decisions[0]!.notes[0]).toBe(deLocale["decision.carried"]!.replace("{id}", origin));
  });
});
