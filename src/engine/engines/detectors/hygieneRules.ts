// Hygiene, restructuring and side-semantics detectors: DR-HYG-001, DR-HYG-002, DR-STR-001,
// DR-OBJ-001, DR-OBJ-002, the new-object half of DR-SUP-001 and DR-MET-001
// (app/engines/detectors/hygiene_rules.py).
//
// Six registered keys, none of them statement-pair rules (the reference's module docstring is the
// authority; in short):
// - `hyg_encoding`: abapGit's encoding contract is a *format* property of a file, checked per file
//   of the object (the new side's family, the old one's for a deleted object);
// - `hyg_family`: the test-classes include is compared by raw line count, not by parsing it;
// - `str_renamed`: flags containers the alignment could only pair by content similarity; it reads
//   nothing but the container's match kind;
// - `side_deleted`: a deleted object has no statement pairs, so it inventories the old side: every
//   deleted object gets a REVIEW, with or without security statements, and the ENQUEUE/DEQUEUE
//   category deliberately covers `DEQUEUE_` as well; a new object reports the suppressions it
//   introduces (the new-object half of DR-SUP-001, REVIEW only);
// - `side_new` (DR-OBJ-002, catalog 2026-11-29.1): a new object has no old state, so no two-state
//   rule compared anything in it; it is reported for review with an inventory of what its source
//   does, the mirror image of `side_deleted`;
// - `met_changed`: structural diff of the children of `<asx:values>` of the metadata XML, except
//   FUNCTIONS (owned by DR-SIG-001).
//
// Python semantics kept on purpose:
// - `sorted(fam.files)` is the file keys in code-point order (`sortedStr`), `sorted({...})` of the
//   security categories and `sorted(first_seen)` likewise; `fam.files[name]` is a `Map` lookup;
// - `text.splitlines()` is `pySplitLines` (it splits on far more than "\n", and a trailing line
//   break yields no empty last element), `text.strip()` is `pyStrip` (Python's whitespace set),
//   `stmt.raw.upper()` is `pyUpper`; `not text.strip()` is "stripped text is empty";
// - the shrink test is `new_lines < old_lines * 0.5` in floating point, the line counts are
//   integers and print as such;
// - `{child.tag: child for child in values if ...}` keeps the first position of a tag and the last
//   element of it: `Map.set` on an existing key does the same;
// - `first_seen.setdefault(ident, (name, stmt))` keeps the first statement per identifier;
// - `blob.role is role` and `obj.change is ObjectChange.X` compare the enum's string value; nothing
//   in this module compares or searches objects by identity or by value;
// - `elem.attrib` is a `Map`, and an XML tag such as `constructor` cannot hit a prototype key;
// - `_values_children` and `_canon` on a parse error: `except ET.ParseError` is `XmlParseError`.
//
// None of the detectors reads the wave context (`ctx` in the reference); their functions take the
// aligned object only, which is still a `Detector`.
//
// Deviations from the reference, documented in docs/build-record/progress.md:
// - `_canon` recurses once per nesting level and raises an uncaught `RecursionError` on deeply
//   nested metadata, which aborts the whole audit. `canonEqual` compares the same fingerprints
//   with an explicit stack, so that it returns its answer at any depth (see its comment);
// - xml.ts reads a document with a DOCTYPE as a parse error, where ElementTree parses it: such a
//   metadata file yields no finding here (a parse error returns an empty list). Through runAudit
//   none arrives: validateArchive refuses an archive with a DOCTYPE in any XML file ("xml_doctype").

import { lex } from "../../lang/lexer";
import { sureDbKey } from "../../lang/whereClause";
import { newEvidence, newFinding, type Finding } from "../../models/audit";
import type { FileRole, FindingSeverity, MatchConfidence } from "../../models/enums";
import type { Statement } from "../../models/lexcore";
import type { FileBlob, ObjectFamily } from "../../models/parsed";
import { find, parseXml, type XmlElement } from "../../parsers/xml";
import { RULES_BY_ID } from "../../rules/catalogs";
import { XmlParseError } from "../../util/errors";
import { pySplit, pySplitLines, pyStrip, pyUpper, sortedStr } from "../../util/pycompat";
import type { AlignedObject } from "../align";
import { register } from "./registry";

