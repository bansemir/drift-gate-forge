"""Raw-deflate streams and zlib's verdict on each, as zipfile reads them (scratch only).

zipfile: zlib.decompressobj(-15).decompress(data, 1 << 30) + flush(). Writes <out>.bin
(u32 length + stream) and <out>.jsonl ({"error": bool} or {"len", "sha", "eof"}).
"""
import hashlib, json, random, struct, sys, zlib

def zlib_verdict(s):
    o = zlib.decompressobj(-15)
    try:
        out = o.decompress(s, 1 << 30)
        out += o.flush()
    except zlib.error as e:
        return {"error": True, "msg": str(e)[:60]}
    return {"len": len(out), "sha": hashlib.sha256(out).hexdigest(), "eof": o.eof}

class Bits:
    def __init__(self): self.out = bytearray(); self.acc = 0; self.n = 0
    def put(self, v, k):
        for i in range(k):
            self.acc |= ((v >> i) & 1) << self.n; self.n += 1
            if self.n == 8: self.out.append(self.acc); self.acc = 0; self.n = 0
    def code(self, v, k):  # Huffman code, MSB first
        for i in reversed(range(k)): self.put((v >> i) & 1, 1)
    def bytes(self): return bytes(self.out) + (bytes([self.acc]) if self.n else b"")

def crafted_dynamic(rng):
    """A dynamic block header with random (often invalid) code lengths, then random symbols."""
    b = Bits()
    b.put(rng.randint(0, 1), 1); b.put(2, 2)
    hlit = rng.choice([0, 1, 29, 30, 31, rng.randrange(32)]); hdist = rng.choice([0, 1, 29, 30, 31, rng.randrange(32)])
    hclen = rng.randrange(16)
    b.put(hlit, 5); b.put(hdist, 5); b.put(hclen, 4)
    mode = rng.random()
    for i in range(hclen + 4):
        if mode < .3: b.put(rng.randrange(8), 3)
        elif mode < .6: b.put(rng.choice([0, 0, 2, 3, 4]), 3)
        else: b.put([2, 3, 3, 3, 2, 2, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 7, 7][i] if i < 19 else 0, 3)
    for _ in range(rng.randrange(400)): b.put(rng.randrange(2), 1)
    return b.bytes()

def crafted_valid_dynamic(rng):
    """A complete dynamic block built by hand: chosen code lengths, then a symbol stream."""
    b = Bits()
    nlen = rng.choice([257, 258, 260, 286]); ndist = rng.choice([1, 2, 4, 30])
    # literal/length lengths: a complete code over a random subset including 256
    syms = sorted(set([256] + rng.sample(range(nlen), rng.randint(1, min(40, nlen)))))
    dsyms = sorted(rng.sample(range(ndist), rng.randint(1, ndist)))
    def complete_lengths(k):
        if k == 1: return [1]
        # Kraft-complete lengths: start from a full binary tree by splitting leaves
        lens = [1, 1]
        while len(lens) < k:
            i = rng.randrange(len(lens))
            if lens[i] < 15: lens[i] += 1; lens.insert(i, lens[i])
        return lens
    ll = [0] * nlen
    for s, l in zip(syms, complete_lengths(len(syms))): ll[s] = l
    dl = [0] * ndist
    for s, l in zip(dsyms, complete_lengths(len(dsyms)) if rng.random() < .9 else [1] * len(dsyms)): dl[s] = l
    if rng.random() < .1: dl = [0] * ndist
    lens = ll + dl
    # code-length code: lengths 0..15 sent raw as symbols with a fixed code-length code of 4/5 bits
    cl = [5] * 19
    for s in range(16): cl[s] = 4 if s < 14 else 5
    cl[16] = cl[17] = cl[18] = 5
    # make it complete: 14 codes of 4 bits (14/16) + 5 codes of 5 bits (5/32) = 33/32 -> over; fix
    cl = [4] * 16 + [4, 5, 5]  # 17*4bits = 17/16 over... use 15 x 4 bits + 4 x 5 bits = 15/16+4/32 > 1
    cl = [0] * 19
    used = list(range(16)) + [17, 18]
    lc = complete_lengths(len(used))
    for s, l in zip(used, sorted(lc)): cl[s] = l
    if rng.random() < .1: cl[rng.randrange(19)] = rng.randrange(8)  # maybe broken
    b.put(rng.randint(0, 1), 1); b.put(2, 2); b.put(nlen - 257, 5); b.put(ndist - 1, 5); b.put(15, 4)
    order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]
    for i in range(19): b.put(min(cl[order[i]], 7), 3)
    def canon(lengths):
        codes = {}; code = 0
        for l in range(1, 16):
            for s, sl in enumerate(lengths):
                if sl == l: codes[s] = (code, l); code += 1
            code <<= 1
        return codes
    cc = canon([min(x, 7) for x in cl])
    for x in lens:
        if x in cc: b.code(*cc[x])
        else: b.put(rng.randrange(2), 1)
    lc_ = canon(ll); dc_ = canon(dl)
    out_len = 0
    for _ in range(rng.randrange(60)):
        s = rng.choice(syms)
        if s == 256 and rng.random() < .8: continue
        b.code(*lc_[s])
        if s == 256: break
        if s > 256:
            ext = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0][s - 257] if s - 257 < 29 else 0
            b.put(rng.randrange(1 << ext), ext)
            if dc_:
                d = rng.choice(list(dc_)); b.code(*dc_[d])
                dext = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13][d] if d < 30 else 0
                b.put(rng.randrange(1 << dext), dext)
        out_len += 1
    if rng.random() < .7 and 256 in lc_: b.code(*lc_[256])
    for _ in range(rng.randrange(10)): b.put(rng.randrange(2), 1)
    return b.bytes()

