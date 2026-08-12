# Decision Compass — PWA

A five-lens decision-analysis Progressive Web App, with a real
open-source AI chat guide running entirely in your browser, and
optional sync to your own Google Sheet. No build step, no server, no
account required, installable, works offline.

Live once deployed: `https://kabaa01.github.io/DCGlobal/` (repository
name: `DCGlobal` — see `docs/DEPLOY.md`).

---

## A note on the original request

This was originally asked for as "hosted on Google Sheets via an
AppSheet, saved to GitHub Pages." Those two things can't actually be
combined — **AppSheet is Google's own no-code app builder with its own
separate hosting** (`*.appsheet.com`); it doesn't export to static
files, and there's no way to make an AppSheet app live at a GitHub
Pages URL. **GitHub Pages only serves static files** (HTML/CSS/JS,
nothing server-side), which is the opposite kind of platform.

What's built here is the closest honest version of what was actually
wanted: a real, installable PWA — genuinely hosted on GitHub Pages, as
asked — with a real AI chatbot, and decisions optionally landing in a
Google Sheet you own, via a tiny free Google Apps Script backend
instead of AppSheet (which *is* compatible with a static site — see
`docs/DEPLOY.md` for the two-minute setup). Nothing here pretends to
be AppSheet or claims a combination that doesn't exist.

---

## What it does

Same five-lens methodology as the companion desktop app — Structural,
Evidence, Human Factors, Value, Precedent — walking you through any
two-option decision and producing a verdict with a 1-5 star confidence
rating that's honest about genuine toss-ups rather than manufacturing
false certainty.

Two things new to this version:

### A real AI chat guide — free, open-source, runs in your browser
Powered by [WebLLM](https://webllm.mlc.ai/) (Apache 2.0) running an
open-weight **Llama 3.2** model (Meta, Llama Community License)
directly on your own device via WebGPU. No API key, no server, no
per-message cost, nothing you type is ever sent anywhere — the model
downloads once (your choice of a smaller ~0.9GB or a more capable
~1.9GB version, picked in Settings) and then runs fully offline. This
is a genuinely different thing from the rule-based Decision Coach
(which is instant and needs no download) — the AI Chat can hold an
actual open-ended conversation about your specific situation, ask
follow-up questions, and help you think through what the five-lens
panel might be missing.

**Why this architecture, specifically:** a static site has nowhere to
hide an API key, so any hosted-API chatbot design would either need a
paid key exposed in plain view to anyone who opens devtools, or a
server this project deliberately doesn't have. Running an open model
client-side sidesteps the problem entirely instead of working around
it.

### Optional Google Sheets sync
Paste your own deployed Google Apps Script Web App URL into Settings,
and every saved decision also gets appended as a row in a Sheet you
own. Entirely optional — everything already saves locally in the
browser without this. Setup takes about two minutes; see
`docs/DEPLOY.md`.

---

## Design standards

Same discipline as the companion desktop app, adapted to the web:

| Area | Standard |
|---|---|
| Usability process | ISO 9241-210 |
| Accessibility | WCAG 2.1 AA — verified contrast ratios (real math, not eyeballing) across Light/Dark/High-contrast themes, full keyboard navigation, adjustable text size, semantic HTML with proper ARIA roles throughout |
| Visual language | Clean, modern, native-feeling on both desktop and mobile |
| Privacy | Local-first. Nothing is sent anywhere unless you explicitly connect Google Sheets sync yourself. The AI Chat's conversations never leave your device — there's no server for them to go to. |
| Reliability | Zero third-party runtime dependencies for the core app — only the optional AI Chat pulls in WebLLM, and only if you actually open that tab |

---

## Project structure

```
decision-compass-pwa/
├── index.html              # app shell
├── manifest.json            # PWA manifest (installability)
├── service-worker.js        # offline caching (app shell only — see its own header comment for why the AI model is deliberately excluded)
├── css/styles.css
├── js/
│   ├── app.js                # orchestration: router + all screen rendering
│   ├── engine.js              # five-lens synthesis logic (pure, no DOM)
│   ├── coach.js                # rule-based guidance ("Decision Coach")
│   ├── chat.js                  # WebLLM AI chat integration
│   ├── models.js                 # data structures + validation
│   ├── storage.js                 # localStorage persistence + settings
│   └── sheets-sync.js              # Google Sheets sync client
├── apps-script/
│   └── Code.gs                     # paste this into Google Apps Script — see docs/DEPLOY.md
├── icons/                            # app icons, including safe-zone-verified maskable variants
├── tools/
│   └── generate-icons.py              # regenerates icons/ from scratch if ever needed
├── tests/                              # 102 automated tests, zero dependencies (plain Node)
└── docs/
    ├── DEPLOY.md                       # full GitHub Pages + Apps Script setup walkthrough
    └── QA_REPORT.md                     # full QA audit log for this release
```

---

## Running the tests yourself

```
node tests/run-all.js
```

Pure Node, zero dependencies, zero setup. Runs identically anywhere
Node is installed.

---

## What genuinely needs a real browser to verify

This was built and tested in a sandboxed environment with no browser,
no GPU, and no internet access — everything that pure logic could
verify, was (102 passing tests). What that environment structurally
cannot check is documented honestly in `docs/QA_REPORT.md`: the actual
WebLLM model download and chat, the live Google Sheets round-trip,
and real installability/offline behaviour. None of these are reasons
for doubt — they're flagged the same way the companion desktop app's
GUI layer was, for the same reason: an environment that can't run
something shouldn't quietly claim to have verified it anyway.

---

## License

Free and open source. No warranty. WebLLM is Apache 2.0
(MLC AI project). Llama 3.2 is used under Meta's Llama Community
License.
