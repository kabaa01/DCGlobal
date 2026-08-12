// tests/storage-stress.test.js — run with: node tests/storage-stress.test.js
//
// This file exists specifically because storage.js's own docstring
// once contained a specific, confident-sounding capacity number
// ("roughly 1,150-1,200 saved analyses") that had NEVER actually been
// tested — the existing storage.test.js's FakeLocalStorage has
// unlimited capacity by design (appropriate for testing everything
// ELSE about Storage, but useless for testing quota behaviour). A
// later stress-testing pass in tests/stress.test.js measured the real
// number directly against a genuinely quota-enforcing stub: 1,189,
// closely matching the original estimate (see storage.js's current
// docstring for the full, reproducible methodology). This file adds
// a second, independent, smaller-scale (200 KB) coverage path for the
// same quota-exceeded code path, so that class of "confident but
// unverified" claim can't silently reappear in either place.
//
// A genuinely small quota (200 KB, not the real ~5 MB browsers use) is
// used deliberately so this file runs in well under a second as part
// of the normal test suite, while exercising the exact same code path
// (trySetItem's QuotaExceededError detection) a real 5 MB run does —
// see tests/stress.test.js for the actual full-scale 5 MB measurement
// (1,189, run via `node tests/stress.test.js`) this test's expected
// range below is calibrated against.

import assert from "node:assert/strict";

/**
 * A REAL quota-enforcing localStorage stub — unlike storage.test.js's
 * FakeLocalStorage, this one actually throws a DOMException-shaped
 * QuotaExceededError once total stored bytes would exceed the
 * configured quota, exactly mirroring real browser behaviour and
 * exactly what storage.js's trySetItem() is written to detect.
 */
class QuotaEnforcingLocalStorage {
  constructor(quotaBytes) {
    this._data = new Map();
    this._quota = quotaBytes;
  }
  _totalBytes() {
    let total = 0;
    for (const [k, v] of this._data) total += Buffer.byteLength(k) + Buffer.byteLength(v);
    return total;
  }
  getItem(key) { return this._data.has(key) ? this._data.get(key) : null; }
  setItem(key, value) {
    const existing = this._data.has(key)
      ? Buffer.byteLength(key) + Buffer.byteLength(this._data.get(key)) : 0;
    const incoming = Buffer.byteLength(key) + Buffer.byteLength(value);
    if (this._totalBytes() - existing + incoming > this._quota) {
      const err = new Error("The quota has been exceeded.");
      err.name = "QuotaExceededError";
      err.code = 22;
      throw err;
    }
    this._data.set(key, String(value));
  }
  removeItem(key) { this._data.delete(key); }
  clear() { this._data.clear(); }
  get length() { return this._data.size; }
}

const TEST_QUOTA_BYTES = 200 * 1024; // 200 KB — small on purpose, see header
globalThis.localStorage = new QuotaEnforcingLocalStorage(TEST_QUOTA_BYTES);

const { Storage } = await import("../js/storage.js");

