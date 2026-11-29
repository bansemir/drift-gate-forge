// Wave pipeline: parse both sides, match objects, run detectors, roll up (app/engines/pipeline.py,
// spec 5).
//
// Two boundary conditions are handled here rather than in any detector, because both are
// properties of the *input* and not of any statement pair:
// - **Degraded input** (`degradation` / `applyDegradation`): if the new side lost a source file the
//   old side had, or a file could not be decoded, then "this statement is gone" is a statement about
//   the export, not about the code. Such an object is classified not-audited (with a bilingual reason
//   on the object itself - never only an unlinked footer warning, and never rolling up to PASS), and
//   the removal-class findings **anchored in the undelivered files** are suppressed. Suppression is
//   per file, not per object: shedding a `locals_imp` helper into the main source is routine
//   refactoring and must not silence a genuine finding in a file that arrived intact.
// - **Unknown object types** are inventoried once per relative path across both sides (spec
//   Decision 5), with the change kind derived from which sides carry the path.
// "Not audited" is therefore never "clean": a degraded object that has no finding left is REVIEW.
//
// Port shape:
// - `runAudit` is the engine's public boundary and validates the config and both archives before it
//   parses them (ruling R28 and Task 16, see its doc comment); everything after the validation is
//   `run_audit`. `auditMatchedObject` makes the detector registry complete itself (`loadAll()`).
// - The body of the reference's per-object loop is `auditMatchedObject`, so that a single object can
//   be audited on its own (Task 16); `runAudit` calls it once per match and does the rest of the
//   loop: it appends the object and the policy's dropped entries to the audit.
// - `_degrade` and `_downgrade_fail` change the finding they are given, as the reference does. They
//   only ever receive findings the detectors created for this object in this call; no argument of
//   `runAudit` or `auditMatchedObject` (the archives, the config, the match, its families, the
//   context) is changed.
// - The footer's `app_version` is ENGINE_VERSION (the factory's default, as APP_VERSION is the
//   pydantic default), `timestamp_utc` stays "" (the reference's route sets it after run_audit).
//
// Python semantics kept on purpose:
// - `sorted(fam.files)` and every other sort of strings is sortedStr (code-point order);
// - the sets (`new_roles`, the undecodable names, `files`, the two unknown-file sets and their union)
//   are Sets of strings; only the undecodable names and the union are iterated, each sorted right away;
// - `rule.detector_key and rule.detector_key in DETECTOR_REGISTRY`: false for None and "", then a Map
//   lookup; a detector is called once per rule that names it, findings concatenated in DRIFT_RULES order;
// - `if degraded is not None`, `fam is not None`: `!== null`; `change is not ObjectChange.UNCHANGED`
//   and the verdict comparisons compare the enum values, which are strings here;
// - `any(n.downgrade for n in obj.format_drift)` is `some`; `.strip()` is pyStrip (Python's blanks);
// - `", ".join(names)` is `names.join(", ")`, `" ".join(reasons)` is `reasons.join(" ")`;
// - `list.extend(xs)` is a loop of pushes: a spread would pass every element as a call argument.

import {
  type ContainerNote,
  type DroppedFinding,
  type Finding,
  newAuditFooter,
  newObjectAudit,
  newWaveAudit,
  type ObjectAudit,
  type WaveAudit,
} from "../models/audit";
import type { FileRole, ObjectChange } from "../models/enums";
import type { ObjectFamily } from "../models/parsed";
import { type WaveConfig, validateWaveConfig } from "../models/request";
import { type ArchiveLimits, DEFAULT_LIMITS, validateArchive } from "../parsers/archiveGuard";
import { guardFamilies } from "../parsers/serializerGuard";
import { parseZip } from "../parsers/zipReader";
import { CATALOG_VERSION, DRIFT_RULES } from "../rules/catalogs";
import { pyStrip, sortedStr } from "../util/pycompat";
import { sha256Hex } from "../util/sha256";
import { type AlignedObject, alignObject, type WaveContext } from "./align";
import { loadAll } from "./detectors/index";
import { DETECTOR_REGISTRY } from "./detectors/registry";
import { buildMovedIndex } from "./movedIndex";
import { matchObjects, type ObjectMatch } from "./objectMatcher";
import { applyPolicy } from "./policy";
import { objectVerdict, rollup } from "./verdict";