/** `{http://www.sap.com/abapxml}values`, an ElementTree tag (`XmlElement.tag` is written the same way). */
const ASX_VALUES = "{http://www.sap.com/abapxml}values";

/**
 * Roles holding real ABAP statements - excludes metadata/screen/i18n files, which the lexer was
 * never meant to see.
 */
const ABAP_SOURCE_ROLES: ReadonlySet<FileRole> = new Set<FileRole>([
  "main_abap",
  "locals_def",
  "locals_imp",
  "macros",
  "testclasses",
  "fm_abap",
  "include_abap",
]);

const SHRINK_RATIO = 0.5;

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

// --- statement quotation --------------------------------------------------------------

/** Longest single-line statement quotation embedded in a detail sentence. */
const QUOTE_LIMIT = 120;

/** Quotation marks per language: English U+201C/U+201D, German U+201E/U+201C. */
const QUOTES_EN: readonly [string, string] = ["\u201c", "\u201d"];
const QUOTES_DE: readonly [string, string] = ["\u201e", "\u201c"];

/**
 * `_quoted(raw, quotes, limit)`: a (possibly multi-line) ABAP statement as a one-line quotation.
 *
 * Whitespace runs collapse to single spaces (`" ".join(raw.split())`), an over-long statement is
 * cut at a word boundary with an ellipsis, the result is wrapped in the language's quotation marks.
 * Every length and index here counts code points, as in Python: the cut may not split a surrogate
 * pair, and a character outside the Basic Multilingual Plane counts once.
 */
function quoted(raw: string, quotes: readonly [string, string] = QUOTES_EN, limit: number = QUOTE_LIMIT): string {
  let collapsed = pySplit(raw).join(" ");
  // `len(collapsed) > limit`, then `collapsed[:limit]`: the first `limit` code points are read, and a
  // `limit + 1`-th one means "over the limit" - no array of every code point of a long statement.
  const head: string[] = [];
  let over = false;
  for (const ch of collapsed) {
    if (head.length === limit) {
      over = true;
      break;
    }
    head.push(ch);
  }
  if (over) {
    const cut = head.lastIndexOf(" "); // `head.rfind(" ")`, -1 when there is no space
    // `(head[:cut] if cut > limit // 2 else head).rstrip() + "..."`. `collapsed` neither starts nor
    // ends with whitespace and holds no whitespace but single spaces, so `pyStrip` (both ends) is
    // `rstrip` here.
    const kept = cut > Math.floor(limit / 2) ? head.slice(0, cut) : head;
    collapsed = pyStrip(kept.join("")) + "\u2026";
  }
  return `${quotes[0]}${collapsed}${quotes[1]}`;
}

/** `_find_role`: the first blob of the role in file-key order, or null. */
function findRole(fam: ObjectFamily, role: FileRole): FileBlob | null {
  for (const name of sortedStr(fam.files.keys())) {
    const blob = fam.files.get(name)!;
    if (blob.role === role) {
      return blob;
    }
  }
  return null;
}

// --- DR-HYG-001: file encoding deviation --------------------------------------------------

/** `_encoding_issues`: the English and the German phrases of every deviation of one file. */
function encodingIssues(blob: FileBlob): [string[], string[]] {
  const en: string[] = [];
  const de: string[] = [];
  if (blob.name.endsWith(".abap")) {
    if (blob.had_bom) {
      en.push("carries a byte-order mark (BOM); abapGit .abap files must be UTF-8 without BOM");
      de.push("enth\u00e4lt eine Byte-Order-Mark (BOM); abapGit-.abap-Dateien m\u00fcssen BOM-frei (UTF-8 ohne BOM) sein");
    }
    if (blob.had_crlf) {
      en.push("uses CRLF line endings instead of LF");
      de.push("verwendet CRLF-Zeilenenden statt LF");
    }
    if (!blob.had_final_newline) {
      en.push("is missing the final newline");
      de.push("hat keine abschlie\u00dfende Newline");
    }
  } else if (blob.name.endsWith(".xml")) {
    if (!blob.had_bom) {
      en.push("is missing the required UTF-8 BOM");
      de.push("hat die erforderliche UTF-8-BOM nicht");
    }
    if (blob.had_crlf) {
      en.push("uses CRLF line endings instead of LF");
      de.push("verwendet CRLF-Zeilenenden statt LF");
    }
  }
  return [en, de];
}

