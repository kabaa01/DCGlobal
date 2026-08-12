// tests/sheets-sync.test.js — run with: node tests/sheets-sync.test.js
//
// fetch() itself is mocked here (no real network access exists in this
// sandbox, and even in a real environment we don't want tests hitting
// a live Google account). What's genuinely tested: URL validation, the
// exact payload shape sent, correct handling of Apps Script's success/
// error response shapes, and the text/plain Content-Type workaround
// that avoids the CORS-preflight gotcha documented in the module.

import assert from "node:assert/strict";
import { pushToSheet, testConnection, isLikelyValidWebAppUrl } from "../js/sheets-sync.js";

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.stack}`);
    process.exitCode = 1;
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.stack}`);
    process.exitCode = 1;
  }
}

console.log("=== sheets-sync.js ===");

test("isLikelyValidWebAppUrl accepts a well-formed Apps Script URL", () => {
  assert.ok(isLikelyValidWebAppUrl("https://script.google.com/macros/s/AKfycbx123ABC/exec"));
});

test("isLikelyValidWebAppUrl accepts trailing slash variant", () => {
  assert.ok(isLikelyValidWebAppUrl("https://script.google.com/macros/s/AKfycbx123ABC/exec/"));
});

test("isLikelyValidWebAppUrl rejects a plain Google Sheets URL (common mistake)", () => {
  assert.equal(
    isLikelyValidWebAppUrl("https://docs.google.com/spreadsheets/d/1abc2def/edit"),
    false
  );
});

test("isLikelyValidWebAppUrl rejects empty string", () => {
  assert.equal(isLikelyValidWebAppUrl(""), false);
});

test("isLikelyValidWebAppUrl rejects a /dev deployment URL (testing, not production)", () => {
  assert.equal(
    isLikelyValidWebAppUrl("https://script.google.com/macros/s/AKfycbx123ABC/dev"),
    false
  );
});

await asyncTest("pushToSheet returns a clear error when no URL is configured", async () => {
  const result = await pushToSheet("", { id: "1", question: "Test?" });
  assert.equal(result.ok, false);
  assert.match(result.error, /No Google Sheet is connected/i);
});

await asyncTest("pushToSheet returns a clear error for a malformed URL, without calling fetch", async () => {
  let fetchCalled = false;
  globalThis.fetch = async () => { fetchCalled = true; };
  const result = await pushToSheet("https://not-a-real-url.example.com", { id: "1", question: "Test?" });
  assert.equal(result.ok, false);
  assert.match(result.error, /doesn't look like a Google Apps Script/i);
  assert.equal(fetchCalled, false, "fetch() should never be called for an invalid URL");
  delete globalThis.fetch;
});

await asyncTest("pushToSheet sends text/plain Content-Type (CORS-preflight workaround)", async () => {
  let capturedInit = null;
  globalThis.fetch = async (url, init) => {
    capturedInit = init;
    return { ok: true, json: async () => ({ status: "success" }) };
  };
  const url = "https://script.google.com/macros/s/AKfycbxTEST/exec";
  const result = await pushToSheet(url, {
    id: "abc123",
    question: "Should I do X or Y?",
    createdAt: "2026-08-01T00:00:00.000Z",
    category: "career",
    optionA: { label: "X" },
    optionB: { label: "Y" },
    verdict: { leaning: "option_a", confidenceStars: 4, isTossUp: false, rationale: "reasons" },
  });
  assert.equal(result.ok, true);
  assert.equal(capturedInit.method, "POST");
  assert.equal(capturedInit.headers["Content-Type"], "text/plain;charset=utf-8");
  delete globalThis.fetch;
});

await asyncTest("pushToSheet payload has the exact fields Code.gs expects", async () => {
  let sentBody = null;
  globalThis.fetch = async (url, init) => {
    sentBody = JSON.parse(init.body);
    return { ok: true, json: async () => ({ status: "success" }) };
  };
  const url = "https://script.google.com/macros/s/AKfycbxTEST/exec";
  await pushToSheet(url, {
    id: "abc123",
    question: "Should I do X or Y?",
    createdAt: "2026-08-01T00:00:00.000Z",
    category: "career",
    optionA: { label: "X" },
    optionB: { label: "Y" },
    verdict: { leaning: "option_b", confidenceStars: 3, isTossUp: true, rationale: "close call" },
  });
  assert.equal(sentBody.question, "Should I do X or Y?");
  assert.equal(sentBody.optionA, "X");
  assert.equal(sentBody.optionB, "Y");
  assert.equal(sentBody.verdictLeaning, "option_b");
  assert.equal(sentBody.confidenceStars, 3);
  assert.equal(sentBody.isTossUp, true);
  assert.equal(sentBody.rationale, "close call");
  assert.equal(sentBody.id, "abc123");
  delete globalThis.fetch;
});

await asyncTest("pushToSheet handles a non-OK HTTP response gracefully", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 403 });
  const result = await pushToSheet("https://script.google.com/macros/s/AKfycbxTEST/exec", {
    id: "1",
    question: "Test?",
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /403/);
  delete globalThis.fetch;
});

await asyncTest("pushToSheet handles Apps Script's own {status: error} response shape", async () => {
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ status: "error", message: "Missing required field: question." }),
  });
  const result = await pushToSheet("https://script.google.com/macros/s/AKfycbxTEST/exec", {
    id: "1",
    question: "Test?",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "Missing required field: question.");
  delete globalThis.fetch;
});

await asyncTest("pushToSheet handles a thrown network error without crashing", async () => {
  globalThis.fetch = async () => { throw new Error("Failed to fetch"); };
  const result = await pushToSheet("https://script.google.com/macros/s/AKfycbxTEST/exec", {
    id: "1",
    question: "Test?",
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /Could not reach the Google Sheet/i);
  assert.match(result.error, /Failed to fetch/);
  delete globalThis.fetch;
});

await asyncTest("testConnection sends a clearly-labeled, safe-to-delete test row", async () => {
  let sentBody = null;
  globalThis.fetch = async (url, init) => {
    sentBody = JSON.parse(init.body);
    return { ok: true, json: async () => ({ status: "success" }) };
  };
  await testConnection("https://script.google.com/macros/s/AKfycbxTEST/exec");
  assert.match(sentBody.question, /connection test/i);
  assert.match(sentBody.question, /safe to delete/i);
  delete globalThis.fetch;
});

console.log(`\n${passed} test(s) passed.`);
if (process.exitCode) {
  console.error("\n❌ SOME TESTS FAILED");
} else {
  console.log("\n✅ ALL TESTS PASSED");
}
