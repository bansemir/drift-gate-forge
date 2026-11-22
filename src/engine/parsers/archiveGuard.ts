// The engine's entry point for untrusted bytes: reading an uploaded ZIP archive exactly as the
// reference does, and the input guards of app/api/routes.py (_ensure_decompressed_size and
// _ensure_readable_zip) with the limits of the spec.
//
// The reference reads an archive with CPython 3.12's zipfile module (ZipFile(io.BytesIO(data)),
// namelist(), read(name), testzip()) and inflates with zlib 1.2.12, so its behaviour on an archive
// is that module's behaviour. This file reproduces it without a library:
// - readCentralDirectory is ZipFile.__init__ (_EndRecData, _RealGetContents, ZipInfo._decodeExtra,
//   _sanitize_filename): the same end-record search, the same compensation of data prepended to
//   the archive ("concat"), the same name decoding, the same failures;
// - readMember is ZipFile.open(name) followed by read(): the same checks of the local header, the
//   sizes and CRC-32 of the central directory (a data descriptor, flag bit 3, is never read), and
//   the raw inflater of inflate.ts, which accepts exactly the streams zlib accepts and yields what
//   zlib yields.
// Every failure is EngineInputError("invalid_zip"), whatever exception the reference raises
// (BadZipFile, RuntimeError, NotImplementedError, zlib.error, EOFError, ValueError,
// UnicodeDecodeError).
//
// Deviations from the reference, all of them refusals of archives the reference reads (six classes:
// the five of the build record, Task 8 fix round 1, and the DOCTYPE refusal of plan 2, Task 0):
// - ZIP64: an end record preceded by a ZIP64 locator, or a central-directory entry whose ZIP64
//   extra field zipfile would apply;
// - compression methods 12 (bzip2) and 14 (LZMA) when such a member is read (zipfile reads them;
//   every other method other than 0 and 8 is an error in the reference too);
// - a member whose data yields more or fewer bytes than its declared uncompressed size, even when
//   the CRC-32 matches what zipfile returns (zipfile truncates longer data to the declared size and
//   accepts shorter data);
// - a deflate stream that is invalid beyond the point where the declared size is reached, in a
//   member that only validateArchive reads (testzip() stops reading there; parse_zip, which reads
//   all of it, raises too);
// - the work budget: the members read by one validateArchive or parseZip call hand more compressed
//   bytes to the inflater than the archive is long (ReadBudget);
// - a DOCTYPE declaration in an XML file (validateArchive only, after every other check; the user's
//   decision of 2026-11-22): the reference parses such a file and expands its internal entities, and
//   the port refuses the whole archive (EngineInputError "xml_doctype") instead, so that no entity
//   expansion happens and a crafted DOCTYPE can neither lower a FAIL nor empty a wave. See
//   hasDoctype and isXmlFile for what is scanned and why that covers every document the engine
//   parses.

import { EngineInputError } from "../util/errors";
import { pyLower } from "../util/pycompat";
import { inflateRaw } from "./inflate";

export interface ZipMember {
  name: string; // ZipInfo.filename: decoded, cut at the first NUL, or the Unicode-path extra field
  compressed_size: number;
  uncompressed_size: number;
  crc32: number;
  method: number;
  encrypted: boolean; // general-purpose flag bit 0
  is_dir: boolean; // the name ends with "/"
  offset: number; // of the local header, data prepended to the archive included (zipfile's header_offset)
  orig_name: string; // ZipInfo.orig_filename: the decoded name before it was cut at a NUL
  flags: number; // general-purpose flag bits of the central directory
  end_offset: number; // ZipInfo._end_offset: the next local header or the central directory
}

export interface ArchiveLimits {
  max_zip_bytes: number;
  max_decompressed_bytes: number;
  max_members: number;
}

export const DEFAULT_LIMITS: Readonly<ArchiveLimits> = Object.freeze({
  max_zip_bytes: 20 * 1024 * 1024,
  max_decompressed_bytes: 100 * 1024 * 1024,
  max_members: 5000,
});

