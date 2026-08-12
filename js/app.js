/**
 * app.js — orchestration layer wiring engine.js / coach.js / chat.js /
 * storage.js / sheets-sync.js into the actual page. Vanilla JS, ES
 * modules, zero build step — this file is served exactly as written,
 * directly from GitHub Pages, no bundler required.
 *
 * Structure: a small hand-rolled view router (five tabs, one active
 * <main> render at a time) plus one render*() function per tab. This
 * mirrors the same 3-step wizard + coach + settings architecture as
 * the companion desktop app earlier in this project, adapted to the
 * DOM instead of Tkinter.
 */

import { synthesize, newBlankOpinions, ExpertRole, ROLE_TITLES, ROLE_PROMPTS, Edge } from "./engine.js";
import {
  coachQuestion, coachOptionLabel, coachOptionArgument, coachExpertOpinion,
  suggestCategory, assessReadiness, ROLE_GUIDED_QUESTIONS, EXAMPLE_TEMPLATES, getExample,
} from "./coach.js";
import { Category, CATEGORY_LABELS, newOption, validateStep1, newAnalysisDraft } from "./models.js";
import { Storage, Settings } from "./storage.js";
import { pushToSheet, testConnection, isLikelyValidWebAppUrl } from "./sheets-sync.js";
import * as Chat from "./chat.js";
import { initI18n, t, setLanguage, getLanguage, LANGUAGES, isRTL } from "./i18n.js";

// ---------------------------------------------------------------------
// Global state
// ---------------------------------------------------------------------
const state = {
  tab: "new",
  wizardStep: 1,
  draft: null,
  chatHistory: [],
  chatBusy: false,
};

const main = document.getElementById("main-content");
const toastEl = document.getElementById("toast");

// ---------------------------------------------------------------------
// Small DOM helpers
// ---------------------------------------------------------------------
function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined) continue;
    el.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return el;
}

function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

let toastTimer = null;
export function showToast(msg, ms = 3000) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), ms);
}

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s ?? "";
  return d.innerHTML;
}

function starString(n, max = 5) {
  return "★".repeat(n) + "☆".repeat(max - n);
}