export function detectEncodingDeviation(obj: AlignedObject): Finding[] {
  const fam = obj.family_new !== null ? obj.family_new : obj.family_old;
  if (fam === null) {
    return [];
  }
  const findings: Finding[] = [];
  for (const name of sortedStr(fam.files.keys())) {
    const blob = fam.files.get(name)!;
    const [issuesEn, issuesDe] = encodingIssues(blob);
    if (issuesEn.length === 0) {
      continue;
    }
    findings.push(
      mk("DR-HYG-001", obj, {
        detail_en: `${name}: ${issuesEn.join("; ")}.`,
        detail_de: `${name}: ${issuesDe.join("; ")}.`,
        file: name,
      }),
    );
  }
  return findings;
}
register("hyg_encoding", detectEncodingDeviation);

// --- DR-HYG-002: testclasses vanished or shrunk ---------------------------------------------

export function detectTestclassesShrunk(obj: AlignedObject): Finding[] {
  if (obj.family_old === null || obj.family_new === null) {
    return [];
  }
  const oldBlob = findRole(obj.family_old, "testclasses");
  if (oldBlob === null || pyStrip(oldBlob.text) === "") {
    return [];
  }
  const oldLines = pySplitLines(oldBlob.text).length;
  const newBlob = findRole(obj.family_new, "testclasses");
  if (newBlob === null) {
    return [
      mk("DR-HYG-002", obj, {
        detail_en:
          `Test-classes include ${oldBlob.name} for ${obj.obj_name} is present in the old export ` +
          "but missing in the new export.",
        detail_de:
          `Testklassen-Include ${oldBlob.name} f\u00fcr ${obj.obj_name} ist im Altstand ` +
          "vorhanden, fehlt aber im Neustand.",
        old_ex: oldBlob.text,
        file: oldBlob.name,
      }),
    ];
  }
  const newLines = pySplitLines(newBlob.text).length;
  if (newLines < oldLines * SHRINK_RATIO) {
    return [
      mk("DR-HYG-002", obj, {
        detail_en:
          `Test-classes include ${newBlob.name} for ${obj.obj_name} shrank from ${oldLines} to ` +
          `${newLines} lines (below 50% of the old size).`,
        detail_de:
          `Testklassen-Include ${newBlob.name} f\u00fcr ${obj.obj_name} ist von ${oldLines} auf ` +
          `${newLines} Zeilen geschrumpft (unter 50% des Altstands).`,
        old_ex: oldBlob.text,
        new_ex: newBlob.text,
        file: newBlob.name,
      }),
    ];
  }
  return [];
}
register("hyg_family", detectTestclassesShrunk);

// --- DR-STR-001: container paired by content similarity only ------------------------------

export function detectContainerRestructured(obj: AlignedObject): Finding[] {
  const findings: Finding[] = [];
  for (const container of obj.containers) {
    if (container.match !== "renamed") {
      continue;
    }
    const oldName = container.old !== null ? container.old.name : "?";
    const newName = container.new !== null ? container.new.name : "?";
    findings.push(
      mk("DR-STR-001", obj, {
        detail_en:
          `${container.kind} ${newName} in ${obj.obj_name} was paired with old ${container.kind} ` +
          `${oldName} by content similarity only \u2014 statement rules inside it cannot reach ` +
          "FAIL; verify the restructuring manually.",
        detail_de:
          `${container.kind} ${newName} in ${obj.obj_name} wurde nur \u00fcber ` +
          `Inhalts\u00e4hnlichkeit mit dem alten ${container.kind} ${oldName} gepaart \u2014 ` +
          "Statement-Regeln darin k\u00f6nnen nicht FAIL erreichen; Restrukturierung manuell " +
          "pr\u00fcfen.",
        file: container.file,
        tags: [`container:${newName}`],
      }),
    );
  }
  return findings;
}
register("str_renamed", detectContainerRestructured);

