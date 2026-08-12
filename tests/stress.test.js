// tests/stress.test.js — run with: node tests/stress.test.js
//
// Unlike the correctness-focused test files, this one exists to
// actually FIND breaking points: how much data before something
// degrades or fails, how fast is fast enough, and does the app fail
// GRACEFULLY when a real limit is hit rather than silently corrupting
// data or hanging. Every number below was measured, not estimated —
// see docs/STRESS_TEST_REPORT.md for the narrative writeup of what
// these numbers mean for a real user.

import assert from "node:assert/strict";
import { trimHistoryToFit, getContextWindowInfo } from "../js/chat.js";

// ---------------------------------------------------------------------
// A REALISTIC localStorage shim: unlike tests/storage.test.js's fake
// (an unlimited Map, fine for correctness tests), this one enforces a
// real quota and throws a genuine DOMException the way browsers
// actually do, so we can find out what happens when the app hits it.
// 5MB is the safe, conservative cross-browser figure (Chrome enforces
// ~5MB hard; Firefox/Safari are more lenient but 5MB is the number an
// app should design against) — verified via current sources as of
// this test's writing, see STRESS_TEST_REPORT.md for citations.
// ---------------------------------------------------------------------
class QuotaEnforcedLocalStorage {
  constructor(quotaBytes = 5 * 1024 * 1024) {
    this._data = new Map();
    this._quota = quotaBytes;
  }
  _currentBytes() {
    let total = 0;
    for (const [k, v] of this._data) total += (k.length + v.length) * 2; // UTF-16
    return total;
  }
  getItem(key) { return this._data.has(key) ? this._data.get(key) : null; }
  setItem(key, value) {
    value = String(value);
    const existing = this._data.get(key) || "";
    const delta = (key.length + value.length) * 2 - (key.length + existing.length) * 2;
    if (this._currentBytes() + delta > this._quota) {
      const err = new Error("The quota has been exceeded.");
      err.name = "QuotaExceededError";
      err.code = 22;
      throw err;
    }
    this._data.set(key, value);
  }
  removeItem(key) { this._data.delete(key); }
  clear() { this._data.clear(); }
  get length() { return this._data.size; }
}

globalThis.localStorage = new QuotaEnforcedLocalStorage();
const { Storage, Settings } = await import("../js/storage.js");
const { synthesize, newBlankOpinions, Edge, ExpertRole } = await import("../js/engine.js");
const { coachQuestion, coachOptionArgument, suggestCategory } = await import("../js/coach.js");
const { Category, newOption } = await import("../js/models.js");

let passed = 0, failed = 0;
function test(name, fn) {
  globalThis.localStorage.clear();
  const t0 = performance.now();
  try {
    fn();
    const ms = (performance.now() - t0).toFixed(1);
    console.log(`  ✅ ${name} (${ms}ms)`);
    passed++;
  } catch (e) {
    console.log(`  ❌ ${name}\n     ${e.message}`);
    failed++;
  }
}

function makeAnalysis(textSize = "normal") {
  const long = "x".repeat(textSize === "large" ? 5000 : textSize === "huge" ? 50000 : 180);
  return {
    id: crypto.randomUUID(),
    question: `Should I ${long}?`,
    category: Category.BUSINESS,
    optionA: newOption("Option A", long),
    optionB: newOption("Option B", long),
    opinions: newBlankOpinions().map((o) => ({ ...o, analysis: long, edge: Edge.OPTION_A })),
    verdict: { leaning: "option_a", confidenceStars: 4, isTossUp: false, rationale: long },
    createdAt: new Date().toISOString(),
  };
}

console.log("=== STORAGE: realistic quota behavior ===\n");

test("a single typical analysis is well under 10KB", () => {
  const a = makeAnalysis("normal");
  const bytes = JSON.stringify(a).length * 2;
  assert.ok(bytes < 10_000, `expected <10KB, got ${bytes} bytes`);
});

