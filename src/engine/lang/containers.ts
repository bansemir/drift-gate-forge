// Container splitting: METHOD / FORM / FUNCTION / MODULE bodies (app/lang/containers.py, spec 5a).
//
// A container is the unit the aligner pairs across the old and the new source, so its
// boundaries have to be stable:
// - the opening and closing statements belong to the container's slice, which makes `BlockSpan`
//   indices container-relative and self-consistent;
// - everything outside any container is collected into ONE `TOPLEVEL` container (class and report
//   headers, declarations, `ENDCLASS`), emitted first; it is omitted entirely when there is
//   nothing outside;
// - the opening keyword is matched exactly, so the declaration keyword `METHODS` (and likewise
//   `FUNCTION-POOL`) never opens a container.
//
// Python semantics kept on purpose: the name is cut with str.rsplit("~", 1) and str.strip("'`") and
// folded with str.upper() (pyStrip, pyUpper); the lookup tables are Sets/Maps, so a keyword such as
// CONSTRUCTOR cannot hit a prototype key.

import type { Container, Statement } from "../models/lexcore";
import { pyStrip, pyUpper } from "../util/pycompat";
import { findBlocks } from "./lexer";

const OPENERS: ReadonlySet<string> = new Set(["METHOD", "FORM", "FUNCTION", "MODULE"]);
const CLOSERS: ReadonlyMap<string, string> = new Map([
  ["ENDMETHOD", "METHOD"],
  ["ENDFORM", "FORM"],
  ["ENDFUNCTION", "FUNCTION"],
  ["ENDMODULE", "MODULE"],
]);

/** Name of a container from its opening statement, `if_x~read` reduced to `READ`. */
function containerName(stmt: Statement): string {
  if (stmt.tokens.length < 2) return "";
  let name = stmt.tokens[1]!; // length >= 2: Python's tokens[1] cannot raise here
  if (name.includes("~")) {
    name = name.slice(name.lastIndexOf("~") + 1); // name.rsplit("~", 1)[1]
  }
  return pyUpper(pyStrip(name, "'`"));
}

/** Split a statement list into TOPLEVEL + the named procedural containers. */
export function splitContainers(statements: readonly Statement[]): Container[] {
  const toplevel: Container = { kind: "TOPLEVEL", name: "", statements: [], blocks: [] };
  const named: Container[] = [];
  let current: Container | null = null;

  for (const stmt of statements) {
    const keyword = stmt.keyword;
    if (current === null) {
      if (OPENERS.has(keyword) && !stmt.opaque) {
        current = { kind: keyword, name: containerName(stmt), statements: [], blocks: [] };
        current.statements.push(stmt);
        named.push(current);
      } else {
        toplevel.statements.push(stmt);
      }
      continue;
    }
    current.statements.push(stmt);
    if (CLOSERS.get(keyword) === current.kind) {
      current = null;
    }
  }

  const result: Container[] = [];
  if (toplevel.statements.length > 0) result.push(toplevel);
  for (const container of named) result.push(container); // a spread would pass one argument per container
  for (const container of result) {
    container.blocks = findBlocks(container.statements);
  }
  return result;
}
