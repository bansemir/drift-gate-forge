// The engine's public surface: what later code (the Forge app) may import. Nothing under
// src/engine imports this file; it is a re-export list and holds no code of its own.
export { ENGINE_VERSION } from "./version";
export { CATALOG_VERSION, DOC_REFERENCES, DRIFT_RULES, REPORT_TEXTS, RULES_BY_ID } from "./rules/catalogs";
export type { DocRef, DriftRule } from "./rules/catalogs";
export { runAudit } from "./engines/pipeline";
export { checkObjectPair, objectFileHashes } from "./engines/checkObjectPair";
export type { ObjectCheck } from "./engines/checkObjectPair";
export { renderMarkdown } from "./formatter/output";
export { DEFAULT_LIMITS, validateArchive } from "./parsers/archiveGuard";
export type { ArchiveLimits } from "./parsers/archiveGuard";
export { defaultWaveConfig } from "./models/request";
export type { WaveConfig } from "./models/request";
export { EngineInputError } from "./util/errors";
export type { EngineInputErrorCode } from "./util/errors";
export type { Evidence, Finding, ObjectAudit, WaveAudit } from "./models/audit";
export type {
  FindingSeverity, Language, ObjectChange, ObjectVerdict, ObjType, Producer, TargetRelease,
} from "./models/enums";
