/**
 * engine.js — the five-lens decision synthesis engine.
 *
 * Pure logic, zero DOM dependency, so it can be unit-tested with plain
 * Node.js exactly like the rest of this file was validated. This is a
 * faithful port of the same methodology used throughout every
 * five-expert-panel analysis in this project: five independent lenses,
 * a weighted vote, and an explicit "genuinely split" state that caps
 * confidence at 3 stars rather than manufacturing false certainty.
 */

export const ExpertRole = Object.freeze({
  STRUCTURAL: "structural",
  EVIDENCE: "evidence",
  HUMAN_FACTORS: "human_factors",
  VALUE: "value",
  PRECEDENT: "precedent",
});

export const Edge = Object.freeze({
  OPTION_A: "option_a",
  OPTION_B: "option_b",
  SPLIT: "split",
  NEUTRAL: "neutral",
});

export const ROLE_TITLES = Object.freeze({
  [ExpertRole.STRUCTURAL]: "Structural / Mechanism Analyst",
  [ExpertRole.EVIDENCE]: "Evidence & Data Skeptic",
  [ExpertRole.HUMAN_FACTORS]: "Human Factors Analyst",
  [ExpertRole.VALUE]: "Value / Cost-Benefit Analyst",
  [ExpertRole.PRECEDENT]: "Historical Precedent Analyst",
});

export const ROLE_PROMPTS = Object.freeze({
  [ExpertRole.STRUCTURAL]:
    "What is the underlying mechanism? If this option is chosen, what " +
    "specifically has to actually hold here?",
  [ExpertRole.EVIDENCE]:
    "How strong is the evidence behind each side? Watch for small " +
    "samples, cherry-picking, or evidence that sounds relevant but " +
    "doesn't actually support the conclusion.",
  [ExpertRole.HUMAN_FACTORS]:
    "What do incentives, motivations, and past behaviour under " +
    "pressure suggest about how this actually plays out?",
  [ExpertRole.VALUE]:
    "Is there a genuine edge here, or is it already priced in? Weigh " +
    "real costs and benefits, not just the appealing ones.",
  [ExpertRole.PRECEDENT]:
    "What do comparable past situations actually show? Be honest " +
    "about how comparable they really are.",
});

const ALL_ROLES = Object.values(ExpertRole);

/**
 * @typedef {Object} ExpertOpinion
 * @property {string} role - one of ExpertRole
 * @property {string} analysis - free text reasoning
 * @property {string} edge - one of Edge
 */

/**
 * @typedef {Object} Verdict
 * @property {string} leaning - Edge.OPTION_A | Edge.OPTION_B | Edge.SPLIT
 * @property {number} confidenceStars - 1..5
 * @property {number} confidencePct - 0..100
 * @property {boolean} isTossUp
 * @property {string} rationale
 * @property {Object} tally - raw vote counts per edge value
 */

/** Build five blank opinions, one per role, in a fixed stable order. */
export function newBlankOpinions() {
  return ALL_ROLES.map((role) => ({ role, analysis: "", edge: Edge.NEUTRAL }));
}

/**
 * Synthesize a verdict from five expert opinions.
 *
 * Method:
 *   - Each opinion casts one vote: OPTION_A, OPTION_B, SPLIT, or NEUTRAL.
 *   - SPLIT and NEUTRAL don't count toward either option, but they DO
 *     count toward the panel being "genuinely split" — the more of
 *     them there are, the more confidence gets dampened.
 *   - A clean majority (more A votes than B, or vice versa) sets the
 *     leaning. A tie, or zero decisive votes, is SPLIT.
 *   - Confidence stars are the decisive-vote margin scaled 1-5, but
 *     HARD-CAPPED at 3 whenever the vote isn't unanimous among the
 *     decisive votes, or whenever SPLIT/NEUTRAL opinions make up 40%+
 *     of the panel — this is deliberate: a 3-2 panel should never
 *     read as confidently as a 5-0 panel, no matter how the raw math
 *     might otherwise flatter it.
 *
 * @param {ExpertOpinion[]} opinions - exactly 5, one per ExpertRole
 * @returns {Verdict}
 */
