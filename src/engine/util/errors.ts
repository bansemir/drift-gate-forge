// The only classes in the engine. Both are thrown for malformed input, never for audit results.

export type EngineInputErrorCode =
  | "invalid_zip"
  | "upload_too_large"
  | "decompressed_too_large"
  | "too_many_members"
  | "xml_doctype"
  | "unsupported_object_type"
  | "invalid_config"
  | "invalid_object_name"
  | "invalid_source";

export class EngineInputError extends Error {
  readonly code: EngineInputErrorCode;
  readonly message_en: string;
  readonly message_de: string;

  constructor(code: EngineInputErrorCode, message_en: string, message_de: string) {
    super(message_en);
    this.name = "EngineInputError";
    this.code = code;
    this.message_en = message_en;
    this.message_de = message_de;
  }
}

/** Raised where the reference lets xml.etree.ElementTree.ParseError escape. */
export class XmlParseError extends Error {
  constructor(message = "") {
    super(message);
    this.name = "XmlParseError";
  }
}