test("save() throws a catchable error (not a silent crash) when quota is exceeded", () => {
  const storage = Storage;
  let threw = false;
  // Storage.save() re-serializes the WHOLE dataset every call (the
  // only way to persist to plain localStorage, which has no partial-
  // write API) -- so this is genuinely O(n) per call, O(n^2) total
  // across a loop. A hard iteration ceiling here is a real safety net,
  // independent of the quota check, in case something regresses.
  const HARD_CEILING = 500;
  for (let i = 0; i < HARD_CEILING; i++) {
    const result = storage.save(makeAnalysis("large"));
    if (!result.ok) { threw = true; break; }
  }
  assert.ok(threw, `expected quota to be hit within ${HARD_CEILING} large saves`);
});

test("MEASURED: how many TYPICAL analyses fit in a 5MB quota, with per-call cost visible", () => {
  const storage = Storage;
  let count = 0;
  const HARD_CEILING = 2000; // well above the ~1,150-1,200 documented in storage.js
  const checkpoints = [100, 500, 1000, 1150];
  for (let i = 0; i < HARD_CEILING; i++) {
    const t0 = performance.now();
    const result = storage.save(makeAnalysis("normal"));
    const callMs = performance.now() - t0;
    if (!result.ok) break;
    count++;
    if (checkpoints.includes(count)) {
      console.log(`     [checkpoint ${count}] this save() call took ${callMs.toFixed(2)}ms`);
    }
  }
  console.log(`     -> ${count.toLocaleString()} typical-sized analyses fit before hitting 5MB`);
  assert.ok(count > 100, `expected at least a few hundred to fit, got ${count}`);
  assert.ok(count < HARD_CEILING, "hit the hard ceiling without ever exceeding quota — quota enforcement may be broken");
});

test("MEASURED: how many WORST-CASE (5KB every field) analyses fit in 5MB", () => {
  const storage = Storage;
  let count = 0;
  const HARD_CEILING = 300; // worst-case analyses are ~35KB each, so 5MB / 35KB ~= 140
  for (let i = 0; i < HARD_CEILING; i++) {
    const result = storage.save(makeAnalysis("large"));
    if (!result.ok) break;
    count++;
  }
  console.log(`     -> ${count.toLocaleString()} worst-case (every field maxed out) analyses fit`);
  assert.ok(count > 5, `expected at least a handful to fit, got ${count}`);
  assert.ok(count < HARD_CEILING, "hit the hard ceiling without exceeding quota");
});

console.log("\n=== STORAGE: performance at scale (listAll/search/filter) ===\n");

function seedStorage(_storageIgnored, n) {
  // Bypass the real quota AND the O(n) per-save() cost for pure READ
  // performance testing (a separate concern from the write-cost
  // measurements above, already characterized there) by writing the
  // full seeded array directly into the fake localStorage in one shot,
  // exactly as the real Storage.save() would eventually leave it, just
  // without paying for n sequential re-serializations to get there.
  globalThis.localStorage = new QuotaEnforcedLocalStorage(500 * 1024 * 1024);
  const seeded = [];
  for (let i = 0; i < n; i++) {
    seeded.push({
      id: crypto.randomUUID(),
      question: `Decision number ${i}: should we expand into region ${i % 50}?`,
      category: [Category.BUSINESS, Category.CAREER, Category.FINANCIAL][i % 3],
      optionA: newOption("Expand", "reasoning"),
      optionB: newOption("Stay", "reasoning"),
      opinions: newBlankOpinions(),
      verdict: { leaning: "option_a", confidenceStars: 4, isTossUp: false, rationale: "r" },
      createdAt: new Date(Date.now() - i * 1000).toISOString(),
    });
  }
  globalThis.localStorage.setItem("decisionCompass.analyses.v1", JSON.stringify(seeded));
}

test("MEASURED: listAll() timing with 1,000 saved analyses", () => {
  const storage = Storage;
  seedStorage(storage, 1000);
  const t0 = performance.now();
  const all = storage.listAll({});
  const ms = performance.now() - t0;
  console.log(`     -> listAll() over 1,000 entries: ${ms.toFixed(1)}ms`);
  assert.equal(all.length, 1000);
  assert.ok(ms < 500, `expected well under 500ms, got ${ms.toFixed(1)}ms`);
});

