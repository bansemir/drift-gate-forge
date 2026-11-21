// Function-module signatures from a function group's metadata XML (app/parsers/fugr_xml.py).
//
// ElementTree semantics kept on purpose: iter(root, "item") includes the root and nested items;
// a block's rows are all of its child elements, whatever their tag; findText returns "" for an
// element without text and null for a missing one, so `(x or "")` and `== "X"` read as in Python;
// a later item with the same upper-cased name replaces the earlier signature in place (dict order).

import { find, findText, iter, parseXml } from "./xml";
import { pyUpper } from "../util/pycompat";

export interface Param {
  name: string;
  typ: string;
  optional: boolean;
  default: string;
}

export interface FmSignature {
  import_params: Param[];
  changing_params: Param[];
  export_params: Param[];
  tables_params: Param[];
  exceptions: string[];
}

/** FUNCNAME (upper-cased) -> signature; throws XmlParseError where ET.fromstring raises ParseError. */
export function parseFugrFunctions(xmlText: string): Map<string, FmSignature> {
  const root = parseXml(xmlText);
  const out = new Map<string, FmSignature>();
  for (const item of iter(root, "item")) {
    const fn = findText(item, "FUNCNAME");
    if (!fn) continue; // None or ""
    const sig: FmSignature = {
      import_params: [],
      changing_params: [],
      export_params: [],
      tables_params: [],
      exceptions: [],
    };
    const blocks: [string, Param[]][] = [
      ["IMPORT", sig.import_params],
      ["CHANGING", sig.changing_params],
      ["EXPORT", sig.export_params],
      ["TABLES", sig.tables_params],
    ];
    for (const [tag, target] of blocks) {
      const blk = find(item, tag);
      if (blk !== null) {
        for (const row of blk.children) { // RSIMP/RSCHA/RSEXP/RSTBL rows
          target.push({
            name: pyUpper(findText(row, "PARAMETER") || ""),
            typ: findText(row, "TYP") || "",
            optional: findText(row, "OPTIONAL") === "X",
            default: findText(row, "DEFAULT") || "",
          });
        }
      }
    }
    const exc = find(item, "EXCEPTION");
    if (exc !== null) {
      sig.exceptions = exc.children.map((r) => pyUpper(findText(r, "EXCEPTION") || ""));
    }
    out.set(pyUpper(fn), sig);
  }
  return out;
}
