// tests/i18n.test.js — run with: node tests/i18n.test.js
//
// Validates the translation system itself: that every language pack
// has the exact same keys as English (the canonical source), that
// RTL/LTR metadata is correct, that the fallback chain never crashes
// or shows a blank string, and that {param} interpolation works.
//
// This file is referenced by name in i18n.js's own module docstring
// ("other languages are checked against it, see tests/i18n.test.js")
// but did not actually exist until this pass — a dangling reference,
// caught by checking that every file a comment points to actually
// exists, not just trusting the comment.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const i18nDir = path.join(here, "..", "js", "i18n");

const { LANGUAGES, DEFAULT_LANGUAGE, t, _setPacksForTesting, isRTL } =
  await import("../js/i18n.js");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------
// Load every actual JSON pack straight off disk — deliberately NOT
// going through i18n.js's own loadPack() (which uses fetch(), not
// available in plain Node) so this test verifies the real shipped
// files exactly as a browser would receive them, independent of the
// loader's own correctness.
// ---------------------------------------------------------------------
const packFiles = readdirSync(i18nDir).filter((f) => f.endsWith(".json"));
const packs = {};
for (const file of packFiles) {
  const code = file.replace(".json", "");
  packs[code] = JSON.parse(readFileSync(path.join(i18nDir, file), "utf-8"));
}

test("every language declared in LANGUAGES has a matching .json file on disk", () => {
  for (const code of Object.keys(LANGUAGES)) {
    assert.ok(packs[code], `LANGUAGES declares "${code}" but js/i18n/${code}.json is missing`);
  }
});

test("every .json file on disk is declared in LANGUAGES (no orphan pack)", () => {
  for (const code of Object.keys(packs)) {
    assert.ok(LANGUAGES[code], `js/i18n/${code}.json exists but "${code}" is not in LANGUAGES`);
  }
});

test("en.json is the canonical source and is non-empty", () => {
  assert.ok(packs[DEFAULT_LANGUAGE], `default language "${DEFAULT_LANGUAGE}" pack must exist`);
  assert.ok(Object.keys(packs[DEFAULT_LANGUAGE]).length > 0, "en.json must not be empty");
});

test("REGRESSION: every language has EXACTLY the same key set as en.json "
  + "(catches missing translations AND stale/orphaned keys)", () => {
  const enKeys = new Set(Object.keys(packs[DEFAULT_LANGUAGE]));
  for (const [code, pack] of Object.entries(packs)) {
    if (code === DEFAULT_LANGUAGE) continue;
    const theseKeys = new Set(Object.keys(pack));
    const missing = [...enKeys].filter((k) => !theseKeys.has(k));
    const extra = [...theseKeys].filter((k) => !enKeys.has(k));
    assert.equal(missing.length, 0,
      `${code}.json is missing ${missing.length} key(s) present in en.json: ${missing.join(", ")}`);
    assert.equal(extra.length, 0,
      `${code}.json has ${extra.length} extra key(s) not in en.json: ${extra.join(", ")}`);
  }
});

test("no pack contains an empty-string translation (a silently-blank UI label)", () => {
  for (const [code, pack] of Object.entries(packs)) {
    for (const [key, value] of Object.entries(pack)) {
      assert.ok(typeof value === "string" && value.trim().length > 0,
        `${code}.json key "${key}" is empty or not a string`);
    }
  }
});

test("every {param} placeholder used in en.json also appears in every other language's "
  + "translation of that same key (interpolation contract must match)", () => {
  const placeholderRe = /\{(\w+)\}/g;
  for (const [key, enValue] of Object.entries(packs[DEFAULT_LANGUAGE])) {
    const enParams = new Set([...enValue.matchAll(placeholderRe)].map((m) => m[1]));
    if (enParams.size === 0) continue;
    for (const [code, pack] of Object.entries(packs)) {
      if (code === DEFAULT_LANGUAGE) continue;
      const theirParams = new Set([...(pack[key] || "").matchAll(placeholderRe)].map((m) => m[1]));
      for (const p of enParams) {
        assert.ok(theirParams.has(p),
          `${code}.json key "${key}" is missing the {${p}} placeholder present in en.json`);
      }
    }
  }
});

