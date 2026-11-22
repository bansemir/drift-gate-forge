"""Test vectors for the engine's raw inflater (src/engine/parsers/inflate.ts).

Run by `run.sh` with the reference's interpreter; writes test/engine/data/inflate-vectors.json,
which test/engine/inflate.test.ts replays. Each vector is a raw deflate stream (hex), a declared
size, and `outcome(stream, size)` below as the reference interpreter's zlib computes it: the bytes
(hex) or "error".

`outcome` is the contract `inflateRaw(stream, size)` implements. It is zipfile's own reading of a
deflated member whose compressed bytes are `stream` (ZipExtFile hands them all to
`zlib.decompressobj(-15).decompress(data, 1 << 30)` and calls `flush()` at the end), with one
difference, ruling (c) of the build record: the port refuses a stream that yields more or fewer
bytes than declared, where zipfile would cut longer data to the declared size and accept shorter
data whose CRC-32 matches. A stream that zlib rejects (`zlib.error`) is "error" whatever the size.

The streams are literal bytes, chosen from the differential check of Task 8 (hand-assembled
streams and samples of its generators); nothing is compressed here, so the file does not depend on
the machine's zlib build. A size "x" is the number of bytes zlib yields from the whole stream,
"x-1" and "x+1" one fewer and one more; streams that zlib rejects give their sizes as numbers.
Group comments name the message macOS's libz printed when the streams were chosen; the vectors
record no message, only bytes or "error".
"""
from __future__ import annotations

import json
import sys
import zlib
from pathlib import Path


def outcome(stream: bytes, size: int) -> bytes | None:
    """The member's bytes under the port's contract, or None ("error")."""
    d = zlib.decompressobj(-15)
    try:
        data = d.decompress(stream, 1 << 30) + d.flush()
    except zlib.error:
        return None
    return data if len(data) == size else None


def full_yield(stream: bytes) -> int | None:
    """How many bytes zlib yields from the whole stream, or None when it rejects the stream."""
    d = zlib.decompressobj(-15)
    try:
        return len(d.decompress(stream, 1 << 30) + d.flush())
    except zlib.error:
        return None