// --- DR-OBJ-001 / DR-SUP-001 (new-object half): deleted/new object side semantics ---------

/**
 * `_lexed_statements`: (filename, Statement) pairs from every ABAP-source blob in the family.
 *
 * Deterministic: files sorted by name, statements in each file in lex (line) order.
 */
function lexedStatements(fam: ObjectFamily): [string, Statement][] {
  const out: [string, Statement][] = [];
  for (const name of sortedStr(fam.files.keys())) {
    const blob = fam.files.get(name)!;
    if (!ABAP_SOURCE_ROLES.has(blob.role) || blob.text === "") {
      continue;
    }
    for (const stmt of lex(blob.text)) {
      out.push([name, stmt]);
    }
  }
  return out;
}

function securityCategory(stmt: Statement): string | null {
  // EXEC SQL...ENDEXEC collapses into one opaque=True statement (lexer) so that no rule ever
  // reasons about native SQL - a table/column/literal/comment inside it that happens to spell
  // "ENQUEUE_" must never be read as a real lock call. The keyword-based AUTHORITY-CHECK/COMMIT
  // checks are already opaque-safe (an opaque statement's keyword is always "EXEC"), but the
  // ENQUEUE_/DEQUEUE_ check is a raw-substring test and needs the explicit guard.
  if (stmt.opaque) {
    return null;
  }
  if (stmt.keyword === "AUTHORITY-CHECK") {
    return "AUTHORITY-CHECK";
  }
  const rawUpper = pyUpper(stmt.raw);
  if (rawUpper.includes("ENQUEUE_") || rawUpper.includes("DEQUEUE_")) {
    return "ENQUEUE/DEQUEUE";
  }
  if (stmt.keyword === "COMMIT") {
    return "COMMIT WORK";
  }
  return null;
}

/**
 * `_deleted_security_inventory`: DR-OBJ-001 - every deleted object, with or without security
 * statements (spec Decision 12 and 5d are unconditional: the REVIEW is owed to the deletion itself,
 * the inventory is what the finding carries).
 */
function deletedSecurityInventory(obj: AlignedObject): Finding[] {
  if (obj.family_old === null) {
    return [];
  }
  const matches: [string, Statement, string][] = [];
  for (const [name, stmt] of lexedStatements(obj.family_old)) {
    const cat = securityCategory(stmt);
    if (cat !== null) {
      matches.push([name, stmt, cat]);
    }
  }
  if (matches.length === 0) {
    return [
      mk("DR-OBJ-001", obj, {
        detail_en:
          `Object ${obj.obj_name} was deleted in this wave. No security-relevant statements ` +
          "(AUTHORITY-CHECK, ENQUEUE/DEQUEUE, COMMIT WORK) were found in its old source \u2014 " +
          "verify that the functionality itself is genuinely obsolete and that no caller remains.",
        detail_de:
          `Objekt ${obj.obj_name} wurde in dieser Welle gel\u00f6scht. Im Altstand wurden keine ` +
          "sicherheitsrelevanten Anweisungen (AUTHORITY-CHECK, ENQUEUE/DEQUEUE, COMMIT WORK) " +
          "gefunden \u2014 pr\u00fcfen, ob die Funktionalit\u00e4t wirklich entbehrlich ist und " +
          "kein Aufrufer zur\u00fcckbleibt.",
      }),
    ];
  }
  const categories = sortedStr(new Set(matches.map(([, , cat]) => cat)));
  const [firstFile, firstStmt] = matches[0]!;
  const detailEn =
    `Deleted object ${obj.obj_name} contained ${categories.join(", ")} statement(s) in its old ` +
    `source (e.g. ${quoted(firstStmt.raw)} in ${firstFile}) \u2014 verify their responsibilities ` +
    "moved with the functionality.";
  const detailDe =
    `Das gel\u00f6schte Objekt ${obj.obj_name} enthielt im Altstand ` +
    `${categories.join(", ")}-Anweisung(en) (z. B. ${quoted(firstStmt.raw, QUOTES_DE)} in ` +
    `${firstFile}) \u2014 pr\u00fcfen, ob deren Verantwortung mit der Funktionalit\u00e4t ` +
    "umgezogen ist.";
  return [
    mk("DR-OBJ-001", obj, {
      detail_en: detailEn,
      detail_de: detailDe,
      old_ex: firstStmt.raw,
      file: firstFile,
      line: firstStmt.line_start,
    }),
  ];
}