function applyTheme() {
  const theme = Settings.get("theme");
  const resolved =
    theme === "system"
      ? (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      : theme;
  document.documentElement.setAttribute("data-theme", resolved === "light" ? "" : resolved);
  document.documentElement.style.setProperty("--font-scale", Settings.get("fontScale"));
}

// ---------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------
export const TABS = ["new", "history", "chat", "settings", "about"];

// FOUND DURING THE DCGlobal / global-scalability pass: the persistent
// tab bar (the one piece of UI visible on literally every screen) was
// declared as static text directly in index.html and never touched by
// the i18n system at all — despite fully correct, already-translated
// nav_new / nav_history / nav_chat / nav_settings / nav_about keys
// existing in all four language packs the whole time. Same root cause
// as the earlier "feature built and tested but never wired to
// anything" bugs documented at the bottom of this file (theme,
// initI18n itself) — this is that same category, in the one place
// that hadn't been checked yet. Fixed by applying these labels
// explicitly, called once at bootstrap and again on every language
// switch, exactly mirroring how render() is already re-invoked in
// both of those places.
export function applyNavLabels() {
  const navEl = document.querySelector(".tab-bar");
  if (navEl) navEl.setAttribute("aria-label", t("nav_aria_label"));
  for (const tab of TABS) {
    const btn = document.getElementById(`tab-${tab}`);
    const label = btn?.querySelector(".tab-label");
    if (label) label.textContent = t(`nav_${tab}`);
  }
}

function switchTab(tab) {
  state.tab = tab;
  for (const t of TABS) {
    const btn = document.getElementById(`tab-${t}`);
    btn.setAttribute("aria-selected", String(t === tab));
  }
  render();
  main.focus();
}

for (const t of TABS) {
  document.getElementById(`tab-${t}`).addEventListener("click", () => switchTab(t));
}

function render() {
  clear(main);
  if (state.tab === "new") renderNewAnalysis();
  else if (state.tab === "history") renderHistory();
  else if (state.tab === "chat") renderChat();
  else if (state.tab === "settings") renderSettings();
  else if (state.tab === "about") renderAbout();
}

// ---------------------------------------------------------------------
// Tab: New Analysis (3-step wizard)
// ---------------------------------------------------------------------
function startNewDraft() {
  state.draft = newAnalysisDraft(newBlankOpinions);
  state.wizardStep = 1;
}

function renderNewAnalysis() {
  if (!state.draft) startNewDraft();
  if (state.wizardStep === 1) renderWizardStep1();
  else if (state.wizardStep === 2) renderWizardStep2();
  else renderWizardStep3();
}

function coachTipEl(tipObj) {
  if (!Settings.get("showCoachTips") || !tipObj) return h("div", { class: "coach-tip", hidden: true });
  const icon = tipObj.level === "ok" ? "✅" : tipObj.level === "warning" ? "⚠️" : "🤖";
  const text = t(tipObj.messageKey);
  return h("div", { class: `coach-tip ${tipObj.level}` }, [
    h("span", { class: "icon", "aria-hidden": "true" }, icon),
    h("span", {}, text),
  ]);
}

function renderWizardStep1() {
  const d = state.draft;
  const card = h("div", { class: "card" });

  card.appendChild(h("h2", {}, "Step 1 of 3 — Frame your decision"));

  // Category auto-suggest banner (shown once a suggestion exists)
  const suggestBanner = h("div", { class: "readiness-banner ready", hidden: true });
  card.appendChild(suggestBanner);

  const qField = h("div", { class: "field" });
  const qLabel = h("label", { for: "f-question" }, "Your decision, as a question");
  const qInput = h("input", { type: "text", id: "f-question", value: d.question, placeholder: 'e.g. "Should I buy a new car outright, or lease one instead?"' });
  const qTip = h("div", {});
  qField.append(qLabel, qInput, qTip);
  card.appendChild(qField);

  const optWrap = h("div", { style: "display:flex; gap:12px; flex-wrap:wrap;" });

  function optionBlock(letter, opt, idOverride) {
    const wrap = h("div", { class: "field", style: "flex:1; min-width:220px;" });
    wrap.append(
      h("label", { for: `f-opt${letter}-label` }, `Option ${letter} — short name`),
      h("input", { type: "text", id: `f-opt${letter}-label`, value: opt.label, placeholder: letter === "A" ? "e.g. Buy outright" : "e.g. Lease" }),
      h("div", { id: `f-opt${letter}-label-tip` }),
      h("label", { for: `f-opt${letter}-arg`, style: "margin-top:10px;" }, `Option ${letter} — the case for it`),
      h("textarea", { id: `f-opt${letter}-arg`, placeholder: "What's the actual argument for this option?" }, opt.argument),
      h("div", { id: `f-opt${letter}-arg-tip` })
    );
    return wrap;
  }
  const blockA = optionBlock("A", d.optionA);
  const blockB = optionBlock("B", d.optionB);
  optWrap.append(blockA, blockB);
  card.appendChild(optWrap);

  // "Try an example" — category picker + insert button
  const exampleRow = h("div", { class: "field" });
  const exampleSelect = h("select", { id: "f-example-cat" }, [
    h("option", { value: "" }, "Try an example…"),
    ...Object.values(Category)
      .filter((c) => c !== Category.CUSTOM)
      .map((c) => h("option", { value: c }, CATEGORY_LABELS[c])),
  ]);
  exampleSelect.addEventListener("change", () => {
    const cat = exampleSelect.value;
    if (!cat) return;
    const ex = getExample(cat);
    if (!ex) return;
    d.question = ex.question;
    d.category = ex.category;
    d.optionA = { ...ex.optionA };
    d.optionB = { ...ex.optionB };
    renderWizardStep1();
  });
  exampleRow.append(h("label", { for: "f-example-cat" }, "🤖 Stuck? Insert a worked example"), exampleSelect);
  card.appendChild(exampleRow);

  function refreshTips() {
    const qVal = qInput.value;
    const aVal = blockA.querySelector(`#f-optA-label`).value;
    const bVal = blockB.querySelector(`#f-optB-label`).value;
    const aArg = blockA.querySelector(`#f-optA-arg`).value;
    const bArg = blockB.querySelector(`#f-optB-arg`).value;

    clear(qTip);
    qTip.appendChild(coachTipEl(coachQuestion(qVal)));

    const aLabelTip = card.querySelector("#f-optA-label-tip");
    clear(aLabelTip);
    aLabelTip.appendChild(coachTipEl(coachOptionLabel(aVal)));
    const bLabelTip = card.querySelector("#f-optB-label-tip");
    clear(bLabelTip);
    bLabelTip.appendChild(coachTipEl(coachOptionLabel(bVal)));

    const aArgTip = card.querySelector("#f-optA-arg-tip");
    clear(aArgTip);
    aArgTip.appendChild(coachTipEl(coachOptionArgument(aArg)));
    const bArgTip = card.querySelector("#f-optB-arg-tip");
    clear(bArgTip);
    bArgTip.appendChild(coachTipEl(coachOptionArgument(bArg)));

    const suggested = suggestCategory(qVal, aVal, bVal);
    if (suggested && suggested !== d.category) {
      clear(suggestBanner);
      suggestBanner.hidden = false;
      suggestBanner.appendChild(document.createTextNode(`🤖 This looks like a ${CATEGORY_LABELS[suggested]} decision. `));
      const applyBtn = h("button", { class: "btn", type: "button", style: "margin-left:8px; padding:4px 10px; font-size:0.78rem;" }, "Use this category");
      applyBtn.addEventListener("click", () => { d.category = suggested; suggestBanner.hidden = true; });
      suggestBanner.appendChild(applyBtn);
    } else {
      suggestBanner.hidden = true;
    }
  }

  for (const el of [qInput, blockA.querySelector("#f-optA-label"), blockB.querySelector("#f-optB-label"),
                     blockA.querySelector("#f-optA-arg"), blockB.querySelector("#f-optB-arg")]) {
    el.addEventListener("input", refreshTips);
  }
  refreshTips();

  const navRow = h("div", { class: "btn-row btn-row-end" });
  const nextBtn = h("button", { class: "btn btn-primary", type: "button" }, "Next →");
  nextBtn.addEventListener("click", () => {
    d.question = qInput.value.trim();
    d.optionA = newOption(blockA.querySelector("#f-optA-label").value.trim(), blockA.querySelector("#f-optA-arg").value.trim());
    d.optionB = newOption(blockB.querySelector("#f-optB-label").value.trim(), blockB.querySelector("#f-optB-arg").value.trim());
    const errors = validateStep1(d.question, d.optionA, d.optionB);
    if (errors.length) {
      showToast(errorMessage(errors[0]));
      return;
    }
    state.wizardStep = 2;
    render();
  });
  navRow.appendChild(nextBtn);
  card.appendChild(navRow);

  main.appendChild(card);
}

function errorMessage(key) {
  const m = {
    error_question_required: "Please enter your decision question.",
    error_option_a_required: "Please name Option A.",
    error_option_b_required: "Please name Option B.",
    error_options_identical: "Options A and B need different names.",
  };
  return m[key] || "Please check the form and try again.";
}

function renderWizardStep2() {
  const d = state.draft;
  const card = h("div", { class: "card" });
  card.appendChild(h("h2", {}, "Step 2 of 3 — Five expert lenses"));
  card.appendChild(h("p", { class: "field-hint" }, `"${d.question}"`));

  const readinessBanner = h("div", { class: "readiness-banner" });
  card.appendChild(readinessBanner);

  const lensInputs = {}; // role -> { textarea, edgeRadios }

  for (const role of Object.values(ExpertRole)) {
    const op = d.opinions.find((o) => o.role === role);
    const lensCard = h("div", { class: "card lens-card" });
    lensCard.appendChild(h("h3", {}, ROLE_TITLES[role]));
    lensCard.appendChild(h("p", { class: "lens-prompt" }, ROLE_PROMPTS[role]));

    if (Settings.get("showCoachTips")) {
      const details = h("details", { class: "lens-guided-qs" });
      details.appendChild(h("summary", {}, "🤖 Think about…"));
      const ul = h("ul");
      for (const qKey of ROLE_GUIDED_QUESTIONS[role]) {
        ul.appendChild(h("li", {}, GUIDED_Q_TEXT[qKey] || qKey));
      }
      details.appendChild(ul);
      lensCard.appendChild(details);
    }

    const textarea = h("textarea", { id: `lens-${role}`, "aria-label": `Reasoning for ${ROLE_TITLES[role]}` }, op.analysis);
    lensCard.appendChild(textarea);
    const tipHolder = h("div", {});
    lensCard.appendChild(tipHolder);

    const edgeGroup = h("div", { class: "edge-group", role: "radiogroup", "aria-label": `${ROLE_TITLES[role]} leans toward` });
    const edgeChoices = [
      [Edge.OPTION_A, d.optionA.label || "Option A"],
      [Edge.OPTION_B, d.optionB.label || "Option B"],
      [Edge.SPLIT, "Cuts both ways"],
      [Edge.NEUTRAL, "No signal"],
    ];
    const radios = [];
    for (const [val, label] of edgeChoices) {
      const id = `edge-${role}-${val}`;
      const radio = h("input", { type: "radio", id, name: `edge-${role}`, value: val, checked: op.edge === val });
      radios.push(radio);
      edgeGroup.append(radio, h("label", { for: id }, label));
    }
    lensCard.appendChild(edgeGroup);

    function refreshLensTip() {
      clear(tipHolder);
      tipHolder.appendChild(coachTipEl(coachExpertOpinion(role, textarea.value)));
      refreshReadiness();
    }
    textarea.addEventListener("input", refreshLensTip);
    lensInputs[role] = { textarea, radios };

    card.appendChild(lensCard);
  }

  function refreshReadiness() {
    // Sync current DOM values into the draft before assessing, so
    // readiness reflects what's actually typed right now.
    for (const role of Object.values(ExpertRole)) {
      const op = d.opinions.find((o) => o.role === role);
      op.analysis = lensInputs[role].textarea.value;
    }
    const report = assessReadiness(d);
    clear(readinessBanner);
    if (!Settings.get("showCoachTips")) { readinessBanner.hidden = true; return; }
    readinessBanner.hidden = false;
    if (report.ready) {
      readinessBanner.className = "readiness-banner ready";
      readinessBanner.appendChild(document.createTextNode("✅ All five lenses have solid detail. Ready to run the analysis."));
    } else {
      readinessBanner.className = "readiness-banner not-ready";
      const names = report.thinOpinions.map((r) => ROLE_TITLES[r]).join(", ");
      readinessBanner.appendChild(document.createTextNode(
        `🤖 ${report.thinOpinions.length} of ${report.totalOpinions} lens(es) could use more detail: ${names}`
      ));
    }
  }
  refreshReadiness();

  const navRow = h("div", { class: "btn-row" });
  const backBtn = h("button", { class: "btn", type: "button" }, "← Back");
  backBtn.addEventListener("click", () => { state.wizardStep = 1; render(); });
  const runBtn = h("button", { class: "btn btn-primary", type: "button" }, "Run Panel Analysis");
  runBtn.addEventListener("click", () => {
    for (const role of Object.values(ExpertRole)) {
      const op = d.opinions.find((o) => o.role === role);
      op.analysis = lensInputs[role].textarea.value.trim();
      const checked = lensInputs[role].radios.find((r) => r.checked);
      op.edge = checked ? checked.value : Edge.NEUTRAL;
    }
    d.verdict = synthesize(d.opinions);
    state.wizardStep = 3;
    render();
  });
  navRow.append(backBtn, runBtn);
  card.appendChild(navRow);

  main.appendChild(card);
}

const GUIDED_Q_TEXT = {
  coach_structural_q1: "If this option is chosen, what specifically has to go right for it to actually work?",
  coach_structural_q2: "Is there a single point of failure — one thing that, if it breaks, sinks the whole plan?",
  coach_structural_q3: "Does the mechanism you're relying on actually apply here, or are you assuming it does?",
  coach_evidence_q1: "Is the evidence behind this a broad pattern, or one anecdote doing a lot of work?",
  coach_evidence_q2: "What's the base rate — how often does something like this actually turn out well?",
  coach_evidence_q3: "What specific piece of evidence would change your mind here?",
  coach_human_q1: "What do the people involved actually do under pressure, not what they say they'd do?",
  coach_human_q2: "Whose incentives point which way here, and are they aligned with the stated goal?",
  coach_human_q3: "Has anyone involved shown this exact pattern of behaviour before?",
  coach_value_q1: "What's the real cost here, including time and opportunity cost — not just money?",
  coach_value_q2: "Is any advantage here already priced in, or genuinely an edge?",
  coach_value_q3: "What would have to be true for the cost/benefit balance to flip?",
  coach_precedent_q1: "What happened the last time you or someone comparable faced this?",
  coach_precedent_q2: "How comparable is that precedent, honestly — same stakes, same constraints?",
  coach_precedent_q3: "Is there a track record here, or is this genuinely novel territory?",
};

function renderWizardStep3() {
  const d = state.draft;
  const v = d.verdict;
  const card = h("div", { class: "card verdict-card" });
  card.appendChild(h("h2", {}, "Step 3 of 3 — Verdict"));

  const leaningLabel =
    v.leaning === Edge.OPTION_A ? d.optionA.label :
    v.leaning === Edge.OPTION_B ? d.optionB.label : "Genuine toss-up";

  card.appendChild(h("div", { class: "verdict-leaning" }, leaningLabel));
  card.appendChild(h("div", { class: "verdict-stars", "aria-hidden": "true" }, [
    document.createTextNode(starString(v.confidenceStars)),
    h("span", { class: "star-label" }, `${v.confidenceStars} of 5 — ${v.confidencePct}% agreement`),
  ]));
  card.appendChild(h("p", { class: "sr-only" }, `Confidence: ${v.confidenceStars} out of 5 stars, ${v.confidencePct} percent agreement.`));

  if (v.isTossUp) {
    card.appendChild(h("div", { class: "verdict-tossup-flag" }, "⚖️ Genuine toss-up — not a confident lean"));
  }

  card.appendChild(h("p", { class: "verdict-rationale" }, v.rationale));

  const navRow = h("div", { class: "btn-row" });
  const backBtn = h("button", { class: "btn", type: "button" }, "← Back to panel");
  backBtn.addEventListener("click", () => { state.wizardStep = 2; render(); });

  const saveBtn = h("button", { class: "btn btn-primary", type: "button" }, "💾 Save");
  saveBtn.addEventListener("click", async () => {
    const saveResult = Storage.save(d);
    if (!saveResult.ok) {
      showToast(saveResult.error, 6000);
      return;
    }
    showToast("Saved to your device.");
    const sheetsUrl = Settings.get("sheetsWebAppUrl");
    if (sheetsUrl) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
      const result = await pushToSheet(sheetsUrl, d);
      saveBtn.disabled = false;
      saveBtn.textContent = "💾 Save";
      showToast(result.ok ? "Also synced to your Google Sheet." : `Saved locally, but Sheets sync failed: ${result.error}`);
    }
    state.draft = null;
    switchTab("history");
  });

  const askAiBtn = h("button", { class: "btn", type: "button" }, "💬 Ask the AI about this");
  askAiBtn.addEventListener("click", () => {
    state.chatHistory.push({
      role: "user",
      content:
        `I'm deciding: "${d.question}"\n\nOption A (${d.optionA.label}): ${d.optionA.argument}\n` +
        `Option B (${d.optionB.label}): ${d.optionB.argument}\n\n` +
        `My five-lens panel leans toward ${leaningLabel} at ${v.confidenceStars}/5 confidence. ` +
        `Can you help me think through whether that seems right, and what I might be missing?`,
    });
    switchTab("chat");
  });

  navRow.append(backBtn, askAiBtn, saveBtn);
  card.appendChild(navRow);
  main.appendChild(card);
}