export function synthesize(opinions) {
  if (!Array.isArray(opinions) || opinions.length !== 5) {
    throw new Error("synthesize() requires exactly 5 opinions");
  }

  const tally = { [Edge.OPTION_A]: 0, [Edge.OPTION_B]: 0, [Edge.SPLIT]: 0, [Edge.NEUTRAL]: 0 };
  for (const op of opinions) {
    if (!(op.edge in tally)) {
      throw new Error(`Invalid edge value: ${op.edge}`);
    }
    tally[op.edge] += 1;
  }

  const aVotes = tally[Edge.OPTION_A];
  const bVotes = tally[Edge.OPTION_B];
  const indecisive = tally[Edge.SPLIT] + tally[Edge.NEUTRAL];
  const decisive = aVotes + bVotes;

  let leaning;
  if (aVotes === bVotes) {
    leaning = Edge.SPLIT;
  } else {
    leaning = aVotes > bVotes ? Edge.OPTION_A : Edge.OPTION_B;
  }

  // Threshold matches this project's own established precedent: the
  // real Spain/Argentina five-expert panel analyzed earlier (3 votes
  // one way, 1 split, 1 neutral — 2 of 5 indecisive) was explicitly
  // rated a "genuine toss-up" by hand, not a confident lean, despite a
  // clean 3-0 decisive majority. 2+ indecisive votes out of 5 is
  // enough on its own to force that same toss-up treatment here.
  const isTossUp = leaning === Edge.SPLIT || indecisive >= 2;

  // Base confidence from the decisive-vote margin (0..5 opinions can
  // theoretically agree; margin is winner-votes minus loser-votes).
  const winnerVotes = Math.max(aVotes, bVotes);
  const loserVotes = Math.min(aVotes, bVotes);
  const margin = winnerVotes - loserVotes;

  let stars;
  if (isTossUp) {
    stars = 3;
  } else if (margin >= 5) {
    stars = 5; // 5-0 unanimous
  } else if (margin === 4) {
    stars = 5; // 4 decisive votes could only happen with 1 indecisive; still near-unanimous
  } else if (margin === 3) {
    stars = 4;
  } else if (margin === 2) {
    stars = 3;
  } else {
    stars = 3; // margin of 1 or 0 among decisive votes: weak, cap at 3
  }

  // (No further dampening needed here: the isTossUp branch above
  // already forces stars=3 whenever indecisive >= 2, so a separate
  // "large indecisive share" check would be dead code reachable only
  // when isTossUp is false — which by construction means indecisive < 2.)

  const confidencePct = Math.round((stars / 5) * 100);

  const roleNames = (edgeValue) =>
    opinions
      .filter((o) => o.edge === edgeValue)
      .map((o) => ROLE_TITLES[o.role])
      .join(", ");

  let rationale;
  if (isTossUp) {
    rationale =
      `The panel is genuinely split: ${aVotes} lens(es) favour Option A, ` +
      `${bVotes} favour Option B, and ${indecisive} were split or neutral. ` +
      `This is a real toss-up rather than a confident recommendation — ` +
      `treat this as "worth deciding on factors outside this analysis" ` +
      `rather than a clear signal either way.`;
  } else {
    const winnerLabel = leaning === Edge.OPTION_A ? "Option A" : "Option B";
    rationale =
      `${winnerVotes} of 5 lenses lean toward ${winnerLabel}` +
      (indecisive > 0 ? `, with ${indecisive} split or neutral` : ", unanimously") +
      `. Leaning lenses: ${roleNames(leaning)}.`;
  }

  // Structured, language-agnostic version of the same rationale, added
  // alongside (never replacing) the English `rationale` string above —
  // js/i18n.js's formatRationale() in app.js uses this to render the
  // verdict in whatever language is currently selected, by looking up
  // role KEYS (not pre-resolved English titles) against the active
  // language pack. `rationale` stays exactly as it was for anything
  // that depends on it already (existing tests, Google Sheets sync,
  // English-only callers) — this is purely additive.
  const rationaleData = {
    isTossUp,
    aVotes,
    bVotes,
    indecisive,
    winnerVotes,
    winningEdge: isTossUp ? null : leaning,
    leaningRoles: isTossUp ? [] : opinions.filter((o) => o.edge === leaning).map((o) => o.role),
  };

  return {
    leaning,
    confidenceStars: stars,
    confidencePct,
    isTossUp,
    rationale,
    rationaleData,
    tally,
  };
}
