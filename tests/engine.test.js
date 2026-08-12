// tests/engine.test.js
// Run with: node tests/engine.test.js
// Zero dependencies — plain Node assert, mirrors the discipline used
// for the Python desktop app's unittest suite earlier in this project.

import assert from "node:assert/strict";
import { synthesize, newBlankOpinions, ExpertRole, Edge, ROLE_TITLES, ROLE_PROMPTS } from "../js/engine.js";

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

function makeOpinions(edges) {
  const roles = Object.values(ExpertRole);
  return roles.map((role, i) => ({ role, analysis: "x", edge: edges[i] }));
}

console.log("=== engine.js ===");

test("newBlankOpinions returns 5 opinions, one per role, all NEUTRAL", () => {
  const ops = newBlankOpinions();
  assert.equal(ops.length, 5);
  assert.deepEqual(
    ops.map((o) => o.role).sort(),
    Object.values(ExpertRole).sort()
  );
  assert.ok(ops.every((o) => o.edge === Edge.NEUTRAL));
});

test("unanimous 5-0 Option A yields 5 stars, not a toss-up", () => {
  const v = synthesize(makeOpinions(Array(5).fill(Edge.OPTION_A)));
  assert.equal(v.leaning, Edge.OPTION_A);
  assert.equal(v.confidenceStars, 5);
  assert.equal(v.isTossUp, false);
  assert.equal(v.confidencePct, 100);
});

test("unanimous 5-0 Option B yields 5 stars", () => {
  const v = synthesize(makeOpinions(Array(5).fill(Edge.OPTION_B)));
  assert.equal(v.leaning, Edge.OPTION_B);
  assert.equal(v.confidenceStars, 5);
});

test("3 vs 2 split (real-world Spain/Argentina pattern) caps at 3 stars", () => {
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.SPLIT, Edge.NEUTRAL, Edge.OPTION_A])
  );
  assert.equal(v.leaning, Edge.OPTION_A);
  assert.equal(v.confidenceStars, 3, "3-1-1 panel should cap at 3 stars, not read as confident");
  assert.equal(v.isTossUp, true, "2+ indecisive votes should register as a toss-up");
});

test("exact 2-2 tie with one neutral is SPLIT leaning", () => {
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_B, Edge.OPTION_B, Edge.NEUTRAL])
  );
  assert.equal(v.leaning, Edge.SPLIT);
  assert.equal(v.isTossUp, true);
  assert.equal(v.confidenceStars, 3);
});

test("all 5 neutral is a toss-up with 3 stars, SPLIT leaning", () => {
  const v = synthesize(makeOpinions(Array(5).fill(Edge.NEUTRAL)));
  assert.equal(v.leaning, Edge.SPLIT);
  assert.equal(v.isTossUp, true);
  assert.equal(v.confidenceStars, 3);
});

test("4 vs 1 (active dissent from one lens) caps at 4 stars, not 5", () => {
  // A real dissenting vote is treated as more significant than a lens
  // simply landing on SPLIT/NEUTRAL — see the locking test below for
  // the direct comparison this calibration depends on.
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_B])
  );
  assert.equal(v.leaning, Edge.OPTION_A);
  assert.equal(v.confidenceStars, 4);
  assert.equal(v.isTossUp, false);
});

test("LOCKING TEST: active dissent (4-1) rates lower than mere abstention (4-0-plus-1-indecisive)", () => {
  const withDissent = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_B])
  );
  const withAbstention = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.NEUTRAL])
  );
  assert.ok(
    withDissent.confidenceStars < withAbstention.confidenceStars,
    `Expected active dissent (${withDissent.confidenceStars}★) to rate lower than ` +
      `mere abstention (${withAbstention.confidenceStars}★) — an opposing vote from an ` +
      `equally-weighted lens should count for more than that lens simply not landing ` +
      `on either side.`
  );
  assert.equal(withAbstention.confidenceStars, 5);
  assert.equal(withDissent.confidenceStars, 4);
});

test("3 vs 2 clean decisive split (no neutrals) yields 3 stars, not a toss-up by the 2-indecisive rule", () => {
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_B, Edge.OPTION_B])
  );
  assert.equal(v.leaning, Edge.OPTION_A);
  assert.equal(v.confidenceStars, 3, "margin of 1 among 5 decisive votes is weak, should cap at 3");
  // Only 0 indecisive votes here, so isTossUp should be false (leaning
  // is genuinely OPTION_A, just not confidently) — this distinguishes
  // "weak lean" from "genuine toss-up".
  assert.equal(v.isTossUp, false);
});

test("4 vs 0 with 1 split yields high confidence (near-unanimous decisive)", () => {
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.SPLIT])
  );
  assert.equal(v.leaning, Edge.OPTION_A);
  assert.equal(v.confidenceStars, 5);
  assert.equal(v.isTossUp, false, "only 1 indecisive vote should not itself trigger toss-up");
});

test("throws on wrong number of opinions", () => {
  assert.throws(() => synthesize(makeOpinions([Edge.OPTION_A, Edge.OPTION_A]).slice(0, 2)));
});

test("throws on invalid edge value", () => {
  const bad = makeOpinions(Array(5).fill(Edge.OPTION_A));
  bad[0].edge = "not_a_real_edge";
  assert.throws(() => synthesize(bad));
});

test("rationale mentions toss-up language when split", () => {
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_B, Edge.SPLIT, Edge.NEUTRAL, Edge.SPLIT])
  );
  assert.match(v.rationale, /toss-up|genuinely split/i);
});

test("rationale lists the correct leaning role names", () => {
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A, Edge.OPTION_A])
  );
  for (const role of Object.values(ExpertRole)) {
    assert.ok(v.rationale.includes(ROLE_TITLES[role]), `rationale missing ${ROLE_TITLES[role]}`);
  }
});

test("every ExpertRole has a title and a prompt", () => {
  for (const role of Object.values(ExpertRole)) {
    assert.ok(ROLE_TITLES[role] && ROLE_TITLES[role].length > 0);
    assert.ok(ROLE_PROMPTS[role] && ROLE_PROMPTS[role].length > 0);
  }
});

test("tally object sums to exactly 5 across all edge buckets", () => {
  const v = synthesize(
    makeOpinions([Edge.OPTION_A, Edge.OPTION_B, Edge.SPLIT, Edge.NEUTRAL, Edge.OPTION_A])
  );
  const sum = Object.values(v.tally).reduce((a, b) => a + b, 0);
  assert.equal(sum, 5);
});

console.log(`\n${passed} test(s) passed.`);
