// Request configuration (app/models/request.py) and its validation at the engine's public boundary.
import { EngineInputError } from "../util/errors";
import type { Language, Producer, TargetRelease } from "./enums";

export interface WaveConfig {
  wave_name: string;
  producer: Producer;
  target_release: TargetRelease; // metadata only in Phase 1
  policy_profile: string;
  language: Language;
}

export function defaultWaveConfig(): WaveConfig {
  return {
    wave_name: "wave",
    producer: "unknown",
    target_release: "pce_2023",
    policy_profile: "default",
    language: "en",
  };
}

// The values of the reference's three str enums (app/models/enums.py), as Sets: a lookup by value,
// exact (no case folding, no member names, no prototype properties).
const LANGUAGES: ReadonlySet<string> = new Set<Language>(["en", "de"]);
const PRODUCERS: ReadonlySet<string> = new Set<Producer>([
  "sap_ccm_agent", "joule_abap_ai", "smartshift", "panaya", "copilot_generic", "other", "unknown",
]);
const TARGET_RELEASES: ReadonlySet<string> = new Set<TargetRelease>([
  "pce_2022", "pce_2023", "pce_2025", "cloud_latest", "btp", "pre_2022_or_ecc",
]);

/** A UTF-16 string with a lone surrogate: JSON text can carry one ("\ud800") and pydantic refuses it. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** True when the string is not well-formed UTF-16: it holds a surrogate that is not half of a pair. */
export function hasLoneSurrogate(s: string): boolean {
  return LONE_SURROGATE.test(s);
}

function invalidConfig(): EngineInputError {
  return new EngineInputError(
    "invalid_config",
    "The audit configuration is not a valid WaveConfig.",
    "Die Pr\u00fcfkonfiguration ist keine g\u00fcltige WaveConfig.",
  );
}

/** How deep pydantic's JSON parser lets non-empty arrays and objects nest (the config object is level 1). */
const MAX_JSON_DEPTH = 200;

const isPlainObject = (v: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * Throws unless `root` is a tree of the values JSON text can carry: plain objects, arrays, strings
 * without a lone surrogate (as keys too), finite numbers, booleans and null, held in own data
 * properties, with no object reachable twice (a cycle, or a shared object, is no tree) and no
 * non-empty array or object nested deeper than MAX_JSON_DEPTH. The reference's parser (pydantic-core's
 * jiter) refuses a text that breaks one of the last two rules or holds a lone surrogate escape, in an
 * ignored field as much as in a used one, so the port checks the whole value, not the five fields.
 * Iterative: the depth of the value cannot overflow the stack.
 */
function assertJsonTree(root: object): void {
  const seen = new Set<object>([root]);
  const stack: [node: object, depth: number][] = [[root, 1]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!;
    const keys = Object.keys(node);
    if (keys.length > 0 && depth > MAX_JSON_DEPTH) throw invalidConfig();
    if (Array.isArray(node) && (Object.getPrototypeOf(node) !== Array.prototype || keys.length !== node.length)) {
      throw invalidConfig(); // a subclass, a hole or a property that is no index
    }
    for (const key of keys) {
      if (hasLoneSurrogate(key)) throw invalidConfig();
      const d = Object.getOwnPropertyDescriptor(node, key)!;
      if (!("value" in d)) throw invalidConfig(); // an accessor
      const v: unknown = d.value;
      if (typeof v === "string") {
        if (hasLoneSurrogate(v)) throw invalidConfig();
      } else if (typeof v === "number") {
        if (!Number.isFinite(v)) throw invalidConfig();
      } else if (typeof v === "object" && v !== null) {
        if (seen.has(v) || !(Array.isArray(v) || isPlainObject(v))) throw invalidConfig();
        seen.add(v);
        stack.push([v, depth + 1]);
      } else if (typeof v !== "boolean" && v !== null) {
        throw invalidConfig(); // undefined, a function, a symbol, a bigint
      }
    }
  }
}

/**
 * `WaveConfig.model_validate_json(text)` for a value that is already parsed: the complete WaveConfig
 * the value stands for, or EngineInputError("invalid_config"). Not part of the public surface; the
 * public functions that take a config call it first.
 *
 * What the reference's pydantic model does, and what is done here for it (a differential against
 * `WaveConfig.model_validate_json` on generated JSON texts is the evidence, see the Task 16 build record):
 * - the value must be a JSON object: a plain object (prototype Object.prototype or null). An array,
 *   null, a string, a number, a boolean, a function, a Date, a class instance and `undefined` are refused;
 * - the whole value must be what JSON text can carry (assertJsonTree): `undefined`, functions,
 *   symbols, bigints, NaN and the infinities, class instances, accessors, cycles and a nesting deeper
 *   than the reference's parser allows are refused, wherever in the value they are, and so is a lone
 *   surrogate in any string or key;
 * - a field that is absent takes the model's default. A field that is present must have the model's
 *   type: the two str fields a string (the empty one included), the three enum fields one of the
 *   enum's values, exactly (case and blanks matter). `null` is refused for every field (no field is
 *   Optional), and so are a number, a boolean, an array and an object;
 * - a field that is not one of the five is ignored (pydantic's default is `extra="ignore"`), whatever
 *   its JSON value, and its name is matched exactly ("Wave_Name" is not "wave_name");
 * - an inherited property is as good as absent.
 * The result is a new object holding exactly the five fields; the argument is never changed or kept.
 */
export function validateWaveConfig(value: unknown): WaveConfig {
  try {
    if (typeof value !== "object" || value === null || !isPlainObject(value)) throw invalidConfig();
    assertJsonTree(value);
    const out = defaultWaveConfig();
    const read = (name: keyof WaveConfig): unknown =>
      Object.getOwnPropertyDescriptor(value, name)?.value;
    const has = (name: keyof WaveConfig): boolean => Object.getOwnPropertyDescriptor(value, name) !== undefined;
    const str = (name: "wave_name" | "policy_profile"): string => {
      if (!has(name)) return out[name];
      const v = read(name);
      if (typeof v !== "string") throw invalidConfig();
      return v;
    };
    const member = <T extends string>(name: "producer" | "target_release" | "language", values: ReadonlySet<string>): T => {
      if (!has(name)) return out[name] as T;
      const v = read(name);
      if (typeof v !== "string" || !values.has(v)) throw invalidConfig();
      return v as T;
    };
    out.wave_name = str("wave_name");
    out.producer = member<Producer>("producer", PRODUCERS);
    out.target_release = member<TargetRelease>("target_release", TARGET_RELEASES);
    out.policy_profile = str("policy_profile");
    out.language = member<Language>("language", LANGUAGES);
    return out;
  } catch (e) {
    if (e instanceof EngineInputError) throw e;
    throw invalidConfig(); // a Proxy trap or a property read that threw
  }
}
