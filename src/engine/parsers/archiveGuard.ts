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
//   a raw inflater that accepts exactly the streams zlib accepts and yields what zlib yields.
// Every failure is EngineInputError("invalid_zip"), whatever exception the reference raises
// (BadZipFile, RuntimeError, NotImplementedError, zlib.error, EOFError, ValueError,
// UnicodeDecodeError).
//
// fflate's inflateSync is not used for reading members: it accepts streams that zlib rejects (a
// stored block whose NLEN is not the complement of LEN, over-subscribed or incomplete Huffman
// codes, a distance before the start of the output), it rejects truncated streams that zlib reads
// as far as they go, and with a preallocated output buffer it silently drops what does not fit
// while still decoding the whole stream. See docs/build-record/progress.md, Task 8.
//
// Deviations from the reference, all of them rejections of archives the reference reads (see the
// build record):
// - ZIP64: an end record preceded by a ZIP64 locator, or a central-directory entry whose ZIP64
//   extra field zipfile would apply;
// - compression methods 12 (bzip2) and 14 (LZMA) when such a member is read (zipfile reads them;
//   every other method other than 0 and 8 is an error in the reference too);
// - a member whose data yields more or fewer bytes than its declared uncompressed size, even when
//   the CRC-32 matches what zipfile returns (zipfile truncates longer data to the declared size and
//   accepts shorter data).

import { EngineInputError } from "../util/errors";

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
 * ZipFile.open(m) and read(): the member's uncompressed bytes. Throws EngineInputError
 * ("invalid_zip") wherever zipfile raises, and for the deviations named at the top of this file.
 * The output buffer never exceeds the declared uncompressed size, and for a deflated member it
 * grows with what the stream yields (at most twice that, or 64 KiB).
 */
export function readMember(data: Uint8Array, m: ZipMember): Uint8Array {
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
  let out: Uint8Array;
  if (m.method === 0) {
    if (m.compressed_size !== m.uncompressed_size) throw badZip(); // deviation: more or fewer bytes
    if (available.length < m.compressed_size) throw badZip(); // EOFError
    out = available.slice();
  } else {
    if (m.compressed_size > 0 && available.length === 0) throw badZip(); // EOFError
    out = inflateRaw(available, m.uncompressed_size);
  }
  if (crc32(out) !== m.crc32) throw badZip(); // "Bad CRC-32 for file ..."
  return out;
}

// --- Raw inflate as zlib 1.2.12 does it ----------------------------------------------------------
//
// zipfile reads a deflated member with zlib.decompressobj(-15).decompress(data, 1 << 30) on all of
// its compressed bytes, then flush(). zlib raises (zlib.error) on the first malformed construct
// (inflate.c, inftrees.c); when the input ends early it raises nothing and yields every literal and
// match that was complete, and of a stored block the bytes present. Data after the end of the final
// block is ignored. inflateRaw follows that exactly and additionally refuses, as soon as it would
// happen, to yield more than `size` bytes, and at the end to have yielded fewer.

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const FAST_BITS = 9;
const TRUNCATED = -1;

/**
 * A canonical Huffman code. `fast` maps the next FAST_BITS input bits to (symbol << 4 | length)
 * for codes of at most FAST_BITS bits, and to 0 where a longer code starts (decoded bit by bit
 * from `count` and `symbols`). `empty`: no code at all (zlib's max == 0 table: one bit, then
 * symbol 0 for the code-length code and "invalid code" otherwise); `single`: one code of length 1
 * (zlib's only allowed incomplete code; the other bit is an invalid code).
 */
interface Huffman {
  fast: Int32Array;
  count: Uint16Array;
  symbols: Uint16Array;
  maxLen: number;
  empty: boolean;
  single: boolean;
}

type CodeKind = "codes" | "lens" | "dists";