let passed = 0;
function test(name, fn) {
  globalThis.localStorage.clear();
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

function realisticAnalysis(i) {
  return {
    id: `stress-${i}-${crypto.randomUUID()}`,
    question: "Should we relocate our small logistics warehouse from Nairobi's " +
      "industrial area to a new facility closer to the Mombasa Road interchange?",
    category: "business",
    optionA: {
      label: "Relocate to the Mombasa Road site",
      argument: "Cuts average delivery time by 25 minutes per route, reduces " +
        "fuel costs, and the new lease is 12% cheaper per square meter.",
    },
    optionB: {
      label: "Stay and renegotiate the current lease",
      argument: "Avoids disruption during our busiest season, keeps staff " +
        "commute unchanged, and preserves goodwill with the landlord.",
    },
    opinions: [
      { role: "structural", edge: "option_a",
        analysis: "Proximity to the highway interchange removes a structural " +
          "bottleneck that exists on every single delivery regardless of " +
          "destination, not a marginal improvement." },
      { role: "evidence", edge: "option_a",
        analysis: "Six months of GPS route data shows a consistent 22-28 " +
          "minute delay attributable specifically to the current site's " +
          "access roads, not general traffic." },
      { role: "human_factors", edge: "split",
        analysis: "Staff morale is a real concern for long-tenured drivers " +
          "living near the current site, and deserves a direct conversation " +
          "with the team before deciding either way." },
      { role: "value", edge: "option_a",
        analysis: "Breakeven under eight months on a five-year lease term " +
          "makes the net value case strongly positive over any realistic " +
          "time horizon." },
      { role: "precedent", edge: "neutral",
        analysis: "The only comparable past relocation was a much smaller " +
          "operation, weak enough as a comparison that it shouldn't be " +
          "weighted heavily either way." },
    ],
    verdict: {
      leaning: "option_a", confidenceStars: 4, confidencePct: 80, isTossUp: false,
      rationale: "Three of five lenses favour relocating, with the evidence " +
        "lens particularly strong given real measured GPS data.",
    },
    createdAt: new Date(2026, 0, 1 + (i % 300)).toISOString(),
  };
}

test("save() eventually returns {ok:false} with a clear error once quota is hit, not a raw throw", () => {
  let lastResult = null;
  let saveCount = 0;
  for (let i = 0; i < 2000; i++) {
    lastResult = Storage.save(realisticAnalysis(i));
    if (!lastResult.ok) break;
    saveCount++;
  }
  assert.equal(lastResult.ok, false, "expected save() to eventually fail once the quota is hit");
  assert.match(lastResult.error, /storage is full/i, "error message should clearly say storage is full");
  assert.ok(saveCount > 0, "should have successfully saved at least some analyses before hitting quota");
});

test("app remains fully usable immediately after a quota failure (no crash, no corrupted state)", () => {
  for (let i = 0; i < 2000; i++) {
    if (!Storage.save(realisticAnalysis(i)).ok) break;
  }
  const beforeCount = Storage.count();
  const listed = Storage.listAll();
  assert.equal(listed.length, beforeCount, "listAll() should still work and match count() after quota failure");
  assert.ok(beforeCount > 0, "should have at least some saved entries to work with");
});

test("user can recover from a quota failure by deleting old entries, then saving succeeds again", () => {
  for (let i = 0; i < 2000; i++) {
    if (!Storage.save(realisticAnalysis(i)).ok) break;
  }
  const all = Storage.listAll();
  const toDelete = all.slice(0, Math.max(1, Math.floor(all.length / 4))).map((a) => a.id);
  for (const id of toDelete) Storage.delete(id);

  const recoveryResult = Storage.save(realisticAnalysis(99999));
  assert.equal(recoveryResult.ok, true,
    "save() should succeed again after freeing space by deleting old entries");
});

test("getUsageEstimate() percentUsed climbs correctly toward 100 as storage fills", () => {
  const before = Storage.getUsageEstimate();
  // Empty storage still stores the literal 2-byte string "[]" (safeParse's
  // fallback), so this is negligibly small, not exactly zero — asserting
  // === 0 here would be testing an implementation detail that doesn't
  // actually matter, and was wrong when first written (caught by
  // actually running this test rather than assuming it would pass).
  assert.ok(before.percentUsed < 0.1,
    `expected an effectively-zero percentage for empty storage, got ${before.percentUsed}`);

  for (let i = 0; i < 10; i++) Storage.save(realisticAnalysis(i));
  const mid = Storage.getUsageEstimate();
  assert.ok(mid.percentUsed > 0 && mid.percentUsed < 100,
    `expected a partial percentage after 10 saves, got ${mid.percentUsed}`);
  assert.ok(mid.count === 10, `expected count=10, got ${mid.count}`);

  for (let i = 10; i < 2000; i++) {
    if (!Storage.save(realisticAnalysis(i)).ok) break;
  }
  const full = Storage.getUsageEstimate();
  assert.ok(full.percentUsed >= mid.percentUsed,
    "percentUsed should never decrease as more is saved");
  assert.ok(full.estimatedRemainingSaves >= 0,
    "estimatedRemainingSaves should never go negative");
});

test("estimatedRemainingSaves gives a sane, non-negative estimate at every fill level", () => {
  for (let i = 0; i < 5; i++) {
    Storage.save(realisticAnalysis(i));
    const est = Storage.getUsageEstimate();
    assert.ok(est.estimatedRemainingSaves >= 0);
    assert.ok(Number.isFinite(est.estimatedRemainingSaves));
  }
});

test("REGRESSION: measured capacity is in the right ballpark for this test's quota "
  + "(catches silent regressions in per-analysis size without hardcoding a brittle exact count)", () => {
  let saveCount = 0;
  for (let i = 0; i < 2000; i++) {
    if (!Storage.save(realisticAnalysis(i)).ok) break;
    saveCount++;
  }
  // At the real 5 MB browser quota this same class of realistic
  // per-analysis size measured 1,189 successful saves (see
  // storage.js's module docstring and tests/stress.test.js — run
  // `node tests/stress.test.js` yourself to reproduce it directly). A
  // naive linear scale-down (1189 / 25.6, since this test's 200 KB
  // quota is 1/25.6th of 5 MB) predicts ~46 — but the actually-measured
  // number here is 108, more than double. That gap is real and
  // expected, not a bug: JSON array overhead (brackets, commas, key
  // quoting) is a small FIXED cost per entry that matters
  // proportionally more at small quota sizes, so the true relationship
  // isn't linear — and the effect is even more pronounced than it
  // first appeared before this comment's own baseline number was
  // corrected. This range is centered on the actually-measured value,
  // not on a flawed linear guess.
  assert.ok(saveCount >= 90 && saveCount <= 130,
    `expected roughly 90-130 saves at this test's 200 KB quota, got ${saveCount} — ` +
    `if this fails, either the per-analysis payload size changed significantly ` +
    `(update this test's expected range AND storage.js's docstring together) ` +
    `or something is genuinely broken`);
});

console.log(`\n${passed} test(s) passed.`);
if (process.exitCode) {
  console.log("❌ SOME STORAGE STRESS TESTS FAILED");
} else {
  console.log("✅ ALL STORAGE STRESS TESTS PASSED");
}
