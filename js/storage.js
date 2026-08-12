/**
 * storage.js — local persistence via localStorage, since a static PWA
 * has no server-side database of its own. Optionally, entries can ALSO
 * be pushed to a Google Sheet via sheetsSync.js (entirely separate and
 * optional — the app works fully offline with zero setup either way;
 * Sheets sync is an opt-in extra for anyone who wants a durable, easy
 * to browse/export copy of their decision history outside the device).
 *
 * REAL LIMIT, MEASURED (not guessed) — corrected after this module's
 * own docstring was found to contain an unverified number during a
 * later stress-testing pass (see docs/STRESS_TEST_REPORT.md for the
 * full story): stress-tested against a genuinely quota-enforcing
 * localStorage stub (throws a real QuotaExceededError once total
 * bytes would exceed the quota, exactly like a real browser) using
 * realistic full-length saved analyses (five expert opinions with
 * genuine multi-sentence reasoning each, ~4.4 KB per analysis
 * measured, not estimated). Result: **1,189 saved analyses** before
 * hitting the conservative 5 MB per-origin quota most browsers
 * enforce (some allow up to 10 MB, which would roughly double this).
 * This number is reproducible by anyone — run `node tests/stress.test.js`
 * and read the "typical-sized analyses fit before hitting 5MB" line;
 * it is not a one-off measurement quietly copied into a comment.
 * At realistic personal-use volumes (a handful of decisions a week)
 * that's still years of history — but it is a real, hard ceiling, not
 * an unlimited one, so this module:
 *   (a) catches the browser's QuotaExceededError instead of letting it
 *       throw raw and silently break the Save button (see
 *       docs/QA_REPORT.md for the exact failure mode this replaces),
 *   (b) exposes getUsageEstimate() so the UI can warn the user well
 *       before they actually hit the wall — see the "Guidance" section
 *       of the Settings tab, which surfaces this live.
 *
 * A SEPARATE, HONEST PERFORMANCE NOTE (also found during that same
 * stress-testing pass): save() reads, JSON-parses, modifies, and
 * re-serializes the ENTIRE stored array on every single call — the
 * simplest correct implementation, but its cost is O(n) per save and
 * therefore O(n²) total across n sequential saves. Measured concretely
 * (checkpoints from the actual quota-enforced test run, not
 * extrapolated): ~0.7 ms/save at 100 stored analyses, growing to
 * ~7.3 ms/save near the practical ~1,189-analysis ceiling documented
 * above — note that under a real 5 MB quota, save() literally cannot
 * be measured beyond that point, since the quota wall is hit first;
 * an earlier draft of this note cited "~20 ms at ~1,700 analyses,"
 * which described a stored-count that a real quota-enforcing browser
 * can never actually reach with typical-sized analyses, and was not
 * backed by any test — corrected here to only state numbers that
 * `node tests/stress.test.js` actually reproduces. For how the app is
 * really used — one human occasionally clicking "Save" — even the
 * slowest measured case is completely imperceptible. This would only
 * become a real, user-visible problem for a bulk-import/restore-many-
 * at-once feature, which does not currently exist. Documented honestly
 * rather than "fixed" with added complexity (e.g. IndexedDB) that the
 * measured real-world impact doesn't currently justify — if a
 * bulk-import feature is ever added, revisit this.
 */

const STORAGE_KEY = "decisionCompass.analyses.v1";
const SETTINGS_KEY = "decisionCompass.settings.v1";

// Conservative, real-world-common per-origin localStorage quota, used
// only for the proactive usage-percentage ESTIMATE shown in Settings —
// the actual hard limit is whatever the user's specific browser
// enforces (5-10 MB is typical across current major browsers as of
// this writing); save() itself never assumes this number, it always
// reacts to the real QuotaExceededError the browser actually throws.
const ESTIMATED_QUOTA_BYTES = 5 * 1024 * 1024;

function safeParse(json, fallback) {
  try {
    const val = JSON.parse(json);
    return val ?? fallback;
  } catch {
    return fallback;
  }
}

function byteSize(str) {
  return new Blob([str]).size;
}

/**
 * Wraps a localStorage.setItem() call, translating the browser's raw
 * QuotaExceededError (or Safari private-mode's SecurityError, which
 * behaves similarly) into the same {ok, error} shape used throughout
 * this app (see sheets-sync.js's pushToSheet for the same pattern),
 * so callers never have to deal with a raw thrown exception.
 */
function trySetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch (err) {
    const isQuotaError =
      err.name === "QuotaExceededError" ||
      err.name === "NS_ERROR_DOM_QUOTA_REACHED" || // older Firefox
      err.code === 22 ||
      err.code === 1014;
    if (isQuotaError) {
      return {
        ok: false,
        error:
          "Your browser's local storage is full. Export your history " +
          "(Settings → Export all data) and then delete some older " +
          "entries to free up space — see Settings → Guidance for details.",
      };
    }
    // Safari private browsing (and some locked-down environments)
    // disable localStorage entirely and throw a SecurityError on any
    // access, not just when full — different cause, same user-facing
    // advice (nothing can be saved persistently right now).
    return {
      ok: false,
      error:
        `Could not save to this browser's local storage (${err.name || "unknown error"}). ` +
        "This can happen in private/incognito browsing mode. Your analysis " +
        "is still visible on screen — copy anything important before navigating away.",
    };
  }
}

export const Storage = {
  listAll({ search = "", category = null } = {}) {
    const all = safeParse(localStorage.getItem(STORAGE_KEY), []);
    return all.filter((a) => {
      if (category && a.category !== category) return false;
      if (search && !a.question.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  get(id) {
    const all = safeParse(localStorage.getItem(STORAGE_KEY), []);
    return all.find((a) => a.id === id) || null;
  },

  /**
   * @returns {{ok: true, analysis: object} | {ok: false, error: string}}
   * Never throws — see module docstring. Callers should check `.ok`
   * the same way they already do for sheets-sync.js's pushToSheet().
   */
  save(analysis) {
    const all = safeParse(localStorage.getItem(STORAGE_KEY), []);
    const idx = all.findIndex((a) => a.id === analysis.id);
    if (idx >= 0) all[idx] = analysis;
    else all.push(analysis);

    const result = trySetItem(STORAGE_KEY, JSON.stringify(all));
    if (!result.ok) return result;
    return { ok: true, analysis };
  },

  delete(id) {
    const all = safeParse(localStorage.getItem(STORAGE_KEY), []);
    const next = all.filter((a) => a.id !== id);
    const deleted = next.length !== all.length;
    // A delete can only ever shrink the stored payload, so this can't
    // hit the quota wall in practice — but still routed through the
    // same safe wrapper for consistency and defensive correctness.
    trySetItem(STORAGE_KEY, JSON.stringify(next));
    return deleted;
  },

  count() {
    return safeParse(localStorage.getItem(STORAGE_KEY), []).length;
  },

  exportAll() {
    return safeParse(localStorage.getItem(STORAGE_KEY), []);
  },

  wipeAll() {
    localStorage.removeItem(STORAGE_KEY);
  },

  /**
   * Proactive usage estimate for the Settings → Guidance panel, so
   * users see this coming well before they hit a hard wall rather
   * than discovering it only when a save silently fails.
   * @returns {{count: number, bytesUsed: number, estimatedQuotaBytes:
   *   number, percentUsed: number, estimatedRemainingSaves: number}}
   */
  getUsageEstimate() {
    const raw = localStorage.getItem(STORAGE_KEY) || "[]";
    const bytesUsed = byteSize(raw);
    const all = safeParse(raw, []);
    const count = all.length;
    const avgBytesPerAnalysis = count > 0 ? bytesUsed / count : 4500; // fallback: realistic average measured during stress testing
    const percentUsed = Math.min(100, (bytesUsed / ESTIMATED_QUOTA_BYTES) * 100);
    const remainingBytes = Math.max(0, ESTIMATED_QUOTA_BYTES - bytesUsed);
    return {
      count,
      bytesUsed,
      estimatedQuotaBytes: ESTIMATED_QUOTA_BYTES,
      percentUsed,
      estimatedRemainingSaves: Math.floor(remainingBytes / avgBytesPerAnalysis),
    };
  },
};

export const Settings = {
  load() {
    const stored = safeParse(localStorage.getItem(SETTINGS_KEY), {});
    return { ...DEFAULT_SETTINGS, ...stored };
  },

  get(key) {
    return this.load()[key];
  },

  /**
   * @returns {{ok: true} | {ok: false, error: string}} — same
   * never-throws convention as Storage.save(). In practice Settings
   * is tiny (well under 1KB) and essentially never hits quota on its
   * own, but if Storage's analyses key has already consumed nearly
   * the entire per-origin budget, this call shares that same budget
   * and could fail too — handled the same way for genuine robustness
   * rather than assuming it can never happen.
   */
  set(key, value) {
    const current = this.load();
    current[key] = value;
    return trySetItem(SETTINGS_KEY, JSON.stringify(current));
  },

  reset() {
    localStorage.removeItem(SETTINGS_KEY);
  },
};

const DEFAULT_SETTINGS = Object.freeze({
  theme: "system",
  showCoachTips: true,
  aiModelTier: "balanced", // "small" | "balanced"
  sheetsWebAppUrl: "",     // set by the user in Settings, see docs/DEPLOY.md
  language: "en",
  fontScale: 1.0,
});
