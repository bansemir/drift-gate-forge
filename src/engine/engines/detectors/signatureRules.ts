// DR-SIG-001: function module signature drift (structural, FUGR FUNCTIONS metadata)
// (app/engines/detectors/signature_rules.py).
//
// abapGit serialises a function group's function-module signatures into the FUNCTIONS element of
// `<group>.fugr.xml`; a removed parameter or a newly mandatory one (IMPORTING, CHANGING, TABLES) is visible by comparing that
// structural metadata directly, without parsing any ABAP source. That is why this rule is
// FAIL-capable under the project's FAIL-precision doctrine. The reference's module docstring is the
// authority; this module has one registered key, `sig_fugr`, and applies to function groups with
// both families only.
//
// None of the detectors reads the wave context (`ctx` in the reference); their functions take the
// aligned object only, which is still a `Detector`.
//
// Python semantics kept on purpose:
// - `old_sigs.items()` is the `Map` of signatures in document order, `new_sigs.get(fm_name)` a
//   `Map` lookup that is `undefined` for a missing name; the order of the findings is the order of
//   the loops: per function module, per direction (IMPORTING, CHANGING, EXPORTING, TABLES), the old
//   parameters first (removed, optional-to-mandatory, type change), then the new parameters, then
//   the removed exceptions in code-point order;
// - `{p.name: p for p in params}` is a `Map`: a later duplicate replaces the value and keeps the
//   first position, so only the last of several parameters of one name is compared;
// - `old_p.optional and not new_p.optional and not new_p.default` and `new_p.optional or
//   new_p.default` are truthiness tests: an empty default string is false;
// - `sorted(old_exc - new_exc)` is a set difference of two `Set`s in code-point order (`sortedStr`);
// - `_fugr_metadata` takes the first metadata blob in the family's file order (insertion order of
//   the archive), not in sorted order, unlike the other module's `_find_role`;
// - `except ET.ParseError` is `XmlParseError`; a document with a DOCTYPE is one in the port (xml.ts),
//   so such a function group would yield no finding, where ElementTree parses it; through runAudit
//   none arrives, because validateArchive refuses such an archive ("xml_doctype");
// - lookup tables are `Map`/`Set`: a parameter or function module named `constructor` or
//   `__proto__` hits no prototype key.

import { newEvidence, newFinding, type Finding } from "../../models/audit";
import type { FindingSeverity, MatchConfidence } from "../../models/enums";
import type { ObjectFamily } from "../../models/parsed";
import { parseFugrFunctions, type FmSignature, type Param } from "../../parsers/fugrXml";
import { RULES_BY_ID } from "../../rules/catalogs";
import { XmlParseError } from "../../util/errors";
import { sortedStr } from "../../util/pycompat";
import type { AlignedObject } from "../align";
import { register } from "./registry";

const RULE_ID = "DR-SIG-001";

type Direction = "import_params" | "changing_params" | "export_params" | "tables_params";

/** (FmSignature attribute name, human-readable ABAP signature-direction keyword) */
const DIRECTIONS: readonly (readonly [Direction, string])[] = [
  ["import_params", "IMPORTING"],
  ["changing_params", "CHANGING"],
  ["export_params", "EXPORTING"],
  ["tables_params", "TABLES"],
];

// --- Wave-3 finding factory (copied locally per stream, as in the reference) --------

interface MkOptions {
  sev?: FindingSeverity | null;
  conf?: MatchConfidence | null;
  detail_en?: string;
  detail_de?: string;
  old_ex?: string;
  new_ex?: string;
  file?: string;
  line?: number;
  tags?: readonly string[];
}

