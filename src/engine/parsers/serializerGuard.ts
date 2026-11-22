// Serializer guard (app/parsers/serializer_guard.py): format drift between the OLD and NEW
// serialization of one object family. `fam_new.obj_type.value.lower()` and `obj_name.lower()`
// are pyLower; `x or "(none)"` and the truthiness tests are false for "" as in Python.

import type { FormatDriftNote } from "../models/audit";
import type { ObjectFamily } from "../models/parsed";
import { pyLower } from "../util/pycompat";

/**
 * Detect format drift between the OLD and NEW serialization of one object family.
 *
 * NEW/DELETED objects (one side missing) never produce a note here - the pipeline calls this
 * guard unconditionally and relies on the empty-list short-circuit.
 */
export function guardFamilies(famOld: ObjectFamily | null, famNew: ObjectFamily | null): FormatDriftNote[] {
  if (famOld === null || famNew === null) {
    return [];
  }

  const ext = famNew.is_aff ? "json" : "xml";
  const typeSegment = pyLower(famNew.obj_type);
  const fileName = `${pyLower(famNew.obj_name)}.${typeSegment}.${ext}`;

  const notes: FormatDriftNote[] = [];

  if (famOld.is_aff !== famNew.is_aff) {
    // Classic-XML <-> AFF-JSON switch - serializer_version is not a meaningful
    // comparison across formats, so this branch takes priority over it.
    notes.push({
      file: fileName,
      note_en:
        "Serialization format switched between classic XML and AFF JSON \u2014 " +
        "metadata is not comparable field-by-field.",
      note_de:
        "Serialisierungsformat zwischen klassischem XML und AFF-JSON " +
        "gewechselt \u2014 Metadaten sind nicht Feld f\u00fcr Feld vergleichbar.",
      downgrade: false,
    });
  } else if (famOld.serializer_version !== famNew.serializer_version) {
    // Compare directly - do NOT require both sides non-empty. An empty
    // serializer_version on one side (e.g. a re-export whose metadata XML
    // omits the attribute) is exactly the incomparable-serialization pair
    // this guard exists to catch; requiring both non-empty would silently
    // let FAIL findings survive on that pair (spec section 3d).
    const oldV = famOld.serializer_version || "(none)";
    const newV = famNew.serializer_version || "(none)";
    notes.push({
      file: fileName,
      note_en:
        `Serializer version changed from ${oldV} to ${newV} \u2014 re-export ` +
        "both sides with the same abapGit version before trusting FAIL " +
        "findings on this object.",
      note_de:
        `Serializer-Version ge\u00e4ndert von ${oldV} zu ${newV} \u2014 beide Seiten ` +
        "mit derselben abapGit-Version re-exportieren, bevor FAIL-Befunden " +
        "zu diesem Objekt vertraut wird.",
      downgrade: true,
    });
  }

  if (famOld.serializer && famNew.serializer && famOld.serializer !== famNew.serializer) {
    notes.push({
      file: fileName,
      note_en: `Serializer changed from ${famOld.serializer} to ${famNew.serializer}.`,
      note_de: `Serializer ge\u00e4ndert von ${famOld.serializer} zu ${famNew.serializer}.`,
      downgrade: false,
    });
  }

  return notes;
}
