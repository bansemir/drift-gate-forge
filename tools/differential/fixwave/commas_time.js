// usage: node commas_time.js <build> n...   time of lex("DATA: x(" + n commas + ").")
const { lex } = require(process.argv[2] + "/lang/lexer.js");
for (const n of process.argv.slice(3).map(Number)) {
  const src = "DATA: x(" + ",".repeat(n) + ").";
  const t = performance.now(); const st = lex(src);
  console.log(n, (performance.now() - t).toFixed(0) + " ms", st.length, st[0].raw.length, JSON.stringify(st[0].tokens));
}
