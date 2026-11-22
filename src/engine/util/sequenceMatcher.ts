// SequenceMatcher: the algorithm of CPython 3.12's difflib.SequenceMatcher (PSF-2.0, see
// THIRD_PARTY_LICENSES.md), for what the reference uses: no junk function, autojunk=False. The
// statement alignment pairs old and new statements by it and decides renames by its ratio, so
// the pairs (tie-breaks included) and the ratio (to the last bit) must be CPython's.
//
// Python semantics, not Python text:
// - A string is a sequence of code points: Array.from(s) keeps a character outside the Basic
//   Multilingual Plane as one element. Elements compare by value (strings).
// - Python dicts are Maps, never object literals: an element can be "constructor" or "__proto__".
//   b2j is filled in the order of b, as setdefault does.
// - The tuples that get_matching_blocks sorts are ordered by (i, j, k) numerically.
// The methods follow the order of the Python class and are named after theirs in camelCase.
// The junk set stays empty and the popular set does not exist (autojunk is off); the two junk
// extension loops of findLongestMatch are kept as in Python, where they never extend.

export type Opcode = [tag: "replace" | "delete" | "insert" | "equal", i1: number, i2: number, j1: number, j2: number];

type Block = [i: number, j: number, k: number];

function calculateRatio(matches: number, length: number): number {
  if (length) return (2.0 * matches) / length;
  return 1.0;
}

function elements(seq: readonly string[] | string): readonly string[] {
  return typeof seq === "string" ? Array.from(seq) : seq;
}

export class SequenceMatcher {
  private readonly a: readonly string[];
  private readonly b: readonly string[];
  private b2j = new Map<string, number[]>();
  private readonly bjunk = new Set<string>();
  private fullbcount: Map<string, number> | null = null;
  private matchingBlocks: Block[] | null = null;
  private opcodes: Opcode[] | null = null;

  constructor(a: readonly string[] | string, b: readonly string[] | string) {
    this.a = elements(a);
    this.b = elements(b);
    this.chainB();
  }

  // For each element x in b, b2j.get(x) is the list of the indices in b where x appears, in
  // increasing order.
  private chainB(): void {
    const b2j = new Map<string, number[]>();
    this.b2j = b2j;
    const b = this.b;
    for (let i = 0; i < b.length; i++) {
      const elt = b[i] as string;
      let indices = b2j.get(elt);
      if (indices === undefined) {
        indices = [];
        b2j.set(elt, indices);
      }
      indices.push(i);
    }
  }

