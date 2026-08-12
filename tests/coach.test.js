// tests/coach.test.js — run with: node tests/coach.test.js
import assert from "node:assert/strict";
import {
  coachQuestion, coachOptionLabel, coachOptionArgument, suggestCategory,
  coachExpertOpinion, assessReadiness, EXAMPLE_TEMPLATES, getExample,
  ROLE_GUIDED_QUESTIONS,
} from "../js/coach.js";
import { Category } from "../js/models.js";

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

console.log("=== coach.js ===");

test("REGRESSION: every vague-phrase trigger fires the vague warning, none masked by length check", () => {
  const vaguePhrases = ["what should i do", "what do i do", "help", "idk", "not sure"];
  for (const phrase of vaguePhrases) {
    const t = coachQuestion(phrase);
    assert.equal(t.messageKey, "coach_question_too_vague", `"${phrase}" should trigger the vague warning`);
  }
});

test("empty question -> empty hint", () => {
  assert.equal(coachQuestion("").messageKey, "coach_question_empty");
  assert.equal(coachQuestion("   ").messageKey, "coach_question_empty");
});

test("short but not vague -> too_short", () => {
  assert.equal(coachQuestion("New job?").messageKey, "coach_question_too_short");
});

test("missing question mark -> hint", () => {
  assert.equal(
    coachQuestion("Should I take the new job or stay put").messageKey,
    "coach_question_add_question_mark"
  );
});

test("well-formed question -> good", () => {
  const t = coachQuestion("Should I take the offer from Company B or stay at Company A?");
  assert.equal(t.level, "ok");
  assert.equal(t.messageKey, "coach_question_good");
});

test("vague phrase is case-insensitive", () => {
  assert.equal(coachQuestion("HELP").messageKey, "coach_question_too_vague");
});

test("generic option labels all flagged", () => {
  for (const label of ["Option 1", "option a", "Yes", "no", "A", "This"]) {
    assert.equal(coachOptionLabel(label).messageKey, "coach_label_too_generic", label);
  }
});

test("descriptive label is good", () => {
  assert.equal(coachOptionLabel("Move to Nairobi").messageKey, "coach_label_good");
});

test("empty argument -> empty hint", () => {
  assert.equal(coachOptionArgument("").messageKey, "coach_argument_empty");
});

test("too-short argument -> hint", () => {
  assert.equal(coachOptionArgument("cheaper").messageKey, "coach_argument_too_short");
});

test("hedging language flagged as warning", () => {
  const hedges = [
    "I feel like this is probably better for us",
    "I think maybe this could work out fine",
    "I guess this makes more sense overall",
    "maybe this is the safer choice here",
  ];
  for (const h of hedges) {
    assert.equal(coachOptionArgument(h).level, "warning", h);
  }
});

test("long argument without specifics nudged", () => {
  const t = coachOptionArgument(
    "This option is generally considered better for the team in the long run according to most people"
  );
  assert.equal(t.messageKey, "coach_argument_add_specifics");
});

test("argument with a digit is not nudged for specifics", () => {
  const t = coachOptionArgument("18% higher base salary and a title bump, but a new team to learn");
  assert.equal(t.level, "ok");
});

test("suggestCategory: career keywords", () => {
  assert.equal(suggestCategory("Should I accept the new job offer from my manager?"), Category.CAREER);
});

test("suggestCategory: financial keywords", () => {
  assert.equal(suggestCategory("Should I invest my savings in an index fund?"), Category.FINANCIAL);
});

test("suggestCategory: no match returns null", () => {
  assert.equal(suggestCategory("xyzzy plugh qux bar"), null);
});

test("suggestCategory: considers option text too", () => {
  assert.equal(suggestCategory("Which one should I pick?", "Invest in stocks"), Category.FINANCIAL);
});

test("suggestCategory: case-insensitive", () => {
  assert.equal(suggestCategory("Should I INVEST in this STOCK?"), Category.FINANCIAL);
});

test("coachExpertOpinion: empty/short/long/good", () => {
  assert.equal(coachExpertOpinion("structural", "").messageKey, "coach_opinion_empty");
  assert.equal(coachExpertOpinion("evidence", "not much data").messageKey, "coach_opinion_too_short");
  assert.equal(coachExpertOpinion("value", "word ".repeat(201)).messageKey, "coach_opinion_too_long");
  assert.equal(
    coachExpertOpinion("precedent", "In three comparable past cases the outcome was positive.").level,
    "ok"
  );
});

test("every role has exactly 3 guided questions", () => {
  for (const role of ["structural", "evidence", "human_factors", "value", "precedent"]) {
    assert.equal(ROLE_GUIDED_QUESTIONS[role].length, 3, role);
  }
});

function blankAnalysis() {
  return {
    opinions: ["structural", "evidence", "human_factors", "value", "precedent"].map((role) => ({
      role, analysis: "", edge: "neutral",
    })),
  };
}

test("assessReadiness: all blank -> not ready", () => {
  const r = assessReadiness(blankAnalysis());
  assert.equal(r.ready, false);
  assert.equal(r.filledOpinions, 0);
  assert.equal(r.thinOpinions.length, 5);
  assert.equal(r.allNeutral, true);
});

test("assessReadiness: fully filled -> ready", () => {
  const a = blankAnalysis();
  for (const op of a.opinions) {
    op.analysis = "A sufficiently detailed piece of reasoning here.";
    op.edge = "option_a";
  }
  const r = assessReadiness(a);
  assert.equal(r.ready, true);
  assert.equal(r.filledOpinions, 5);
  assert.equal(r.allNeutral, false);
});

test("every category except CUSTOM has a worked example", () => {
  for (const cat of Object.values(Category)) {
    if (cat === Category.CUSTOM) continue;
    assert.ok(EXAMPLE_TEMPLATES[cat], cat);
  }
});

test("getExample(CUSTOM) returns null", () => {
  assert.equal(getExample(Category.CUSTOM), null);
});

test("DOGFOODING: every example question passes the app's own question coach with 'good'", () => {
  for (const [cat, ex] of Object.entries(EXAMPLE_TEMPLATES)) {
    const t = coachQuestion(ex.question);
    assert.equal(t.level, "ok", `${cat}: ${t.messageKey}`);
  }
});

test("DOGFOODING: every example option label passes with 'good'", () => {
  for (const [cat, ex] of Object.entries(EXAMPLE_TEMPLATES)) {
    for (const opt of [ex.optionA, ex.optionB]) {
      const t = coachOptionLabel(opt.label);
      assert.equal(t.level, "ok", `${cat} / ${opt.label}: ${t.messageKey}`);
    }
  }
});

test("DOGFOODING: every example argument is at least not a warning", () => {
  for (const [cat, ex] of Object.entries(EXAMPLE_TEMPLATES)) {
    for (const opt of [ex.optionA, ex.optionB]) {
      const t = coachOptionArgument(opt.argument);
      assert.notEqual(t.level, "warning", `${cat} / ${opt.label}: ${t.messageKey}`);
    }
  }
});

console.log(`\n${passed} test(s) passed.`);