test("LANGUAGES metadata: exactly one RTL language declared (Arabic), rest are LTR", () => {
  const rtlCodes = Object.entries(LANGUAGES).filter(([, meta]) => meta.dir === "rtl").map(([c]) => c);
  assert.deepEqual(rtlCodes, ["ar"], `expected only "ar" marked RTL, got: ${rtlCodes.join(", ")}`);
});

test("every LANGUAGES entry has both a label and a nativeLabel", () => {
  for (const [code, meta] of Object.entries(LANGUAGES)) {
    assert.ok(meta.label && meta.label.length > 0, `${code}: missing label`);
    assert.ok(meta.nativeLabel && meta.nativeLabel.length > 0, `${code}: missing nativeLabel`);
    assert.ok(meta.dir === "ltr" || meta.dir === "rtl", `${code}: dir must be "ltr" or "rtl"`);
  }
});

// ---------------------------------------------------------------------
// t() behaviour — using _setPacksForTesting() to inject packs directly,
// exactly as documented for test/tooling use in i18n.js itself.
// ---------------------------------------------------------------------

test("t() returns the correct string for a key present in the current pack", () => {
  _setPacksForTesting({ greeting: "Hello (fallback)" }, { greeting: "Hello" }, "en");
  assert.equal(t("greeting"), "Hello");
});

test("t() falls back to English when the key is missing from the current pack", () => {
  _setPacksForTesting({ greeting: "Hello (fallback)" }, { other_key: "Something else" }, "es");
  assert.equal(t("greeting"), "Hello (fallback)");
});

test("t() returns the raw key itself as a last resort, never undefined/blank, "
  + "when missing from BOTH the current pack and the fallback", () => {
  _setPacksForTesting({}, {}, "es");
  assert.equal(t("totally_unknown_key"), "totally_unknown_key");
});

test("t() performs {param} interpolation correctly", () => {
  _setPacksForTesting(
    { greet_name: "Hello, {name}!" },
    { greet_name: "Hello, {name}!" },
    "en"
  );
  assert.equal(t("greet_name", { name: "Amina" }), "Hello, Amina!");
});

test("t() leaves an unmatched {param} placeholder untouched rather than blanking it out", () => {
  _setPacksForTesting(
    { greet_name: "Hello, {name}!" },
    { greet_name: "Hello, {name}!" },
    "en"
  );
  assert.equal(t("greet_name", {}), "Hello, {name}!");
});

test("t() with no params argument at all just returns the template unchanged", () => {
  _setPacksForTesting({ plain: "No params here." }, { plain: "No params here." }, "en");
  assert.equal(t("plain"), "No params here.");
});

test("isRTL() correctly reports true for Arabic and false for the others", () => {
  assert.equal(isRTL("ar"), true);
  assert.equal(isRTL("en"), false);
  assert.equal(isRTL("es"), false);
  assert.equal(isRTL("fr"), false);
});

// ---------------------------------------------------------------------
// Real-content sanity checks — every key actually referenced by name
// elsewhere in this test file's own report above must genuinely exist,
// so a future rename in app.js can't silently break Settings.
// ---------------------------------------------------------------------

test("all keys the Settings guidance panel depends on are present in every pack", () => {
  const required = [
    "settings_language_label", "settings_language_hint",
    "help_title", "help_intro",
    "help_section_basics_title", "help_section_basics_body",
    "help_section_chat_title", "help_section_chat_body",
    "help_section_privacy_title", "help_section_privacy_body",
    "help_section_sheets_title", "help_section_sheets_body",
    "help_section_troubleshoot_title", "help_section_troubleshoot_body",
  ];
  for (const [code, pack] of Object.entries(packs)) {
    for (const key of required) {
      assert.ok(pack[key], `${code}.json is missing required Settings-guidance key "${key}"`);
    }
  }
});

console.log(`\n${passed} test(s) passed.`);
console.log(process.exitCode ? "❌ SOME I18N TESTS FAILED" : "✅ ALL I18N TESTS PASSED");