/** inflate_table: the code for `lengths`, or zlib.error for an over-subscribed or incomplete one. */
function buildHuffman(lengths: ArrayLike<number>, kind: CodeKind): Huffman {
  const count = new Uint16Array(16);
  for (let s = 0; s < lengths.length; s++) count[lengths[s]!]!++;
  count[0] = 0;
  let maxLen = 15;
  while (maxLen >= 1 && count[maxLen] === 0) maxLen--;
  const fast = new Int32Array(1 << FAST_BITS);
  if (maxLen === 0) {
    return { fast, count, symbols: new Uint16Array(0), maxLen, empty: true, single: false };
  }
  let left = 1;
  for (let len = 1; len <= 15; len++) {
    left = (left << 1) - count[len]!;
    if (left < 0) throw badZip(); // over-subscribed
  }
  if (left > 0 && (kind === "codes" || maxLen !== 1)) throw badZip(); // incomplete
  const offsets = new Uint16Array(16);
  for (let len = 1; len < 15; len++) offsets[len + 1] = offsets[len]! + count[len]!;
  const symbols = new Uint16Array(lengths.length);
  for (let s = 0; s < lengths.length; s++) {
    const len = lengths[s]!;
    if (len !== 0) symbols[offsets[len]!++] = s;
  }
  // fast table: canonical codes in order, bit-reversed (the first input bit is the code's top bit)
  let code = 0;
  let k = 0;
  for (let len = 1; len <= Math.min(maxLen, FAST_BITS); len++) {
    for (let i = 0; i < count[len]!; i++, k++) {
      let rev = 0;
      for (let b = 0; b < len; b++) rev |= ((code >> b) & 1) << (len - 1 - b);
      for (let fill = rev; fill < 1 << FAST_BITS; fill += 1 << len) fast[fill] = (symbols[k]! << 4) | len;
      code++;
    }
    code <<= 1;
  }
  return { fast, count, symbols, maxLen, empty: false, single: left > 0 };
}

const FIXED_LITERALS = buildHuffman(
  Array.from({ length: 288 }, (_, s) => (s < 144 ? 8 : s < 256 ? 9 : s < 280 ? 7 : 8)),
  "lens",
);
const FIXED_DISTANCES = buildHuffman(new Array<number>(32).fill(5), "dists");