def texty(rng):
    words = [b"REPORT", b"zx", b"WRITE", b"'x'.", b"\n", b"DATA", b"lv_a", b"TYPE", b"i", b" ", b"  ", b"ENDCLASS."]
    s = b"".join(rng.choice(words) for _ in range(rng.randrange(1, 400)))
    if rng.random() < .3: s += bytes(rng.randrange(256) for _ in range(rng.randrange(300)))
    if rng.random() < .1: s = b"\x00" * rng.randrange(1, 70000)
    return s

def real_stream(rng):
    data = texty(rng)
    level = rng.choice([0, 1, 6, 9]); strategy = rng.choice([zlib.Z_DEFAULT_STRATEGY, zlib.Z_FIXED, zlib.Z_HUFFMAN_ONLY, zlib.Z_RLE, zlib.Z_FILTERED])
    c = zlib.compressobj(level, zlib.DEFLATED, -15, 8, strategy)
    out = b""; i = 0
    while i < len(data):
        j = i + rng.randrange(1, 500)
        out += c.compress(data[i:j])
        if rng.random() < .2: out += c.flush(rng.choice([zlib.Z_SYNC_FLUSH, zlib.Z_FULL_FLUSH]))
        i = j
    out += c.flush() if rng.random() < .9 else c.flush(zlib.Z_SYNC_FLUSH)
    return out

def mutate(rng, s):
    s = bytearray(s)
    r = rng.random()
    if r < .4 and s:
        for _ in range(rng.randint(1, 3)):
            i = rng.randrange(len(s)); s[i] ^= 1 << rng.randrange(8)
    elif r < .6:
        s = s[:rng.randrange(len(s) + 1)]
    elif r < .7 and s:
        i = rng.randrange(len(s)); del s[i:i + rng.randint(1, 4)]
    elif r < .8:
        i = rng.randrange(len(s) + 1); s[i:i] = bytes(rng.randrange(256) for _ in range(rng.randint(1, 4)))
    elif r < .9:
        s += bytes(rng.randrange(256) for _ in range(rng.randint(1, 20)))
    else:
        return bytes(s), "none"
    return bytes(s), "mut"

def main():
    out, n, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    rng = random.Random(seed)
    stats = {}
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        for _ in range(n):
            r = rng.random()
            if r < .2: s, kind = bytes(rng.randrange(256) for _ in range(rng.randint(0, 80))), "random"
            elif r < .3:
                s = bytearray(rng.randrange(256) for _ in range(rng.randint(1, 120)))
                s[0] = (s[0] & ~6) | 2  # fixed block
                s, kind = bytes(s), "random-fixed"
            elif r < .4: s, kind = crafted_dynamic(rng), "crafted-dyn"
            elif r < .55: s, kind = crafted_valid_dynamic(rng), "crafted-valid-dyn"
            else:
                s, kind = mutate(rng, real_stream(rng))
                kind = "real-" + kind
            v = zlib_verdict(s); v["kind"] = kind
            stats[(kind, v.get("error", False))] = stats.get((kind, v.get("error", False)), 0) + 1
            fb.write(struct.pack("<L", len(s)) + s); fl.write(json.dumps(v) + "\n")
    for k in sorted(stats): print(k, stats[k])

main()