/** What app/api/routes.py answers when parse_zip raises BadZipFile; every read failure here. */
function badZip(): EngineInputError {
  return new EngineInputError(
    "invalid_zip",
    "One of the uploaded files is not a valid ZIP archive.",
    "Eine der hochgeladenen Dateien ist kein g\u00fcltiges ZIP-Archiv.",
  );
}

const u16 = (d: Uint8Array, p: number): number => d[p]! | (d[p + 1]! << 8);
const u32 = (d: Uint8Array, p: number): number =>
  (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0;

/** "PK" followed by the two bytes `a`, `b` at `p` (the caller guarantees four bytes). */
const isSig = (d: Uint8Array, p: number, a: number, b: number): boolean =>
  d[p] === 0x50 && d[p + 1] === 0x4b && d[p + 2] === a && d[p + 3] === b;

// --- CRC-32 (zlib's, as binascii.crc32 computes it) ---------------------------------------------

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// --- Member names ------------------------------------------------------------------------------

// bytes.decode("utf-8"), strict: TextDecoder with fatal rejects exactly the byte strings CPython
// rejects (overlong forms, surrogates, code points above U+10FFFF, truncated sequences), and with
// ignoreBOM it keeps a leading U+FEFF as CPython's "utf-8" codec does.
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decodeUtf8Name(raw: Uint8Array): string {
  try {
    return UTF8.decode(raw);
  } catch {
    throw badZip(); // UnicodeDecodeError
  }
}

// bytes.decode("cp437"): 0x00-0x7F are ASCII, 0x80-0xFF these code points (printed by the
// reference interpreter).
const CP437_HIGH: readonly string[] = (
  "c7,fc,e9,e2,e4,e0,e5,e7,ea,eb,e8,ef,ee,ec,c4,c5,c9,e6,c6,f4,f6,f2,fb,f9,ff,d6,dc,a2,a3,a5,20a7,192," +
  "e1,ed,f3,fa,f1,d1,aa,ba,bf,2310,ac,bd,bc,a1,ab,bb,2591,2592,2593,2502,2524,2561,2562,2556,2555,2563," +
  "2551,2557,255d,255c,255b,2510,2514,2534,252c,251c,2500,253c,255e,255f,255a,2554,2569,2566,2560,2550," +
  "256c,2567,2568,2564,2565,2559,2558,2552,2553,256b,256a,2518,250c,2588,2584,258c,2590,2580,3b1,df,393," +
  "3c0,3a3,3c3,b5,3c4,3a6,398,3a9,3b4,221e,3c6,3b5,2229,2261,b1,2265,2264,2320,2321,f7,2248,b0,2219,b7," +
  "221a,207f,b2,25a0,a0"
)
  .split(",")
  .map((h) => String.fromCharCode(parseInt(h, 16)));

function decodeCp437(raw: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i]!;
    parts.push(b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80]!);
  }
  return parts.join("");
}

/** Flag bit 11: UTF-8, otherwise the historical CP437 (zipfile's metadata_encoding is None). */
function decodeName(raw: Uint8Array, flags: number): string {
  return flags & 0x800 ? decodeUtf8Name(raw) : decodeCp437(raw);
}

/**
 * _sanitize_filename: the name ends at the first NUL. os.sep is "/" and os.altsep is None on the
 * platforms the reference runs on, so a backslash is kept as it is.
 */
function sanitizeName(name: string): string {
  const nul = name.indexOf("\u0000");
  return nul >= 0 ? name.slice(0, nul) : name;
}

// --- The central directory ---------------------------------------------------------------------

const END_RECORD_SIZE = 22;
const MAX_COMMENT = 0xffff;

