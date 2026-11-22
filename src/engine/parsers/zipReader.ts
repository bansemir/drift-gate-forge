// abapGit ZIP reader (app/parsers/zip_reader.py): one archive into a ParsedSide of object families.
// The archive itself is read by archiveGuard.ts the way zipfile reads it: the name list is the
// central directory in order, duplicates included, and reading a name returns its last member.
//
// Python semantics kept on purpose:
// - `raw.startswith(BOM)` strips exactly one leading byte order mark; `body.decode("utf-8")` is
//   strict (TextDecoder with fatal, ignoreBOM keeps a second U+FEFF in the text);
// - `n.split("/", 1)[0]` is the text before the first "/", `rsplit("/", 1)[-1]` the text after the
//   last one (the whole string when there is none), `tag.split("}")[-1]` the text after the last "}";
// - `.lower()` is pyLower, `.strip("/")` is pyStrip(s, "/");
// - slicing by `len(prefix)` follows a `startswith(prefix)` test, so the UTF-16 length cuts at the
//   same place as Python's code-point length;
// - `if sf:`, `if serializer:` and `... and text` are false for None and for "".
// Known difference inherited from xml.ts: a document with a DOCTYPE is an XmlParseError, so its
// metadata would be read here as unparsable (see the Task 7 build record). runAudit never gets that
// far with one: validateArchive refuses an archive with a DOCTYPE in any XML file ("xml_doctype").

import type { FileRole, ObjType } from "../models/enums";
import { familyKey, type FileBlob, type ParsedSide } from "../models/parsed";
import { XmlParseError } from "../util/errors";
import { pyLower, pyStrip } from "../util/pycompat";
import { indexByName, readBudget, readCentralDirectory, readMember, type ZipMember } from "./archiveGuard";
import { classifyFilename } from "./filenameLogic";
import { findText, parseXml, type XmlElement } from "./xml";

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Decode raw bytes as UTF-8, reporting BOM/CRLF/final-newline flags and decode success.
 *
 * Returns [text, had_bom, had_crlf, had_final_newline, ok]. `ok` is false only when the bytes are
 * not valid UTF-8; a legitimately empty file decodes to text "" with ok true.
 */
export function decodeUtf8(
  raw: Uint8Array,
): [text: string, had_bom: boolean, had_crlf: boolean, had_final_newline: boolean, ok: boolean] {
  const hadBom = raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
  const body = hadBom ? raw.subarray(3) : raw;
  let text: string;
  try {
    text = UTF8.decode(body);
  } catch {
    return ["", hadBom, false, true, false];
  }
  const hadCrlf = text.includes("\r\n");
  const hadFinalNewline = text !== "" ? text.endsWith("\n") : true;
  return [text, hadBom, hadCrlf, hadFinalNewline, true];
}

/** If every entry shares one top-level folder, return that folder name (no slashes), else "". */
function stripWrapper(names: readonly string[]): string {
  const topFolders = new Set<string>();
  for (const n of names) {
    const slash = n.indexOf("/");
    if (slash < 0) {
      return ""; // a root-level file - no single wrapper folder
    }
    topFolders.add(n.slice(0, slash));
  }
  if (topFolders.size === 1) {
    return topFolders.values().next().value!;
  }
  return "";
}

/** ET.fromstring(text), or null where the reference catches ET.ParseError. */
function parseXmlOrNull(text: string): XmlElement | null {
  try {
    return parseXml(text);
  } catch (e) {
    if (e instanceof XmlParseError) return null;
    throw e;
  }
}

/**
 * Extract [STARTING_FOLDER, FOLDER_LOGIC, ok] from .abapgit.xml content.
 *
 * Defaults + ok=false on parse failure (e.g. empty or malformed XML).
 */
function readDotAbapgit(text: string): [string, string, boolean] {
  let startingFolder = "/src/";
  let folderLogic = "PREFIX";
  const root = parseXmlOrNull(text);
  if (root === null) {
    return [startingFolder, folderLogic, false];
  }
  const sf = findText(root, ".//STARTING_FOLDER");
  if (sf) {
    startingFolder = sf;
  }
  const fl = findText(root, ".//FOLDER_LOGIC");
  if (fl && (fl === "PREFIX" || fl === "FULL" || fl === "MIXED")) {
    folderLogic = fl;
  }
  return [startingFolder, folderLogic, true];
}

/** A member's bytes, and what was computed from them: decodeUtf8, and ET.fromstring of the text. */
interface MemberData {
  raw: Uint8Array;
  decoded?: ReturnType<typeof decodeUtf8>;
  root?: XmlElement | null;
}

/** rsplit("/", 1)[-1]: the text after the last "/", or all of it. */
const afterLastSlash = (s: string): string => s.slice(s.lastIndexOf("/") + 1);

/**
 * `parse_zip(data)`: one abapGit archive as a ParsedSide. Precondition: call `validateArchive` first;
 * it applies no limits itself (a member that declares 4 GiB is read as declared). `runAudit` does both.
 */
