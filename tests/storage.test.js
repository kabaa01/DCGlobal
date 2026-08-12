// tests/storage.test.js — run with: node tests/storage.test.js
//
// storage.js uses the browser's localStorage API, which doesn't exist
// in plain Node. A minimal, faithful in-memory polyfill is installed
// on globalThis BEFORE importing storage.js, mirroring the same
// "build a real stub, test the real code" approach used for the
// desktop app's fake-tkinter GUI tests earlier in this project.

import assert from "node:assert/strict";

class FakeLocalStorage {
  constructor() { this._data = new Map(); }
  getItem(key) { return this._data.has(key) ? this._data.get(key) : null; }
  setItem(key, value) { this._data.set(key, String(value)); }
  removeItem(key) { this._data.delete(key); }
  clear() { this._data.clear(); }
  get length() { return this._data.size; }
}

globalThis.localStorage = new FakeLocalStorage();
// Node 22 already provides crypto.randomUUID() natively as a read-only
// global — no polyfill needed or possible here.

const { Storage, Settings } = await import("../js/storage.js");

let passed = 0;
function test(name, fn) {
  globalThis.localStorage.clear(); // isolate every test, same discipline as the Python Storage tests
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

function sampleAnalysis(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    question: "Hire senior or two juniors?",
    category: "business",
    optionA: { label: "Senior", argument: "x" },
    optionB: { label: "Two juniors", argument: "y" },
    opinions: [],
    verdict: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

console.log("=== storage.js ===");

test("listAll on empty storage returns []", () => {
  assert.deepEqual(Storage.listAll(), []);
});

test("save then get round-trips correctly", () => {
  const a = sampleAnalysis();
  Storage.save(a);
  const fetched = Storage.get(a.id);
  assert.equal(fetched.question, a.question);
});

test("save with existing id updates in place, not duplicated", () => {
  const a = sampleAnalysis();
  Storage.save(a);
  a.question = "Updated question";
  Storage.save(a);
  assert.equal(Storage.count(), 1);
  assert.equal(Storage.get(a.id).question, "Updated question");
});

test("delete removes the entry and reports true", () => {
  const a = sampleAnalysis();
  Storage.save(a);
  const deleted = Storage.delete(a.id);
  assert.equal(deleted, true);
  assert.equal(Storage.get(a.id), null);
});

test("delete on nonexistent id reports false, doesn't throw", () => {
  assert.equal(Storage.delete("nonexistent-id"), false);
});

test("listAll sorts newest first", () => {
  const older = sampleAnalysis({ createdAt: "2026-01-01T00:00:00Z", question: "Older" });
  const newer = sampleAnalysis({ createdAt: "2026-06-01T00:00:00Z", question: "Newer" });
  Storage.save(older);
  Storage.save(newer);
  const all = Storage.listAll();
  assert.equal(all[0].question, "Newer");
  assert.equal(all[1].question, "Older");
});

test("listAll filters by category", () => {
  Storage.save(sampleAnalysis({ category: "business", question: "Biz one" }));
  Storage.save(sampleAnalysis({ category: "career", question: "Career one" }));
  const bizOnly = Storage.listAll({ category: "business" });
  assert.equal(bizOnly.length, 1);
  assert.equal(bizOnly[0].question, "Biz one");
});

test("listAll filters by search text, case-insensitive", () => {
  Storage.save(sampleAnalysis({ question: "Move to Nairobi or stay?" }));
  Storage.save(sampleAnalysis({ question: "Buy or lease the van?" }));
  const hits = Storage.listAll({ search: "nairobi" });
  assert.equal(hits.length, 1);
});

test("listAll combined search + category filter", () => {
  Storage.save(sampleAnalysis({ category: "financial", question: "Buy or lease the van?" }));
  Storage.save(sampleAnalysis({ category: "business", question: "Buy new office chairs?" }));
  const hits = Storage.listAll({ search: "buy", category: "financial" });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].question, "Buy or lease the van?");
});

test("exportAll returns every saved analysis as an array", () => {
  Storage.save(sampleAnalysis());
  Storage.save(sampleAnalysis());
  assert.equal(Storage.exportAll().length, 2);
});

test("wipeAll clears everything", () => {
  Storage.save(sampleAnalysis());
  Storage.wipeAll();
  assert.equal(Storage.count(), 0);
});

test("corrupt JSON in localStorage does not throw, falls back to []", () => {
  localStorage.setItem("decisionCompass.analyses.v1", "{not valid json");
  assert.deepEqual(Storage.listAll(), []);
});

console.log("\n--- Settings ---");

test("Settings.load returns defaults when nothing stored", () => {
  const s = Settings.load();
  assert.equal(s.theme, "system");
  assert.equal(s.showCoachTips, true);
  assert.equal(s.aiModelTier, "balanced");
});

test("Settings.set + get round-trips", () => {
  Settings.set("theme", "dark");
  assert.equal(Settings.get("theme"), "dark");
});

test("Settings.set preserves other keys (doesn't clobber whole object)", () => {
  Settings.set("theme", "dark");
  Settings.set("language", "es");
  const s = Settings.load();
  assert.equal(s.theme, "dark");
  assert.equal(s.language, "es");
  assert.equal(s.aiModelTier, "balanced"); // untouched default still present
});

test("Settings.reset clears back to defaults", () => {
  Settings.set("theme", "dark");
  Settings.reset();
  assert.equal(Settings.get("theme"), "system");
});

test("corrupt settings JSON falls back to defaults, does not throw", () => {
  localStorage.setItem("decisionCompass.settings.v1", "{not valid json!!");
  const s = Settings.load();
  assert.equal(s.theme, "system");
});

console.log(`\n${passed} test(s) passed.`);