function newObjectSuppressions(obj: AlignedObject): Finding[] {
  if (obj.family_new === null) {
    return [];
  }
  const firstSeen = new Map<string, [string, Statement]>();
  for (const [name, stmt] of lexedStatements(obj.family_new)) {
    for (const ident of [...stmt.pragmas, ...stmt.pseudo_comments]) {
      // `first_seen.setdefault(ident, (name, stmt))`
      if (!firstSeen.has(ident)) {
        firstSeen.set(ident, [name, stmt]);
      }
    }
  }
  const findings: Finding[] = [];
  for (const ident of sortedStr(firstSeen.keys())) {
    const [name, stmt] = firstSeen.get(ident)!;
    findings.push(
      mk("DR-SUP-001", obj, {
        sev: "review",
        detail_en:
          `New object ${obj.obj_name} introduces suppression ${ident} in ${name} \u2014 no old ` +
          "state to compare against, so this can never reach FAIL.",
        detail_de:
          `Neues Objekt ${obj.obj_name} f\u00fchrt Unterdr\u00fcckung ${ident} in ${name} ein ` +
          "\u2014 kein Altstand zum Vergleich vorhanden, daher nie FAIL-f\u00e4hig.",
        new_ex: stmt.raw,
        file: name,
        line: stmt.line_start,
        tags: [`sup:${ident}`],
      }),
    );
  }
  return findings;
}

export function detectDeletedSecurityInventory(obj: AlignedObject): Finding[] {
  if (obj.change === "deleted") {
    return deletedSecurityInventory(obj);
  }
  if (obj.change === "new") {
    return newObjectSuppressions(obj);
  }
  return [];
}
register("side_deleted", detectDeletedSecurityInventory);

// --- DR-OBJ-002: new object, no old state ---------------------------------------------------

/** Open-SQL statement kinds that change database content. */
const DB_CHANGE_KINDS: ReadonlySet<string> = new Set(["INSERT", "UPDATE", "MODIFY", "DELETE"]);

/** Inventory category -> German label. The security categories keep their ABAP spelling. */
const NEW_CATEGORY_DE: ReadonlyMap<string, string> = new Map([
  ["database change", "Datenbank\u00e4nderung"],
  ["native SQL", "natives SQL"],
]);

/**
 * `_new_object_category`: what a statement of a new object is inventoried as, or null. Native SQL
 * (one opaque statement per `EXEC SQL ... ENDEXEC`), the three security categories of the
 * deleted-object inventory, and Open-SQL statements that change database content in a form
 * `sureDbKey` accepts: not dynamic SQL, and not the forms shared with internal tables.
 */
function newObjectCategory(stmt: Statement): string | null {
  if (stmt.opaque) {
    return "native SQL";
  }
  const category = securityCategory(stmt);
  if (category !== null) {
    return category;
  }
  const key = sureDbKey(stmt);
  if (key !== null && DB_CHANGE_KINDS.has(key[0])) {
    return "database change";
  }
  return null;
}

/**
 * DR-OBJ-002 - every new object is reviewed; the inventory is what the finding carries. The
 * inventory says only what it knows: a source that could not be decoded, or an object exported
 * without ABAP source, is reported as such and never as "nothing found".
 */
