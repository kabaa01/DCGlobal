/**
 * models.js — shared constants, factory functions, and validation.
 * Pure logic, no DOM dependency.
 */

export const Category = Object.freeze({
  BUSINESS: "business",
  CAREER: "career",
  FINANCIAL: "financial",
  HEALTH: "health",
  RELATIONSHIP: "relationship",
  PURCHASE: "purchase",
  CUSTOM: "custom",
});

export const CATEGORY_LABELS = Object.freeze({
  [Category.BUSINESS]: "Business",
  [Category.CAREER]: "Career",
  [Category.FINANCIAL]: "Financial",
  [Category.HEALTH]: "Health",
  [Category.RELATIONSHIP]: "Relationship",
  [Category.PURCHASE]: "Purchase",
  [Category.CUSTOM]: "Custom",
});

/** Create a fresh, blank Option. */
export function newOption(label = "", argument = "") {
  return { label, argument };
}

/**
 * Validate step 1 (question + two options) before allowing the wizard
 * to advance. Returns an array of error message KEYS (empty = valid),
 * matching the i18n-key pattern used throughout this app so error text
 * can be localized rather than hardcoded here.
 */
export function validateStep1(question, optionA, optionB) {
  const errors = [];
  const q = (question || "").trim();
  const a = (optionA?.label || "").trim();
  const b = (optionB?.label || "").trim();

  if (!q) errors.push("error_question_required");
  if (!a) errors.push("error_option_a_required");
  if (!b) errors.push("error_option_b_required");
  if (a && b && a.toLowerCase() === b.toLowerCase()) {
    errors.push("error_options_identical");
  }
  return errors;
}

/** Create a fresh Analysis draft with 5 blank opinions. */
export function newAnalysisDraft(newBlankOpinionsFn) {
  return {
    id: crypto.randomUUID(),
    question: "",
    category: Category.CUSTOM,
    optionA: newOption(),
    optionB: newOption(),
    opinions: newBlankOpinionsFn(),
    verdict: null,
    createdAt: new Date().toISOString(),
  };
}