/**
 * Source-file roles whose presence must be symmetric for a comparison to mean anything.
 * `testclasses` is deliberately absent: a vanished test include is DR-HYG-002's own REVIEW-grade
 * signal (and a legitimate finding), not a reason to stop auditing.
 */
const PARITY_ROLES: ReadonlySet<FileRole> = new Set<FileRole>([
  "main_abap", "locals_def", "locals_imp",
  "macros", "fm_abap", "include_abap",
]);

/**
 * Rules whose findings assert that something DISAPPEARED. When such a finding is anchored in a file
 * the input could not deliver, that assertion is unfounded - the content may simply not have been
 * exported or decoded - so it is dropped rather than downgraded. Findings anchored in files that
 * arrived intact are untouched, at their own severity.
 */
const REMOVAL_CLASS_RULES: ReadonlySet<string> = new Set<string>([
  "DR-AUTH-001", "DR-LCK-001", "DR-HYG-002", "DR-SIG-001",
  "DR-DB-005",
]);

/** Old-side source files whose role the new side no longer carries at all. */
function missingNewRoles(famOld: ObjectFamily, famNew: ObjectFamily): string[] {
  const newRoles = new Set<FileRole>();
  for (const blob of famNew.files.values()) newRoles.add(blob.role);
  const names: string[] = [];
  for (const [name, blob] of famOld.files) {
    if (PARITY_ROLES.has(blob.role) && !newRoles.has(blob.role)) names.push(name);
  }
  return sortedStr(names);
}

/** `sorted({name for fam in families if fam is not None for name, blob in ... if blob.decode_failed})` */
function undecodable(...families: (ObjectFamily | null)[]): string[] {
  const names = new Set<string>();
  for (const fam of families) {
    if (fam === null) continue;
    for (const [name, blob] of fam.files) {
      if (blob.decode_failed) names.add(name);
    }
  }
  return sortedStr(names);
}

/**
 * Which files of an object the input failed to deliver, and how to say so (`_Degradation`, a frozen
 * dataclass).
 *
 * `files` is the whole point: the reason is reported for the **object**, but findings are suppressed
 * per **file**. Folding a `locals_imp` helper into the main source is routine ABAP refactoring, and an
 * object-wide suppression would swallow a genuine AUTHORITY-CHECK deletion sitting in a main source
 * that decoded perfectly.
 */
interface Degradation {
  readonly files: ReadonlySet<string>;
  readonly reason_en: string;
  readonly reason_de: string;
}

/**
 * Which files could not be compared, plus the bilingual reason - null when all could.
 *
 * An absent or unreadable file is evidence about the *export*, never about the code: treating it as a
 * deletion is exactly the false FAIL that gets an acceptance gate routed around (spec 3c).
 */
