// The single-object check and the archive fingerprint: the two functions of the public API that the
// reference does not have (Task 16).
//
// `checkObjectPair` audits one source file of one object, given as two strings. It is built so that
// its ObjectAudit is the one `runAudit` returns for the same object when the old and the new archive
// each hold exactly that one source file (no metadata XML, no other file): the two sides are
// ParsedSides with one family of one FileBlob, made the way parseZip makes them, the change kind is
// the object matcher's own (`matchObjects` runs on them), and the object is audited by
// `auditMatchedObject`, the body of runAudit's loop.
//
// `objectFileHashes` fingerprints, per object family of an archive, the family's files.
//
// Python semantics kept on purpose:
// - the file name is lower-cased with pyLower and the object name upper-cased with pyUpper, as
//   classifyFilename does when it reads a name back;
// - the files of a family are ordered by code point (sortedStr), not by UTF-16 unit;
// - the lookups of object types and escapes are Maps, never object literals.

import type { ObjectAudit } from "../models/audit";
import type { ObjType } from "../models/enums";
import { familyKey, type FileBlob, type ObjectFamily, type ParsedSide } from "../models/parsed";
import { hasLoneSurrogate, validateWaveConfig, type WaveConfig } from "../models/request";
import { classifyFilename } from "../parsers/filenameLogic";
import { decodeUtf8, parseZip } from "../parsers/zipReader";
import { EngineInputError } from "../util/errors";
import { pyLower, pyUpper, sortedStr } from "../util/pycompat";
import { sha256Hex } from "../util/sha256";
import { buildMovedIndex } from "./movedIndex";
import { matchObjects } from "./objectMatcher";
import { auditMatchedObject } from "./pipeline";

/** The result of a single-object check: the object's audit and a statement of what was (not) audited. */
export interface ObjectCheck {
  object: ObjectAudit;
  scope_note_en: string;
  scope_note_de: string;
}

const SCOPE_NOTE_EN =
  "Single-file check: only the given source was compared. Other files of the object (local includes, metadata) were not audited.";
const SCOPE_NOTE_DE =
  "Einzeldatei-Pr\u00fcfung: Nur der \u00fcbergebene Quelltext wurde verglichen. Weitere Dateien des Objekts (lokale Includes, Metadaten) wurden nicht gepr\u00fcft.";

/** The object types a source file can be checked for, and the middle part of the file name abapGit gives them. */
const CHECKABLE: ReadonlyMap<string, string> = new Map([
  ["PROG", "prog"],
  ["CLAS", "clas"],
  ["INTF", "intf"],
]);

/** The characters abapGit writes escaped in a file name (`%xx`), and "/" of a namespace, written "#". */
const NAME_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["%", "%25"],
  ["#", "%23"],
  [".", "%2e"],
  ["<", "%3c"],
  ["=", "%3d"],
  [">", "%3e"],
  ["?", "%3f"],
  ["/", "#"],
]);

const ENCODER = new TextEncoder();

function invalidName(): EngineInputError {
  return new EngineInputError(
    "invalid_object_name",
    "The object name cannot be written as an abapGit file name and read back as the same name.",
    "Der Objektname l\u00e4sst sich nicht als abapGit-Dateiname schreiben und als derselbe Name zur\u00fccklesen.",
  );
}

function invalidSource(): EngineInputError {
  return new EngineInputError(
    "invalid_source",
    "The source of a single-object check must be a string.",
    "Der Quelltext einer Einzelobjekt-Pr\u00fcfung muss eine Zeichenkette sein.",
  );
}

/**
 * The file name abapGit gives the main source of an object (`<name>.<type>.abap`, lower case, the
 * characters of NAME_ESCAPES escaped), with the object name classifyFilename reads back from it.
 * Throws invalid_object_name when the name cannot be written so that it is read back as itself,
 * upper-cased: a NUL (zipfile cuts a member name there), a name the reader takes for the AFF form
 * "(ns)name", or one that does not survive lower-casing and upper-casing.
 */
function fileNameFor(objType: ObjType, typePart: string, objName: string): [fileName: string, readBack: string] {
  if (typeof objName !== "string" || hasLoneSurrogate(objName) || objName.includes("\u0000")) throw invalidName();
  let stem = "";
  for (const ch of objName) stem += NAME_ESCAPES.get(ch) ?? ch;
  const fileName = `${pyLower(stem)}.${typePart}.abap`;
  const [t, readBack, role] = classifyFilename(fileName);
  if (t !== objType || role !== "main_abap" || readBack !== pyUpper(objName)) throw invalidName();
  return [fileName, readBack];
}

/** The ParsedSide parseZip would build for an archive with this one source file. */
function singleFileSide(objType: ObjType, objName: string, fileName: string, source: string): ParsedSide {
  if (typeof source !== "string") throw invalidSource();
  // The bytes are what the archive would hold (a lone surrogate is written as U+FFFD, a leading
  // U+FEFF as a byte order mark); the blob is decoded from those bytes, so text and raw agree.
  const raw = ENCODER.encode(source);
  const [text, hadBom, hadCrlf, hadFinalNewline, ok] = decodeUtf8(raw);
  const blob: FileBlob = {
    name: fileName,
    role: "main_abap",
    raw,
    text,
    decode_failed: !ok,
    had_bom: hadBom,
    had_crlf: hadCrlf,
    had_final_newline: hadFinalNewline,
  };
  const fam: ObjectFamily = {
    obj_type: objType,
    obj_name: objName,
    files: new Map([[fileName, blob]]),
    serializer: "",
    serializer_version: "",
    is_aff: false,
  };
  return {
    families: new Map([[familyKey(objType, objName), fam]]),
    unknown_files: [],
    starting_folder: "/src/",
    folder_logic: "PREFIX",
    warnings: [],
    warnings_de: [],
  };
}

