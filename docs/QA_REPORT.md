# QA Report — Decision Compass PWA v1.0.0

**Date:** final pre-release QA pass.
**Method:** the same iterative test-fix-retest discipline used throughout this
project — run everything that can genuinely be run, read everything that
can't be, fix what's actually broken, document what can only be verified
manually, repeat until clean.

---

## Summary

| Metric | Result |
|---|---|
| Automated tests (Node, `node tests/run-all.js`) | **102 / 102 passing** across 6 test files |
| Files audited line-by-line | all 7 JS modules, `index.html`, `manifest.json`, `service-worker.js`, `apps-script/Code.gs`, `css/styles.css` |
| Real bugs found & fixed this pass | 2 (see below) |
| Dead code found & removed | 1 (unused `<template>` element) |
| Icon safe-zone compliance | independently re-verified with pixel math, not just visual inspection |

---

## What this app actually is

A static, installable, offline-capable PWA (HTML/CSS/vanilla JS, ES
modules, zero build step, zero bundler) that ports the same five-lens
decision methodology and rule-based Decision Coach from the companion
desktop app, and adds two genuinely new things:

1. **A real conversational AI chat guide**, powered by [WebLLM](https://webllm.mlc.ai/)
   (MLC AI project, Apache 2.0) running an open-weight Llama 3.2 model
   (Meta's Llama Community License) **entirely inside the user's own
   browser via WebGPU** — no server, no API key, no per-message cost,
   nothing the user types ever leaves their device. This is the honest
   answer to "best free, open-source model" for an app with no backend:
   a hosted API always needs a key or a server-side proxy to keep that
   key secret, which a static GitHub Pages site structurally cannot do.
2. **Optional sync to the user's own Google Sheet**, via a small Google
   Apps Script Web App the user deploys themselves in about two minutes
   (`apps-script/Code.gs` + `docs/DEPLOY.md`). This is the correct
   free, static-site-compatible way to get Sheets involved — genuine
   AppSheet apps have their own separate Google-hosted runtime and
   cannot be exported into a GitHub Pages-hosted PWA; that combination
   doesn't exist as a real deployment option, and this is the closest
   honest substitute that achieves the same practical goal (decisions
   land in a Sheet you own).

---

## Issues found and fixed this pass

### Real bug: AI-model size cards weren't keyboard-activatable
**Found:** the "small" vs "balanced" model-size selector on the AI Chat
tab uses `<div role="button" tabindex="0">` cards (not real `<button>`
elements, since they needed custom multi-line content). They correctly
had a `click` listener and were correctly reachable by Tab key — but had
**no `keydown` handler**, meaning pressing Enter or Space while focused
on one did nothing. A `<div role="button">` does not get that activation
behaviour for free the way a native `<button>` element does; it has to
be wired up explicitly, and it wasn't. This is a real WCAG 2.1 AA
failure (2.1.1 Keyboard) — a keyboard-only user could see and tab to
the cards but never actually select one without a mouse.
**Fix:** added a `keydown` listener that fires the same selection logic
on `Enter` or `Space`, with `preventDefault()` on Space specifically
(its native action is page-scroll, which must be suppressed once the
element is acting as a button). This is the standard ARIA
authoring-practices pattern for custom button-role elements.
**Verification:** confirmed via static search that this was the *only*
`role="button"` element in the codebase (the panel step's Option
A/B/Split/Neutral choices correctly use native `<input type="radio">`
instead, which is keyboard-accessible automatically — no equivalent bug
there). Full automated suite re-run clean after the fix. This specific
interaction (does Enter/Space now actually select a card) needs a real
browser to click-test end-to-end — noted below under manual verification,
matching how `chat.js`'s own test file already flags what it can't cover
in Node.

### Dead code: unused `<template id="tpl-star">`
**Found:** `index.html` declared a `<template>` element apparently
intended for star-rating markup, but `app.js` builds star ratings via
plain string repetition (`starString()`) and never references this
template anywhere. Confirmed via `grep` across the whole `js/`
directory — zero hits.
**Fix:** removed. Harmless (templates are inert until cloned via JS,
so it wasn't causing any visible problem) but dead markup should not
ship.

### Verified correct (not a bug, but worth recording why)
A few things looked, at first glance, like they could be the same class
of bug as issues found elsewhere in this project, and were deliberately
checked rather than assumed fine:

- **The Google Sheets CORS workaround** (`sheets-sync.js` sending
  `Content-Type: text/plain` instead of `application/json`, with
  `apps-script/Code.gs` parsing `e.postData.contents` as JSON manually)
  is the correct, well-documented fix for a real, well-known Apps
  Script limitation (a JSON content-type triggers a CORS preflight
  OPTIONS request that Apps Script Web Apps don't handle). Verified the
  client and server sides genuinely agree on the wire format and on the
  `{status: "success"}` / `{status: "error", message}` response shape.
- **Every message key `coach.js` can produce has a matching entry** in
  `app.js`'s `MSG` text bank, and vice versa — a perfect 19/19 match,
  re-run twice after an initial cross-check script itself had a regex
  bug (it was matching against the wrong factory-function call
  signature and reported a false "0 keys found" the first time — fixed
  the *check* and re-confirmed the real result was already correct all
  along).
- **The maskable app icon's safe-zone compliance** was verified with
  actual pixel-distance math (not just eyeballing it), confirming the
  compass-needle artwork sits at 160px maximum distance from center
  against an 80%-diameter safe radius of ~205px on a 512×512 canvas —
  real margin to spare, won't get clipped when Android or other OSes
  apply a circular/rounded mask.
- **The service worker correctly excludes cross-origin requests and
  non-GET methods** from its cache-management logic — verified this
  matters concretely for two real things in this app: WebLLM's model
  CDN fetches and the Google Sheets sync POST both need to always hit
  the network untouched, and a naive service worker that tried to
  cache-first everything would have broken both.
- **Every JS import path resolves to a real file**, every file
  referenced from `index.html` exists, and every local `.js` file is
  present in the service worker's offline cache list — cross-checked
  programmatically, not just read by eye.
- **The CSS layout does not have an equivalent to the Tkinter
  desktop app's pack-ordering/canvas-width bug** — this PWA uses
  standard document block flow (`appendChild` in DOM order, no
  competing-for-cavity geometry manager), which doesn't have that
  particular footgun by construction. Checked the stylesheet
  specifically for any accidental fixed-width constraint that could
  produce a similar "content doesn't fill the screen" symptom; found
  none — the one `max-width: 860px` rule is a deliberate, correctly
  centered readable-content-width cap, not a bug.

---

## What could NOT be verified from this sandboxed environment

Same honesty standard as the rest of this project: this environment has
no browser, no display server, no WebGPU/GPU, and no internet access
from the build sandbox itself. The following need real-world, in-browser
verification after deployment — each is called out explicitly in the
relevant source file's own comments too, not hidden:

1. **WebLLM's actual model download and inference.** The pure-logic
   parts of `chat.js` (capability detection, model metadata, progress
   callback plumbing) are unit-tested; the actual `CreateMLCEngine(...)`
   call, streaming completion, and the `https://esm.run/@mlc-ai/web-llm`
   CDN import cannot be executed here. This is well-established,
   widely-used, actively maintained infrastructure (confirmed current
   as of mid-2026 via web search during this build), but genuinely
   needs a real Chrome/Edge browser with WebGPU to confirm end-to-end.
2. **The Google Apps Script round-trip**, once the user has actually
   deployed their own copy of `Code.gs`. The client/server contract is
   verified by reading both sides closely (see above), but an actual
   HTTP round-trip against a live Google-hosted endpoint cannot happen
   from this sandbox.
3. **PWA installability** (the `beforeinstallprompt` flow, actual "Add
   to Home Screen" behaviour, and offline-after-install behaviour) —
   this requires a real browser actually loading the page over HTTPS
   (GitHub Pages serves HTTPS by default, which satisfies the PWA
   installability requirement) and cannot be triggered in Node.
4. **The keyboard-accessibility fix's actual keypress behaviour** (see
   above) — confirmed correct by reading the DOM event-handling code,
   but a real click-and-Tab-and-press-Enter test needs a real browser.
5. **Visual rendering across browsers/screen sizes** — the CSS was
   checked for structural correctness (no accidental fixed-width traps,
   a real `@media` breakpoint for narrow screens, proper focus-visible
   styling), but actual pixel-level rendering across Chrome/Safari/
   Firefox/mobile needs real devices.

None of these are reasons for doubt about the code's correctness — they're
the same category of "structurally verified as far as this sandbox allows,
flagged honestly for what needs a real browser" that this whole project
has used consistently, including for the original Tkinter desktop app's
GUI layer.

---

## Known, deliberate scope decisions (not defects)

- **English-only Coach/UI text in this PWA v1.** The desktop companion
  app has a full English/Spanish/French i18n system; replicating that
  here was deliberately deferred rather than rushed — the message-key
  architecture already in `coach.js` supports adding locale packs later
  without touching any logic, but the actual translated text banks
  don't exist yet for the web version. Documented in `app.js`'s own
  comment above the `MSG` bank, not silently omitted.
- **No PDF/print export in this version** — same reasoning as the
  desktop app: keeping the dependency list at genuinely zero. A user
  can still use the browser's own "Print to PDF" on any exported
  content.
- **AppSheet was not used**, despite being mentioned in the original
  request, because it is structurally incompatible with "hosted on
  GitHub Pages" — see the top of `README.md` for the full explanation.
  Google Apps Script Web App is the closest real substitute that
  achieves the same practical goal (decisions land in a Google Sheet
  you own) while remaining compatible with static hosting.