function degradation(famOld: ObjectFamily | null, famNew: ObjectFamily | null): Degradation | null {
  const files = new Set<string>();
  const reasonsEn: string[] = [];
  const reasonsDe: string[] = [];
  if (famOld !== null && famNew !== null) {
    const missing = missingNewRoles(famOld, famNew);
    if (missing.length > 0) {
      for (const name of missing) files.add(name);
      reasonsEn.push(
        `The new export does not contain source file(s) the old export had (${missing.join(", ")}` +
        ") \u2014 an absent file is not evidence that its statements were deleted, so removal " +
        "findings anchored in those files were suppressed. The rest of the object was audited " +
        "normally. Re-export both sides completely, from the same system."
      );
      reasonsDe.push(
        "Der neue Export enth\u00e4lt Quelldatei(en) nicht, die der alte Export hatte (" +
        `${missing.join(", ")}) \u2014 eine fehlende Datei ist kein Nachweis daf\u00fcr, dass ihre ` +
        "Anweisungen gel\u00f6scht wurden; Entfernungs-Befunde in diesen Dateien wurden unterdr\u00fcckt. " +
        "Der Rest des Objekts wurde normal gepr\u00fcft. Beide Seiten vollst\u00e4ndig und aus demselben " +
        "System neu exportieren."
      );
    }
  }
  const undecodableNames = undecodable(famOld, famNew);
  if (undecodableNames.length > 0) {
    for (const name of undecodableNames) files.add(name);
    reasonsEn.push(
      `File(s) of this object could not be decoded as UTF-8 (${undecodableNames.join(", ")}) \u2014 ` +
      "their content was read as empty, which is not evidence that statements were deleted, so " +
      "removal findings anchored in those files were suppressed."
    );
    reasonsDe.push(
      "Datei(en) dieses Objekts konnten nicht als UTF-8 dekodiert werden (" +
      `${undecodableNames.join(", ")}) \u2014 ihr Inhalt wurde als leer gelesen, was kein Nachweis ` +
      "daf\u00fcr ist, dass Anweisungen gel\u00f6scht wurden; Entfernungs-Befunde in diesen Dateien " +
      "wurden unterdr\u00fcckt."
    );
  }
  if (reasonsEn.length === 0) {
    return null;
  }
  return { files, reason_en: reasonsEn.join(" "), reason_de: reasonsDe.join(" ") };
}

/**
 * Drop / cap only what the undelivered files touched; audit the rest normally.
 *
 * A finding is affected when its own `evidence.file` is one of the undelivered files. A finding without
 * a file cannot be attributed to one and is therefore never affected - the safe direction here, since
 * suppressing it would hide a signal the input does support.
 */
function applyDegradation(findings: Finding[], degraded: Degradation): Finding[] {
  const kept: Finding[] = [];
  for (const f of findings) {
    if (!degraded.files.has(f.evidence.file)) {
      kept.push(f);
      continue;
    }
    if (REMOVAL_CLASS_RULES.has(f.rule_id)) {
      continue; // unfounded on this input
    }
    kept.push(degrade(f)); // observed, but not trustworthy
  }
  return kept;
}

/** One audited object, and the findings the policy profile dropped from it (each tagged with its name). */
export interface ObjectOutcome {
  object: ObjectAudit;
  dropped: DroppedFinding[];
}

/**
 * The body of run_audit's loop over the matched objects, for one match: the ObjectAudit with its
 * files, findings, containers and verdict, and the dropped findings that run_audit appends to
 * `audit.policy_result.dropped` (in Python inside the loop, before the verdict; nothing in between
 * reads the audit, so the order of the two is not observable).
 *
 * An unchanged object is neither aligned nor checked: it has no findings and its verdict is PASS.
 */
