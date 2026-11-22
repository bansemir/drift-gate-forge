// Object matching across the two wave sides (app/engines/object_matcher.py).
//
// Python semantics kept on purpose:
// - the families are keyed by the tuple (obj_type, obj_name); here by familyKey, the parts joined
//   with U+0000. The key is unpacked again at its first U+0000: an ObjType value never holds one;
// - `set(old.families) | set(new.families)` is iterated in arbitrary order and then sorted by
//   `(t[0].value, t[1])`. The keys are unique, so that sort is a total order and the iteration
//   order of the union cannot show; the port sorts with cmpStr (code-point order) on both parts;
// - `_families_equal` compares two dicts of bytes: the same key set, and per key the same bytes.

import type { ObjectChange, ObjType } from "../models/enums";
import type { ObjectFamily, ParsedSide } from "../models/parsed";
import { cmpStr } from "../util/pycompat";

export type ObjectMatch = [ObjType, string, ObjectChange, ObjectFamily | null, ObjectFamily | null];

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Compare per-role raw bytes: equal only if the same set of files, byte-identical. */
function familiesEqual(famOld: ObjectFamily, famNew: ObjectFamily): boolean {
  // Python: {name: blob.raw for name, blob in fam.files.items()} on both sides, then `==`.
  const oldBytes = new Map<string, Uint8Array>();
  for (const [name, blob] of famOld.files) oldBytes.set(name, blob.raw);
  const newBytes = new Map<string, Uint8Array>();
  for (const [name, blob] of famNew.files) newBytes.set(name, blob.raw);
  if (oldBytes.size !== newBytes.size) return false;
  for (const [name, raw] of oldBytes) {
    const other = newBytes.get(name);
    if (other === undefined || !bytesEqual(raw, other)) return false;
  }
  return true;
}

/** The (obj_type, obj_name) tuple a familyKey stands for. */
function unpackKey(key: string): [ObjType, string] {
  const cut = key.indexOf("\u0000");
  return [key.slice(0, cut) as ObjType, key.slice(cut + 1)];
}

export function matchObjects(oldSide: ParsedSide, newSide: ParsedSide): ObjectMatch[] {
  // keys = set(old.families) | set(new.families)
  const keys = new Set<string>(oldSide.families.keys());
  for (const key of newSide.families.keys()) keys.add(key);
  const result: ObjectMatch[] = [];
  for (const key of keys) {
    const [objType, objName] = unpackKey(key);
    const famOld = oldSide.families.get(key) ?? null;
    const famNew = newSide.families.get(key) ?? null;
    let change: ObjectChange;
    if (famOld !== null && famNew !== null) {
      change = familiesEqual(famOld, famNew) ? "unchanged" : "changed";
    } else if (famOld !== null) {
      change = "deleted";
    } else {
      change = "new";
    }
    result.push([objType, objName, change, famOld, famNew]);
  }
  // result.sort(key=lambda t: (t[0].value, t[1]))
  result.sort((a, b) => cmpStr(a[0], b[0]) || cmpStr(a[1], b[1]));
  return result;
}