#: (name, stream as hex, declared sizes), in groups.
STREAMS: list[tuple[str, str, tuple[int | str, ...]]] = [
    # Every check zlib makes, one hand-assembled stream each (and the control stream they share).
    ('dynamic block, crafted control',
     '05e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f220a',
     ('x', 'x-1', 'x+1')),
    ('refused, crafted: invalid block type', '07', (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: invalid stored block lengths', '010500000068656c6c6f', (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: too many length symbols',
     'f5e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2ffeffff230a',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: too many distance symbols',
     '05fe5b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f22feff7f0b',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: code-length code over-subscribed',
     '05e1db9224499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f220a',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: code-length code incomplete',
     '05e15b90244992244bbcbfbfbfbfbfbfbfbf3fe2fbfbfbfbfbfbfbfbfbfbfbfbfbfbfb2b220a',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: repeat with no previous length',
     '05e15b9024499224cb3efeffffffffffffffff7ff0ffffffffffffffffffffffffffffff171105',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: repeat past the last length',
     '05e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2fe2bf',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: missing end-of-block code',
     '05e15b9024499224cbfeffffffffffffffff7f22feffffffffffffffffffffffffffffff22aa02',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: literal/length code over-subscribed',
     '05e15b9024499224cbfeffffffffffffffff7f22feffffffffffffffffffffffffffff7f2222',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: literal/length code incomplete',
     '05e15b9024499224cbfeffffffffffffffff7fd2ffffffffffffffffffffffffffffff2f2122',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: distance code over-subscribed',
     '05e25b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f22a2',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: distance code incomplete',
     '05e15b9024499224cbfeffffffffffffffff7fe2ffffffffffffffffffffffffffffff2f1209',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: unused pattern of a one-code literal/length code',
     '05e15b9024499224cbfeffffffffffffffffffffffffffffffffffffffffffffffffff21e23f',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: unused pattern of a one-code distance code',
     '0de05b9024499224cbfeffffffffffffffff7fd2ffffffffffffffffffffffffffffff2f1276',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: distance code with no distance codes',
     '0de05b9024499224cbfeffffffffffffffff7fd2ffffffffffffffffffffffffffffff2f123400',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: fixed literal/length symbol 286', '4b1c0300', (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: fixed distance symbol 30', '4b043e00', (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    ('refused, crafted: distance too far back', '4b044200', (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    # Block types and block boundaries.
    ('stored block', '010500faff68656c6c6f', ('x', 'x-1', 'x+1')),
    ('stored block of length 0', '010000ffff', ('x', 'x+1')),
    ('two stored blocks', '000300fcff616263010300fcff646566', ('x', 'x-1', 'x+1')),
    ('stored block, wrong NLEN by one bit', '010500010068656c6c6f', (0, 1, 3)),
    ('fixed block', '4b4c4a0600', ('x', 'x-1', 'x+1')),
    ('fixed block, 9-bit literals', '7bf27f0200', ('x', 'x-1', 'x+1')),
    ('fixed block, empty', '0300', ('x', 'x+1')),
    ('fixed block, length 258 (symbol 285)', '4b1c0500', ('x', 'x-1', 'x+1')),
    ('fixed block, every length code',
     '4b040210000308800218800304400228000d60002c0007c0030800220009800c4001a002a001a00318003008c01000c3'
     '008c00300a00',
     ('x', 'x-1', 'x+1')),
    ('fixed block not final, stream ends at the block boundary', '4a0400', ('x', 'x-1', 'x+1')),
    ('fixed block then stored block (byte alignment)', '4a04040200fdff6263', ('x', 'x-1', 'x+1')),
    ('stored block not final, stream ends at the block boundary', '000300fcff616263', ('x', 'x-1', 'x+1')),
    ('sync-flush marker only (empty stored block, not final)', '0000ffff', ('x', 'x+1')),
    ('two fixed blocks, the second starting mid-byte', '4a042c0900', ('x', 'x-1', 'x+1')),
    # Distances and the 32 KiB window.
    ('distance 32768 reaching the first byte',
     '8b888c4a1c05a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a36014'
     '8c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c12818'
     '05a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a'
     '46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c'
     '8251300a46c1281805a360148c8251300a463a00deff0f00',
     ('x', 'x-1', 'x+1')),
    ('distance 32768 one byte before the start',
     '8b888c4a1c05a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a36014'
     '8c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c12818'
     '05a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a'
     '46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c'
     '8251300a46c1281805a360148c8251300a463800deff0f00',
     (0, 1, 3, 32770)),
    ('distance 3 after 2 bytes', '4b4c022200', (0, 1, 3)),
    ('distance 2 after 2 bytes, overlapping copy', '4b4c824000', ('x', 'x-1', 'x+1', 2, 3, 5)),
    ('distance 1 run', '4b1cf10000', ('x', 'x-1', 'x+1', 1, 200)),
    # Streams cut short: zlib yields every complete literal and match, and the stored bytes present.
    ('fixed stream cut before its end-of-block code', '0b720df00f0a51a84a2e2dd1e30a0ff20c7155d0e302', ('x', 'x-1', 'x+1')),
    ('stored block cut after 6 of 10 bytes', '000a00f5ff5245504f5254', ('x', 'x-1', 'x+1')),
    ('stored block cut inside its length field', '000a00', ('x', 'x+1')),
    ('stored block cut after its header', '000a00f5ff', ('x', 'x+1')),
    ('cut between a length code and its distance code', '9b301108', ('x', 'x-1', 'x+1')),
    ('cut inside the extra bits of a distance', '9b30117801', ('x', 'x-1', 'x+1')),
    ('cut inside the dynamic header', '05e15b9024', ('x', 'x+1')),
    ('cut inside the code lengths', '05e15b9024499224cbfeffffffffffffffff7fe2', ('x', 'x+1')),
    ('cut after the block header bits', '05', ('x', 'x+1')),
    ('cut right before a code of a one-code literal/length code',
     '4a0434886f41922449922cfbffffffffffffffffffffffffffffffffffffffffffffffffff878008',
     ('x', 'x-1', 'x+1')),
    ('cut right before a code of an empty distance code',
     '4a0434846f41922449922cfbffffffffffffffffff49f4ffffffffffffffffffffffffffffff4904c0',
     ('x', 'x-1', 'x+1')),
    ('empty code-length code, cut inside the code lengths', '4a041400000000000000', ('x', 'x-1', 'x+1')),
    ('empty code-length code, all lengths read (no end-of-block)',
     '4a041400000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
     (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 300)),
    # Empty input, declared size 0, data after the final block.
    ('empty stream', '', ('x', 'x+1')),
    ('data after the final block', '4b04004a554e4b4a554e4b', ('x', 'x-1', 'x+1')),
    ('final stored block, then garbage', '010200fdff6f6bffffff', ('x', 'x-1', 'x+1')),
    # The bomb shape in miniature.
    ('10,000 zero bytes from a few bytes (bomb shape)',
     '631805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251300a46c1281805a360148c8251'
     '300a46c1281805a360148c8251300a86010000',
     ('x', 'x-1', 'x+1', 0, 100, 1024)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid bit length repeat".
    ('refused, sampled #1', 'bd9ab60c0326', (0, 64)),
    ('refused, sampled #2', '0ca1240d00c9ee0821af9e8b09', (0, 64)),
    ('refused, sampled #3', '257532a2aad772e994db4d032a', (0, 64)),
    ('refused, sampled #4', 'ec60c671881ebbef983fe71561b101', (0, 64)),
    ('refused, sampled #5', '7d038428dbc3bc6179d6ec910d7e162e2c84', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid block type".
    ('refused, sampled #6', '06', (0, 64)),
    ('refused, sampled #7', '07', (0, 64)),
    ('refused, sampled #8', '0e', (0, 64)),
    ('refused, sampled #9', '0f', (0, 64)),
    ('refused, sampled #10', '16', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid code -- missing end-of-block".
    ('refused, sampled #11',
     '2c807a31f758b3094a5ab018aa370d03344ca91c8fc80e8bc1e9d3d55c4b0b2ea43113',
     (0, 64)),
    ('refused, sampled #12',
     'edfd206ec008c5d0bd9017f4cfedba45426e2905ac5b345ce8165103ec42bde5ba010f',
     (0, 64)),
    ('refused, sampled #13',
     '1cc354f74877ed8880aaba119ca57d737f5acf33eb0e5488be114e3b18c01fc011484b4a5d7766c2983f90e68e028ced'
     '4ea84f',
     (0, 64)),
    ('refused, sampled #14',
     'ecc13101000000c2a0f56f6d094fa00000001e060000ffff62601805a360148c8271303200000000ffff63601805a360'
     '148c825130520100',
     (0, 64)),
    ('refused, sampled #15',
     '05c1b10900310800c055ecd2b983a88520162a5887f4a9c38fff7793d6babe851ac24e5508a021ec54851ac24e5528d4'
     '3469ad0093d67adf3ef7edf303',
     (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid code lengths set".
    ('refused, sampled #16', '0411248c', (0, 64)),
    ('refused, sampled #17', '0514b40d', (0, 64)),
    ('refused, sampled #18', '051db21f', (0, 64)),
    ('refused, sampled #19', '0c008009', (0, 64)),
    ('refused, sampled #20', '0d1d7201', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid distance code".
    ('refused, sampled #21', '02fe10', (0, 64)),
    ('refused, sampled #22', '0b07ff', (0, 64)),
    ('refused, sampled #23', '1bc94f', (0, 64)),
    ('refused, sampled #24', '22f59717', (0, 64)),
    ('refused, sampled #25', '42f93dab', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid distance too far back".
    ('refused, sampled #26', '02c1', (0, 64)),
    ('refused, sampled #27', '03a2', (0, 64)),
    ('refused, sampled #28', '4241', (0, 64)),
    ('refused, sampled #29', '8220', (0, 64)),
    ('refused, sampled #30', '020224', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid distances set".
    ('refused, sampled #31',
     '04e3f1a76d5bd7344d770074000006008001f40e0000009800130600000d00000000090000d0a001400100b406000000'
     '001522fe6d06',
     (0, 64)),
    ('refused, sampled #32',
     '0ce3f1a7755dd3344d03a0010000000d00300000c0c06462000000000c80010034000000000005000a0000d000d00048'
     '21e257c4f73af2dfc7fb0f',
     (0, 64)),
    ('refused, sampled #33',
     '05fdf1a76d5dd334cf0300d00000000000000034a0000000000040016800000000000000060000300000000022444444'
     '444404111111212244c4ce3b21',
     (0, 64)),
    ('refused, sampled #34',
     '05fdf1a7755dd7353d030000000800bd030000d0010000000000000000400703000000008009980c06000000e800d093'
     '489224491249922491646ef41f77d5',
     (0, 64)),
    ('refused, sampled #35',
     '0de3f1a7755dd7353d0300000000000000000000000000a00100d0011d00000000004001000000000000002249f6ff7f'
     'dbefd6dafd6fdbeffb5af5fbeab003',
     (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid literal/length code".
    ('refused, sampled #36', '1a0f', (0, 64)),
    ('refused, sampled #37', '1aa7', (0, 64)),
    ('refused, sampled #38', '1b37', (0, 64)),
    ('refused, sampled #39', '1bfb', (0, 64)),
    ('refused, sampled #40', '1a4b6928', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid literal/length/distance code".
    ('refused, sampled #41', '0b44ff744a3c4391c1ec2c1fcfec49226a991083006e339067ef', (0, 64)),
    ('refused, sampled #42', '1b6f2b1cf794213bc5c01f9daeb7521de846ca392a9c9c5c436d', (0, 64)),
    ('refused, sampled #43', '22f5c3b89326b6607ef4183da475d3e54a9fef062d31e6a8de10', (0, 64)),
    ('refused, sampled #44', '22fa01dbb84531c5d1325ee3d03e5ae463d3151e3ed7fef4c8d9', (0, 64)),
    ('refused, sampled #45', '6a87beda8f9497a4b7e8635faddfce8b5b596a837527ade6a3fb', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid literal/lengths set".
    ('refused, sampled #46', 'ecc1010d000000c220fba77e0637600000000017020000ffff', (0, 64)),
    ('refused, sampled #47',
     '44bd40529490586e54c1f2bf209c5c7240620277d91a427af968b97ce14a4e33323956294f0ef30b',
     (0, 64)),
    ('refused, sampled #48',
     '05c1241018a186b07e89a9642da2fb8f19c2a9cd10535f4141cca0f6cc4c8e8ddf4691d178b4efa9b1eed86800',
     (0, 64)),
    ('refused, sampled #49',
     '05c1b10d00210c04c1dc559039a307a4bd80c8d6ea245a415f3d339137e77fbfe575d8d6615b3106eac2797306eac2a8'
     '0ba32efc00',
     (0, 64)),
    ('refused, sampled #50',
     '05c1310a00200c03c0af74ebe62f3a37842e4ea228384be8ebbd6b3190acd67d6bbb7c30902cb3d6b1564d0403c972f9'
     'b86fed9a880f',
     (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "invalid stored block lengths".
    ('refused, sampled #51', '00acb339d1', (0, 64)),
    ('refused, sampled #52', '00d30af4ec', (0, 64)),
    ('refused, sampled #53', '0102ff7a78', (0, 64)),
    ('refused, sampled #54', '01d92acdca', (0, 64)),
    ('refused, sampled #55', '1039aa405e', (0, 64)),
    # Random streams for which macOS's libz 1.2.12 reports "too many length or distance symbols".
    ('refused, sampled #56', '145e31', (0, 64)),
    ('refused, sampled #57', '6c9ea9', (0, 64)),
    ('refused, sampled #58', 'dd5f5a', (0, 64)),
    ('refused, sampled #59', 'f4db87', (0, 64)),
    ('refused, sampled #60', 'f53fc3', (0, 64)),
    # Streams of the differential's generators that zlib reads, ended and cut short.
    ('sampled crafted-dyn, cut short #1',
     '55204768003088d7625061c37663c652300ed9d7899617fd41e026a8c231e334ee0a4464dd2bed5f8bbf3c1fe7c7fbf7'
     '3603a39e2488d92e',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-dyn, cut short #2',
     '0d814490a2a609e0577dca992e9369c918ee1dcde7ad7ce4f46529f52b05ee409fdae94dfdfb1be16f7e296eda7bdccd'
     '26',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-dyn, cut short #3',
     'ece9058018088023b0fdb29d87366bc76c61620bc84d2e16412e3561a3dee0d46b68216777e8f001edc4a8063f655dac'
     '03',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-dyn, cut short #4',
     '0c81c9db645cbaee8d787edaa6f93afaecf197a5bd35e6dbe58b671394e5b387bbee447baabd73d10de1026f29fc00',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-dyn, cut short #5',
     '245d3180000508ca83c2cceaf6431f877cf84925136cf48a584ad477b647fd787569f5f3ed622f272651e542fa1a18',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, cut short #1',
     '04e0618b24cbb22c4d1b000e9901ea006e00740305050000000000002c360000000000000000c0060080011800006001'
     'c00a007000a000a8040000200112208104800428000000006001b08005008b0100000018a1ffe6f1abfed28fff6dbfbe'
     '3eff8fffdf8ff9f8eb9ff18ffe97c7e3dff7faf8dcf5fde7e7eb7702',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, cut short #2',
     '04e0618f2449b22c3d0300000000000000000000000000000000000000600000c0004001008003008000000000000000'
     '000000000000000000120000200100000000008000000000002000004000008004000000000000800460000000000003'
     '140000c00000000c000000107a7ffffdf4f9664efefbf3efdb774b02',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, cut short #3',
     '04e0618f2449b22c3d0300040000010400000009a01a001a0000a000000050000000000000001a00d040010010090000'
     '0000a802000000802aa08002000000100500000a00000000000000000048002800000000000060000000006000000080'
     '990200340000c000003000000050be7c5cef7ebd7dfef7a73f9fffbcbffffbe3381e7fffeffb7ff7ef97e701',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, cut short #4',
     '04e0618f2449b22c3dc3000000000000000000000000e000000000000000002001004002080500380000000078000000'
     '000000000090000000000000000020010700c00100000038000008040000000000000000000000000007000000000080'
     '0000000000000000a0000083d1f7b5193be2f3cf36ee31ab00',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, cut short #5',
     '04e0618f244dd3f33c0340020000002800400f00600000000020000000000006000000600000000000802a2400000000'
     '000000000000000000200018000000000004000000000000000048000000000900000000000000000000060205000000'
     '0000800200002800000000288e57ebef01979fbf755fe7b5abfbafae75fdea795b0b',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, ended #1',
     '04e061cb354dd3f33c0300000040014051d003c002000000580000000060280060a68101000000000000000000606001'
     '07000000c001c00e000000ec00c0ce06001b00c0020000800160000068a08106000a205acfbfcf378fbefdfb39d6fcdf'
     'fefdd7363faefdeff9ffcfbefecbfffefd773eef7f9f6b8ceb77b5d7cfdfcde7c1d200',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, ended #2',
     '04e361af2ccbb2eb3c030000000d000000004003000000000000a804000048a001340000050000000000500000000500'
     '480000000005004003680000000000000000006400090000506800c0000000030080048004006000030bc05a00000000'
     '00600d00400318a30100680040b7601820b7e9b4ff9ffe49bff33fcbbc9df321dd96df9f9fffe3fbfdf9f9ff7c7cf6e5'
     '709a6f97efef4b9f3edfff7800',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, ended #3',
     '04fd618f24cbb2ec3c0300000009000000000534000000000000d0400080230120010001000124000000800400000010'
     '00802c00001a001a00000000000000000000002000000000000000208144000000000000000000000100000000010000'
     '80025000000000001400140080002001080000c261100000c0f3a76e2dc5fb337fef7d59bfedb7f759ef77cedbd8d3d2'
     '3e75ff39d277cf3fedd700',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, ended #4',
     '05e0618b24cbb22c4d03000000e038000000005425090901040000180300000000000000c00000005d00000000004938'
     '0000000000000e00800364025014000000000500000d00d000003880251900910090327dfb21f9e2fb675ae6fd5f9d7b'
     'bb5ea39439d63cf54ffeff1bcb0b3ffaaaff96f3d99f3ffb2d00',
     ('x', 'x-1', 'x+1')),
    ('sampled crafted-valid-dyn, ended #5',
     '05e0618f2449922ccb22100000000000000000009100000040150000000c060000000000000070008003008000000009'
     '000090000000400001c08100000009000000a4c30d000000000c00600a0000000002000000000000051400a000000030'
     '00300000a030c001008003800106a5cffd3de9c9c8aff6b7fce47b8fa1ffdeed13bebef64ffcfad5dfaf3bdfd376fccb'
     '4ab9d5ffc22f07',
     ('x', 'x-1', 'x+1')),
    ('sampled random, cut short #1',
     '73bced1d1d2e96962a55635c6b90a8f4e8c89a1f56499420357d793cf2c5e6ea3b15071b1dfce05cc922d9ed8ebe117f'
     'b5251a',
     ('x', 'x-1', 'x+1')),
    ('sampled random, cut short #2',
     'd3ed33e1682f661351a52fae701a6216a98b275bf2d5946f00c3916be5f9aa4bc6cac48b46f77b2deaefbb92',
     ('x', 'x-1', 'x+1')),
    ('sampled random, cut short #3',
     'eaaa7c5d9630a888b674ba9150cb6030cdf5bb031e4088360f31ee1049ce061b20293deb9959',
     ('x', 'x-1', 'x+1')),
    ('sampled random, cut short #4',
     '0a9fe92a37e0980c34b4353f9cca59d967964d9124b1600dce208e91973e155ce4',
     ('x', 'x-1', 'x+1')),
    ('sampled random, cut short #5',
     'cab7cff667737f694d36c680b2ee753ecdf7134bc884912cebc9a7ecbda755',
     ('x', 'x-1', 'x+1')),
    ('sampled random, ended #1',
     '03742a85f6a2362cfa03f7a83e26dc659c3d87b82ec53711c399ad575be47c70257e31badb56cfeeb93a2b1cf0a60b14'
     '508ddb932eece47da319a32261bce75bb79fead039b29f50c399fe4d1ad15366',
     ('x', 'x-1', 'x+1')),
    ('sampled random, ended #2',
     '8bde74990b00a2391414dcd168a88ddeed26de5aa129302f34afed655c828071d4e12782928e7e37ce1cea0868458df6'
     'a6a2e08e8b289eb7ea73a326b0ef04eb2f2c2f292d43768f30fbd9b8f13f89e5',
     ('x', 'x-1', 'x+1')),
    ('sampled random, ended #3',
     '8b2c363971a987218852b4b11800f605555da526faa78d3591a79266f16b779217e591edd78ca7dcb8178d5c577143b2'
     '059f3ca093e6c5097229a60cd47e0aeb2b526815da535c2aa7f1a93430e6ee',
     ('x', 'x-1', 'x+1')),
    ('sampled random, ended #4',
     '9389a90548e185bec26bae03665ffba2ac8e78a7c360a5763c11bc5d177c5ec62f4d40cd58217157319be4d9a653ec36'
     '2a772f193b6a9c06cb9d84864418873caa7e111f4f9135b90150ed5a9513d3',
     ('x', 'x-1', 'x+1')),
    ('sampled random, ended #5',
     'bbf50ff06800b51b9731c1c9c2d0725652f8bee4e4c36e4fa17cd6eea686cc695f98c2d7e551577bcb03d57cfdd86bcb'
     '566e830cfaf2db831d2adc189f8b619df691880e2e8eca96b35b320ed10a36',
     ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, cut short #1',
     '0b98b7c62355ec393773802dd7f12d6641a6fc2afbb5820e1f8a5b4c1667d56696e56519',
     ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, cut short #2',
     'bbab7476d2ba394dee73591375f68790cbe6b1ad81a0c010df5c2c609911250a02ab26',
     ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, cut short #3', '8be38ba950d493ec489bcfdddc159968e15aa01fce2cf7a63f38f1', ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, cut short #4', 'baf925cee2726068c9b51a5e9705a18c619385f6bc7b9272db1fbd', ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, cut short #5', 'fbfd46312326ab7bc11943314ab070b0a5273f543a5244c50e95', ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, ended #1',
     '5b6e09689ee683961961193190a658a2a56a5db24c00e783a1a60d58a1754ee68f4853560818fdc53a0cdca02cc21d6f'
     '763522a40248a1b846b200f7c5d50ef45630bea414ec3e05754861711699e7523520afcfad44d8bbe40e9fd4c25257fb'
     '50c017d32208277ef4200c0a1557b37cde5fa1eea8336bc1',
     ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, ended #2',
     '639c63173108205ca6b8415eb9f05948cb4d2f97855f3bf63e69fd5c9fc50cb5d77f328c4b3f2025d9b466525ee3373d'
     '59f99ed0d66840f12e5450e3eb8d3a4c4577da30f172170487177ac3dcff94a800fab59173024d4ce4d99726bcae7e98'
     '56037b2bd7b84c27828d101b87ed696dcac6a9fbdbdd9f',
     ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, ended #3',
     'eb73e2325cc5a909e80555707c30039869a35997b8d8c80c63097d8d5f9d08fd1ec4ec0a1a234a31466bc089e25181fe'
     'f3037e47ca9d8adf50b7335260e95fe074aa81e532985f4f0abfe19b76472c4d59447b4b008b1102435434ecfaede077'
     'a23ecf2a885b3f8572c747fd16ede0ee86473574f6bd9b',
     ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, ended #4',
     '034406e1691751025b952a4cb91b436b108cbbe9a12933058ebdce8364c7c564a19e452183e0de84bddd37806e9940e6'
     '0141e2e97e647c28be468ed6e89623078e82f130e460f2f17b5b01edda9d882007b56824a8d072ec73ffe6d09bf569e4'
     '0fac1bb9a959f1ecd767c6e398718c81166a609c1ad3',
     ('x', 'x-1', 'x+1')),
    ('sampled random-fixed, ended #5',
     '034cae6334bd565576f6b96a1c0552757f5d19f75a0403181f0658523f1b089b7f397fcf61cbcb65f8337000c4d80c4f'
     '10b74d599201437d5420ea9040722f1de74dc59dc9e219be19c6b7f29943511be80fe684bc415b14bfef92cb8b390b55'
     'b6322227c7e33544f849eca83749d78405ab2b71e988',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, cut short #1',
     '000401fbfe0a444154412778272e454e44434c4153532e444154412020205245504f5254444154415245504f5254454e'
     '44434c4153532e444154410a575249544544415441695752495445454e44434c4153532e0a5459504544415441202054'
     '595045454e44434c4153532e454e44434c4153532e692778272e7a787a782778272e454e44434c4153532e2020524550'
     '4f5254207a785245504f',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, cut short #2',
     '000501fafe4441544120202778272e0a20200a20200a6c765f6157524954455459504520205245504f52540a0a545950'
     '45692020545950456c765f612057524954456c765f617a78692069545950455245504f52544441544120692057524954'
     '4520444154416c765f61690a2778272e6954595045692778272e7a78',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, cut short #3',
     '000600f9ff5245504f5254000000ffff01770088ff202057524954452778272e202020206c765f612020207a78277827'
     '2e7a78695245504f52542020454e44434c4153532e5459504520545950450a692778272e5752495445454e44434c4153'
     '532e5752495445207a7820696c765f61454e44434c4153532e0a0a444154410a444154410a690a54504569',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, cut short #4',
     '000a01f5fe44415441454e44434c4153532e692778272e69200a444154415245504f52542778272e5245504f52542020'
     '2057524954454441544169545950452778272e575249544569692778272e69692778272e20696c765f610a2778272e69'
     '454e44434c4153532e444154415752495445444154417a78207a7854595045444154410a20',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, cut short #5',
     '000a02f5fd545950454441544169690a0a444154410a692778272e69200a0a2778272e545950455245504f5254524550'
     '4f525457524954457a786c765f6154595045454e44434c4153532e2020454e44434c4153532e207a7820575249544527'
     '78272e6c765f610a7a78454e44434c4153532e695245504f52540a205245',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, ended #1',
     '000800f7ff575249544569454e000000ffff015200adff44434c4153532e54595045545950450a444154416944415441'
     '2778272e6c765f617a780a545950456c765f6120200a6c765f615752495445454e44434c4153532e6c765f616c765f61'
     '57524954452778272ec6f0ef38ced0c507d0aadd9341e491fa52',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, ended #2',
     '000a00f5ff444154415245504f5254000000ffff0165009aff695245504f525420204441544157524954450a57524954'
     '452778272e5752495c4544415441444154412044415441206c765f616c765f61202069545950452020454e44434c4153'
     '532e7a78454e44434d4153532e6c765f6144415441697a787a782778272e',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, ended #3',
     '002400dbff6c765f6120206c765f612778272e2778272e444154410a2778272e545950452020202052000000ffff0167'
     '0098ff45504f52545a7869454e44434c4153532e20207a7854595045202057424954457a785245504f52540a6c765f61'
     '20202778272e454e44434c4153532e69444154415245504f525457524954452778272e2778272e69454e44434c415353'
     '2e202020200a44415441',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, ended #4',
     '002500daff0a5459504520204441544157524954450a454e44434c4153532e6c765f610a5245504f5254000000ffff01'
     '6b0094ff6c765f616944415441695752495445454e44434c4153532e0a6969200a0a2778272e0a545950450a20206944'
     '4154416c765f610a20202020695752495445545950452778272e454e44434c4153532e444154416c765f61697a785459'
     '50450a05545950450a200a2044415441',
     ('x', 'x-1', 'x+1')),
    ('sampled real-mut, ended #5',
     '003500caff2778272e205752495445444154412778272e695752495445202069454e44434c4153532e0a454e44434c41'
     '53532e20202054595045000000ffff014500baff2020545950456c765f6169454e44434c4153532e5245504f52547af8'
     '5245504f52546c765f615245504f5254697a787a78454e44434c4153532c57524954455245504f5254',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, cut short #1',
     '007a0085ff4441544120454e44434c4153532e545950455245504f52546c765f617a780a0a2020205245504f52542045'
     '4e44434c4153532e5245504f5254454e44434c4153532e697a782020205245504f5254695752495445207a785245504f'
     '5254202778272e692778272e6c765f612778272eefa87f24ece94212e57328000000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, cut short #2',
     '007b0084ff54595045454e44434c4153532e69454e44434c4153532e2020206c765f61697a7854595045444154417a78'
     '5245504f52546954595045202778272e6c765f615245504f525444415441444154410a69202054595045575249544552'
     '45504f525457524954452778272e0a444154416c765f61444154415752495445000000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, cut short #3',
     '007e0081ff0a6957524954455245504f52542778272e57524954456c765f61454e44434c4153532e5752495445575249'
     '544544415441207a7844415441454e44434c4153532e44415441545950450a20204441544144415441444154417a7854'
     '5950457a785752495445696c765f6120454e44434c4153532e545950456c765f616920000000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, cut short #4',
     '007e0081ff205245504f52542b0ba1891bb1aa5e40385f3e88bcb82abe62c60120242eff8217c81d1a81d59a36b7b40c'
     '9dc6ab57f27f707e4a92cc206adb0d242d7904f9e6a6e7c9a4c09bd5b1d7fb1c49ec6c959326715d636fe6305d26edd2'
     'ceb18f3125c83b991f6198b8d36889eb43ca7d68f0e7b5d2ad892fdd230a56ee008e96000000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, cut short #5',
     '0080007fff57524954456c765f61202020206c765f6120ecb5aebd2598c5e5645fbbdf7f5bdba72769266c17e21f1e06'
     '379c1caeb2ab66681d99ba40d0c1c438a8c4d4ff827638bc7940c66bae1c133613329bc5e01a241b60eeff5c1357743c'
     '1e86c290ae392bb23799548cea19d1bf226d99dcc8707b417d717720659611b399632ed736000000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, ended #1',
     '006a0095ff54595045444154412020454e44434c4153532e2778272e7a785245504f52545245504f5254454e44434c41'
     '53532e20575249544544415441444154416920206c765f612778272e207a784441544120202057524954454441544145'
     '4e44434c4153532e695245504f5254000000ffff010000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, ended #2',
     '0074008bff7a78444154410a5245504f52546c765f612020696954595045575249544520205752495445545950454441'
     '54412778272e4441544120545950455459504569454e44434c4153532e44415441692778272e20690a692778272e2020'
     '44415441545950455dc58c70a5c5167ac2c4773a38c58ad5d4000000ffff010000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, ended #3',
     '0080007fff57524954455245504f52542020200a6c765f612778272e454e44434c4153532e2020444154412020575249'
     '54456c765f61207a780a202044415441692020454e44434c4153532e57524954455245504f5254545950455752495445'
     '545950456c765f612778272e575249544554595045695459504520200a0a2778272e69690a000000ffff010000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, ended #4',
     '00870078ff2020545950452020454e44434c4153532e454e44434c4153532e54595045696c765f61454e44434c415353'
     '2e5245504f5254454e44434c4153532e2778272e6c765f616c765f615459504520202020454e44434c4153532e575249'
     '544520575249544520205752495445444154415459504520206c765f61545950452778272e7a782020202069000000ff'
     'ff010000ffff',
     ('x', 'x-1', 'x+1')),
    ('sampled real-none, ended #5',
     '008b0074ff2778272e2020545950456c765f612020575249544520206c765f610a20205752495445444154417a785245'
     '504f52542778272e6c765f615245504f52547a78444154416957524954452054595045205752495445454e44434c4153'
     '532e54595045444154410a20202057524954450a69697a786c765f612778272e205245504f5254444154415752495445'
     '000000ffff010000ffff',
     ('x', 'x-1', 'x+1')),
]


def vectors() -> list[dict[str, object]]:
    out: list[dict[str, object]] = []
    seen: set[tuple[str, int]] = set()
    for name, stream_hex, sizes in STREAMS:
        stream = bytes.fromhex(stream_hex)
        x = full_yield(stream)
        for spec in sizes:
            if isinstance(spec, str):
                if x is None:
                    raise SystemExit(f"inflate_vectors: {name}: size {spec!r} of a stream zlib rejects")
                size = {"x": x, "x-1": x - 1, "x+1": x + 1}[spec]
            else:
                size = spec
            if size < 0 or (stream_hex, size) in seen:
                continue
            seen.add((stream_hex, size))
            result = outcome(stream, size)
            out.append({"name": name, "stream": stream_hex, "size": size,
                        "outcome": "error" if result is None else result.hex()})
    return out


def main() -> None:
    path = Path(sys.argv[1])
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [json.dumps(v, ensure_ascii=True, separators=(",", ":")) for v in vectors()]
    with path.open("w", encoding="ascii", newline="\n") as fh:
        fh.write('{"contract":"outcome(stream, size) in tools/golden/inflate_vectors.py","vectors":[\n')
        fh.write(",\n".join(lines) + "\n]}\n")
    print(f"inflate_vectors: {len(lines)} vectors")


if __name__ == "__main__":
    main()