export function auditMatchedObject(match: ObjectMatch, ctx: WaveContext, config: WaveConfig): ObjectOutcome {
  loadAll(); // the registry is complete whoever calls this first (runAudit, checkObjectPair, a test)
  const [objType, objName, change, famOld, famNew] = match;
  const obj = newObjectAudit({ obj_type: objType, obj_name: objName, change, verdict: "pass" });
  obj.files_old = famOld !== null ? sortedStr(famOld.files.keys()) : [];
  obj.files_new = famNew !== null ? sortedStr(famNew.files.keys()) : [];
  const degraded = change !== "unchanged" ? degradation(famOld, famNew) : null;
  let dropped: DroppedFinding[] = [];
  if (change !== "unchanged") {
    const aligned: AlignedObject = alignObject(objType, objName, change, famOld, famNew);
    obj.format_drift = guardFamilies(famOld, famNew);
    let findings: Finding[] = [];
    for (const rule of DRIFT_RULES) {
      if (rule.detector_key && DETECTOR_REGISTRY.has(rule.detector_key)) {
        for (const f of DETECTOR_REGISTRY.get(rule.detector_key)!(aligned, ctx)) findings.push(f);
      }
    }
    if (degraded !== null) {
      obj.not_audited_reason_en = degraded.reason_en;
      obj.not_audited_reason_de = degraded.reason_de;
      findings = applyDegradation(findings, degraded);
    }
    if (obj.format_drift.some((n) => n.downgrade)) { // spec 3d
      findings = findings.map((f) => downgradeFail(f));
    }
    const [kept, droppedHere] = applyPolicy(findings, config.policy_profile);
    obj.findings = kept;
    for (const d of droppedHere) {
      d.obj_name = objName;
    }
    dropped = droppedHere; // audit.policy_result.dropped.extend(dropped): in runAudit
    obj.containers = containerNotes(aligned);
  }
  obj.verdict = objectVerdict(obj.findings);
  if (degraded !== null && obj.verdict === "pass") {
    // Not audited is not the same as audited-and-clean: the object must surface.
    obj.verdict = "review";
  }
  return { object: obj, dropped };
}

/**
 * Audit one wave: the old and the new abapGit export of the same objects.
 *
 * The engine's public boundary (ruling R28): the config is first validated (validateWaveConfig, which
 * the reference's route does with `WaveConfig.model_validate_json`) and an invalid one ends the call
 * with EngineInputError("invalid_config"); then both archives are checked by validateArchive, the
 * old one first, with `limits` (DEFAULT_LIMITS unless given), and an archive it refuses ends the call
 * with its EngineInputError (`invalid_zip`, `upload_too_large`, `decompressed_too_large`,
 * `too_many_members` or `xml_doctype`, the text naming the part 'old' or 'new'); nothing is parsed
 * before both pass.
 * The reference does this in its HTTP route (`_ensure_readable_zip`) and its run_audit assumes
 * validated input; parseZip applies no limits itself. For every pair of archives the guard accepts,
 * the result is what the reference's run_audit returns, except `footer.app_version`, which is
 * ENGINE_VERSION; `footer.timestamp_utc` is "", as run_audit leaves it.
 *
 * The cost of the validation: each member is inflated twice, once by validateArchive and once by
 * parseZip.
 */