/** _EndRecData: the offset of the end-of-central-directory record, or -1 ("not a zip file"). */
function findEndRecord(data: Uint8Array): number {
  const n = data.length;
  // First the record as the last 22 bytes with a comment length of zero (for fewer than 22
  // bytes, BytesIO.seek(-22, 2) lands on 0 and the read is short, so this test fails).
  if (n >= END_RECORD_SIZE && isSig(data, n - END_RECORD_SIZE, 5, 6) && data[n - 2] === 0 && data[n - 1] === 0) {
    return n - END_RECORD_SIZE;
  }
  // Then the last signature (rfind) within the final 64 KiB + 22 bytes; the comment length it
  // states is not compared with the bytes that follow, so bytes appended to an archive are read
  // as its comment.
  const from = Math.max(n - MAX_COMMENT - END_RECORD_SIZE, 0);
  for (let p = n - 4; p >= from; p--) {
    if (isSig(data, p, 5, 6)) return n - p < END_RECORD_SIZE ? -1 : p;
  }
  return -1;
}

/**
 * ZipInfo._decodeExtra on one central-directory entry; returns the (possibly replaced) name.
 * A truncated field is BadZipFile. A Unicode Path Extra Field (0x7075) of version 1 whose CRC
 * matches the raw name bytes replaces the name. A ZIP64 field (0x0001) that zipfile would apply
 * (a size or the offset is 0xFFFFFFFF) is refused: ZIP64 is not supported (a deviation where the
 * field is complete, BadZipFile in the reference where it is not).
 */
function decodeExtra(extra: Uint8Array, nameCrc: number, name: string, sizes: number[]): string {
  let r = 0;
  while (extra.length - r >= 4) {
    const tp = u16(extra, r);
    const ln = u16(extra, r + 2);
    if (ln + 4 > extra.length - r) throw badZip(); // "Corrupt extra field"
    if (tp === 0x0001) {
      if (sizes.includes(0xffffffff)) throw badZip(); // ZIP64
    } else if (tp === 0x7075) {
      const field = extra.subarray(r + 4, r + 4 + ln);
      if (field.length < 5) throw badZip(); // struct.error -> BadZipFile
      if (field[0] === 1 && u32(field, 1) === nameCrc) {
        const unicodeName = decodeUtf8Name(field.subarray(5)); // invalid UTF-8 -> BadZipFile
        // An empty name only warns ("Empty unicode path extra field") and keeps the old one.
        if (unicodeName !== "") name = sanitizeName(unicodeName);
      }
    }
    r += ln + 4;
  }
  return name;
}

/**
 * ZipFile(io.BytesIO(data)): every central-directory entry in order, duplicates and directories
 * included. Throws EngineInputError("invalid_zip") wherever the constructor raises, and for ZIP64.
 * The entry counts and disk numbers of the end record are not read, as zipfile does not read them.
 */