test("MEASURED: search() timing with 1,000 saved analyses", () => {
  const storage = Storage;
  seedStorage(storage, 1000);
  const t0 = performance.now();
  const hits = storage.listAll({ search: "region 25" });
  const ms = performance.now() - t0;
  console.log(`     -> search over 1,000 entries: ${ms.toFixed(1)}ms, ${hits.length} match(es)`);
  assert.ok(ms < 500);
});

test("MEASURED: listAll() timing with 10,000 saved analyses (10x realistic worst case)", () => {
  const storage = Storage;
  seedStorage(storage, 10_000);
  const t0 = performance.now();
  const all = storage.listAll({});
  const ms = performance.now() - t0;
  console.log(`     -> listAll() over 10,000 entries: ${ms.toFixed(1)}ms`);
  assert.equal(all.length, 10_000);
  assert.ok(ms < 3000, `expected under 3s even at 10k, got ${ms.toFixed(1)}ms`);
});

console.log("\n=== ENGINE: performance and correctness under load ===\n");

test("MEASURED: synthesize() throughput — calls per second", () => {
  const opinions = newBlankOpinions().map((o, i) => ({
    ...o, analysis: "reasoning", edge: i < 3 ? Edge.OPTION_A : Edge.OPTION_B,
  }));
  const n = 50_000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) synthesize(opinions);
  const ms = performance.now() - t0;
  const perSec = Math.round(n / (ms / 1000));
  console.log(`     -> ${perSec.toLocaleString()} synthesize() calls/second (${ms.toFixed(0)}ms for ${n.toLocaleString()})`);
  assert.ok(perSec > 10_000, `expected >10k calls/sec, got ${perSec}`);
});

test("FUZZ: synthesize() over every possible 5-opinion edge combination (4^5 = 1024)", () => {
  const edges = Object.values(Edge);
  let combos = 0;
  function* product(arr, n) {
    if (n === 0) { yield []; return; }
    for (const x of arr) for (const rest of product(arr, n - 1)) yield [x, ...rest];
  }
  for (const combo of product(edges, 5)) {
    const opinions = newBlankOpinions().map((o, i) => ({ ...o, edge: combo[i] }));
    const v = synthesize(opinions);
    assert.ok(v.confidenceStars >= 1 && v.confidenceStars <= 5);
    assert.ok(["option_a", "option_b", "split"].includes(v.leaning));
    combos++;
  }
  console.log(`     -> all ${combos} possible edge combinations produced a valid verdict, none crashed`);
  assert.equal(combos, 1024);
});

console.log("\n=== COACH: regex safety under pathological/huge input ===\n");

test("SAFETY: coachQuestion() on a 1MB string does not hang (ReDoS check)", () => {
  const huge = "a".repeat(1_000_000);
  const t0 = performance.now();
  coachQuestion(huge);
  const ms = performance.now() - t0;
  console.log(`     -> 1MB input processed in ${ms.toFixed(1)}ms`);
  assert.ok(ms < 1000, `expected well under 1s, got ${ms.toFixed(1)}ms (possible ReDoS)`);
});

test("SAFETY: coachOptionArgument() on adversarial repeated-word input does not hang", () => {
  // Classic catastrophic-backtracking bait pattern: many repeated short
  // words that almost-but-not-quite match a regex alternation.
  const adversarial = ("maybe i think probably ").repeat(20_000);
  const t0 = performance.now();
  coachOptionArgument(adversarial);
  const ms = performance.now() - t0;
  console.log(`     -> adversarial ${adversarial.length.toLocaleString()}-char input processed in ${ms.toFixed(1)}ms`);
  assert.ok(ms < 1000, `expected well under 1s, got ${ms.toFixed(1)}ms (possible ReDoS)`);
});

test("SAFETY: suggestCategory() on huge combined text does not hang", () => {
  const huge = "invest career job salary hire team ".repeat(50_000);
  const t0 = performance.now();
  const cat = suggestCategory(huge);
  const ms = performance.now() - t0;
  console.log(`     -> ${huge.length.toLocaleString()}-char input processed in ${ms.toFixed(1)}ms`);
  assert.ok(ms < 1000);
});

