// Raw inflate as zlib 1.2.12 does it, for the deflated members of an archive (archiveGuard.ts).
//
// zipfile reads a deflated member with zlib.decompressobj(-15).decompress(data, 1 << 30) on all of
// its compressed bytes, then flush(). zlib raises (zlib.error) on the first malformed construct
// (inflate.c, inftrees.c); when the input ends early it raises nothing and yields every literal and
// match that was complete, and of a stored block the bytes present. Data after the end of the final
// block is ignored. inflateRaw follows that exactly and additionally refuses, as soon as it would
// happen, to yield more than `size` bytes, and at the end to have yielded fewer (ruling (c) of the
// build record: zipfile would cut longer data to the declared size and accept shorter data whose
// CRC-32 matches). The contract, in terms of zlib, is `outcome` in tools/golden/inflate_vectors.py;
// test/engine/data/inflate-vectors.json holds vectors the reference interpreter's zlib computed.
//
// fflate's inflateSync is not used: it accepts streams that zlib rejects (a stored block whose NLEN
// is not the complement of LEN, over-subscribed or incomplete Huffman codes, a distance before the
// start of the output), it rejects truncated streams that zlib reads as far as they go, and with a
// preallocated output buffer it silently drops what does not fit while still decoding the whole
// stream. See docs/build-record/progress.md, Task 8.

/** Every refusal inside the inflater; inflateRaw turns it into null, any other error is a bug. */
const REFUSED = new Error("inflate: refused");

const u16 = (d: Uint8Array, p: number): number => d[p]! | (d[p + 1]! << 8);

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
    if (left < 0) throw REFUSED; // over-subscribed
  }
  if (left > 0 && (kind === "codes" || maxLen !== 1)) throw REFUSED; // incomplete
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

/**
 * The deflate stream `input` inflated to exactly `size` bytes, or null where zlib raises or the
 * stream yields more or fewer bytes than `size`. Nothing beyond `size` bytes is ever produced.
 */
export function inflateRaw(input: Uint8Array, size: number): Uint8Array | null {
  try {
    return inflate(input, size);
  } catch (e) {
    if (e === REFUSED) return null;
    throw e;
  }
}

function inflate(input: Uint8Array, size: number): Uint8Array {
  const totalBits = input.length * 8;
  let bitPos = 0;
  // the output grows with what the stream yields and never beyond `size`
  let out = new Uint8Array(Math.min(size, 1 << 16));
  let outLen = 0;

  const ensure = (more: number): void => {
    if (outLen + more > size) throw REFUSED; // deviation: more bytes than declared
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
        throw REFUSED; // "invalid ... code"
      }
      if (bit !== 0) throw REFUSED;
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
        if (sym > 285) throw REFUSED; // "invalid literal/length code"
        const extra = LENGTH_EXTRA[sym - 257]!;
        if (!has(extra)) return false;
        const length = LENGTH_BASE[sym - 257]! + take(extra);
        const dsym = decode(dist, "dists");
        if (dsym === TRUNCATED) return false;
        if (dsym > 29) throw REFUSED; // "invalid distance code"
        const dextra = DIST_EXTRA[dsym]!;
        if (!has(dextra)) return false;
        const distance = DIST_BASE[dsym]! + take(dextra);
        if (distance > outLen) throw REFUSED; // "invalid distance too far back"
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
    if (nlen > 286 || ndist > 30) throw REFUSED; // "too many length or distance symbols"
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
        if (have === 0) throw REFUSED; // "invalid bit length repeat"
        len = lens[have - 1]!;
      } else if (sym === 17) {
        if (!has(3)) return null;
        copy = 3 + take(3);
      } else {
        if (!has(7)) return null;
        copy = 11 + take(7);
      }
      if (have + copy > nlen + ndist) throw REFUSED; // "invalid bit length repeat"
      lens.fill(len, have, have + copy);
      have += copy;
    }
    if (lens[256] === 0) throw REFUSED; // "invalid code -- missing end-of-block"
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
      if (length !== (~u16(input, at + 2) & 0xffff)) throw REFUSED; // "invalid stored block lengths"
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
      throw REFUSED; // "invalid block type"
    }
  }
  if (outLen !== size) throw REFUSED; // deviation where zipfile accepts fewer bytes; EOFError otherwise
  return out; // its capacity never exceeds `size`, so it holds exactly the output
}
