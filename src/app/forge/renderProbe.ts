// The dev-only `diag` check `pageRenderProbe` (plan 3, Task 3): the site checks of the record page that
// the live documentation leaves open, without crafted archives. As the app it writes ONE page, built by
// buildRecordPage from a synthetic record, into a space the payload names:
// - the code macro's language (`abap`, `text` or none) and the person (mention, profile macro, account
//   id as text) are the probe's parameters (recordPage.ts PageStyle);
// - the record holds what the page must render: an excerpt with the CDATA end marker `]]>`, a hidden
//   bidirectional control (shown as its marker in code), umlauts and quotes, every verdict and decision
//   lozenge (FAIL, REVIEW, PASS; APPROVED, REJECTED; the gate BLOCKED), a decision that names the person
//   who runs the probe (whether Confluence notifies a mentioned person, ruling P3-2), a documentation
//   link, and a title with `<`, `&`, `"`, `:` and umlauts (which characters Confluence keeps in a title
//   and its link);
// - with `targetBytes`, one full page padded to about that many request bytes (pageRequestBytes),
//   written without the budget's fallback, so that the site shows Confluence's own request limit next
//   to the record job's budget (ruling F4).
// Each variant has its own title, so the variants stand side by side; the same variant again finds its
// page by title and writes a new version of it (an update, for the notification check). Nothing else is
// written and nothing is deleted. No Forge import: diag.ts wires it, and test/app/forgeAdapters.test.ts
// runs it over the fakes.
import type { Finding, ObjectAudit, ObjType, WaveAudit } from "../../engine";
import { defaultWaveConfig } from "../../engine";
import { buildRecordPage, pageRequestBytes, renderRecordPageAt, type PageStyle } from "../domain/recordPage";
import type { Decision, ObjectResult, Run } from "../domain/types";
import type { ConfluenceGateway, PageRef, SpaceInfo } from "../ports";

/** What the probe writes: the space, the style, and, for the size probe, the request bytes to reach. */
export interface RenderProbeInput {
  space: SpaceInfo; style: PageStyle; targetBytes: number | null;
  /** The work item's key (the title names it), the probe's user (the decisions name them) and the time. */
  issueKey: string; accountId: string; now: string;
}

/** The size probe's bounds: from a small page to a request over Confluence's documented 5 MB. */
export const MIN_PROBE_BYTES = 100_000;
export const MAX_PROBE_BYTES = 6_000_000;

const RLO = "\u202e";
const UMLAUTS = "Gr\u00fc\u00dfe \u00e4\u00f6\u00fc \u00c4\u00d6\u00dc \u00df";

function finding(ruleId: string, severity: Finding["severity"], titleEn: string, file: string, line: number, oldExcerpt: string, newExcerpt: string, anchors: string[] = []): Finding {
  return {
    rule_id: ruleId, severity, title_en: titleEn, title_de: `${titleEn} (DE)`,
    detail_en: `Render probe finding with "quotes" & <angle brackets> and ${UMLAUTS}.`, detail_de: `Render-Probe-Befund mit "Anf\u00fchrungszeichen" & <spitzen Klammern> und ${UMLAUTS}.`,
    match_confidence: "unique", derived_rule: false, anchors, tags: [],
    evidence: { old_excerpt: oldExcerpt, new_excerpt: newExcerpt, file, line_start: line, line_end: line + 2 },
  };
}

function object(runId: string, seq: number, objType: ObjType, objName: string, verdict: ObjectAudit["verdict"], findings: Finding[]): ObjectResult {
  const count = (s: Finding["severity"]): number => findings.filter((f) => f.severity === s).length;
  const file = `${objName.toLowerCase()}.${objType.toLowerCase()}.abap`;
  return {
    runId, seq, objType, objName, change: "changed", verdict, fails: count("fail"), reviews: count("review"), infos: count("info"), notAudited: false,
    fileHashOld: "a".repeat(64), fileHashNew: "b".repeat(64), findingsHash: "c".repeat(64), truncated: false,
    audit: {
      obj_type: objType, obj_name: objName, change: "changed", verdict, findings, format_drift: [], containers: [], files_old: [file], files_new: [file],
      not_audited_reason_en: "", not_audited_reason_de: "",
    },
  };
}