// ---------------------------------------------------------------------
// Tab: History
// ---------------------------------------------------------------------
function renderHistory() {
  const wrap = h("div", { class: "card" });
  wrap.appendChild(h("h2", {}, "History"));

  const searchInput = h("input", { type: "text", placeholder: "Search your saved decisions…", "aria-label": "Search history" });
  const catSelect = h("select", { "aria-label": "Filter by category" }, [
    h("option", { value: "" }, "All categories"),
    ...Object.values(Category).map((c) => h("option", { value: c }, CATEGORY_LABELS[c])),
  ]);
  const filterRow = h("div", { style: "display:flex; gap:8px; margin-bottom:12px; flex-wrap:wrap;" });
  filterRow.append(h("div", { style: "flex:1; min-width:180px;" }, searchInput), catSelect);
  wrap.appendChild(filterRow);

  const listEl = h("div", {});
  wrap.appendChild(listEl);
  main.appendChild(wrap);

  function refreshList() {
    clear(listEl);
    const items = Storage.listAll({ search: searchInput.value, category: catSelect.value || null });
    if (!items.length) {
      listEl.appendChild(h("div", { class: "empty-state" }, [
        h("p", {}, "No saved decisions yet."),
        h("p", {}, "Start a new analysis and save it here when you're done."),
      ]));
      return;
    }
    for (const a of items) {
      const stars = a.verdict ? starString(a.verdict.confidenceStars) : "";
      const item = h("div", { class: "history-item" });
      const info = h("div", {});
      info.append(
        h("div", { class: "h-question" }, a.question),
        h("div", { class: "h-meta" }, `${CATEGORY_LABELS[a.category] || a.category} · ${stars} · ${new Date(a.createdAt).toLocaleDateString()}`)
      );
      const actions = h("div", { class: "h-actions" });
      const exportBtn = h("button", { class: "btn", type: "button" }, "Export");
      exportBtn.addEventListener("click", () => exportOne(a));
      const delBtn = h("button", { class: "btn btn-danger", type: "button" }, "Delete");
      delBtn.addEventListener("click", () => {
        if (confirm(`Delete "${a.question}"? This can't be undone.`)) {
          Storage.delete(a.id);
          showToast("Deleted.");
          refreshList();
        }
      });
      actions.append(exportBtn, delBtn);
      item.append(info, actions);
      listEl.appendChild(item);
    }
  }
  searchInput.addEventListener("input", refreshList);
  catSelect.addEventListener("change", refreshList);
  refreshList();
}