/** The deflate stream `input` inflated; zlib.error, or a size other than `size`, throws. */
export function inflateRaw(input: Uint8Array, size: number): Uint8Array {
  const totalBits = input.length * 8;
  let bitPos = 0;
  // the output grows with what the stream yields and never beyond `size`
  let out = new Uint8Array(Math.min(size, 1 << 16));
  let outLen = 0;

  const ensure = (more: number): void => {
    if (outLen + more > size) throw badZip(); // deviation: more bytes than declared
    if (outLen + more <= out.length) return;
    const grown = new Uint8Array(Math.min(size, Math.max(out.length * 2, outLen + more)));
    grown.set(out.subarray(0, outLen));
    out = grown;
  };
  /** The next `k` (at most 16) bits, LSB first; the caller has checked that they are present. */
  const peek = (k: number): number => {
    const i = bitPos >>> 3;
    const w = input[i]! | (input[i + 1]! << 8) | (input[i + 2]! << 16) | (input[i + 3]! << 24);
    return (w >>> (bitPos & 7)) & ((1 << k) - 1);
  };
  const has = (k: number): boolean => bitPos + k <= totalBits;
  const take = (k: number): number => {
    const v = peek(k);
    bitPos += k;
    return v;
  };
  /**
   * One symbol of `h`: TRUNCATED when the input ends inside the code (zlib waits for more), and
   * zlib.error for an invalid code (one bit for the `empty` and `single` cases, as zlib's tables
   * mark them).
   */
  const decode = (h: Huffman, kind: CodeKind): number => {
    if (h.empty || h.single) {
      if (!has(1)) return TRUNCATED;
      const bit = take(1);
      if (h.empty) {
        if (kind === "codes") return 0; // zlib's CODELENS reads the marker's value 0 as a length
        throw badZip(); // "invalid ... code"
      }
      if (bit !== 0) throw badZip();
      return h.symbols[0]!;
    }
    const entry = h.fast[peek(FAST_BITS)]!; // bits past the end read as zero
    if (entry !== 0) {
      const len = entry & 15;
      if (!has(len)) return TRUNCATED;
      bitPos += len;
      return entry >> 4;
    }
    // a code longer than FAST_BITS: canonical decoding bit by bit
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= h.maxLen; len++) {
      if (!has(1)) return TRUNCATED;
      code |= take(1);
      const c = h.count[len]!;
      if (code - first < c) return h.symbols[index + code - first]!;
      index += c;
      first = (first + c) << 1;
      code <<= 1;
    }
    throw new Error("inflateRaw: a complete code did not decode"); // unreachable
  };

  /** One Huffman-coded block; false when the input ended inside it. */
  const codes = (lit: Huffman, dist: Huffman): boolean => {
    for (;;) {
      const sym = decode(lit, "lens");
      if (sym === TRUNCATED) return false;
      if (sym < 256) {
        ensure(1);
        out[outLen++] = sym;
      } else if (sym === 256) {
        return true;
      } else {
        if (sym > 285) throw badZip(); // "invalid literal/length code"
        const extra = LENGTH_EXTRA[sym - 257]!;
        if (!has(extra)) return false;
        const length = LENGTH_BASE[sym - 257]! + take(extra);
        const dsym = decode(dist, "dists");
        if (dsym === TRUNCATED) return false;
        if (dsym > 29) throw badZip(); // "invalid distance code"
        const dextra = DIST_EXTRA[dsym]!;
        if (!has(dextra)) return false;
        const distance = DIST_BASE[dsym]! + take(dextra);
        if (distance > outLen) throw badZip(); // "invalid distance too far back"
        ensure(length);
        for (let i = 0; i < length; i++, outLen++) out[outLen] = out[outLen - distance]!;
      }
    }
  };

  /** The code lengths of a dynamic block's header, then its two codes; null when truncated. */
  const dynamicTables = (): [Huffman, Huffman] | null => {
    if (!has(14)) return null;
    const nlen = take(5) + 257;
    const ndist = take(5) + 1;
    const ncode = take(4) + 4;
    if (nlen > 286 || ndist > 30) throw badZip(); // "too many length or distance symbols"
    const codeLengths = new Uint8Array(19);
    for (let i = 0; i < ncode; i++) {
      if (!has(3)) return null;
      codeLengths[CODE_LENGTH_ORDER[i]!] = take(3);
    }
    const lencode = buildHuffman(codeLengths, "codes"); // "invalid code lengths set"
    const lens = new Uint8Array(nlen + ndist);
    let have = 0;
    while (have < nlen + ndist) {
      const sym = decode(lencode, "codes");
      if (sym === TRUNCATED) return null;
      if (sym < 16) {
        lens[have++] = sym;
        continue;
      }
      let len = 0;
      let copy: number;
      if (sym === 16) {
        if (!has(2)) return null;
        copy = 3 + take(2);
        if (have === 0) throw badZip(); // "invalid bit length repeat"
        len = lens[have - 1]!;
      } else if (sym === 17) {
        if (!has(3)) return null;
        copy = 3 + take(3);
      } else {
        if (!has(7)) return null;
        copy = 11 + take(7);
      }
      if (have + copy > nlen + ndist) throw badZip(); // "invalid bit length repeat"
      lens.fill(len, have, have + copy);
      have += copy;
    }
    if (lens[256] === 0) throw badZip(); // "invalid code -- missing end-of-block"
    const lit = buildHuffman(lens.subarray(0, nlen), "lens"); // "invalid literal/lengths set"
    const dist = buildHuffman(lens.subarray(nlen), "dists"); // "invalid distances set"
    return [lit, dist];
  };

  for (let last = false; !last; ) {
    if (!has(3)) break;
    last = take(1) === 1;
    const type = take(2);
    if (type === 0) {
      bitPos = (bitPos + 7) & ~7; // to the byte boundary
      if (!has(32)) break;
      const at = bitPos >>> 3;
      const length = u16(input, at);
      if (length !== (~u16(input, at + 2) & 0xffff)) throw badZip(); // "invalid stored block lengths"
      bitPos += 32;
      const present = Math.min(length, input.length - (at + 4));
      ensure(present);
      out.set(input.subarray(at + 4, at + 4 + present), outLen);
      outLen += present;
      bitPos += present * 8;
      if (present < length) break;
    } else if (type === 1) {
      if (!codes(FIXED_LITERALS, FIXED_DISTANCES)) break;
    } else if (type === 2) {
      const tables = dynamicTables();
      if (tables === null || !codes(tables[0], tables[1])) break;
    } else {
      throw badZip(); // "invalid block type"
    }
  }
  if (outLen !== size) throw badZip(); // deviation where zipfile accepts fewer bytes; EOFError otherwise
  return out; // its capacity never exceeds `size`, so it holds exactly the output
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
 * The reference's _ensure_readable_zip with _ensure_decompressed_size, plus the spec's limits on
 * the upload size and the member count: throws EngineInputError, or returns when parseZip(data)
 * will not throw. The limits are checked from the central directory before anything is inflated.
 * Like testzip(), every member is opened by its name, so of several members with one name only
 * the last is read (parse_zip never reads the others either). testzip() reads that member once per
 * duplicate; a read is deterministic, so here it is read once, which keeps the work linear in the
 * archive (a few kilobytes of duplicate entries would otherwise repeat a large inflation).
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
  for (const target of indexByName(members).values()) {
    if (!read.has(target)) readable(part, () => readMember(data, target));
    read.add(target);
  }
}