/** The probe's wave name: the variant, then the characters whose fate in a title and its link the site shows. */
export function probeWaveName(style: PageStyle, targetBytes: number | null): string {
  const variant = targetBytes !== null ? `Size probe ${targetBytes}` : `Render probe ${style.codeLanguage ?? "none"} ${style.person}`;
  return `${variant}: <&> "q" \u00fc\u00df`;
}

/** The synthetic record: a done run with four objects (FAIL, two REVIEW, PASS) and two decisions by `accountId`, and `padding` as one more excerpt. */
export function probeRecord(input: RenderProbeInput, padding = ""): { run: Run; objects: ObjectResult[]; decisions: Decision[] } {
  const id = "d1a90000000000000000000000000000";
  const objects = [
    object(id, 0, "PROG", "ZPROBE_FAIL", "fail", [
      finding("DR-SUP-001", "fail", "New check suppression added", "zprobe_fail.prog.abap", 12,
        "WRITE ']]>'.",
        `WRITE ']]>'. "#EC CI_SUBRC\n* ${UMLAUTS}: "quoted" & <tagged>\nIF is_admin = abap_true. " ${RLO} } ${RLO}if (isAdmin) {`),
      finding("DR-AUTH-001", "fail", "AUTHORITY-CHECK removed", "zprobe_fail.prog.abap", 20, "AUTHORITY-CHECK OBJECT 'S_TCODE' ID 'TCD' FIELD 'ZPROBE'.", "",
        ["abap_authority_check"]),
    ]),
    object(id, 1, "CLAS", "ZCL_PROBE_REVIEW_A", "review", [
      finding("DR-LCK-001", "review", "Lock handling changed", "zcl_probe_review_a.clas.abap", 30,
        "METHOD lock.\n  CALL FUNCTION 'ENQUEUE_EZPROBE'\n    EXPORTING mode = 'E'.\nENDMETHOD.",
        "METHOD lock.\n  \" the lock was moved ]]> elsewhere\nENDMETHOD."),
    ]),
    object(id, 2, "CLAS", "ZCL_PROBE_REVIEW_B", "review", [
      finding("DR-DB-003", "review", "SELECT changed", "zcl_probe_review_b.clas.abap", 40, "SELECT * FROM mara INTO TABLE @lt_mara.", "SELECT matnr FROM mara INTO TABLE @lt_mara."),
    ]),
    object(id, 3, "INTF", "ZIF_PROBE_PASS", "pass", [
      finding("DR-HYG-001", "info", "File encoding deviation", "zif_probe_pass.intf.abap", 1, padding, ""),
    ]),
  ];
  const config = { ...defaultWaveConfig(), wave_name: probeWaveName(input.style, input.targetBytes), producer: "joule_abap_ai" as const };
  const header: Omit<WaveAudit, "objects"> = {
    wave_name: config.wave_name, producer_declared: "joule_abap_ai", wave_verdict: "fail",
    stats: {
      objects_total: 4, objects_changed: 4, objects_new: 0, objects_deleted: 0, objects_unchanged: 0, objects_not_audited: 0,
      findings_fail: 2, findings_review: 2, findings_info: 1,
    },
    policy_result: { profile_name: "default", dropped: [] },
    footer: {
      app_version: "probe", rule_catalog_version: "probe", input_sha256_old: "a".repeat(64), input_sha256_new: "b".repeat(64), timestamp_utc: input.now,
      serializer_warnings_en: [], serializer_warnings_de: [],
    },
  };
  const run: Run = {
    id, issueId: "probe", issueKey: input.issueKey, projectId: "probe", status: "done", isDemo: false, demoStep: null,
    startedBy: input.accountId, startedAt: input.now, claimedAt: input.now, finishedAt: input.now, config,
    oldAttachmentId: null, newAttachmentId: null, oldName: "probe-before.zip", newName: "probe-after.zip", sha256Old: "a".repeat(64), sha256New: "b".repeat(64),
    identicalInputs: false, catalogVersion: "probe", engineVersion: "probe", waveVerdict: "fail", auditHeader: header, objectsTotal: 4, readerWarnings: 0,
    errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "",
  };
  const decision = (n: number, objName: string, kind: Decision["decision"], comment: string): Decision => ({
    id: `probe-decision-${n}`, runId: id, objType: "CLAS", objName, decision: kind, accountId: input.accountId, decidedAt: input.now, comment, selfApproval: false,
    carriedFrom: null,
  });
  const decisions = [
    decision(1, "ZCL_PROBE_REVIEW_A", "approved", `Gepr\u00fcft: "ok" & <fine>`),
    decision(2, "ZCL_PROBE_REVIEW_B", "rejected", "Needs the field list ]]> back"),
  ];
  return { run, objects, decisions };
}