export function parseZip(data: Uint8Array): ParsedSide {
  const side: ParsedSide = {
    families: new Map(),
    unknown_files: [],
    starting_folder: "/src/",
    folder_logic: "PREFIX",
    warnings: [],
    warnings_de: [],
  };
  const members = readCentralDirectory(data);
  const byName = indexByName(members);
  // zf.read(name) returns the last member with that name. A name listed twice is read, decoded and
  // parsed twice by the reference, with the same results; here each member is read, decoded and
  // parsed once, so that duplicate entries cost no more than listing them. (The duplicates' blobs
  // replace one another under one key, so the shared bytes are not observable.)
  const cache = new Map<ZipMember, MemberData>();
  const budget = readBudget(data); // one for the whole call; see ReadBudget
  const read = (name: string): MemberData => {
    const m = byName.get(name)!;
    let entry = cache.get(m);
    if (entry === undefined) {
      entry = { raw: readMember(data, m, budget) };
      cache.set(m, entry);
    }
    return entry;
  };
  const names = members.map((m) => m.name).filter((n) => !n.endsWith("/"));

  let wrapper = stripWrapper(names);
  let wrapperPrefix = wrapper ? `${wrapper}/` : "";

  // Locate .abapgit.xml relative to the *candidate* wrapper, so the real starting
  // folder can be resolved before deciding whether the candidate wrapper is
  // genuinely a wrapper - or is in fact the starting folder itself (e.g. a ZIP
  // that contains only the `src/` folder, no project root above it, and no
  // .abapgit.xml at all: blindly stripping "src" as a "wrapper" would rewrite
  // every path to a bare basename and silently discard the entire side).
  const dotgitEntry = names.find((n) => n === `${wrapperPrefix}.abapgit.xml`) ?? null;

  let startingFolder = "/src/";
  let folderLogic = "PREFIX";
  let dotgitSeen = false;
  if (dotgitEntry !== null) {
    dotgitSeen = true;
    const dotgit = read(dotgitEntry);
    dotgit.decoded ??= decodeUtf8(dotgit.raw);
    const [text, , , , decodedOk] = dotgit.decoded;
    if (decodedOk) {
      let parsedOk: boolean;
      [startingFolder, folderLogic, parsedOk] = readDotAbapgit(text);
      if (!parsedOk) {
        side.warnings.push("Could not parse .abapgit.xml \u2014 using defaults.");
        side.warnings_de.push(
          "'.abapgit.xml' konnte nicht geparst werden \u2014 Standardwerte werden verwendet.",
        );
      }
    } else {
      side.warnings.push("Could not decode .abapgit.xml \u2014 using defaults.");
      side.warnings_de.push(
        "'.abapgit.xml' konnte nicht dekodiert werden \u2014 Standardwerte werden verwendet.",
      );
    }
  }

  const startSegment = pyLower(pyStrip(startingFolder, "/"));
  if (wrapper && pyLower(wrapper) === startSegment) {
    // The candidate "wrapper" IS the starting folder - do not strip it.
    wrapper = "";
    wrapperPrefix = "";
  }

  if (!dotgitSeen) {
    side.warnings.push("No .abapgit.xml found \u2014 using default starting folder /src/.");
    side.warnings_de.push(
      "Keine '.abapgit.xml' gefunden \u2014 Standard-Startordner /src/ wird verwendet.",
    );
  }

  side.starting_folder = startingFolder;
  side.folder_logic = folderLogic;

  const start = pyStrip(startingFolder, "/");
  const startPrefix = start ? `${start}/` : "";

  for (const entry of names) {
    if (entry === dotgitEntry) {
      continue;
    }
    const rel = wrapperPrefix && entry.startsWith(wrapperPrefix) ? entry.slice(wrapperPrefix.length) : entry;
    if (startPrefix && !rel.startsWith(startPrefix)) {
      const probeBasename = pyLower(afterLastSlash(rel));
      const [probeType] = classifyFilename(probeBasename);
      if (probeType !== "UNKNOWN") {
        side.warnings.push(
          `${rel} looks like an abapGit object file but sits outside the ` +
            `starting folder ${side.starting_folder} \u2014 excluded from the audit.`,
        );
        side.warnings_de.push(
          `'${rel}' sieht wie eine abapGit-Objektdatei aus, liegt aber au\u00dferhalb ` +
            `des Startordners ${side.starting_folder} \u2014 von der Pr\u00fcfung ausgeschlossen.`,
        );
      }
      continue;
    }

    const underStart = startPrefix ? rel.slice(startPrefix.length) : rel;
    const basename = pyLower(afterLastSlash(underStart));

    const member = read(entry);
    const raw = member.raw;
    const [objType, objName, role]: [ObjType, string, FileRole] = classifyFilename(basename);

    if (objType === "UNKNOWN") {
      side.unknown_files.push(rel);
      continue;
    }

    member.decoded ??= decodeUtf8(raw);
    const [text, hadBom, hadCrlf, hadFinalNewline, decodedOk] = member.decoded;
    if (!decodedOk) {
      side.warnings.push(`Could not decode ${rel} as UTF-8.`);
      side.warnings_de.push(`'${rel}' konnte nicht als UTF-8 dekodiert werden.`);
    }

    const blob: FileBlob = {
      name: basename,
      role,
      raw,
      text,
      decode_failed: !decodedOk,
      had_bom: hadBom,
      had_crlf: hadCrlf,
      had_final_newline: hadFinalNewline,
    };

    const key = familyKey(objType, objName);
    let fam = side.families.get(key);
    if (fam === undefined) {
      fam = { obj_type: objType, obj_name: objName, files: new Map(), serializer: "", serializer_version: "", is_aff: false };
      side.families.set(key, fam);
    }
    fam.files.set(basename, blob);

    if (role === "metadata_aff_json") {
      fam.is_aff = true;
    } else if ((role === "metadata_xml" || role === "include_xml") && text) {
      if (member.root === undefined) member.root = parseXmlOrNull(text);
      const xmlRoot = member.root;
      if (xmlRoot !== null && xmlRoot.tag.slice(xmlRoot.tag.lastIndexOf("}") + 1) === "abapGit") {
        const serializer = xmlRoot.attrib.get("serializer") ?? null;
        const serializerVersion = xmlRoot.attrib.get("serializer_version") ?? null;
        if (serializer) {
          fam.serializer = serializer;
        }
        if (serializerVersion) {
          fam.serializer_version = serializerVersion;
        }
      }
    }
  }

  return side;
}
