// Counts what the astral differential inputs contain. usage: node astral_stats.js <file.jsonl> ...
const fs = require("node:fs");
const isAstral = (c) => c.codePointAt(0) > 0xffff;
const isLone = (c) => c.length === 1 && c.charCodeAt(0) >= 0xd800 && c.charCodeAt(0) <= 0xdfff;
const st = { sources: 0, lines: 0, astral: 0, lone: 0, astralBeforeDoubledQuote: 0, backslashBeforeAstral: 0, astralBeforeComment: 0,
  astralAtLineEnd: 0, linesWithTwoOrMoreOpaque: 0, opaque: 0, statements: 0 };
for (const f of process.argv.slice(2)) {
  for (const l of fs.readFileSync(f, "utf8").split("\n")) {
    if (!l) continue;
    const r = JSON.parse(l); st.sources++;
    for (const line of r.src.split("\n")) {
      st.lines++;
      const cps = Array.from(line);
      for (let i = 0; i < cps.length; i++) {
        const c = cps[i], n = cps[i + 1], n2 = cps[i + 2];
        if (isAstral(c)) st.astral++;
        if (isLone(c)) st.lone++;
        if ((isAstral(c) || isLone(c)) && n !== undefined && (n + (n2 || "")).match(/^(''|``)/)) st.astralBeforeDoubledQuote++;
        if (c === "\\" && n !== undefined && (isAstral(n) || isLone(n))) st.backslashBeforeAstral++;
        if ((isAstral(c) || isLone(c)) && n === '"') st.astralBeforeComment++;
        if ((isAstral(c) || isLone(c)) && (n === undefined || (n === "\r" && n2 === undefined))) st.astralAtLineEnd++;
      }
    }
    const perLine = new Map();
    for (const s of r.lex) { st.statements++; if (s.opaque) { st.opaque++; if (s.line_start === s.line_end) perLine.set(s.line_start, (perLine.get(s.line_start) || 0) + 1); } }
    for (const v of perLine.values()) if (v >= 2) st.linesWithTwoOrMoreOpaque++;
  }
}
console.log(JSON.stringify(st));
