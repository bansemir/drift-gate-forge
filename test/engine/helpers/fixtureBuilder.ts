import { zipSync, type Zippable } from "fflate";
import { pyLower, pyStrip, pyUpper } from "../../../src/engine/util/pycompat";

// In-memory abapGit ZIP builder for tests, a port of the reference's tests/fixture_builder.py.
// Byte-accurate per spec section 8: .xml files = UTF-8 WITH BOM + LF; .abap = UTF-8 no BOM + LF +
// final newline; .abapgit.xml at root; files under starting folder; XML frame with
// <abapGit version="v1.0.0" serializer=... serializer_version=...>.
// The archive is written with fflate's zipSync (deflate level 6, as zipfile.ZIP_DEFLATED) with the
// modification time pinned to the ZIP epoch, so its bytes do not depend on the clock.

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export const BOM = Uint8Array.of(0xef, 0xbb, 0xbf);

/** `body` in UTF-8 behind a byte order mark, as abapGit writes an XML file. */
export function withBom(body: string): Uint8Array {
  const bytes = utf8(body);
  const out = new Uint8Array(BOM.length + bytes.length);
  out.set(BOM);
  out.set(bytes, BOM.length);
  return out;
}

/** The text of an XML file written by this builder: its bytes behind the byte order mark, as UTF-8. */
export function xmlBody(xmlFile: Uint8Array): string {
  if (!BOM.every((b, i) => xmlFile[i] === b)) throw new Error("xmlBody: the file does not start with a byte order mark");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(xmlFile.subarray(BOM.length));
}

/** An XML file of this builder (BOM, declaration, document) with `insert` right behind its declaration. */
export function behindDecl(xmlFile: Uint8Array, insert: string): Uint8Array {
  const body = xmlBody(xmlFile);
  const end = body.indexOf("?>\n");
  if (end < 0) throw new Error("behindDecl: the file has no XML declaration");
  return withBom(body.slice(0, end + 3) + insert + body.slice(end + 3));
}

function xml(serializer: string, serializerVersion: string, inner: string): Uint8Array {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    `<abapGit version="v1.0.0" serializer="${serializer}"` +
    ` serializer_version="${serializerVersion}">\n` +
    ' <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n' +
    `  <asx:values>\n${inner}\n  </asx:values>\n </asx:abap>\n</abapGit>\n`;
  return withBom(body);
}

function abap(src: string): Uint8Array {
  let out = src.replaceAll("\r\n", "\n");
  if (!out.endsWith("\n")) {
    out += "\n";
  }
  return utf8(out);
}

export const DOT_ABAPGIT = withBom(
  '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">\n' +
    " <asx:values>\n  <DATA>\n   <MASTER_LANGUAGE>E</MASTER_LANGUAGE>\n" +
    "   <STARTING_FOLDER>/src/</STARTING_FOLDER>\n" +
    "   <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>\n  </DATA>\n </asx:values>\n</asx:abap>\n",
);

/**
 * clas_files(name, main, locals_imp=None, testclasses=None) with the reference's defaults ("Demo class",
 * v1.0.0); a `localsImp` or `testclasses` text adds the `.clas.locals_imp.abap` / `.clas.testclasses.abap` file.
 */
export function clasFiles(
  name: string,
  main: string,
  extra: { localsImp?: string; testclasses?: string } = {},
): Record<string, Uint8Array> {
  const n = pyLower(name);
  const files: Record<string, Uint8Array> = {
    [`${n}.clas.abap`]: abap(main),
    [`${n}.clas.xml`]: xml(
      "LCL_OBJECT_CLAS",
      "v1.0.0",
      `   <VSEOCLASS>\n    <CLSNAME>${pyUpper(name)}</CLSNAME>\n` +
        "    <LANGU>E</LANGU>\n    <DESCRIPT>Demo class</DESCRIPT>\n" +
        "    <STATE>1</STATE>\n    <UNICODE>X</UNICODE>\n   </VSEOCLASS>",
    ),
  };
  if (extra.localsImp !== undefined) files[`${n}.clas.locals_imp.abap`] = abap(extra.localsImp);
  if (extra.testclasses !== undefined) files[`${n}.clas.testclasses.abap`] = abap(extra.testclasses);
  return files;
}

/** prog_files(name, source) with the reference's default serializer version v1.0.0. */
export function progFiles(name: string, source: string): Record<string, Uint8Array> {
  const n = pyLower(name);
  return {
    [`${n}.prog.abap`]: abap(source),
    [`${n}.prog.xml`]: xml(
      "LCL_OBJECT_PROG",
      "v1.0.0",
      `   <PROGDIR>\n    <NAME>${pyUpper(name)}</NAME>\n    <SUBC>1</SUBC>\n` + "   </PROGDIR>\n   <TPOOL/>",
    ),
  };
}

/** str.rstrip("/") */
function rstripSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === "/") end--;
  return s.slice(0, end);
}

/** build_zip(objects, starting_folder="/src/", wrapper=None) for one merged dict of files. */
export function buildZip(
  files: Record<string, Uint8Array>,
  opts: { wrapper?: string; startingFolder?: string } = {},
): Uint8Array {
  const prefix = opts.wrapper ? rstripSlashes(opts.wrapper) + "/" : "";
  const folder = pyStrip(opts.startingFolder ?? "/src/", "/");
  const entries: Zippable = { [prefix + ".abapgit.xml"]: DOT_ABAPGIT };
  for (const [fname, data] of Object.entries(files)) {
    entries[`${prefix}${folder}/${fname}`] = data;
  }
  return zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1, 0, 0, 0) });
}
