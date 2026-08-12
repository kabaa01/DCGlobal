// tests/nav-i18n.test.js — proves the tab-bar translation fix actually
// works, by importing the REAL app.js and REAL i18n.js (with real
// translation files read from disk, not test doubles) against a
// minimal-but-faithful fake DOM/fetch, rather than re-implementing
// applyNavLabels()'s logic in the test (which would only prove the
// test's copy is correct, not the shipped code).
//
// WHY THIS TEST EXISTS: the bug it guards against (persistent nav
// labels silently staying in English forever, despite fully correct,
// tested translations existing for them) was found precisely because
// nothing tested app.js's DOM-wiring layer at all before this pass —
// see the comment above applyNavLabels() in app.js itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..");

let passed = 0;
async function check(desc, fn) {
  try {
    await fn();
    console.log(`  ✅ ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${desc}\n     ${err.message}`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------
// Minimal, permissive fake DOM — generic enough that app.js's full
// bootstrap sequence (which renders the default wizard step) completes
// without crashing, while the SPECIFIC elements applyNavLabels() reads
// and writes (the 5 tab buttons + their .tab-label children, and the
// .tab-bar nav) are real, inspectable stub objects.
// ---------------------------------------------------------------------
class FakeElement {
  constructor(tag = "div") {
    this.tagName = tag;
    this._attrs = {};
    this._children = [];
    this._text = "";
    this.className = "";
    this.hidden = false;
    this.value = "";
    // A minimal but real CSSStyleDeclaration-shaped stub: app.js's
    // applyTheme() calls the standard style.setProperty() method (for
    // CSS custom properties like --font-scale), not just plain
    // property assignment, so a bare {} here isn't enough.
    const styleProps = {};
    this.style = {
      setProperty: (name, value) => { styleProps[name] = value; },
      removeProperty: (name) => { const v = styleProps[name]; delete styleProps[name]; return v ?? ""; },
      getPropertyValue: (name) => styleProps[name] ?? "",
    };
  }
  setAttribute(k, v) { this._attrs[k] = v; }
  getAttribute(k) { return this._attrs[k] ?? null; }
  addEventListener() {}
  removeEventListener() {}
  appendChild(child) {
    this._children.push(child);
    if (child && typeof child === "object") child._parent = this;
    return child;
  }
  removeChild(child) {
    this._children = this._children.filter((c) => c !== child);
    if (child && typeof child === "object") child._parent = null;
  }
  // Modern multi-argument append(), distinct from appendChild(): accepts
  // any mix of elements AND plain strings (which the real DOM auto-
  // converts to text nodes) — used throughout app.js's rendering, unlike
  // the single-node-only appendChild().
  append(...children) {
    for (const child of children) {
      if (child === null || child === undefined) continue;
      if (typeof child === "string") {
        this.appendChild({ nodeType: 3, textContent: child });
      } else {
        this.appendChild(child);
      }
    }
  }
  // Self-removal (`el.remove()`, as opposed to `parent.removeChild(el)`).
  // Only exercised in app.js by the synthetic <a> download-trigger
  // pattern (create off-DOM anchor, .click() it to trigger the browser's
  // native file-save dialog, then .remove() it) — genuine parent-
  // tracking still implemented properly here since it's cheap and
  // correct, even though this specific test doesn't exercise that path.
  remove() {
    if (this._parent) this._parent.removeChild(this);
  }
  // Deliberate no-op, not a gap: the only caller is that same synthetic
  // download-trigger anchor. A real click() dispatches a 'click' Event
  // that the browser's navigation/download machinery reacts to — there
  // is no meaningful way to simulate that side effect in Node, and
  // nothing in this test needs it to do anything.
  click() {}
  get firstChild() { return this._children[0] ?? null; }
  // General-purpose enough to support both #id and .class selectors,
  // recursively, matching real querySelector's "search this element's
  // full descendant subtree, return the first match" semantics. Started
  // as a single hardcoded ".tab-label" check; broadened once it became
  // clear app.js's real render pipeline (imported whole, not stubbed
  // piecemeal) needs #id lookups too, e.g. for the Step-1 option-label/
  // argument fields' coach-tip wiring — a narrow one-selector stub would
  // just keep failing one call at a time as more of app.js's real code
  // runs against it.
  querySelector(sel) {
    const matches = (el) => {
      if (sel.startsWith("#")) return el._attrs?.id === sel.slice(1);
      if (sel.startsWith(".")) return el.className === sel.slice(1);
      return false;
    };
    const search = (node) => {
      for (const child of node._children || []) {
        if (matches(child)) return child;
        const found = search(child);
        if (found) return found;
      }
      return null;
    };
    return search(this);
  }
  querySelectorAll() { return []; }
  focus() {}
  get textContent() { return this._text; }
  set textContent(v) { this._text = v; this._children = []; }
  get classList() {
    return {
      add: () => {}, remove: () => {}, toggle: () => {},
      contains: () => false,
    };
  }
}

// The exact tab-bar structure from index.html, faithfully reproduced
// (5 buttons with real tab-* ids, each containing a real .tab-label
// child span) so applyNavLabels()'s actual DOM queries resolve to real,
// inspectable objects — everything else `document.getElementById`
// might be asked for gets a generic, harmless stub instead.
const realElements = new Map();
const navBar = new FakeElement("nav");
navBar.className = "tab-bar";
for (const tab of ["new", "history", "chat", "settings", "about"]) {
  const btn = new FakeElement("button");
  const label = new FakeElement("span");
  label.className = "tab-label";
  label.textContent = tab; // arbitrary placeholder, overwritten by the fix
  btn.appendChild(label);
  navBar.appendChild(btn);
  realElements.set(`tab-${tab}`, btn);
}
realElements.set("main-content", new FakeElement("main"));
realElements.set("toast", new FakeElement("div"));
realElements.set("install-btn", new FakeElement("button"));

global.document = {
  documentElement: new FakeElement("html"),
  getElementById: (id) => realElements.get(id) ?? new FakeElement("div"),
  querySelector: (sel) => (sel === ".tab-bar" ? navBar : null),
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (text) => ({ nodeType: 3, textContent: text }),
  addEventListener: () => {},
};
global.window = {
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  addEventListener: () => {},
};
// Node 22+ ships its own built-in `navigator` global (for web-platform
// API compatibility, e.g. navigator.userAgent) as a getter-only
// property — a plain `global.navigator = {}` assignment throws
// TypeError under it (ES modules are always strict mode). Must use
// defineProperty to override it, exactly like chat.test.js already
// does for the same reason.
Object.defineProperty(global, "navigator", {
  value: {}, // no `.serviceWorker`, no `.gpu` — both features correctly no-op
  writable: true,
  configurable: true,
});
global.localStorage = (() => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
})();
// Same getter-only-global issue as navigator above. Modern Node (14.17+)
// already ships a real, working global.crypto.randomUUID() via WebCrypto,
// so the common case is simply leaving it untouched; only fall back to
// defineProperty in the unlikely case it's genuinely missing.
if (typeof global.crypto?.randomUUID !== "function") {
  Object.defineProperty(global, "crypto", {
    value: { randomUUID: () => "test-uuid" },
    writable: true,
    configurable: true,
  });
}

// Real fetch, faithfully backed by the REAL files on disk — so
// initI18n() loads the actual, real translation content during this
// test, not a stand-in. Mirrors exactly what a browser's fetch would
// return for the same relative i18n/*.json request.
global.fetch = async (url) => {
  const p = url instanceof URL ? url.pathname : new URL(url).pathname;
  const content = readFileSync(p, "utf-8");
  return { ok: true, status: 200, json: async () => JSON.parse(content) };
};

// ---------------------------------------------------------------------
// Import the REAL app.js — this executes its actual top-level bootstrap
// sequence (await initI18n(...), applyNavLabels(), applyTheme(),
// render() of the default wizard step) against the fakes above.
// ---------------------------------------------------------------------
console.log("=== nav bar i18n wiring (the DCGlobal-pass fix) ===\n");

const appModule = await import(path.join(projectRoot, "js/app.js"));
const i18n = await import(path.join(projectRoot, "js/i18n.js"));

await check("app.js imports and bootstraps cleanly against a fake DOM (no crash)", () => {
  assert.ok(appModule.applyNavLabels, "applyNavLabels should be exported");
});

await check("after bootstrap, the 5 tab labels are the REAL English translations, not the placeholder text", () => {
  const expected = { new: "New", history: "History", chat: "AI Chat", settings: "Settings", about: "About" };
  for (const [tab, text] of Object.entries(expected)) {
    const label = realElements.get(`tab-${tab}`).querySelector(".tab-label");
    assert.equal(label.textContent, text, `tab-${tab} should read "${text}"`);
  }
});

await check("the nav's aria-label was also set from the real translation, not left as static HTML text", () => {
  assert.equal(navBar.getAttribute("aria-label"), "Main sections");
});

await check(
  "REGRESSION GUARD: switching to French and re-applying genuinely changes all 5 labels " +
  "(proves this reads the CURRENT pack live, not a cached/hardcoded value captured once at import time)",
  async () => {
    await i18n.setLanguage("fr");
    appModule.applyNavLabels();
    const expected = { new: "Nouvelle", history: "Historique", chat: "Chat IA", settings: "Réglages", about: "À propos" };
    for (const [tab, text] of Object.entries(expected)) {
      const label = realElements.get(`tab-${tab}`).querySelector(".tab-label");
      assert.equal(label.textContent, text, `tab-${tab} should now read "${text}" in French`);
    }
    assert.equal(navBar.getAttribute("aria-label"), "Sections principales");
  }
);

await check("REGRESSION GUARD: same check for Arabic (RTL language), confirming non-Latin scripts render into the DOM correctly too", async () => {
  await i18n.setLanguage("ar");
  appModule.applyNavLabels();
  const label = realElements.get("tab-new").querySelector(".tab-label");
  assert.equal(label.textContent, "جديد");
  assert.equal(document.documentElement.getAttribute("dir"), "rtl", "switching to Arabic should flip <html dir> to rtl");
});

await check2();
async function check2() {
  // restore English so this test file has no observable side effects
  // on shared module state if run alongside others via run-all.js
  await i18n.setLanguage("en");
  appModule.applyNavLabels();
}

console.log(`\n${passed} test(s) passed.`);
if (process.exitCode) console.log("❌ SOME NAV/I18N WIRING TESTS FAILED");
else console.log("✅ ALL NAV/I18N WIRING TESTS PASSED — the DCGlobal-pass fix is verified, not just asserted");