export function detectNewObject(obj: AlignedObject): Finding[] {
  if (obj.change !== "new" || obj.family_new === null) {
    return [];
  }
  const fam = obj.family_new;
  const matches: [string, Statement, string][] = [];
  for (const [name, stmt] of lexedStatements(fam)) {
    const category = newObjectCategory(stmt);
    if (category !== null) {
      matches.push([name, stmt, category]);
    }
  }
  // `[fam.files[name] for name in sorted(fam.files) if fam.files[name].role in _ABAP_SOURCE_ROLES]`
  const sources: FileBlob[] = [];
  for (const name of sortedStr(fam.files.keys())) {
    const blob = fam.files.get(name)!;
    if (ABAP_SOURCE_ROLES.has(blob.role)) {
      sources.push(blob);
    }
  }
  const unreadable = sources.filter((blob) => blob.decode_failed).map((blob) => blob.name);
  let detailEn =
    `Object ${obj.obj_name} is new in this wave: it has no old state, so no ` +
    "drift rule compared anything in it.";
  let detailDe =
    `Objekt ${obj.obj_name} ist in dieser Welle neu: es hat keinen Altstand, ` +
    "daher hat keine Drift-Regel darin etwas verglichen.";
  let newEx = "";
  let file = "";
  let line = 0;
  if (matches.length > 0) {
    const categories = sortedStr(new Set(matches.map(([, , category]) => category)));
    const categoriesDe = categories.map((category) => NEW_CATEGORY_DE.get(category) ?? category);
    const [firstFile, firstStmt] = matches[0]!;
    file = firstFile;
    newEx = firstStmt.raw;
    line = firstStmt.line_start;
    detailEn +=
      " Its source contains statements of these classes: " +
      `${categories.join(", ")} (e.g. ${quoted(firstStmt.raw)} in ${file}).`;
    detailDe +=
      " Sein Quelltext enth\u00e4lt Anweisungen dieser Klassen: " +
      `${categoriesDe.join(", ")} (z. B. ` +
      `${quoted(firstStmt.raw, QUOTES_DE)} in ${file}).`;
  } else if (unreadable.length > 0) {
    // nothing was read: no claim about its content
  } else if (!sources.some((blob) => blob.text !== "")) {
    // `not any(blob.text for blob in sources)`
    detailEn += " The export holds no ABAP source for it, so nothing in it was inventoried.";
    detailDe += " Der Export enth\u00e4lt keinen ABAP-Quelltext dazu, daher wurde darin nichts " + "inventarisiert.";
  } else {
    detailEn +=
      " No statement of the classes this audit inventories was found in its " +
      "source (database changes in static Open SQL, COMMIT WORK, " +
      "AUTHORITY-CHECK, ENQUEUE/DEQUEUE, native SQL). Dynamic SQL and " +
      "statement forms shared with internal tables are not inventoried.";
    detailDe +=
      " In seinem Quelltext wurde keine Anweisung der Klassen gefunden, die " +
      "diese Pr\u00fcfung inventarisiert (Datenbank\u00e4nderungen in statischem Open " +
      "SQL, COMMIT WORK, AUTHORITY-CHECK, ENQUEUE/DEQUEUE, natives SQL). " +
      "Dynamisches SQL und Anweisungsformen, die auch f\u00fcr interne Tabellen " +
      "gelten, werden nicht inventarisiert.";
  }
  if (unreadable.length > 0) {
    const names = unreadable.join(", ");
    detailEn += ` These files could not be read (not valid UTF-8) and were not inventoried: ${names}.`;
    detailDe +=
      " Diese Dateien konnten nicht gelesen werden (kein g\u00fcltiges UTF-8) und " +
      `wurden nicht inventarisiert: ${names}.`;
  }
  return [
    mk("DR-OBJ-002", obj, {
      detail_en: detailEn + " Review it as new code.",
      detail_de: detailDe + " Als neuen Code pr\u00fcfen.",
      new_ex: newEx,
      file,
      line,
    }),
  ];
}
register("side_new", detectNewObject);

// --- DR-MET-001: non-rule-bearing metadata XML differs -------------------------------------

