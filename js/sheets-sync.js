/**
 * sheets-sync.js — optional sync of saved decisions to a Google Sheet.
 *
 * HOW THIS WORKS (and why it's the right fit for a static PWA):
 * A static site on GitHub Pages has no server, so it cannot hold a
 * Google API secret safely — anything in the page's JS is visible to
 * anyone who opens devtools. Google Apps Script solves this cleanly:
 * you deploy a small script AS a "Web App" bound to your own Google
 * Sheet, Google hosts it for you for free, and it gives you a public
 * URL that accepts POST requests and writes rows into your Sheet. The
 * Sheet itself stays private — the Web App URL only exposes exactly
 * the one `doPost` action the script defines (see apps-script/Code.gs),
 * nothing else about your Google account or Drive is reachable through
 * it.
 *
 * This is entirely OPTIONAL. The app is fully useful with zero setup
 * (everything saves to the browser's own localStorage via storage.js).
 * Sheets sync only activates once the user pastes their own deployed
 * Web App URL into Settings — see docs/DEPLOY.md for the 2-minute
 * one-time setup.
 *
 * A REAL, DOCUMENTED GOTCHA: Apps Script Web Apps respond fine to a
 * plain POST, but a JSON `Content-Type` header triggers a CORS
 * preflight (an OPTIONS request) that Apps Script does not handle,
 * which silently breaks the request in every browser. The fix used
 * here — sending `Content-Type: text/plain` and parsing the JSON
 * server-side from `e.postData.contents` — is the standard, widely
 * documented workaround and is exactly what apps-script/Code.gs
 * expects on the other end.
 */

/**
 * @param {string} webAppUrl - the user's own deployed Apps Script URL
 * @param {object} analysis - a full analysis record (question, options,
 *   opinions, verdict, createdAt)
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function pushToSheet(webAppUrl, analysis) {
  const url = (webAppUrl || "").trim();
  if (!url) {
    return { ok: false, error: "No Google Sheet is connected yet (Settings → Google Sheets sync)." };
  }
  if (!isLikelyValidWebAppUrl(url)) {
    return {
      ok: false,
      error:
        "That doesn't look like a Google Apps Script Web App URL. It should start with " +
        "https://script.google.com/macros/s/ and end with /exec — see docs/DEPLOY.md.",
    };
  }

  const payload = {
    id: analysis.id,
    createdAt: analysis.createdAt,
    category: analysis.category,
    question: analysis.question,
    optionA: analysis.optionA?.label || "",
    optionB: analysis.optionB?.label || "",
    verdictLeaning: analysis.verdict?.leaning || "",
    confidenceStars: analysis.verdict?.confidenceStars ?? "",
    isTossUp: analysis.verdict?.isTossUp ?? "",
    rationale: analysis.verdict?.rationale || "",
  };

  try {
    const resp = await fetch(url, {
      method: "POST",
      // text/plain deliberately avoids a CORS preflight — see module
      // docstring. The Apps Script side parses this as JSON manually.
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      return { ok: false, error: `Google responded with HTTP ${resp.status}. Check the Web App is still deployed with "Anyone" access.` };
    }
    const data = await resp.json().catch(() => null);
    if (data && data.status === "error") {
      return { ok: false, error: data.message || "The Apps Script reported an error." };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        `Could not reach the Google Sheet (${err.message}). This can happen if the Web App ` +
        `was deployed with "Only myself" access instead of "Anyone" — see docs/DEPLOY.md.`,
    };
  }
}

/**
 * Send a harmless test row so the user can confirm their setup works
 * from the Settings screen before relying on it.
 */
export async function testConnection(webAppUrl) {
  return pushToSheet(webAppUrl, {
    id: "test-" + Date.now(),
    createdAt: new Date().toISOString(),
    category: "custom",
    question: "(Connection test from Decision Compass — safe to delete this row)",
    optionA: { label: "Test A" },
    optionB: { label: "Test B" },
    verdict: { leaning: "option_a", confidenceStars: 5, isTossUp: false, rationale: "Test row." },
  });
}

export function isLikelyValidWebAppUrl(url) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec\/?$/.test(url.trim());
}
