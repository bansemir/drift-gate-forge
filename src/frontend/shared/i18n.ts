// Text helpers of the frontend (plan 2, Task 10). Forge's `t` returns a translation as it is written
// in locales/*.json and has no interpolation, so the panel fills placeholders with `fmt`. Pure
// functions: no Forge import, so test/app/i18n.test.ts runs them without Forge.

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * `template` with every `{name}` replaced by `values[name]`. A placeholder whose name `values` does
 * not hold is left as written, so that a missing value shows instead of vanishing.
 */
export function fmt(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(PLACEHOLDER, (whole: string, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

/** The placeholder names of `template`, each once, in the order of first use. */
export function placeholders(template: string): string[] {
  return [...new Set(Array.from(template.matchAll(PLACEHOLDER), (m) => m[1]!))];
}

/** The engine's two languages. */
export type Lang = "en" | "de";

/** "de" for a German locale (de, de-DE, de_CH, any case), "en" for every other one, a missing one included. */
export function langOf(locale: string | undefined | null): Lang {
  return typeof locale === "string" && /^de([-_]|$)/i.test(locale) ? "de" : "en";
}

/** `en` or `de` by language; an empty German text falls back to the English one. */
export function pick(lang: Lang, en: string, de: string): string {
  return lang === "de" && de !== "" ? de : en;
}

/**
 * A stored ISO time as the reader's locale writes a date and a time, in `timeZone` (the browser's own
 * when not given); the ISO string itself when it does not parse or the locale is not supported.
 */
export function formatTime(iso: string | null, locale: string, timeZone?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(new Date(t));
  } catch {
    return iso;
  }
}

/**
 * A size in bytes for a person: bytes below 1 KB, else KB or MB with one decimal below 10, the decimal
 * separator of `lang` (a comma in German; the final fix wave's German pass).
 */
export function formatSize(bytes: number, lang: Lang = "en"): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const decimal = (n: number): string => (lang === "de" ? n.toFixed(1).replace(".", ",") : n.toFixed(1));
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? decimal(kb) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? decimal(mb) : Math.round(mb)} MB`;
}
