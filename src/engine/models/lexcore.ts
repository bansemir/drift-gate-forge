// Lexer output (app/models/lexcore.py). Tuples of the reference are plain arrays here.

export interface Statement {
  raw: string; // original source slice, joined lines
  tokens: string[]; // normalized tokens: upper outside literals, no @, no commas
  normalized: string; // " ".join(tokens), the basis for hashing and matching
  keyword: string; // first token, "" for empty
  line_start: number; // 1-based, in the containing file
  line_end: number;
  pragmas: string[]; // pragma ids without "##", upper
  pseudo_comments: string[]; // "#EC ids, upper
  chain_head: string | null; // head keyword if expanded from a chain, else null
  comments: string[]; // stripped comment texts
  opaque: boolean; // true for EXEC SQL ... ENDEXEC content
}

export interface BlockSpan {
  kind: string; // "SELECT_LOOP" | "LOOP" | "IF" | "CASE" | "DO" | "WHILE"
  open_index: number; // index into the statement list
  close_index: number; // index of the closing statement (END*)
}

export interface Container {
  kind: string; // "METHOD" | "FORM" | "FUNCTION" | "MODULE" | "TOPLEVEL"
  name: string; // upper; "" for TOPLEVEL
  statements: Statement[];
  blocks: BlockSpan[];
}