export function readCentralDirectory(data: Uint8Array): ZipMember[] {
  const location = findEndRecord(data);
  if (location < 0) throw badZip(); // "File is not a zip file"
  // _EndRecData64: a ZIP64 locator right before the end record (deviation: not supported)
  if (location - 20 >= 0 && isSig(data, location - 20, 6, 7)) throw badZip();
  const sizeCd = u32(data, location + 12);
  const offsetCd = u32(data, location + 16);
  // "concat" is non-zero when data was prepended to the archive; zipfile adds it to every offset.
  const concat = location - sizeCd - offsetCd;
  const startDir = offsetCd + concat;
  if (startDir < 0) throw badZip(); // "Bad offset for central directory"
  // fp.read(size_cd) from start_dir ends exactly at the end record; reads past it come up short.
  const cdEnd = location;
  const members: ZipMember[] = [];
  let q = startDir;
  let total = 0;
  while (total < sizeCd) {
    if (cdEnd - q < 46) throw badZip(); // "Truncated central directory"
    if (!isSig(data, q, 1, 2)) throw badZip(); // "Bad magic number for central directory"
    const extractVersion = data[q + 6]!;
    const flags = u16(data, q + 8);
    const method = u16(data, q + 10);
    const crc = u32(data, q + 16);
    const compressedSize = u32(data, q + 20);
    const uncompressedSize = u32(data, q + 24);
    const nameLength = u16(data, q + 28);
    const extraLength = u16(data, q + 30);
    const commentLength = u16(data, q + 32);
    const headerOffset = u32(data, q + 42);
    q += 46;
    // name, extra field and comment are read from the directory's bytes and may come up short
    const nameBytes = data.subarray(q, Math.min(q + nameLength, cdEnd));
    q += nameBytes.length;
    const origName = decodeName(nameBytes, flags);
    const extra = data.subarray(q, Math.min(q + extraLength, cdEnd));
    q += extra.length;
    q += Math.min(commentLength, cdEnd - q);
    if (extractVersion > 63) throw badZip(); // NotImplementedError("zip file version ...")
    const name = decodeExtra(extra, crc32(nameBytes), sanitizeName(origName), [
      uncompressedSize,
      compressedSize,
      headerOffset,
    ]);
    members.push({
      name,
      compressed_size: compressedSize,
      uncompressed_size: uncompressedSize,
      crc32: crc,
      method,
      encrypted: (flags & 0x1) !== 0,
      is_dir: name.endsWith("/"),
      offset: headerOffset + concat,
      orig_name: origName,
      flags,
      end_offset: startDir,
    });
    total += 46 + nameLength + extraLength + commentLength;
  }
  // Each member ends where the next local header (by offset) starts, the last one at the central
  // directory: reversed(sorted(filelist, key=header_offset)), a stable sort, so of several members
  // with one offset all but the last in directory order get their own offset as end.
  const order = members.map((_, i) => i).sort((a, b) => members[a]!.offset - members[b]!.offset || a - b);
  let end = startDir;
  for (let k = order.length - 1; k >= 0; k--) {
    const m = members[order[k]!]!;
    m.end_offset = end;
    end = m.offset;
  }
  return members;
}

/** ZipFile.NameToInfo: the member that getinfo(name) returns, the last one with that name. */
export function indexByName(members: readonly ZipMember[]): Map<string, ZipMember> {
  const byName = new Map<string, ZipMember>();
  for (const m of members) byName.set(m.name, m);
  return byName;
}

// --- Reading a member --------------------------------------------------------------------------

/**
 * How many more compressed bytes the reads of one validateArchive or parseZip call may hand to
 * the inflater (or copy, for stored members); it starts at the archive's length. zipfile's overlap
 * check gives every member a data range that ends before the next local header, so the members of
 * an archive read once each never need more. Only entries that share one local header under
 * different names (Unicode Path Extra Fields) can, and they would let a 20 MB upload be inflated
 * once per name: refusing them is the work-budget deviation (see the top of this file).
 */
export interface ReadBudget {
  remaining: number;
}

export function readBudget(data: Uint8Array): ReadBudget {
  return { remaining: data.length };
}

/**
 * ZipFile.open(m) and read(): the member's uncompressed bytes. Throws EngineInputError
 * ("invalid_zip") wherever zipfile raises, and for the deviations named at the top of this file.
 * The output buffer never exceeds the declared uncompressed size, and for a deflated member it
 * grows with what the stream yields (at most twice that, or 64 KiB). A caller that reads several
 * members of one archive passes one `budget` for all of them; the member's compressed bytes are
 * charged to it before anything is copied or inflated.
 */