/** `_mk(rule_id, obj, *, ...)`: a finding with the rule's catalog texts and metadata. */
function mk(ruleId: string, _obj: AlignedObject, opts: MkOptions = {}): Finding {
  const r = RULES_BY_ID.get(ruleId);
  if (r === undefined) {
    // Python: RULES_BY_ID[rule_id] raises KeyError - a programming error, not an input error.
    throw new Error(`RULES_BY_ID: unknown rule id ${JSON.stringify(ruleId)}`);
  }
  const line = opts.line ?? 0;
  return newFinding({
    rule_id: ruleId,
    // `sev or r.default_severity`: every severity is a non-empty string, so `||` is Python's `or`.
    severity: opts.sev || r.default_severity,
    title_en: r.title_en,
    title_de: r.title_de,
    detail_en: opts.detail_en ?? "",
    detail_de: opts.detail_de ?? "",
    match_confidence: opts.conf ?? null,
    derived_rule: r.derived,
    anchors: [...r.anchor_refs],
    tags: [...(opts.tags ?? [])],
    evidence: newEvidence({
      old_excerpt: opts.old_ex ?? "",
      new_excerpt: opts.new_ex ?? "",
      file: opts.file ?? "",
      line_start: line,
      line_end: line,
    }),
  });
}

/** `_fugr_metadata`: (xml_text, filename) of the family's top-level `<group>.fugr.xml` metadata blob. */
function fugrMetadata(fam: ObjectFamily): [string, string] | null {
  for (const blob of fam.files.values()) {
    if (blob.role === "metadata_xml") {
      return [blob.text, blob.name];
    }
  }
  return null;
}

export function detectFugrSignatureDrift(obj: AlignedObject): Finding[] {
  if (obj.obj_type !== "FUGR") {
    return [];
  }
  if (obj.family_old === null || obj.family_new === null) {
    return [];
  }

  const oldMeta = fugrMetadata(obj.family_old);
  const newMeta = fugrMetadata(obj.family_new);
  if (oldMeta === null || newMeta === null) {
    return [];
  }

  const [oldText] = oldMeta;
  const [newText, file] = newMeta;
  if (oldText === "" || newText === "") {
    return [];
  }

  let oldSigs: Map<string, FmSignature>;
  let newSigs: Map<string, FmSignature>;
  try {
    oldSigs = parseFugrFunctions(oldText);
    newSigs = parseFugrFunctions(newText);
  } catch (error) {
    if (error instanceof XmlParseError) {
      return [];
    }
    throw error;
  }

  const findings: Finding[] = [];
  for (const [fmName, oldSig] of oldSigs) {
    const newSig = newSigs.get(fmName);
    if (newSig === undefined) {
      findings.push(
        mk(RULE_ID, obj, {
          sev: "review",
          detail_en:
            `Function module ${fmName} removed from function group ${obj.obj_name} \u2014 verify ` +
            "callers or check whether it moved to another function group.",
          detail_de:
            `Funktionsbaustein ${fmName} aus Funktionsgruppe ${obj.obj_name} entfernt \u2014 ` +
            "Aufrufer pr\u00fcfen oder pr\u00fcfen, ob er in eine andere Funktionsgruppe " +
            "verschoben wurde.",
          old_ex: fmName,
          file,
        }),
      );
      continue;
    }
    // A loop, not `findings.push(...compareFm(...))`: a spread passes one call argument per finding, and V8
    // throws a RangeError above about 120,000 arguments (a function module can lose that many parameters).
    for (const finding of compareFm(obj, fmName, oldSig, newSig, file)) {
      findings.push(finding);
    }
  }
  return findings;
}
register("sig_fugr", detectFugrSignatureDrift);

/** `{p.name: p for p in params}`: a later duplicate replaces the value and keeps the first position. */
function paramsByName(params: readonly Param[]): Map<string, Param> {
  const out = new Map<string, Param>();
  for (const p of params) {
    out.set(p.name, p);
  }
  return out;
}