function exportOne(a) {
  const lines = [
    `# ${a.question}`, "",
    `**Category:** ${CATEGORY_LABELS[a.category] || a.category}`,
    `**Saved:** ${new Date(a.createdAt).toLocaleString()}`, "",
    `## Option A — ${a.optionA.label}`, a.optionA.argument, "",
    `## Option B — ${a.optionB.label}`, a.optionB.argument, "",
    "## Expert Panel", "",
  ];
  for (const op of a.opinions) {
    lines.push(`### ${ROLE_TITLES[op.role]}`, op.analysis || "_(no reasoning recorded)_", `_Leans: ${op.edge}_`, "");
  }
  if (a.verdict) {
    lines.push("## Verdict", `**${starString(a.verdict.confidenceStars)}** (${a.verdict.confidencePct}% agreement)`, a.verdict.rationale);
  }
  downloadFile(`${slugify(a.question)}.md`, lines.join("\n"), "text/markdown");
}

function slugify(s) {
  return (s || "decision").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60) || "decision";
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------
// Tab: AI Chat
// ---------------------------------------------------------------------
function renderChat() {
  const wrap = h("div", { class: "card" });
  wrap.appendChild(h("h2", {}, "AI Chat Guide"));

  const support = Chat.checkWebGPUSupport();
  if (!support.supported) {
    wrap.appendChild(h("div", { class: "coach-tip warning" }, [
      h("span", { class: "icon", "aria-hidden": "true" }, "⚠️"),
      h("span", {}, support.reason),
    ]));
    main.appendChild(wrap);
    return;
  }

  if (!Chat.isReady()) {
    wrap.appendChild(h("p", {}, "A free, open-source AI model (Llama 3.2, Meta) runs entirely in your browser — nothing you type is sent anywhere. Pick a size to get started:"));
    const tierWrap = h("div", { class: "model-tier-cards" });
    const currentTier = Settings.get("aiModelTier");
    for (const [tier, info] of Object.entries(Chat.MODEL_INFO)) {
      const tierCard = h("div", { class: `model-tier-card${tier === currentTier ? " selected" : ""}`, tabindex: "0", role: "button", "aria-pressed": String(tier === currentTier) });
      tierCard.append(
        h("div", { class: "tier-label" }, info.label),
        h("div", { class: "tier-size" }, `One-time download: ${info.approxSize}`),
        h("div", { class: "tier-desc" }, info.description)
      );
      const selectTier = () => { Settings.set("aiModelTier", tier); renderChat(); };
      tierCard.addEventListener("click", selectTier);
      // A div with role="button" does NOT get Enter/Space activation for
      // free the way a real <button> element does — that behavior has to
      // be wired up explicitly, or a keyboard-only user can Tab to this
      // card (tabindex="0") but never actually be able to select it.
      // Space's default action (scrolling the page) is suppressed since
      // this element is now acting as a button, not scrollable content.
      tierCard.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectTier();
        }
      });
      tierWrap.appendChild(tierCard);
    }
    wrap.appendChild(tierWrap);

    const progressWrap = h("div", { hidden: true });
    const progressText = h("div", { class: "field-hint" }, "");
    const progressTrack = h("div", { class: "progress-bar-track" }, h("div", { class: "progress-bar-fill", style: "width:0%" }));
    progressWrap.append(progressText, progressTrack);
    wrap.appendChild(progressWrap);

    const startBtn = h("button", { class: "btn btn-primary", type: "button" }, "Load AI model & start chatting");
    startBtn.addEventListener("click", async () => {
      startBtn.disabled = true;
      progressWrap.hidden = false;
      const unsub = Chat.onLoadingProgress((report) => {
        const pct = Math.round((report.progress || 0) * 100);
        progressText.textContent = report.text || `Loading… ${pct}%`;
        progressTrack.firstChild.style.width = `${pct}%`;
      });
      try {
        await Chat.initChat(Settings.get("aiModelTier"));
        showToast("AI model ready.");
        renderChat();
      } catch (err) {
        showToast(`Couldn't load the AI model: ${err.message}`);
        startBtn.disabled = false;
      } finally {
        unsub();
      }
    });
    wrap.appendChild(startBtn);
    main.appendChild(wrap);
    return;
  }

  // Model is ready — render the actual chat UI.
  wrap.appendChild(h("p", { class: "field-hint" }, `Model: ${Chat.currentModel()} · runs fully on your device`));

  const windowEl = h("div", { class: "chat-window", role: "log", "aria-live": "polite", "aria-label": "Chat conversation" });
  for (const msg of state.chatHistory) {
    windowEl.appendChild(h("div", { class: `chat-msg ${msg.role === "user" ? "user" : "assistant"}` }, msg.content));
  }
  wrap.appendChild(windowEl);
  windowEl.scrollTop = windowEl.scrollHeight;

  const inputRow = h("div", { class: "chat-input-row" });
  const textarea = h("textarea", { placeholder: "Ask about your decision…", "aria-label": "Your message", rows: "2" });
  const sendBtn = h("button", { class: "btn btn-primary", type: "button" }, "Send");

  async function send() {
    const text = textarea.value.trim();
    if (!text || state.chatBusy) return;
    state.chatHistory.push({ role: "user", content: text });
    textarea.value = "";
    windowEl.appendChild(h("div", { class: "chat-msg user" }, text));
    const assistantBubble = h("div", { class: "chat-msg assistant" }, "…");
    windowEl.appendChild(assistantBubble);
    windowEl.scrollTop = windowEl.scrollHeight;

    state.chatBusy = true;
    sendBtn.disabled = true;
    let full = "";
    try {
      full = await Chat.sendMessage(state.chatHistory, (chunk) => {
        assistantBubble.textContent = (assistantBubble.textContent === "…" ? "" : assistantBubble.textContent) + chunk;
        windowEl.scrollTop = windowEl.scrollHeight;
      });
    } catch (err) {
      full = `Sorry, something went wrong: ${err.message}`;
      assistantBubble.textContent = full;
    }
    state.chatHistory.push({ role: "assistant", content: full });
    state.chatBusy = false;
    sendBtn.disabled = false;
  }
  sendBtn.addEventListener("click", send);
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  });

  inputRow.append(textarea, sendBtn);
  wrap.appendChild(inputRow);

  // If the conversation currently ends on an unanswered user turn (e.g.
  // we just arrived here from "Ask the AI about this" on the verdict
  // screen, which pushes a user message and switches tabs before any
  // reply exists), trigger the reply automatically.
  //
  // NOTE: this deliberately does NOT re-check the DOM (e.g. via
  // querySelector) to decide whether to fire — the render loop above
  // already unconditionally paints every message in chatHistory as a
  // bubble, including this pending one, so any DOM-presence check would
  // always see it and never fire. The correct source of truth is the
  // conversation STATE itself: chatHistory ending on a "user" turn
  // means it hasn't been answered yet, full stop. chatBusy additionally
  // guards against re-triggering a second concurrent send if the user
  // navigates away and back to this tab while a reply is still
  // streaming.
  const lastMsg = state.chatHistory[state.chatHistory.length - 1];
  if (lastMsg && lastMsg.role === "user" && !state.chatBusy) {
    const assistantBubble = h("div", { class: "chat-msg assistant" }, "…");
    windowEl.appendChild(assistantBubble);
    windowEl.scrollTop = windowEl.scrollHeight;
    state.chatBusy = true;
    Chat.sendMessage(state.chatHistory, (chunk) => {
      assistantBubble.textContent = (assistantBubble.textContent === "…" ? "" : assistantBubble.textContent) + chunk;
      windowEl.scrollTop = windowEl.scrollHeight;
    }).then((full) => {
      state.chatHistory.push({ role: "assistant", content: full });
      state.chatBusy = false;
    }).catch((err) => {
      assistantBubble.textContent = `Sorry, something went wrong: ${err.message}`;
      state.chatBusy = false;
    });
  }

  main.appendChild(wrap);
  textarea.focus();
}

