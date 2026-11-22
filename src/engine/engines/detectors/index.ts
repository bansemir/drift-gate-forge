// Complete detector registry (`load_all` of app/engines/detectors/__init__.py).
//
// In the reference `load_all()` imports the six detector modules so that their `@register`
// decorators run, and the pipeline calls it before it looks a detector up. Here each detector module
// registers its detectors with a `register(...)` call at module level, so loading the module is what
// fills the registry; the six imports below are the same list, in the reference's order, and are
// bare side-effect imports on purpose: an import with bindings that nothing uses is removed by
// TypeScript together with the module's side effect.

import "./authLockRules";
import "./dbRules";
import "./hygieneRules";
import "./signatureRules";
import "./suppressionRules";
import "./txnRules";

/**
 * `load_all()`: makes sure every detector module is loaded, so that `DETECTOR_REGISTRY` is complete.
 *
 * The modules are loaded when this file is, by the imports above, once per process: the call itself
 * has nothing left to do, which is also why calling it again is harmless (a second import of a
 * loaded module runs nothing, as in Python). It exists so that callers keep the reference's shape:
 * `loadAll()` before the first registry lookup, and so that importing this file is the one way to
 * get a complete registry.
 */
export function loadAll(): void {
  // Intentionally empty: see the comment above.
}
