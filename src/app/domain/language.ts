// The language of a request, read from a locale or from a tool's `language` input (plan 2, Tasks 9
// and 12, ruling F27; moved here from src/app/forge in plan 3, Task 6, so that the single-object
// check's use case reads its language exactly as the actions do: ruling F16, "reads the language
// through actionLanguage"). Pure; no Forge import (test/app/layering.test.ts).
import type { Language } from "../../engine";

/** The longest locale or language input read: a longer value is no language. */
const MAX_LANGUAGE_CHARS = 255;

/** `de` for a German locale (`de`, `de-DE`, `de_CH`, any case), otherwise `en`. */
export function languageOf(locale: unknown): Language {
  return typeof locale === "string" && locale.length <= MAX_LANGUAGE_CHARS && /^de(?:[-_]|$)/i.test(locale) ? "de" : "en";
}

/** A tool's language input (ruling F27): a German locale (languageOf) or the words German and Deutsch, any case, blanks around them ignored; anything else is English. */
export function actionLanguage(v: unknown): Language {
  if (typeof v === "string" && /^(german|deutsch)$/i.test(v.trim())) return "de";
  return languageOf(v);
}