// ---------------------------------------------------------------------
// Tab: Settings
// ---------------------------------------------------------------------
function settingsRow(labelText, controlEl, hintText) {
  const row = h("div", { class: "field" });
  row.appendChild(h("label", {}, labelText));
  row.appendChild(controlEl);
  if (hintText) row.appendChild(h("div", { class: "field-hint" }, hintText));
  return row;
}

function renderSettings() {
  const wrap = h("div", { class: "card" });
  wrap.appendChild(h("h2", {}, t("settings_title")));

  // --- Language (new — see the "SEQUEL BUG" bootstrap comment above:
  // this is the UI half of actually connecting the i18n system that
  // was previously built, tested, and fully translated, but never
  // wired to anything a user could actually reach). Options use each
  // language's own nativeLabel (e.g. "العربية", not "Arabic") so a
  // person can find their own language even before anything on the
  // page is translated for them yet — the whole point of this control.
  const langSelect = h("select", { id: "s-language" },
    Object.entries(LANGUAGES).map(([code, meta]) =>
      h("option", { value: code }, meta.nativeLabel)));
  langSelect.value = getLanguage();
  langSelect.addEventListener("change", async () => {
    const code = langSelect.value;
    await setLanguage(code);
    Settings.set("language", code);
    applyNavLabels(); // the persistent tab bar lives outside <main>, so render() alone never reaches it
    render(); // re-render the current tab (Settings) in the new language
  });
  wrap.appendChild(settingsRow(t("settings_language_label"), langSelect, t("settings_language_hint")));

  // --- Appearance: theme -------------------------------------------
  const themeSelect = h("select", { id: "s-theme" }, [
    h("option", { value: "system" }, t("settings_theme_system")),
    h("option", { value: "light" }, t("settings_theme_light")),
    h("option", { value: "dark" }, t("settings_theme_dark")),
    h("option", { value: "high-contrast" }, t("settings_theme_high_contrast")),
  ]);
  themeSelect.value = Settings.get("theme");
  themeSelect.addEventListener("change", () => {
    Settings.set("theme", themeSelect.value);
    applyTheme();
  });
  wrap.appendChild(settingsRow(t("settings_theme_label"), themeSelect, t("settings_theme_hint")));

  // --- Appearance: font scale ----------------------------------------
  const scaleWrap = h("div", { style: "display:flex; align-items:center; gap:10px;" });
  const scaleInput = h("input", {
    type: "range", id: "s-font-scale", min: "0.85", max: "1.5", step: "0.05",
    value: String(Settings.get("fontScale")), "aria-label": t("settings_text_size_label"),
  });
  const scaleLabel = h("span", {}, `${Math.round(Settings.get("fontScale") * 100)}%`);
  scaleInput.addEventListener("input", () => {
    const val = parseFloat(scaleInput.value);
    Settings.set("fontScale", val);
    scaleLabel.textContent = `${Math.round(val * 100)}%`;
    applyTheme(); // also re-applies --font-scale
  });
  scaleWrap.append(scaleInput, scaleLabel);
  wrap.appendChild(settingsRow(t("settings_text_size_label"), scaleWrap));

  // --- Decision Coach toggle -------------------------------------------
  const coachToggleWrap = h("div", {});
  const coachCheckbox = h("input", { type: "checkbox", id: "s-coach" });
  coachCheckbox.checked = Settings.get("showCoachTips");
  coachCheckbox.addEventListener("change", () => {
    Settings.set("showCoachTips", coachCheckbox.checked);
  });
  const coachLbl = h("label", { for: "s-coach", style: "display:flex; align-items:center; gap:8px; font-weight:normal;" }, [
    coachCheckbox, document.createTextNode(t("settings_coach_checkbox")),
  ]);
  coachToggleWrap.appendChild(coachLbl);
  wrap.appendChild(settingsRow(t("settings_coach_label"), coachToggleWrap, t("settings_coach_hint")));

  // --- AI Chat model tier (also changeable here, mirrors the Chat tab) --
  const tierSelect = h("select", { id: "s-ai-tier" }, [
    h("option", { value: "small" }, t("settings_ai_tier_small")),
    h("option", { value: "balanced" }, t("settings_ai_tier_balanced")),
  ]);
  tierSelect.value = Settings.get("aiModelTier");
  tierSelect.addEventListener("change", async () => {
    Settings.set("aiModelTier", tierSelect.value);
    if (Chat.isReady()) {
      showToast("Switching AI model — this will re-download if you haven't used this size before.");
      await Chat.unloadChat();
    }
  });
  wrap.appendChild(settingsRow(t("settings_ai_tier_label"), tierSelect, t("settings_ai_tier_hint")));

  // --- Google Sheets sync ---------------------------------------------
  const sheetsUrlInput = h("input", {
    type: "url", id: "s-sheets-url", placeholder: t("settings_sheets_placeholder"),
    value: Settings.get("sheetsWebAppUrl"),
  });
  const sheetsStatus = h("div", { class: "field-hint" }, "");
  const testBtn = h("button", { class: "btn", type: "button" }, t("btn_test_connection"));
  const saveSheetsBtn = h("button", { class: "btn btn-primary", type: "button" }, t("btn_save"));
  testBtn.addEventListener("click", async () => {
    testBtn.disabled = true;
    sheetsStatus.textContent = t("settings_sheets_testing");
    const url = sheetsUrlInput.value.trim();
    const result = await testConnection(url);
    sheetsStatus.textContent = result.ok
      ? t("settings_sheets_test_ok")
      : t("settings_sheets_test_fail", { error: result.error });
    testBtn.disabled = false;
  });
  saveSheetsBtn.addEventListener("click", () => {
    const url = sheetsUrlInput.value.trim();
    if (url && !isLikelyValidWebAppUrl(url)) {
      sheetsStatus.textContent = t("settings_sheets_save_bad_url");
    } else {
      sheetsStatus.textContent = url ? t("settings_sheets_save_ok") : t("settings_sheets_save_off");
    }
    Settings.set("sheetsWebAppUrl", url);
  });
  const sheetsRow = h("div", { class: "btn-row" }, [testBtn, saveSheetsBtn]);
  const sheetsWrap = h("div", {});
  sheetsWrap.append(sheetsUrlInput, sheetsRow, sheetsStatus);
  wrap.appendChild(settingsRow(t("settings_sheets_label"), sheetsWrap, t("settings_sheets_hint")));

  // --- Data management --------------------------------------------------
  // THIRD INSTANCE of the same "feature built, tested, and documented as
  // live, but never actually wired into the UI" bug already caught twice
  // in this codebase (see the "SEQUEL BUG" comments near initI18n() below
  // and the theme-application bug in docs/QA_REPORT.md): storage.js's own
  // docstring has, since it was written, explicitly promised that
  // getUsageEstimate() "so the UI can warn the user well before they
  // actually hit the wall -- see the Guidance section of the Settings
  // tab, which surfaces this live" — and tests/storage-stress.test.js
  // has thoroughly unit-tested getUsageEstimate() itself the whole
  // time — but no code anywhere in app.js ever actually called it. The
  // "Your data" section below showed a raw count and Export/Reset
  // buttons, but never the promised live usage bar. Fixed here.
  const usage = Storage.getUsageEstimate();
  const usageWrap = h("div", { class: "usage-estimate" });
  const usagePct = Math.round(usage.percentUsed);
  const usageBarTrack = h("div", { class: "progress-bar-track", role: "progressbar",
    "aria-valuenow": String(usagePct), "aria-valuemin": "0", "aria-valuemax": "100",
    "aria-label": t("settings_data_usage_bar_label") });
  const usageBarFill = h("div", {
    class: "progress-bar-fill",
    style: `width:${usagePct}%; ${usagePct >= 80 ? "background: var(--danger);" : usagePct >= 50 ? "background: var(--warning);" : ""}`,
  });
  usageBarTrack.appendChild(usageBarFill);
  usageWrap.appendChild(usageBarTrack);
  usageWrap.appendChild(h("div", { class: "field-hint" },
    t("settings_data_usage_summary", {
      percent: usagePct,
      kb: Math.round(usage.bytesUsed / 1024),
      remaining: usage.estimatedRemainingSaves,
    })));
  if (usagePct >= 80) {
    usageWrap.appendChild(h("div", { class: "field-hint usage-warning" }, t("settings_data_usage_warning")));
  }
  wrap.appendChild(settingsRow(t("settings_data_usage_label"), usageWrap));

  const exportDataBtn = h("button", { class: "btn", type: "button" }, t("btn_export_data"));
  exportDataBtn.addEventListener("click", () => {
    const all = Storage.exportAll();
    downloadFile("decision-compass-export.json", JSON.stringify(all, null, 2), "application/json");
    showToast(t("settings_data_export_done", { count: all.length }));
  });
  const resetBtn = h("button", { class: "btn btn-danger", type: "button" }, t("btn_reset_data"));
  resetBtn.addEventListener("click", () => {
    if (!confirm(t("settings_data_reset_confirm"))) return;
    Storage.wipeAll();
    Settings.reset();
    showToast(t("settings_data_reset_done"));
    applyTheme();
    state.tab = "new";
    state.draft = null;
    switchTab("new");
  });
  wrap.appendChild(settingsRow(
    t("settings_data_label"), h("div", { class: "btn-row" }, [exportDataBtn, resetBtn]),
    t("settings_data_hint", { count: Storage.count() })
  ));

  main.appendChild(wrap);

  // --- Guidance / Help panel (new) --------------------------------------
  // The explicit "guidance for the user, as part of Settings" request.
  // Native <details>/<summary> rather than a hand-rolled accordion:
  // free keyboard support (Enter/Space toggle, correctly reads as
  // "expanded"/"collapsed" to screen readers), degrades gracefully if
  // JS somehow fails to run, and needs zero extra ARIA wiring to be
  // correct. Body text can contain simple numbered-step paragraphs
  // (the Sheets-sync walkthrough) — rendered with CSS white-space:
  // pre-line so the source line breaks are preserved without needing
  // to hand-build a <ol> for content that's really just plain prose
  // with an inline numbered list a non-technical reader can follow.
  const helpWrap = h("div", { class: "card help-panel" });
  helpWrap.appendChild(h("h2", {}, t("help_title")));
  helpWrap.appendChild(h("p", { class: "field-hint" }, t("help_intro")));

  const sections = [
    ["help_section_basics_title", "help_section_basics_body", true],
    ["help_section_chat_title", "help_section_chat_body", false],
    ["help_section_sheets_title", "help_section_sheets_body", false],
    ["help_section_privacy_title", "help_section_privacy_body", false],
    ["help_section_troubleshoot_title", "help_section_troubleshoot_body", false],
  ];
  for (const [titleKey, bodyKey, openByDefault] of sections) {
    const details = h("details", openByDefault ? { open: "" } : {});
    details.appendChild(h("summary", {}, t(titleKey)));
    details.appendChild(h("p", { style: "white-space: pre-line;" }, t(bodyKey)));
    helpWrap.appendChild(details);
  }
  main.appendChild(helpWrap);
}