/**
 * Audit one source file of one object, old against new, without archives.
 *
 * `objType` is PROG, CLAS or INTF; anything else (FUGR, UNKNOWN, a string that is no object type, a
 * non-string) throws EngineInputError("unsupported_object_type"). `objName` is written as the file
 * name abapGit would give the main source (`/NS/NAME` as `#ns#name`, "." as "%2e" and so on) and read
 * back by the same classifier the archive reader uses; the name in the result is what comes back, the
 * name upper-cased. A name that cannot be written and read back as itself throws "invalid_object_name",
 * a source that is not a string "invalid_source", a config that is not a WaveConfig "invalid_config"
 * (`config` undefined means the defaults). Nothing here limits the size of a source: a caller that
 * takes sources from users bounds them first.
 *
 * Consistency: the `object` returned equals, field for field, the ObjectAudit that `runAudit`
 * returns for the same object when both archives hold exactly this one source file under
 * `<name lower-case>.<type>.abap` and nothing else of the object, with the same config. Two
 * consequences of that: a source is the file's bytes, so a leading U+FEFF is the byte order mark of
 * the file (flagged, not part of the text) and a lone surrogate is the replacement character; and an
 * empty source is a present, empty file, so an empty old source against a non-empty new one is
 * "changed" (never "new"), and two equal sources, empty ones included, are "unchanged". The findings
 * the config's policy profile drops are not reported (the result has no place for them).
 *
 * The arguments are not changed and the result shares nothing with them; two calls with equal
 * arguments give equal results.
 */
export function checkObjectPair(
  objType: ObjType,
  objName: string,
  oldSource: string,
  newSource: string,
  config?: WaveConfig,
): ObjectCheck {
  const cfg = validateWaveConfig(config === undefined ? {} : config);
  const typePart = typeof objType === "string" ? CHECKABLE.get(objType) : undefined;
  if (typePart === undefined) {
    throw new EngineInputError(
      "unsupported_object_type",
      "Single-object checks support PROG, CLAS and INTF sources only.",
      "Einzelobjekt-Pr\u00fcfungen unterst\u00fctzen nur PROG-, CLAS- und INTF-Quelltexte.",
    );
  }
  const [fileName, name] = fileNameFor(objType, typePart, objName);
  const oldSide = singleFileSide(objType, name, fileName, oldSource);
  const newSide = singleFileSide(objType, name, fileName, newSource);
  const match = matchObjects(oldSide, newSide)[0]!; // one family on each side: one match, never new or deleted
  const outcome = auditMatchedObject(
    match,
    { moved_index: buildMovedIndex(newSide), moved_index_old: buildMovedIndex(oldSide) },
    cfg,
  );
  return { object: outcome.object, scope_note_en: SCOPE_NOTE_EN, scope_note_de: SCOPE_NOTE_DE };
}

const ZERO = Uint8Array.of(0);

/**
 * A fingerprint for every object family of an archive: the key is `${obj_type}:${obj_name}` (the
 * names parseZip gives, e.g. "PROG:ZDEMO" or "CLAS:/NS/CL_X"), the value the SHA-256, lower-case
 * hexadecimal, over the family's files in code-point order of the file name, each written as the file
 * name in UTF-8, one zero byte, the number of the file's bytes as decimal ASCII digits (no sign, no
 * leading zeros, "0" for an empty file), one zero byte, and the file's raw bytes (no byte after them).
 * A file name cannot hold a zero byte (the archive reader cuts names there), so the stream reads back
 * in one way only and two different file sets never give the same stream: contents may hold any bytes,
 * a zero byte and something that looks like the next file included, because the byte count says where
 * they end. A name with a zero byte is refused with `invalid_zip` rather than hashed.
 *
 * The value changes when a file is added to the object or removed from it, when the bytes of a file
 * change, and when a file's lower-cased base name changes (a file under another name is another file).
 * It does not change with the order of the archive's members, with the folder a member sits in (a
 * wrapper folder, a sub-folder of the starting folder; a member that leaves the starting folder is no
 * longer a file of the object, that is a removal), with the case of a member's name (the names are
 * lower-cased, as parseZip does), or with any other object in the archive. Unknown files (those parseZip
 * lists as `unknown_files`: names outside the object-type whitelist, the starting folder and
 * `.abapgit.xml` among them) are not objects and have no entry; an archive without an auditable object
 * gives an empty Map.
 *
 * Precondition: the archive has passed `validateArchive`. The function reads it with `parseZip`,
 * which applies no limits (a member that declares 4 GiB is read as declared), and throws what
 * `parseZip` throws (EngineInputError "invalid_zip") for an archive it cannot read.
 */
export function objectFileHashes(data: Uint8Array): Map<string, string> {
  const side = parseZip(data);
  const out = new Map<string, string>();
  for (const fam of side.families.values()) {
    const parts: Uint8Array[] = [];
    let length = 0;
    for (const name of sortedStr(fam.files.keys())) {
      if (name.includes("\u0000")) {
        throw new EngineInputError(
          "invalid_zip",
          "The archive holds a file name with a zero byte.",
          "Das Archiv enth\u00e4lt einen Dateinamen mit einem Nullbyte.",
        );
      }
      const raw = fam.files.get(name)!.raw;
      for (const part of [ENCODER.encode(name), ZERO, ENCODER.encode(String(raw.length)), ZERO, raw]) {
        parts.push(part);
        length += part.length;
      }
    }
    const joined = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
      joined.set(part, at);
      at += part.length;
    }
    out.set(`${fam.obj_type}:${fam.obj_name}`, sha256Hex(joined));
  }
  return out;
}