/** Padding of about `chars` characters: lines of 99 characters and a line break (101 bytes each in the request's JSON). */
function paddingOf(chars: number): string {
  const line = `${"* Drift Gate size probe padding ".padEnd(99, "x")}\n`;
  const n = Math.max(0, Math.floor(chars / line.length));
  return line.repeat(n);
}

/** The probe's page: within the record job's budget, or for the size probe in full at about `targetBytes` request bytes. */
export function probePage(input: RenderProbeInput): { title: string; body: string; level: string; requestBytes: number } {
  if (input.targetBytes === null) {
    const r = probeRecord(input);
    const page = buildRecordPage(r.run, r.objects, r.decisions, "en", { rules: { demoRunsAllowed: true, independentApproval: true }, writtenAt: input.now }, input.style);
    if (!page.ok) throw new Error("the probe's record does not fit the budget");
    return { title: page.title, body: page.body, level: page.level, requestBytes: pageRequestBytes(page.title, page.body) };
  }
  const render = (padding: string) => {
    const r = probeRecord(input, padding);
    const page = renderRecordPageAt(r.run, r.objects, r.decisions, "en", { rules: { demoRunsAllowed: true, independentApproval: true }, writtenAt: input.now }, "full", input.style);
    return { ...page, requestBytes: pageRequestBytes(page.title, page.body) };
  };
  // two passes: the page without padding, then with the padding that the rest needs (101 request bytes per 100 characters)
  const bare = render("");
  const page = render(paddingOf(Math.floor(((input.targetBytes - bare.requestBytes) * 100) / 101)));
  return { title: page.title, body: page.body, level: "full", requestBytes: page.requestBytes };
}

/** What the probe needs of Confluence as the app. */
export type ProbeConfluence = Pick<ConfluenceGateway, "createPage" | "updatePage" | "findPageByTitle">;

/** The probe's answer: the page written, or the step that failed with its error. */
export type ProbeAnswer =
  | { ok: true; action: "created" | "updated"; page: PageRef }
  | { ok: false; action: "find" | "create" | "update"; error: unknown };

/** Writes `body` as the page `title` in the space: an update of the current page of that title when there is one, else a new page. */
export async function writeProbePage(g: ProbeConfluence, spaceId: string, title: string, body: string, now: string): Promise<ProbeAnswer> {
  let found: PageRef | null;
  try {
    found = await g.findPageByTitle(spaceId, title);
  } catch (error) {
    return { ok: false, action: "find", error };
  }
  if (found !== null) {
    try {
      return { ok: true, action: "updated", page: await g.updatePage(found.id, title, body, `Drift Gate development render probe, ${now}`) };
    } catch (error) {
      return { ok: false, action: "update", error };
    }
  }
  try {
    return { ok: true, action: "created", page: await g.createPage(spaceId, title, body) };
  } catch (error) {
    return { ok: false, action: "create", error };
  }
}
