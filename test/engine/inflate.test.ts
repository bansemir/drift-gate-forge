import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "fflate";
import { describe, expect, test } from "vitest";
import { inflateRaw } from "../../src/engine/parsers/inflate";

// The raw inflater (src/engine/parsers/inflate.ts): zlib's verdict on a deflate stream under the
// contract `outcome` of tools/golden/inflate_vectors.py, exactly `size` bytes or null.

const hex = (h: string): Uint8Array => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

interface Vector {
  name: string;
  stream: string; // raw deflate, hex
  size: number; // declared uncompressed size
  outcome: string; // the bytes as hex, or "error"
}
// Written by tools/golden/inflate_vectors.py (run by npm run golden) with the reference interpreter's zlib.
const VECTORS = (JSON.parse(readFileSync(join(__dirname, "data", "inflate-vectors.json"), "ascii")) as {
  vectors: Vector[];
}).vectors;

describe("inflate vectors", () => {
  test("the vector file is complete enough to mean something", () => {
    expect(VECTORS.length).toBeGreaterThanOrEqual(400);
    expect(VECTORS.filter((v) => v.outcome === "error").length).toBeGreaterThanOrEqual(150);
    expect(VECTORS.some((v) => v.outcome.length > 2 * 32768)).toBe(true); // the window case
  });
  for (const v of VECTORS) {
    test(`${v.name}, size ${v.size}`, () => {
      const got = inflateRaw(hex(v.stream), v.size);
      expect(got === null ? "error" : toHex(got)).toBe(v.outcome);
    });
  }
});

test("inflateRaw yields exactly the declared size or refuses", () => {
  const src = new TextEncoder().encode("REPORT zx.\nWRITE 'x'.\n");
  const stream = deflateSync(src);
  expect(inflateRaw(stream, src.length)).toEqual(src);
  expect(inflateRaw(stream, src.length - 1)).toBeNull();
  expect(inflateRaw(stream, src.length + 1)).toBeNull();
  expect(inflateRaw(deflateSync(new Uint8Array(1 << 20)), 0)).toBeNull();
});

describe("every check zlib makes on a deflate stream", () => {
  // Hand-assembled raw-deflate streams, each malformed in one way, with the message zlib (the
  // reference interpreter's, through zipfile's decompressobj(-15)) rejects it with. Each is
  // refused for every declared size, so dropping any one check makes some size acceptable.
  const DYN = "05e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f220a";
  test("the control stream, assembled the same way, inflates to 'a'", () => {
    expect(inflateRaw(hex(DYN), 1)).toEqual(new TextEncoder().encode("a"));
  });
  const rejected: [string, string][] = [
    ["invalid block type", "07"],
    ["invalid stored block lengths", "010500000068656c6c6f"],
    ["too many length or distance symbols (287 lengths)",
      "f5e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2ffeffff230a"],
    ["too many length or distance symbols (31 distances)",
      "05fe5b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f22feff7f0b"],
    ["invalid code lengths set (over-subscribed)", "05e1db9224499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f220a"],
    ["invalid code lengths set (incomplete)", "05e15b90244992244bbcbfbfbfbfbfbfbfbf3fe2fbfbfbfbfbfbfbfbfbfbfbfbfbfbfb2b220a"],
    ["invalid bit length repeat (no previous length)",
      "05e15b9024499224cb3efeffffffffffffffff7ff0ffffffffffffffffffffffffffffff171105"],
    ["invalid bit length repeat (past the last length)",
      "05e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2fe2bf"],
    ["invalid code -- missing end-of-block", "05e15b9024499224cbfeffffffffffffffff7f22feffffffffffffffffffffffffffffff22aa02"],
    ["invalid literal/lengths set (over-subscribed)",
      "05e15b9024499224cbfeffffffffffffffff7f22feffffffffffffffffffffffffffff7f2222"],
    ["invalid literal/lengths set (incomplete)", "05e15b9024499224cbfeffffffffffffffff7fd2ffffffffffffffffffffffffffffff2f2122"],
    ["invalid distances set (over-subscribed)", "05e25b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f22a2"],
    ["invalid distances set (incomplete)", "05e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f1209"],
    ["invalid literal/length code (unused pattern of a one-code code)",
      "05e15b9024499224cbfeffffffffffffffffffffffffffffffffffffffffffffffffff21e23f"],
    ["invalid distance code (unused pattern of a one-code code)",
      "0de05b9024499224cbfeffffffffffffffff7fd2ffffffffffffffffffffffffffffff2f1276"],
    ["invalid distance code (no distance codes)", "0de05b9024499224cbfeffffffffffffffff7fd2ffffffffffffffffffffffffffffff2f123400"],
    ["invalid literal/length code (fixed symbol 286)", "4b1c0300"],
    ["invalid distance code (fixed symbol 30)", "4b043e00"],
    ["invalid distance too far back", "4b044200"],
  ];
  for (const [message, stream] of rejected) {
    test(message, () => {
      for (let n = 0; n <= 300; n++) expect(inflateRaw(hex(stream), n), `size ${n}`).toBeNull();
    });
  }
});