// ---------------------------------------------------------------------
// Tab: About
// ---------------------------------------------------------------------
const APP_VERSION = "1.0.0";

function renderAbout() {
  const wrap = h("div", { class: "card" });
  wrap.appendChild(h("h2", {}, `Decision Compass — v${APP_VERSION}`));
  wrap.appendChild(h("p", {}, [
    "A five-lens decision-analysis tool: frame a two-option decision, work through it from ",
    h("strong", {}, "Structural, Evidence, Human Factors, Value, and Historical Precedent"),
    " perspectives, and get a verdict that's honest about uncertainty — capped confidence ",
    "when the panel is genuinely split, rather than manufacturing false certainty.",
  ]));

  wrap.appendChild(h("h3", {}, "About the AI Chat"));
  wrap.appendChild(h("p", {}, [
    "The AI Chat tab runs ", h("strong", {}, "Llama 3.2 (Meta)"), ", a genuinely open-weight model, ",
    "entirely inside your browser via ",
    h("a", { href: "https://webllm.mlc.ai/", target: "_blank", rel: "noopener noreferrer" }, "WebLLM"),
    " (MLC AI project, Apache 2.0). Nothing you type is sent to any server — inference runs on ",
    "your own device's GPU. This is different from the Decision Coach's instant tips elsewhere in the app, ",
    "which are simple rule-based guidance, not a generative model.",
  ]));

  wrap.appendChild(h("h3", {}, "Privacy"));
  wrap.appendChild(h("p", {}, [
    "Everything you enter is stored only in this browser's local storage, on this device. ",
    "There is no account, no tracking, and no server of any kind — this app is a static site. ",
    "Google Sheets sync (Settings) is entirely optional and only ever sends data to a Google Sheet ",
    "you personally own and control.",
  ]));

  wrap.appendChild(h("h3", {}, "Open source"));
  wrap.appendChild(h("p", {}, [
    "Decision Compass is free and open source. Source code, full documentation, and the one-time ",
    "Google Sheets setup guide: ",
    h("a", { href: "https://github.com/kabaa01/DCGlobal", target: "_blank", rel: "noopener noreferrer" }, "github.com/kabaa01/DCGlobal"),
    ".",
  ]));

  main.appendChild(wrap);
}

