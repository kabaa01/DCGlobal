/**
 * apps-script/Code.gs
 * =====================================================================
 * PASTE THIS ENTIRE FILE into Google Apps Script (Extensions > Apps
 * Script from inside your Google Sheet). Full step-by-step setup
 * instructions are in docs/DEPLOY.md — this file only contains the
 * code and inline comments.
 * =====================================================================
 *
 * What this does: exposes a Web App URL that Decision Compass's
 * sheets-sync.js can POST to. Each call appends one row to a sheet
 * named "Decisions" in THIS spreadsheet (created automatically on
 * first call if it doesn't exist yet).
 *
 * Your data stays entirely in YOUR Google account. This script runs
 * under Google's free Apps Script quota (Google's current free tier is
 * generous — tens of thousands of calls per day — see
 * https://developers.google.com/apps-script/guides/services/quotas
 * for current limits, since Google's exact numbers can change). Nobody
 * (including Anthropic/Claude) can see this data; it never leaves
 * Google's infrastructure and your own browser.
 */

const SHEET_NAME = "Decisions";
const HEADER_ROW = [
  "Timestamp (server)",
  "Created At (client)",
  "Category",
  "Question",
  "Option A",
  "Option B",
  "Verdict",
  "Confidence (stars)",
  "Toss-up?",
  "Rationale",
  "Analysis ID",
];

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonError("No data received in the request body.");
    }

    const data = JSON.parse(e.postData.contents);
    if (!data.question) {
      return jsonError("Missing required field: question.");
    }

    const sheet = getOrCreateSheet_();
    sheet.appendRow([
      new Date(),
      data.createdAt || "",
      data.category || "",
      data.question || "",
      data.optionA || "",
      data.optionB || "",
      formatVerdict_(data.verdictLeaning, data.optionA, data.optionB),
      data.confidenceStars ?? "",
      data.isTossUp === true ? "Yes" : data.isTossUp === false ? "No" : "",
      data.rationale || "",
      data.id || "",
    ]);

    return ContentService
      .createTextOutput(JSON.stringify({ status: "success" }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return jsonError("Server error: " + err.message);
  }
}

/** Lets you open the Web App URL directly in a browser to sanity-check
 *  it's deployed and reachable (it will just say the app is running,
 *  since GET isn't used for actual syncing — POST is). */
function doGet(e) {
  return ContentService
    .createTextOutput(JSON.stringify({
      status: "ok",
      message: "Decision Compass sync endpoint is running. POST requests only.",
    }))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(HEADER_ROW);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADER_ROW.length).setFontWeight("bold");
  }
  return sheet;
}

function formatVerdict_(leaning, optionALabel, optionBLabel) {
  if (leaning === "option_a") return optionALabel || "Option A";
  if (leaning === "option_b") return optionBLabel || "Option B";
  if (leaning === "split") return "Split / toss-up";
  return "No clear signal";
}

function jsonError(message) {
  return ContentService
    .createTextOutput(JSON.stringify({ status: "error", message: message }))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Run this once manually from the Apps Script editor (select
 * `setupTest` in the function dropdown, click Run) if you want to
 * confirm the sheet-creation logic works before deploying — it's
 * optional, doPost() creates the sheet automatically on first real use.
 */
function setupTest() {
  const sheet = getOrCreateSheet_();
  Logger.log("Sheet ready: " + sheet.getName() + " with " + sheet.getLastRow() + " row(s).");
}
