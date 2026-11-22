// usage: node execline_time.js <build> n ...   time of lex() on one line of n times "EXEC SQL. ENDEXEC. "
const { lex } = require(process.argv[2] + "/lang/lexer.js");
for (const n of process.argv.slice(3).map(Number)) {
  const src = "EXEC SQL. ENDEXEC. ".repeat(n);
  const t = performance.now(); const st = lex(src); const ms = performance.now() - t;
  const kinds = new Set(st.map((s) => JSON.stringify([s.raw, s.tokens, s.line_start, s.line_end, s.pragmas, s.pseudo_comments, s.comments, s.opaque])));
  console.log(n, ms.toFixed(0) + " ms", st.length, [...kinds].join(" | "));
}