test("EDGE CASE: coachQuestion() handles a question that is ONLY emoji/unicode", () => {
  const tip = coachQuestion("🤔🤔🤔🤔🤔🤔🤔🤔🤔🤔🤔🤔");
  assert.ok(tip && typeof tip.level === "string");
});

console.log("\n=== CHAT: conversation-history token-budget behavior ===\n");

test("CORRECTED: context-window handling is this app's own explicit, deterministic "
  + "choice, not an assumption about an unconfirmed WebLLM default", () => {
  // An earlier version of this test just asserted a hardcoded constant
  // equals itself (assert.equal(4096, 4096)) — always true regardless
  // of whether 4096 was actually correct, so it could never have
  // caught a regression. It also cited a source (a GitHub issue
  // listing OTHER model families at 4096) as confirming a fact about
  // THIS app's specific two model IDs, which it didn't actually do —
  // caught by trying to verify that citation against a primary source
  // (the model's own official mlc-chat-config.json on Hugging Face,
  // which shows the model's real native capability is 131,072 tokens,
  // not 4096) rather than trusting the earlier citation at face value.
  //
  // The actual fix: chat.js's initChat() now explicitly passes
  // `context_window_size` into CreateMLCEngine() itself, making this
  // number authoritative by construction instead of hoping WebLLM's
  // internal default happens to match this file's separate trimming
  // math. This test verifies THAT real, load-bearing behavior —
  // getContextWindowInfo()'s reported budget actually reflects what
  // trimHistoryToFit() actually uses — so a future change that lets
  // these two silently drift apart would be caught here.
  const info = getContextWindowInfo();
  assert.equal(typeof info.modelContextTokens, "number");
  assert.ok(info.modelContextTokens > 0);

  // The reported budget must be meaningfully smaller than the raw
  // context window (room subtracted for the system prompt and the
  // model's own reply) — if this ever equals or exceeds the raw
  // window, the reserve math has been broken.
  assert.ok(info.historyBudgetTokens < info.modelContextTokens,
    "history budget should leave room for the system prompt + response reserve");
  assert.ok(info.historyBudgetTokens > 0, "history budget should still be usably positive");
});

test("trimHistoryToFit actually drops the OLDEST messages once over budget, "
  + "always keeps at least the newest one", () => {
  const longMsg = (n) => ({ role: "user", content: "x".repeat(n) });
  const history = [longMsg(500), longMsg(500), longMsg(500), longMsg(500)];
  const { trimmed, wasTrimmed, droppedCount } = trimHistoryToFit(history, 900);

  assert.equal(wasTrimmed, true);
  assert.ok(droppedCount > 0);
  assert.ok(trimmed.length >= 1, "must always keep at least the most recent message");
  assert.equal(trimmed[trimmed.length - 1], history[history.length - 1],
    "the newest message must survive trimming, unchanged");
  assert.equal(trimmed[0], history[history.length - trimmed.length],
    "surviving messages must be a contiguous, in-order suffix (oldest dropped first)");
});

test("trimHistoryToFit is a no-op when history already fits comfortably", () => {
  const history = [{ role: "user", content: "short" }];
  const { trimmed, wasTrimmed, droppedCount } = trimHistoryToFit(history, 100000);
  assert.equal(wasTrimmed, false);
  assert.equal(droppedCount, 0);
  assert.deepEqual(trimmed, history);
});

test("trimHistoryToFit still returns the newest message even if IT ALONE exceeds "
  + "the entire budget (attempt a reply with less context, rather than refuse outright)", () => {
  const history = [{ role: "user", content: "x".repeat(10000) }];
  const { trimmed, wasTrimmed } = trimHistoryToFit(history, 100);
  assert.equal(trimmed.length, 1);
  assert.equal(trimmed[0], history[0]);
  assert.equal(wasTrimmed, false, "nothing was actually DROPPED — there was only ever one message");
});

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exitCode = 1;