export function runAudit(
  oldZip: Uint8Array,
  newZip: Uint8Array,
  config: WaveConfig,
  limits: Readonly<ArchiveLimits> = DEFAULT_LIMITS,
): WaveAudit {
  const cfg = validateWaveConfig(config); // before the archives, as the reference's route does
  validateArchive(oldZip, "old", limits);
  validateArchive(newZip, "new", limits);
  const oldSide = parseZip(oldZip);
  const newSide = parseZip(newZip);
  const matches = matchObjects(oldSide, newSide); // [type, name, change, fam_old, fam_new][]
  const ctx: WaveContext = { moved_index: buildMovedIndex(newSide), moved_index_old: buildMovedIndex(oldSide) };
  const audit = newWaveAudit({ wave_name: cfg.wave_name, producer_declared: cfg.producer });
  audit.policy_result.profile_name = cfg.policy_profile;
  audit.footer = newAuditFooter({
    rule_catalog_version: CATALOG_VERSION,
    input_sha256_old: sha256Hex(oldZip),
    input_sha256_new: sha256Hex(newZip),
  });
  for (const match of matches) {
    const outcome = auditMatchedObject(match, ctx, cfg);
    for (const d of outcome.dropped) audit.policy_result.dropped.push(d);
    audit.objects.push(outcome.object);
  }
  // unknown types: inventoried once per path, never silently dropped (spec Decision 5). Unioned
  // across the two sides - a file present on both (every export carries at least a
  // `package.devc.xml`) would otherwise be inventoried twice and inflate every count.
  const unknownOld = new Set<string>(oldSide.unknown_files);
  const unknownNew = new Set<string>(newSide.unknown_files);
  const unknownAll = new Set<string>(unknownOld);
  for (const f of unknownNew) unknownAll.add(f);
  for (const f of sortedStr(unknownAll)) {
    let unknownChange: ObjectChange;
    if (unknownOld.has(f) && unknownNew.has(f)) {
      unknownChange = "unchanged"; // content is never read for these
    } else if (unknownOld.has(f)) {
      unknownChange = "deleted";
    } else {
      unknownChange = "new";
    }
    audit.objects.push(
      newObjectAudit({
        obj_type: "UNKNOWN",
        obj_name: f,
        change: unknownChange,
        verdict: "pass",
        not_audited_reason_en:
          "Object type outside the audit whitelist \u2014 inventoried, not audited",
        not_audited_reason_de:
          "Objekttyp au\u00dferhalb der Pr\u00fcf-Whitelist \u2014 inventarisiert, nicht gepr\u00fcft",
      }),
    );
  }
  // old_side.warnings + new_side.warnings + [n.note_en for o in audit.objects for n in o.format_drift]
  const warningsEn: string[] = [];
  const warningsDe: string[] = [];
  for (const w of oldSide.warnings) warningsEn.push(w);
  for (const w of newSide.warnings) warningsEn.push(w);
  for (const o of audit.objects) {
    for (const n of o.format_drift) warningsEn.push(n.note_en);
  }
  for (const w of oldSide.warnings_de) warningsDe.push(w);
  for (const w of newSide.warnings_de) warningsDe.push(w);
  for (const o of audit.objects) {
    for (const n of o.format_drift) warningsDe.push(n.note_de);
  }
  audit.footer.serializer_warnings_en = warningsEn;
  audit.footer.serializer_warnings_de = warningsDe;
  rollup(audit);
  return audit;
}

/**
 * Cap a finding **anchored in an undelivered file** at REVIEW, with the reason attached.
 *
 * Removal-class findings from those files are dropped before this runs; what remains (e.g. a new
 * suppression, a new COMMIT inside a SELECT loop) is still *observed* and must stay visible - but a
 * file we could only read in part cannot source a failure verdict. Findings anchored in files that
 * arrived intact never reach this function. Changes `f` and returns it, as the reference does.
 */
function degrade(f: Finding): Finding {
  if (f.severity === "fail") {
    f.severity = "review";
    f.detail_en = pyStrip(
      f.detail_en +
        (" [downgraded: this finding's source file is missing from the export or could not be " +
         "decoded \u2014 see the not-audited note for this object]"),
    );
    f.detail_de = pyStrip(
      f.detail_de +
        (" [abgestuft: die Quelldatei dieses Befunds fehlt im Export oder konnte nicht dekodiert " +
         "werden \u2014 siehe den Nicht-gepr\u00fcft-Hinweis zu diesem Objekt]"),
    );
  }
  return f;
}

/** FAIL to REVIEW on an object with serializer format drift (spec 3d). Changes `f` and returns it. */
function downgradeFail(f: Finding): Finding {
  if (f.severity === "fail") {
    f.severity = "review";
    f.detail_en = pyStrip(
      f.detail_en +
        (" [downgraded: serializer format drift on this object \u2014 re-export both sides with the " +
         "same abapGit version]"),
    );
    f.detail_de = pyStrip(
      f.detail_de +
        (" [abgestuft: Serializer-Format-Drift an diesem Objekt \u2014 beide Seiten mit derselben " +
         "abapGit-Version exportieren]"),
    );
  }
  return f;
}

/** `[c_note for c_note in _container_notes(aligned)]`: one ContainerNote per aligned container. */
function containerNotes(aligned: AlignedObject): ContainerNote[] {
  const notes: ContainerNote[] = [];
  for (const c of aligned.containers) {
    notes.push({ name: c.name, kind: c.kind, match: c.match });
  }
  return notes;
}
