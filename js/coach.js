/**
 * coach.js — local, rule-based guidance for every field in the wizard.
 *
 * IMPORTANT — what this is, and what it deliberately is NOT:
 * This is a deterministic, pattern-matching guidance layer. It is NOT
 * the AI chatbot (see chat.js for that — a genuine open-source LLM
 * running fully in-browser via WebGPU). This module runs instantly,
 * needs no model download, works with JavaScript disabled... no wait,
 * it needs JS, but it needs zero network access and zero GPU. It
 * exists specifically so guidance is available immediately on page
 * load, before the (much larger) AI model has finished downloading —
 * and continues to work even on devices too weak to run the AI chat.
 *
 * Ported from the Python desktop app's coach.py, including the fix for
 * a real bug caught during that project's QA: the vague-question check
 * must run BEFORE the length check, or short vague phrases like "help"
 * and "idk" can never actually trigger the vague-question warning
 * (they'd always hit the generic "too short" branch first, since
 * they're under the length threshold).
 */

import { Category } from "./models.js";

/** @typedef {{level: "ok"|"hint"|"warning", messageKey: string}} CoachTip */

/** @param {string} level @param {string} messageKey @returns {CoachTip} */
function tip(level, messageKey) {
  return { level, messageKey };
}

const VAGUE_QUESTION_STARTS = [
  "what should i do",
  "what do i do",
  "help",
  "idk",
  "not sure",
];

export function coachQuestion(text) {
  const stripped = (text || "").trim();
  if (!stripped) return tip("hint", "coach_question_empty");

  const lowered = stripped.toLowerCase();
  // Vague-phrase check BEFORE length check — see module docstring.
  if (VAGUE_QUESTION_STARTS.some((s) => lowered.startsWith(s))) {
    return tip("warning", "coach_question_too_vague");
  }
  if (stripped.length < 10) return tip("hint", "coach_question_too_short");
  if (!stripped.includes("?")) return tip("hint", "coach_question_add_question_mark");
  if (stripped.length > 200) return tip("hint", "coach_question_too_long");
  return tip("ok", "coach_question_good");
}

const GENERIC_LABELS = new Set([
  "option 1", "option 2", "option a", "option b",
  "choice 1", "choice 2", "yes", "no", "a", "b", "this", "that",
]);

export function coachOptionLabel(text) {
  const stripped = (text || "").trim();
  if (!stripped) return tip("hint", "coach_label_empty");
  if (GENERIC_LABELS.has(stripped.toLowerCase())) {
    return tip("warning", "coach_label_too_generic");
  }
  if (stripped.length > 60) return tip("hint", "coach_label_too_long");
  return tip("ok", "coach_label_good");
}

const HEDGE_PATTERNS = [
  /\bi feel like\b/, /\bi think maybe\b/, /\bi guess\b/,
  /\bmaybe\b/, /\bi dunno\b/, /\bnot sure but\b/, /\bi suppose\b/,
  /\bprobably\b.*\bi think\b/,
];

export function coachOptionArgument(text) {
  const stripped = (text || "").trim();
  if (!stripped) return tip("hint", "coach_argument_empty");
  if (stripped.length < 20) return tip("hint", "coach_argument_too_short");

  const lowered = stripped.toLowerCase();
  if (HEDGE_PATTERNS.some((re) => re.test(lowered))) {
    return tip("warning", "coach_argument_weak_hedge");
  }

  const wordCount = stripped.split(/\s+/).length;
  const hasDigit = /\d/.test(stripped);
  if (wordCount >= 12 && !hasDigit) {
    return tip("hint", "coach_argument_add_specifics");
  }
  return tip("ok", "coach_argument_good");
}

const CATEGORY_KEYWORDS = {
  [Category.CAREER]: ["job", "career", "manager", "offer", "promotion", "employer", "resign", "salary role"],
  [Category.FINANCIAL]: ["invest", "stock", "savings", "fund", "loan", "debt", "mortgage", "financial"],
  [Category.BUSINESS]: ["hire", "vendor", "contract", "team", "launch", "product", "client", "business"],
  [Category.HEALTH]: ["doctor", "therapy", "health", "diet", "treatment", "medical", "surgery"],
  [Category.RELATIONSHIP]: ["partner", "relationship", "marry", "move in", "family", "friend", "breakup"],
  [Category.PURCHASE]: ["buy", "lease", "purchase", "car", "house", "rent"],
};

export function suggestCategory(question, optionAText = "", optionBText = "") {
  const combined = `${question} ${optionAText} ${optionBText}`.toLowerCase();
  let bestCategory = null;
  let bestCount = 0;
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    const count = keywords.filter((kw) => combined.includes(kw)).length;
    if (count > bestCount) {
      bestCount = count;
      bestCategory = cat;
    }
  }
  return bestCount > 0 ? bestCategory : null;
}