export function readMember(data: Uint8Array, m: ZipMember, budget?: ReadBudget): Uint8Array {
  const n = data.length;
  const pos = m.offset;
  if (pos < 0) throw badZip(); // BytesIO.seek: ValueError("negative seek value")
  if (n - pos < 30) throw badZip(); // "Truncated file header"
  if (!isSig(data, pos, 3, 4)) throw badZip(); // "Bad magic number for file header"
  const localFlags = u16(data, pos + 6);
  const nameLength = u16(data, pos + 26);
  const extraLength = u16(data, pos + 28);
  const localName = data.subarray(pos + 30, Math.min(pos + 30 + nameLength, n));
  // the local extra field is skipped with a seek, which may go past the end of the data
  const start = pos + 30 + localName.length + extraLength;
  if (m.flags & 0x20) throw badZip(); // NotImplementedError("compressed patched data (flag bit 5)")
  if (m.flags & 0x40) throw badZip(); // NotImplementedError("strong encryption (flag bit 6)")
  // the local name is decoded by the local header's own flag bit 11
  if (decodeName(localName, localFlags) !== m.orig_name) throw badZip(); // "File name in directory ... differ"
  if (start + m.compressed_size > m.end_offset && m.end_offset !== m.offset) {
    throw badZip(); // "Overlapped entries ... (possible zip bomb)"; equal offsets only warn
  }
  if (m.encrypted) throw badZip(); // RuntimeError("File ... is encrypted, password required")
  // _get_decompressor: 0 and 8 here; 12 and 14 are read by zipfile (deviation), others raise
  if (m.method !== 0 && m.method !== 8) throw badZip();
  const available = data.subarray(Math.min(start, n), Math.min(start + m.compressed_size, n));
  if (budget !== undefined) {
    if (available.length > budget.remaining) throw badZip(); // deviation: the work budget
    budget.remaining -= available.length;
  }
  let out: Uint8Array;
  if (m.method === 0) {
    if (m.compressed_size !== m.uncompressed_size) throw badZip(); // deviation: more or fewer bytes
    if (available.length < m.compressed_size) throw badZip(); // EOFError
    out = available.slice();
  } else {
    if (m.compressed_size > 0 && available.length === 0) throw badZip(); // EOFError
    const inflated = inflateRaw(available, m.uncompressed_size); // null: zlib.error, or the wrong size
    if (inflated === null) throw badZip();
    out = inflated;
  }
  if (crc32(out) !== m.crc32) throw badZip(); // "Bad CRC-32 for file ..."
  return out;
}

// --- The input guards --------------------------------------------------------------------------

function invalidZip(part: string): EngineInputError {
  return new EngineInputError(
    "invalid_zip",
    `The '${part}' upload is not a readable ZIP archive (corrupt, truncated, or password-protected).`,
    `Der Upload '${part}' ist kein lesbares ZIP-Archiv (besch\u00e4digt, unvollst\u00e4ndig oder passwortgesch\u00fctzt).`,
  );
}

/** `fn()`, with a read failure turned into the part-specific invalid_zip error. */
function readable<T>(part: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof EngineInputError && e.code === "invalid_zip") throw invalidZip(part);
    throw e;
  }
}

const megabytes = (bytes: number): number => Math.floor(bytes / (1024 * 1024));

/**
 * Whether the archive reader treats the member `name` as an XML file, or might: its base name (the
 * text after the last "/"), lower-cased as zipReader lower-cases it (pyLower), ends in ".xml". That is
 * a superset of the members the engine parses as XML: `.abapgit.xml` (zipReader looks it up by that
 * exact name) and the files classifyFilename gives the role metadata_xml or include_xml (the last
 * dot-separated part of the lower-cased base name is "xml"). It also holds XML files the audit never
 * parses (outside the starting folder, of an unknown object type, any other "*.xml").
 */
function isXmlFile(name: string): boolean {
  return pyLower(name.slice(name.lastIndexOf("/") + 1)).endsWith(".xml");
}

/**
 * Whether the bytes contain "<!DOCTYPE" (3C 21 44 4F 43 54 59 50 45). The bytes are a member as
 * readMember returns it, which is the text the XML reader is given after zipReader's decodeUtf8: one
 * leading UTF-8 byte order mark removed and the rest decoded strictly as UTF-8 (xml.ts reads the
 * declaration's encoding for its syntax only and decodes nothing itself). In UTF-8 an ASCII
 * character is exactly its own byte and every byte of a longer sequence is above 0x7F, so the decoded
 * text contains "<!DOCTYPE" only where these nine bytes are; a member that is not valid UTF-8 is
 * never parsed (and is still scanned). saxes enters its DOCTYPE state only on that exact text (upper
 * case, nothing between the characters), so a document the XML reader would stop at a DOCTYPE always
 * contains it. The text inside a comment or a CDATA section counts too: a false positive on the safe
 * side.
 *
 * One pass, at most nine byte comparisons per position: about 1 ns per byte, whatever the content (a
 * search by indexOf for "<" or "!" is faster on plain text but several times slower on XML that is
 * dense in that character).
 */
