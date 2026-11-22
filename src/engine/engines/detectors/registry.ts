// Detector registry (app/engines/detectors/__init__.py).
//
// Every detector module registers its detectors when it is loaded, under the key the rule
// catalog's `detector_key` names; the pipeline looks them up here. `load_all`, which loads every
// detector module, is `loadAll` in ./index (a later task).
//
// Python's `register(key)` is a decorator factory; here it is a plain call after the function.

import type { Finding } from "../../models/audit";
import type { AlignedObject, WaveContext } from "../align";

/** One aligned object and the wave context in, the object's findings for one rule out. */
export type Detector = (obj: AlignedObject, ctx: WaveContext) => Finding[];

/** Registry key -> detector, in registration order (a dict in the reference). */
export const DETECTOR_REGISTRY: Map<string, Detector> = new Map();

/**
 * `@register(key)`: `DETECTOR_REGISTRY[key] = fn`.
 *
 * Registering a key a second time replaces its detector and keeps the key's position, which is
 * what assignment to an existing dict key does and what `Map.set` does.
 */
export function register(key: string, fn: Detector): void {
  DETECTOR_REGISTRY.set(key, fn);
}
