// Parser output (dataclasses at the top of app/parsers/zip_reader.py).
import type { FileRole, ObjType } from "./enums";

export interface FileBlob {
  name: string; // filename as in the ZIP, lowercased
  role: FileRole;
  raw: Uint8Array;
  text: string; // decoded (utf-8, BOM stripped), "" for undecodable
  decode_failed: boolean; // true: `text` is "" because the bytes are not UTF-8
  had_bom: boolean;
  had_crlf: boolean;
  had_final_newline: boolean;
}

export interface ObjectFamily {
  obj_type: ObjType;
  obj_name: string; // UPPER, unescaped ("/" restored)
  files: Map<string, FileBlob>; // key: role-qualified name
  serializer: string; // e.g. "LCL_OBJECT_CLAS"; "" if none/AFF
  serializer_version: string; // e.g. "v1.0.0"
  is_aff: boolean;
}

export interface ParsedSide {
  families: Map<string, ObjectFamily>; // key: familyKey(obj_type, obj_name)
  unknown_files: string[];
  starting_folder: string; // reference default "/src/"
  folder_logic: string; // PREFIX | FULL | MIXED, reference default "PREFIX"
  warnings: string[];
  warnings_de: string[];
}

/** The reference keys families by the tuple (obj_type, obj_name); here the parts are joined with U+0000. */
export function familyKey(objType: ObjType, objName: string): string {
  return objType + "\u0000" + objName;
}