// ---------------------------------------------------------------------
// App bootstrap
// ---------------------------------------------------------------------
// NOTE: this section — initial theme application, initial render, and
// PWA installability wiring (service worker + custom install prompt) —
// was entirely missing prior to this QA pass. Its absence meant: (a)
// the theme setting was completely inert (no way to ever apply dark/
// high-contrast/system, despite full support existing in CSS and a
// working applyTheme() function that nothing ever called), (b) the app
// showed a blank <main> on first load until the user's first click
// triggered any render() path, and (c) the app was not actually
// installable/offline-capable despite manifest.json and a correct
// service-worker.js both already existing — see docs/QA_REPORT.md.
//
// SEQUEL BUG, same category, caught in a later pass: initI18n() was
// imported but never called anywhere, so despite a fully-built and
// fully-tested (tests/i18n.test.js) translation engine and four real,
// human-quality language packs (en/es/fr/ar) sitting in js/i18n/, the
// running app was 100% English no matter what language a user's
// browser or Settings preference indicated — the exact same "feature
// exists but nothing ever wires it in" failure mode as the theme bug
// above. initI18n() must run — and be awaited — BEFORE the first
// render(), since render() (via renderSettings()) now calls t().
await initI18n(Settings.get("language"));
applyNavLabels();

applyTheme();
if (window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => { if (Settings.get("theme") === "system") applyTheme(); });
}
render();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("service-worker.js").catch((err) => {
      console.warn("Service worker registration failed (app still works, just not offline/installable):", err);
    });
  });
}

let deferredInstallPrompt = null;
const installBtn = document.getElementById("install-btn");
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installBtn.hidden = false;
});
installBtn.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  installBtn.hidden = true;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
});
window.addEventListener("appinstalled", () => {
  installBtn.hidden = true;
  showToast("Installed — you can now launch Decision Compass like any other app.");
});