function hasDoctype(b: Uint8Array): boolean {
  const last = b.length - 9;
  for (let i = 0; i <= last; i++) {
    if (
      b[i] === 0x3c && b[i + 1] === 0x21 && b[i + 2] === 0x44 && b[i + 3] === 0x4f && b[i + 4] === 0x43 &&
      b[i + 5] === 0x54 && b[i + 6] === 0x59 && b[i + 7] === 0x50 && b[i + 8] === 0x45
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The reference's _ensure_readable_zip with _ensure_decompressed_size, plus the spec's limits on
 * the upload size and the member count, plus the DOCTYPE refusal: throws EngineInputError, or
 * returns when parseZip(data) will not throw. The limits are checked from the central directory
 * before anything is inflated. Like testzip(), every member is opened by its name, so of several
 * members with one name only the last is read (parse_zip never reads the others either). testzip()
 * reads that member once per duplicate; a read is deterministic, so here it is read once, which
 * keeps the work linear in the archive (a few kilobytes of duplicate entries would otherwise repeat
 * a large inflation).
 *
 * The DOCTYPE check scans the bytes of each XML file (isXmlFile) in the same pass, as the member is
 * read, and throws "xml_doctype" only after every member has been read, so that an unreadable member
 * anywhere in the archive is still "invalid_zip". The members read here are the ones parseZip reads
 * (the last entry of each name), so every document runAudit parses has been scanned.
 */
export function validateArchive(
  data: Uint8Array,
  part: "old" | "new",
  limits: Readonly<ArchiveLimits> = DEFAULT_LIMITS,
): void {
  if (data.length > limits.max_zip_bytes) {
    const mb = megabytes(limits.max_zip_bytes);
    throw new EngineInputError(
      "upload_too_large",
      `The '${part}' archive is larger than the ${mb} MB limit for one upload.`,
      `Das Archiv '${part}' ist gr\u00f6\u00dfer als das Limit von ${mb} MB f\u00fcr einen Upload.`,
    );
  }
  const members = readable(part, () => readCentralDirectory(data));
  if (members.length > limits.max_members) {
    const n = limits.max_members;
    throw new EngineInputError(
      "too_many_members",
      `The '${part}' archive has more than ${n} entries \u2014 refusing to read it.`,
      `Das Archiv '${part}' enth\u00e4lt mehr als ${n} Eintr\u00e4ge \u2014 es wird nicht gelesen.`,
    );
  }
  let declared = 0;
  for (const m of members) declared += m.uncompressed_size;
  if (declared > limits.max_decompressed_bytes) {
    const mb = megabytes(limits.max_decompressed_bytes);
    throw new EngineInputError(
      "decompressed_too_large",
      `The '${part}' archive decompresses to more than the ${mb} MB limit \u2014 refusing to expand it.`,
      `Das Archiv '${part}' entpackt sich auf mehr als das Limit von ${mb} MB \u2014 es wird nicht entpackt.`,
    );
  }
  const read = new Set<ZipMember>();
  const budget = readBudget(data);
  let doctype = false;
  for (const target of indexByName(members).values()) {
    if (read.has(target)) continue;
    read.add(target);
    const bytes = readable(part, () => readMember(data, target, budget));
    if (!doctype && isXmlFile(target.name) && hasDoctype(bytes)) doctype = true;
  }
  if (doctype) {
    throw new EngineInputError(
      "xml_doctype",
      `The '${part}' archive contains an XML file with a DOCTYPE declaration \u2014 refusing to read it.`,
      `Das Archiv '${part}' enth\u00e4lt eine XML-Datei mit DOCTYPE-Deklaration \u2014 es wird nicht gelesen.`,
    );
  }
}