export function coachExpertOpinion(role, text) {
  const stripped = (text || "").trim();
  if (!stripped) return tip("hint", "coach_opinion_empty");
  if (stripped.length < 15) return tip("hint", "coach_opinion_too_short");
  const wordCount = stripped.split(/\s+/).length;
  if (wordCount > 200) return tip("hint", "coach_opinion_too_long");
  return tip("ok", "coach_opinion_good");
}

export const ROLE_GUIDED_QUESTIONS = {
  structural: [
    "coach_structural_q1", "coach_structural_q2", "coach_structural_q3",
  ],
  evidence: ["coach_evidence_q1", "coach_evidence_q2", "coach_evidence_q3"],
  human_factors: ["coach_human_q1", "coach_human_q2", "coach_human_q3"],
  value: ["coach_value_q1", "coach_value_q2", "coach_value_q3"],
  precedent: ["coach_precedent_q1", "coach_precedent_q2", "coach_precedent_q3"],
};

/**
 * Pre-flight readiness check, run before "Run Panel Analysis."
 * @param {{question:string, optionA:Object, optionB:Object, opinions:Array}} analysis
 */
export function assessReadiness(analysis) {
  const thinOpinions = [];
  let filledOpinions = 0;
  let allNeutral = true;

  for (const op of analysis.opinions) {
    const text = (op.analysis || "").trim();
    if (text.length >= 15) filledOpinions++;
    if (text.length < 15) thinOpinions.push(op.role);
    if (op.edge !== "neutral") allNeutral = false;
  }

  return {
    ready: thinOpinions.length === 0,
    filledOpinions,
    totalOpinions: analysis.opinions.length,
    thinOpinions,
    allNeutral,
  };
}

/** One worked example per category, used by the "Try an example" button. */
export const EXAMPLE_TEMPLATES = {
  [Category.CAREER]: {
    category: Category.CAREER,
    question: "Should I accept the offer from Company B, or stay in my current role at Company A?",
    optionA: { label: "Accept Company B's offer", argument: "18% higher base salary and a title bump, but a new team and unfamiliar codebase to learn." },
    optionB: { label: "Stay at Company A", argument: "Strong existing relationships and a promotion review coming up in 3 months, but slower salary growth." },
  },
  [Category.FINANCIAL]: {
    category: Category.FINANCIAL,
    question: "Should I pay off my student loan early, or invest the extra cash instead?",
    optionA: { label: "Pay off the loan early", argument: "Guaranteed 6.5% return via interest saved, and one less monthly obligation." },
    optionB: { label: "Invest in an index fund", argument: "Historical average returns of 8-10% annually, though not guaranteed, and keeps the loan's tax-deductible interest." },
  },
  [Category.BUSINESS]: {
    category: Category.BUSINESS,
    question: "Should we build this feature in-house, or buy an existing SaaS tool?",
    optionA: { label: "Build in-house", argument: "Full control over the roadmap and no per-seat licensing costs long-term, but 3-4 months of engineering time." },
    optionB: { label: "Buy the SaaS tool", argument: "Live in 2 weeks and vendor handles maintenance, but $12k/year and less customization." },
  },
  [Category.PURCHASE]: {
    category: Category.PURCHASE,
    question: "Should I buy a new car outright, or lease one instead?",
    optionA: { label: "Buy outright", argument: "Own the asset after the loan is paid off, no mileage limits, but higher upfront cost." },
    optionB: { label: "Lease", argument: "Lower monthly payments and always driving a newer model, but never own the car and mileage caps apply." },
  },
  [Category.HEALTH]: {
    category: Category.HEALTH,
    question: "Should I try physical therapy first, or go straight to seeing a specialist?",
    optionA: { label: "Try physical therapy first", argument: "Lower cost, no referral needed, and addresses many issues without surgery." },
    optionB: { label: "See a specialist directly", argument: "Faster diagnosis for anything serious, but longer wait times and a higher copay." },
  },
  [Category.RELATIONSHIP]: {
    category: Category.RELATIONSHIP,
    question: "Should my partner and I move in together, or keep living separately for now?",
    optionA: { label: "Move in together", argument: "Save on combined rent and more time together daily, but less personal space and a bigger commitment." },
    optionB: { label: "Keep living separately", argument: "More independence and time to be sure, but higher combined cost and less day-to-day time together." },
  },
};

export function getExample(category) {
  return EXAMPLE_TEMPLATES[category] || null;
}