function compareFm(obj: AlignedObject, fmName: string, oldSig: FmSignature, newSig: FmSignature, file: string): Finding[] {
  const out: Finding[] = [];
  for (const [attr, label] of DIRECTIONS) {
    const oldParams = paramsByName(oldSig[attr]);
    const newParams = paramsByName(newSig[attr]);

    for (const [name, oldP] of oldParams) {
      const newP = newParams.get(name);
      if (newP === undefined) {
        out.push(
          mk(RULE_ID, obj, {
            detail_en:
              `Function module ${fmName}: ${label} parameter ${name} was removed \u2014 existing ` +
              "callers passing it will fail.",
            detail_de:
              `Funktionsbaustein ${fmName}: ${label}-Parameter ${name} wurde entfernt \u2014 ` +
              "bestehende Aufrufer, die ihn \u00fcbergeben, schlagen fehl.",
            old_ex: name,
            file,
          }),
        );
        continue;
      }
      if (oldP.optional && !newP.optional && !newP.default) {
        out.push(
          mk(RULE_ID, obj, {
            detail_en:
              `Function module ${fmName}: ${label} parameter ${name} changed from optional to ` +
              "mandatory without a default value \u2014 callers that omit it will fail.",
            detail_de:
              `Funktionsbaustein ${fmName}: ${label}-Parameter ${name} wurde von optional auf ` +
              "pflicht ge\u00e4ndert, ohne Standardwert \u2014 Aufrufer, die ihn auslassen, " +
              "schlagen fehl.",
            old_ex: `${name} OPTIONAL`,
            new_ex: `${name} MANDATORY`,
            file,
          }),
        );
      }
      if (oldP.typ !== newP.typ) {
        out.push(
          mk(RULE_ID, obj, {
            sev: "review",
            detail_en:
              `Function module ${fmName}: ${label} parameter ${name} changed type from ` +
              `'${oldP.typ}' to '${newP.typ}'.`,
            detail_de:
              `Funktionsbaustein ${fmName}: ${label}-Parameter ${name} hat den Typ von ` +
              `'${oldP.typ}' zu '${newP.typ}' ge\u00e4ndert.`,
            old_ex: `${name}: ${oldP.typ}`,
            new_ex: `${name}: ${newP.typ}`,
            file,
          }),
        );
      }
    }

    for (const [name, newP] of newParams) {
      if (oldParams.has(name)) {
        continue;
      }
      if (attr === "export_params") {
        // EXPORTING (FM -> caller): a caller never has to receive a parameter, so a new one cannot
        // break it. Handled like a new optional parameter.
        out.push(
          mk(RULE_ID, obj, {
            sev: "review",
            detail_en:
              `Function module ${fmName}: new ${label} parameter ${name} added \u2014 callers do not have ` +
              "to receive it.",
            detail_de:
              `Funktionsbaustein ${fmName}: neuer ${label}-Parameter ${name} hinzugef\u00fcgt \u2014 ` +
              "Aufrufer m\u00fcssen ihn nicht entgegennehmen.",
            new_ex: name,
            file,
          }),
        );
      } else if (newP.optional || newP.default) {
        out.push(
          mk(RULE_ID, obj, {
            sev: "review",
            detail_en:
              `Function module ${fmName}: new optional ${label} parameter ${name} added.`,
            detail_de:
              `Funktionsbaustein ${fmName}: neuer optionaler ${label}-Parameter ${name} ` +
              "hinzugef\u00fcgt.",
            new_ex: name,
            file,
          }),
        );
      } else {
        out.push(
          mk(RULE_ID, obj, {
            detail_en:
              `Function module ${fmName}: new mandatory ${label} parameter ${name} added \u2014 ` +
              "breaks existing callers that do not supply it.",
            detail_de:
              `Funktionsbaustein ${fmName}: neuer Pflicht-${label}-Parameter ${name} ` +
              "hinzugef\u00fcgt \u2014 bricht bestehende Aufrufer, die ihn nicht \u00fcbergeben.",
            new_ex: name,
            file,
          }),
        );
      }
    }
  }

  const oldExc = new Set(oldSig.exceptions);
  const newExc = new Set(newSig.exceptions);
  // `sorted(old_exc - new_exc)`
  for (const exc of sortedStr([...oldExc].filter((e) => !newExc.has(e)))) {
    out.push(
      mk(RULE_ID, obj, {
        detail_en:
          `Function module ${fmName}: exception ${exc} was removed \u2014 callers handling it ` +
          "will no longer catch it.",
        detail_de:
          `Funktionsbaustein ${fmName}: Exception ${exc} wurde entfernt \u2014 Aufrufer, die sie ` +
          "behandeln, fangen sie nicht mehr ab.",
        old_ex: exc,
        file,
      }),
    );
  }
  return out;
}