/** `_values_children`: direct children of `<asx:values>`, excluding FUNCTIONS (owned by DR-SIG-001). */
function valuesChildren(text: string): Map<string, XmlElement> {
  const root = parseXml(text);
  const values = find(root, `.//${ASX_VALUES}`);
  if (values === null) {
    return new Map();
  }
  const out = new Map<string, XmlElement>();
  for (const child of values.children) {
    if (child.tag !== "FUNCTIONS") {
      out.set(child.tag, child);
    }
  }
  return out;
}

/** The attributes of two elements are the same set of (name, value) pairs. */
function sameAttributes(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, value] of a) {
    if (b.get(key) !== value) {
      return false;
    }
  }
  return true;
}

/**
 * `_canon(a) != _canon(b)`, negated: whether two elements have the same structural fingerprint.
 *
 * The reference's `_canon(elem)` is the tuple `(elem.tag, tuple(sorted(elem.attrib.items())),
 * (elem.text or "").strip(), tuple(_canon(c) for c in elem))`: the tag, the attributes as sorted
 * (name, value) pairs, the text stripped of Python whitespace, and the children's fingerprints in
 * document order. The tail is not part of it, nor are comments and processing instructions (the
 * tree builder drops them); two fingerprints are equal when the tags are equal, the sorted attribute
 * lists are equal (keys are unique, so: the same attributes with the same values), the stripped
 * texts are equal and the child lists have the same length and equal fingerprints pairwise.
 *
 * Deviation: `_canon` recurses once per nesting level and raises an uncaught `RecursionError`
 * between nesting depths 300 and 600 (the build record has the measured figure), which aborts the
 * whole audit. This is the same comparison over pairs of elements with an explicit stack, so that
 * it returns its answer at any depth: where the reference answers, so does the port, identically;
 * where the reference crashes, the port returns the comparison result. Fingerprint equality is
 * decided node by node and does not depend on the order the nodes are visited in.
 */
function canonEqual(a: XmlElement, b: XmlElement): boolean {
  const pending: [XmlElement, XmlElement][] = [[a, b]];
  while (pending.length > 0) {
    const [x, y] = pending.pop()!;
    if (
      x.tag !== y.tag ||
      !sameAttributes(x.attrib, y.attrib) ||
      pyStrip(x.text ?? "") !== pyStrip(y.text ?? "") ||
      x.children.length !== y.children.length
    ) {
      return false;
    }
    for (let i = 0; i < x.children.length; i++) {
      pending.push([x.children[i]!, y.children[i]!]);
    }
  }
  return true;
}

export function detectMetadataChanged(obj: AlignedObject): Finding[] {
  if (obj.family_old === null || obj.family_new === null) {
    return [];
  }
  const oldBlob = findRole(obj.family_old, "metadata_xml");
  const newBlob = findRole(obj.family_new, "metadata_xml");
  if (oldBlob === null || newBlob === null) {
    return [];
  }
  if (oldBlob.text === "" || newBlob.text === "") {
    return [];
  }
  let oldChildren: Map<string, XmlElement>;
  let newChildren: Map<string, XmlElement>;
  try {
    oldChildren = valuesChildren(oldBlob.text);
    newChildren = valuesChildren(newBlob.text);
  } catch (error) {
    if (error instanceof XmlParseError) {
      return [];
    }
    throw error;
  }
  // `sorted(tag for tag in {*old_children, *new_children} if ...)`
  const names = sortedStr(
    [...new Set([...oldChildren.keys(), ...newChildren.keys()])].filter(
      (tag) =>
        !oldChildren.has(tag) ||
        !newChildren.has(tag) ||
        !canonEqual(oldChildren.get(tag)!, newChildren.get(tag)!),
    ),
  );
  if (names.length === 0) {
    return [];
  }
  return [
    mk("DR-MET-001", obj, {
      detail_en:
        `Metadata XML for ${obj.obj_name} (${newBlob.name}) differs in: ${names.join(", ")}.`,
      detail_de:
        `Metadaten-XML f\u00fcr ${obj.obj_name} (${newBlob.name}) unterscheidet sich in: ` +
        `${names.join(", ")}.`,
      file: newBlob.name,
    }),
  ];
}
register("met_changed", detectMetadataChanged);
