// abapGit filename logic (app/parsers/filename_logic.py): object name unescaping and the
// (ObjType, obj_name, FileRole) classification of a serialized file name.
//
// Python semantics kept on purpose:
// - str.upper()/str.lower() are pyUpper/pyLower (CPython 3.12 case tables, final sigma included);
// - `_SCREEN_RE = re.compile(r"^screen_\d+$", re.IGNORECASE)` is called with .match(): under
//   IGNORECASE CPython's "s" also matches U+017F, `\d` is every Unicode 15.0 decimal digit
//   (PY_DIGIT_CLASS), and "$" also matches before a final "\n";
// - `re.match(r"^\(([^)]+)\)", out)` is anchored at 0 and `[^)]` includes line breaks, as in JavaScript;
// - `_ESCAPE_RE.sub(_decode, out)` replaces each %xx once, left to right, never re-scanning a
//   replacement; the decoded code point is 0-255 and is kept only if abapGit escapes it;
// - the lookup tables are Sets/Maps, so names such as "constructor" or "__proto__" behave as in Python.

import type { FileRole, ObjType } from "../models/enums";
import { PY_DIGIT_CLASS, pyLower, pyUpper } from "../util/pycompat";

const CLAS_EXTRA_ROLES: ReadonlyMap<string, FileRole> = new Map<string, FileRole>([
  ["locals_def", "locals_def"],
  ["locals_imp", "locals_imp"],
  ["macros", "macros"],
  ["testclasses", "testclasses"],
]);

const SCREEN_RE = new RegExp(`^[sS\\u{17f}][cC][rR][eE][eE][nN]_[${PY_DIGIT_CLASS}]+\\n?$`, "u");

// abapGit only escapes these characters as %xx in filenames (spec section 8 filename convention):
// '#' '%' '.' '<' '=' '>' '?'
const ESCAPED_CHARS: ReadonlySet<string> = new Set("#%.<=>?");
const ESCAPE_RE = /%([0-9a-fA-F]{2})/g;

// ObjType(value): the enum's values, looked up exactly (no case folding, no member names).
const OBJ_TYPES: ReadonlySet<string> = new Set<ObjType>(["CLAS", "INTF", "PROG", "FUGR", "UNKNOWN"]);

/**
 * Reverse abapGit's filename escaping back to the original object name.
 *
 * - leading '(ns)' (AFF form) -> '/NS/'
 * - remaining classic '#' namespace separators -> '/'
 * - '%xx' hex escapes -> the escaped character (only for abapGit's known escaped set)
 * - result is upper-cased
 */
export function unescapeName(name: string): string {
  let out = name;

  const nsMatch = /^\(([^)]+)\)/.exec(out);
  if (nsMatch) {
    out = `/${nsMatch[1]!}/${out.slice(nsMatch[0].length)}`;
  }

  out = out.replaceAll("#", "/");

  const decode = (match: string, hex: string): string => {
    const ch = String.fromCharCode(parseInt(hex, 16));
    return ESCAPED_CHARS.has(ch) ? ch : match;
  };

  out = out.replace(ESCAPE_RE, decode);

  return pyUpper(out);
}

/** Classify an abapGit-serialized filename into (ObjType, obj_name, FileRole). */
export function classifyFilename(fname: string): [ObjType, string, FileRole] {
  const parts = fname.split(".");
  if (parts.length < 2) {
    return ["UNKNOWN", unescapeName(fname), "other"];
  }

  const rawName = parts[0]!;
  const typePart = parts[1]!;
  const extras = parts.slice(2);

  const objName = unescapeName(rawName);

  const upperType = pyUpper(typePart);
  const objType: ObjType = OBJ_TYPES.has(upperType) ? (upperType as ObjType) : "UNKNOWN";

  const ext = extras.length > 0 ? pyLower(extras[extras.length - 1]!) : "";
  const bodyExtras = extras.length > 0 ? extras.slice(0, -1).map(pyLower) : [];

  // i18n.<lang> - audit-neutral translation files, any object type
  if (bodyExtras.length > 0 && bodyExtras[0] === "i18n") {
    return [objType, objName, "i18n"];
  }

  if (ext === "json") {
    return [objType, objName, "metadata_aff_json"];
  }

  if (ext === "xml") {
    if (objType === "FUGR" && bodyExtras.length > 0) {
      return [objType, objName, "include_xml"];
    }
    return [objType, objName, "metadata_xml"];
  }

  if (ext === "abap") {
    if (bodyExtras.length === 0) {
      return [objType, objName, "main_abap"];
    }

    const first = bodyExtras[0]!;
    const clasRole = CLAS_EXTRA_ROLES.get(first);
    if (objType === "CLAS" && clasRole !== undefined) {
      return [objType, objName, clasRole];
    }

    if (objType === "PROG" && SCREEN_RE.test(first)) {
      return [objType, objName, "screen"];
    }

    if (objType === "FUGR") {
      const include = first;
      const groupLower = pyLower(rawName);
      if (include.startsWith(`l${groupLower}`) || include.startsWith(`sapl${groupLower}`)) {
        return [objType, objName, "include_abap"];
      }
      return [objType, objName, "fm_abap"];
    }

    return [objType, objName, "other"];
  }

  return [objType, objName, "other"];
}