  private findLongestMatch(alo: number, ahi: number, blo: number, bhi: number): Block {
    const { a, b, b2j, bjunk } = this;
    let besti = alo;
    let bestj = blo;
    let bestsize = 0;
    // find longest junk-free match
    // during an iteration of the loop, j2len.get(j) = length of longest junk-free match ending
    // with a[i-1] and b[j]
    let j2len = new Map<number, number>();
    const nothing: number[] = [];
    for (let i = alo; i < ahi; i++) {
      // look at all instances of a[i] in b
      const newj2len = new Map<number, number>();
      const indices = b2j.get(a[i] as string) ?? nothing;
      for (let n = 0; n < indices.length; n++) {
        const j = indices[n] as number;
        // a[i] matches b[j]
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) ?? 0) + 1;
        newj2len.set(j, k);
        if (k > bestsize) {
          besti = i - k + 1;
          bestj = j - k + 1;
          bestsize = k;
        }
      }
      j2len = newj2len;
    }

    // Extend the best by non-junk elements on each end.
    while (besti > alo && bestj > blo && !bjunk.has(b[bestj - 1] as string) && a[besti - 1] === b[bestj - 1]) {
      besti -= 1;
      bestj -= 1;
      bestsize += 1;
    }
    while (
      besti + bestsize < ahi &&
      bestj + bestsize < bhi &&
      !bjunk.has(b[bestj + bestsize] as string) &&
      a[besti + bestsize] === b[bestj + bestsize]
    ) {
      bestsize += 1;
    }

    // Now that we have a wholly interesting match (albeit possibly empty!), suck up the matching
    // junk on each side of it too.
    while (besti > alo && bestj > blo && bjunk.has(b[bestj - 1] as string) && a[besti - 1] === b[bestj - 1]) {
      besti -= 1;
      bestj -= 1;
      bestsize += 1;
    }
    while (
      besti + bestsize < ahi &&
      bestj + bestsize < bhi &&
      bjunk.has(b[bestj + bestsize] as string) &&
      a[besti + bestsize] === b[bestj + bestsize]
    ) {
      bestsize += 1;
    }

    return [besti, bestj, bestsize];
  }

  private getMatchingBlocks(): Block[] {
    if (this.matchingBlocks !== null) return this.matchingBlocks;
    const la = this.a.length;
    const lb = this.b.length;
    // A list of the blocks still to look at, used as a stack (pop from the end), as in Python.
    const queue: [number, number, number, number][] = [[0, la, 0, lb]];
    const matchingBlocks: Block[] = [];
    while (queue.length > 0) {
      const [alo, ahi, blo, bhi] = queue.pop() as [number, number, number, number];
      const x = this.findLongestMatch(alo, ahi, blo, bhi);
      const [i, j, k] = x;
      // a[alo:i] vs b[blo:j] unknown
      // a[i:i+k] same as b[j:j+k]
      // a[i+k:ahi] vs b[j+k:bhi] unknown
      if (k) {
        // if k is 0, there was no matching block
        matchingBlocks.push(x);
        if (alo < i && blo < j) queue.push([alo, i, blo, j]);
        if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
      }
    }
    // Python sorts the tuples: by i, then j, then k, numerically.
    matchingBlocks.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    // Collapse adjacent equal blocks.
    let i1 = 0;
    let j1 = 0;
    let k1 = 0;
    const nonAdjacent: Block[] = [];
    for (const [i2, j2, k2] of matchingBlocks) {
      // Is this block adjacent to i1, j1, k1?
      if (i1 + k1 === i2 && j1 + k1 === j2) {
        // Yes, so collapse them: the first block is lengthened by the length of the second.
        k1 += k2;
      } else {
        // Not adjacent. Remember the first block (k1 == 0 means it is the dummy we started
        // with), and make the second block the new block to compare against.
        if (k1) nonAdjacent.push([i1, j1, k1]);
        i1 = i2;
        j1 = j2;
        k1 = k2;
      }
    }
    if (k1) nonAdjacent.push([i1, j1, k1]);
    nonAdjacent.push([la, lb, 0]);
    this.matchingBlocks = nonAdjacent;
    return nonAdjacent;
  }

  getOpcodes(): Opcode[] {
    if (this.opcodes !== null) return this.opcodes;
    let i = 0;
    let j = 0;
    const answer: Opcode[] = [];
    this.opcodes = answer;
    for (const [ai, bj, size] of this.getMatchingBlocks()) {
      // invariant: we have pumped out correct diffs to change a[:i] into b[:j], and the next
      // matching block is a[ai:ai+size] == b[bj:bj+size].
      let tag: Opcode[0] | "" = "";
      if (i < ai && j < bj) tag = "replace";
      else if (i < ai) tag = "delete";
      else if (j < bj) tag = "insert";
      if (tag) answer.push([tag, i, ai, j, bj]);
      i = ai + size;
      j = bj + size;
      // the list of matching blocks is terminated by a sentinel with size 0
      if (size) answer.push(["equal", ai, i, bj, j]);
    }
    return answer;
  }

  ratio(): number {
    let matches = 0;
    for (const triple of this.getMatchingBlocks()) matches += triple[2];
    return calculateRatio(matches, this.a.length + this.b.length);
  }

  quickRatio(): number {
    // viewing a and b as multisets, matches is the cardinality of their intersection
    if (this.fullbcount === null) {
      const fullbcount = new Map<string, number>();
      for (const elt of this.b) fullbcount.set(elt, (fullbcount.get(elt) ?? 0) + 1);
      this.fullbcount = fullbcount;
    }
    const fullbcount = this.fullbcount;
    // avail.get(x) is the number of times x appears in b less the number of times we have seen
    // it in a so far
    const avail = new Map<string, number>();
    let matches = 0;
    for (const elt of this.a) {
      const numb = avail.has(elt) ? (avail.get(elt) as number) : (fullbcount.get(elt) ?? 0);
      avail.set(elt, numb - 1);
      if (numb > 0) matches += 1;
    }
    return calculateRatio(matches, this.a.length + this.b.length);
  }

  realQuickRatio(): number {
    const la = this.a.length;
    const lb = this.b.length;
    return calculateRatio(Math.min(la, lb), la + lb);
  }
}
