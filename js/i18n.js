/**
 * i18n.js — the translation engine for Decision Compass.
 *
 * Architecture:
 *   - One flat JSON file per language in js/i18n/ (en.json is the
 *     canonical source of truth — every key that exists anywhere in
 *     the app MUST exist in en.json; other languages are checked
 *     against it, see tests/i18n.test.js).
 *   - t(key, params) looks up `key` in the current language, falls
 *     back to English if missing (never shows a raw key or crashes),
 *     and does simple {param} interpolation.
 *   - Language choice persists via Settings (js/storage.js), exactly
 *     like theme/font-scale/coach-tips already do.
 *   - RTL (currently just Arabic) is handled structurally: dir="rtl"
 *     on <html>, plus logical CSS properties throughout styles.css
 *     (margin-inline-start rather than margin-left, etc.) so the
 *     layout genuinely mirrors rather than just flipping text
 *     direction while leaving spacing/alignment broken.
 *
 * Adding a new language later: copy js/i18n/en.json, translate every
 * value (never the keys), add the language's metadata to LANGUAGES
 * below, done — no code changes needed anywhere else in the app.
 */

export const LANGUAGES = Object.freeze({
  en: { label: "English", nativeLabel: "English", dir: "ltr" },
  es: { label: "Spanish", nativeLabel: "Español", dir: "ltr" },
  fr: { label: "French", nativeLabel: "Français", dir: "ltr" },
  ar: { label: "Arabic", nativeLabel: "العربية", dir: "rtl" },
});

export const DEFAULT_LANGUAGE = "en";

let currentLanguage = DEFAULT_LANGUAGE;
let currentPack = null;
let fallbackPack = null; // English, always loaded, used for missing-key fallback
const packCache = new Map();

/**
 * Fetches and caches a language pack. Safe to call repeatedly — only
 * fetches each language once per page load.
 * @param {string} code
 * @returns {Promise<Object>}
 */
async function loadPack(code) {
  if (packCache.has(code)) return packCache.get(code);
  const url = new URL(`./i18n/${code}.json`, import.meta.url);
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Could not load language pack "${code}" (HTTP ${resp.status})`);
  }
  const json = await resp.json();
  packCache.set(code, json);
  return json;
}

/**
 * Initializes the i18n system: loads English (the fallback, always
 * needed) and the requested/persisted language, applies dir/lang to
 * <html>. Call once at app bootstrap before any render() happens.
 * @param {string} [code] - defaults to whatever Settings has saved,
 *   or DEFAULT_LANGUAGE if nothing saved yet.
 */
export async function initI18n(code) {
  fallbackPack = await loadPack(DEFAULT_LANGUAGE);
  const target = code && LANGUAGES[code] ? code : DEFAULT_LANGUAGE;
  currentPack = target === DEFAULT_LANGUAGE ? fallbackPack : await loadPack(target);
  currentLanguage = target;
  applyDocumentDirection();
}

/**
 * Switches the active language. Does NOT re-render the app — the
 * caller (app.js) is responsible for calling render() afterward, same
 * as any other setting change in this app's architecture.
 * @param {string} code
 */
export async function setLanguage(code) {
  if (!LANGUAGES[code]) {
    throw new Error(`Unknown language code: "${code}"`);
  }
  currentPack = code === DEFAULT_LANGUAGE ? fallbackPack : await loadPack(code);
  currentLanguage = code;
  applyDocumentDirection();
}

export function getLanguage() {
  return currentLanguage;
}

export function isRTL(code = currentLanguage) {
  return LANGUAGES[code]?.dir === "rtl";
}

function applyDocumentDirection() {
  if (typeof document === "undefined") return; // Node/test environment
  document.documentElement.setAttribute("lang", currentLanguage);
  document.documentElement.setAttribute("dir", isRTL() ? "rtl" : "ltr");
}

/**
 * The main translation function. Never throws, never returns undefined
 * — falls back to English, then to the raw key itself, so a missing
 * translation degrades to *visible but ugly* rather than a crash or a
 * blank UI, matching this whole project's error-handling philosophy.
 * @param {string} key
 * @param {Object} [params] - {name: value} pairs for {name} interpolation
 * @returns {string}
 */
export function t(key, params) {
  let template = currentPack?.[key];
  if (template === undefined) template = fallbackPack?.[key];
  if (template === undefined) return key; // last-resort: visible, not blank
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

/**
 * For tests / tooling only: lets a test harness inject packs directly
 * without going through fetch() (which doesn't exist in plain Node).
 * Not used by the real app.
 */
export function _setPacksForTesting(fallback, current, lang = DEFAULT_LANGUAGE) {
  fallbackPack = fallback;
  currentPack = current;
  currentLanguage = lang;
}
