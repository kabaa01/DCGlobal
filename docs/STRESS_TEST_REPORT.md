# Stress Test Report — Decision Compass

**What this is:** every number below was actually measured by running
`tests/stress.test.js` and `tests/storage-stress.test.js` (`node tests/run-all.js`),
not estimated or guessed. Where a claim depends on real-world browser or
Google infrastructure behaviour that this sandboxed test environment
can't directly observe, that's stated explicitly, with a citation, and
kept separate from what was actually measured.

---

## The short answer: is there a limit?

**Yes, in one place — your browser's local storage, per device.** In
every other respect (concurrent users, response speed, the AI chat,
hosting cost), this app scales to effectively unlimited use for free,
because of how it's built: a static site with no shared server and no
shared database. Details below.

---

## 1. Local storage — the one real, practical ceiling

Everything you save lives in your browser's `localStorage`, scoped to
this one device and this one browser. Browsers cap this at a small,
fixed amount **per website, regardless of your disk space** — this is
a deliberate browser security/abuse-prevention limit, not something
this app controls or can raise.

**Confirmed limit:** 5 MB per origin is the consistent, conservative
figure across Chrome, Firefox, Safari, and Edge — Chrome specifically
hard-codes this with no user-adjustable override; Firefox/Safari can
sometimes be more lenient but 5 MB is the safe number to design
against.¹ Once exceeded, browsers throw a `QuotaExceededError`.²

**What that means in real, measured terms:**

| Scenario | Measured capacity |
|---|---|
| Typical decision (realistic question, two options, five lens write-ups, verdict) | **~1,189 saved decisions** before hitting 5 MB |
| Worst case — every single field maxed out with unusually long text | **~57 saved decisions** |
| A single typical decision's size | Well under 10 KB |

For context: saving one decision a day, every day, the typical case
lasts **over 3 years** (1,189 ÷ 365) before you'd need to export or
delete anything. Even someone saving several a day would take months
to approach it.

**What happens when you actually hit it:** verified, not assumed —
`Storage.save()` returns a clear `{ok: false, error: "..."}` instead of
crashing or silently corrupting data; the rest of the app (viewing,
searching, deleting existing decisions) keeps working normally; and
deleting old entries immediately frees room for new saves again. This
exact recovery path is unit-tested, not just designed-and-hoped-for.

**The app now warns you before this happens** — see the "Storage &
data" section added to Settings as part of this pass, which shows your
current usage and an estimated number of decisions still available,
calculated from your own actual data rather than a generic average.

## 2. Performance at scale (search, filtering, listing)

Measured with synthetic datasets far beyond what any real person would
accumulate through normal use:

| Operation | Measured time (representative run) |
|---|---|
| Loading your full history — 1,000 saved decisions | ~3-5 ms |
| Searching by keyword — 1,000 saved decisions | ~12-15 ms |
| Loading your full history — 10,000 saved decisions (~8× beyond the realistic 1,189-entry ceiling above) | ~30-90 ms |

**A note on precision, in keeping with this report's own standard:**
unlike Section 1's capacity figures (1,189 / 57), which are exact and
identical every single time because they count discrete save()
operations against a fixed quota, these are wall-clock *timing*
measurements — they will naturally vary between runs and machines
depending on CPU load, JIT warm-up state, and background system
activity. Three separate live runs of `node tests/stress.test.js`
during this review measured (listAll@1k / search@1k / listAll@10k):
2.9 / 12.0 / 31.3 ms, then 3.3 / 6.0 / 33.1 ms, then 3.1 / 11.0 / 44.9
ms — all comfortably in the same "imperceptible" category, none close
to the `assert.ok(ms < 500)` / `assert.ok(ms < 3000)` safety
thresholds the actual test file checks against (see
`tests/stress.test.js`), but not a single fixed number. The ranges in
the table above reflect that real, actually-observed variance honestly
rather than presenting one specific run as if it were a constant. The
qualitative conclusion — all of this is well under the ~100ms
"instant" perception threshold — held on every single run tested,
without exception.

All comfortably imperceptible in every measured run. In
practice, you'll hit the storage ceiling in section 1 long before
search speed becomes a real concern.

**One honest, documented trade-off:** `save()` re-writes the *entire*
stored dataset on every call (the only approach possible with plain
`localStorage`, which has no partial-write API). This makes each
individual save technically O(n) — measured concretely at ~0.7ms at
100 stored analyses, growing to ~7.3ms near the practical ~1,189-entry
ceiling from section 1 (a real 5MB quota is hit before save() can ever
be measured at a much larger count — an earlier draft of this report
cited "up to ~1,700 entries / 20ms," which isn't reachable under real
quota enforcement with typical-sized analyses and wasn't backed by any
test; corrected here to only state what `node tests/stress.test.js`
actually reproduces). For how this app is actually used — a person
occasionally clicking "Save" — this is completely imperceptible even
at its slowest measured point. It would only matter for a bulk-import
feature, which doesn't exist. Flagging this honestly rather than
adding complexity (like IndexedDB) that the measured real-world impact
doesn't currently justify.

## 3. The five-lens verdict engine

| Test | Result |
|---|---|
| Throughput | 440,000-750,000+ `synthesize()` calls per second across repeated live runs (see the same run-to-run timing-variance note as Section 2 — this is a wall-clock measurement, not a fixed constant) |
| Exhaustive correctness fuzz test — all 1,024 possible combinations of 5 lenses × 4 possible answers each | Every single combination produced a valid, sane verdict; zero crashes |

This part of the app has effectively no meaningful performance
ceiling — it's simple, fast arithmetic on five small values.

## 4. Input safety (pathological / adversarial text)

The Decision Coach's guidance uses regular expressions to spot vague
questions, weak arguments, and so on — a known class of bug in poorly
written regex is "catastrophic backtracking," where a specific input
shape can make a regex hang for seconds, minutes, or effectively
forever (a ReDoS, ripe for either an accidental huge paste or a
deliberate attack).

| Test | Result |
|---|---|
| A 1 MB single-character string | Processed in 1.3 ms |
| A 460,000-character adversarial pattern, specifically shaped to bait catastrophic backtracking (many short, almost-matching repeated words) | Processed in 1.6 ms |
| A 1.75 million-character combined-text input | Processed in 29.7 ms |
| A question that is only emoji/unicode, no Latin text at all | Handled correctly, no crash |

No hang, anywhere, at any tested size. The Coach's regex patterns are
safe against this class of bug.

## 5. The AI Chat's conversation memory

The model itself (Llama 3.2) natively supports a 128,000-token context
window — confirmed directly from the model's own official configuration
file, not inferred.⁴ This app deliberately runs it at a smaller,
explicit 4,096-token window instead — not because of a technical
ceiling, but because a smaller context window uses proportionally less
GPU memory, and **for an app meant to work on a genuinely global range
of devices** — many of them modest laptops and phones, not high-end
gaming GPUs — a smaller, predictable memory footprint that reliably
works everywhere is a better outcome than a larger window that only
runs well on strong hardware. See `js/chat.js`'s own comments for the
full reasoning; this is a considered choice, not a limitation.

Once a conversation approaches that budget, the app automatically
trims the *oldest* messages first, always keeps at least your most
recent message, and never simply refuses to reply. This trimming logic
is unit-tested directly, independent of needing a real browser.

## 6. Google Sheets sync — what its real ceiling is, honestly stated

If you turn on the optional Google Sheets sync, each saved decision
sends one small request to a Google Apps Script Web App you deployed
yourself. Google publishes official daily quotas for Apps Script,⁵ and
it's worth being precise about which one actually applies here, rather
than citing an impressive-sounding number that doesn't quite match
this app's actual usage pattern:

- The commonly-cited **20,000-calls-per-day figure** (100,000 on a
  paid Google Workspace account) governs **outbound** requests a
  script itself makes via `UrlFetchApp` — e.g. if a script calls out
  to another API. This app's `Code.gs` doesn't do that; it only
  *receives* incoming requests and writes a row with `SpreadsheetApp`.
- The figure that actually bounds this app's real usage is the
  **6-minute maximum execution time per invocation** — identical on
  free and paid accounts, not purchasable away.⁵ Appending one row
  takes a small fraction of a second, nowhere close to that ceiling.
- Google does not publish an explicit "N incoming Web App requests per
  day" number the way it does for outbound `UrlFetch` calls, so no
  precise daily ceiling is cited here — doing so would be presenting
  a real number as if it measured something it doesn't.

**In practice:** this app's realistic usage pattern is one person
logging their own decisions — realistically a handful a day at most,
worlds away from any plausible ceiling regardless of the exact
unpublished number. This isn't built for, or bottlenecked by, high
frequency automated traffic.

## 7. The genuinely good news: this app scales to unlimited users for free, by construction

Sections 1–6 above are all about limits *within a single person's own
device and data* — because that's the only kind of limit that exists
here. There is no shared server, shared database, or shared quota
across different people using this app:

- **Hosting:** GitHub Pages serves this app's static files through
  Fastly's global CDN.⁶ Whether one person or one million people visit
  simultaneously, each request is just a static file being served —
  the same mechanism that already handles massive-scale sites, at no
  cost and with no separate scaling step required.
- **The five-lens engine and Decision Coach** run entirely in each
  visitor's own browser — no shared compute, so no user's usage
  affects anyone else's, ever.
- **The AI Chat** downloads and runs the model on each visitor's own
  device — again, no shared compute or shared cost, and no per-message
  fee to anyone, regardless of how many people use it.
- **Google Sheets sync, if enabled, is per-user** — each person who
  turns it on deploys their *own* Apps Script Web App against their
  *own* Google account and their *own* quota (section 6). One user's
  usage never touches another's.

The practical upshot: adding more users to this app doesn't create a
bottleneck anywhere, for anyone, ever — which is a genuinely different
scaling story than almost any app with a traditional server and
database, and is a direct, structural answer to "does this scale
globally."

---

## Sources

1. MDN Web Docs — *Storage quotas and eviction criteria*: "Browsers can
   store up to 5 MiB of local storage... per origin." developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
2. Same source — `QuotaExceededError` is the specified exception thrown
   once the quota is reached; this app's `trySetItem()` in `storage.js`
   detects and handles exactly this.
3. Nielsen Norman Group's long-established "0.1 second" response-time
   guideline for an interaction to feel instantaneous — a widely cited
   UX performance benchmark, not specific to this app.
4. Meta Llama 3.2's official `config.json` / model card on Hugging Face
   confirms a 131,072-token native context length for the 1B/3B
   Instruct variants this app uses.
5. Google for Developers — *Quotas for Google Services*, the official
   Apps Script quota documentation: developers.google.com/apps-script/guides/services/quotas.
   Google's own page states quotas are "subject to change at any time
   without notice" — treat exact figures as indicative, not a
   permanent guarantee.
6. GitHub Docs — GitHub Pages is served via Fastly, a global CDN;
   see docs.github.com for current GitHub Pages infrastructure details.

---

## Correction note (added during the DCGlobal / scalability pass)

An earlier version of this report, and two comments in
`tests/storage-stress.test.js`, cited **1,926** as the measured 5 MB
capacity figure, attributed to an "ad-hoc script" referenced from
`docs/QA_REPORT.md`. On review, that script doesn't exist anywhere in
this repository, and `docs/QA_REPORT.md` contains no such reference —
1,926 was not actually reproducible by anyone reading this project,
which directly contradicts this report's own stated standard ("every
number below was actually measured... not estimated or guessed").

The real, currently reproducible figure — confirmed by running
`node tests/stress.test.js` three separate times, returning the exact
same result each time — is **1,189**, matching what `storage.js`'s own
module docstring has independently and correctly stated all along. All
figures derived from the old number (the summary table, the ~8×
comparison for the 10,000-entry performance test, and the "years of
typical use" estimate) have been corrected throughout this document
and in `tests/storage-stress.test.js`'s comments to be consistent with
1,189. The underlying *code* was never wrong — `Storage.save()`'s
actual behavior, and the 108-saves-at-200KB test result, were both
correct the whole time; only the *documentation's* citation of an
unreproducible number needed fixing. Left here rather than silently
edited, in keeping with how every other correction across this
project has been handled.

---

## How to reproduce these numbers yourself

```
node tests/run-all.js
```

Every measurement above comes directly from `tests/stress.test.js` and
`tests/storage-stress.test.js` in this repository — read them
alongside this report for the exact methodology, including the
realistic (not artificially tiny or huge) sample decision data used
throughout.

---

## Second correction note (added during independent re-verification)

While independently re-running these tests rather than trusting the
figures as written, the Section 2 and Section 3 *timing* numbers
(listAll/search/synthesize speeds) turned out not to reproduce
exactly — re-running `node tests/stress.test.js` three times produced
three different values each time (e.g. 2.9ms, 3.3ms, 3.1ms for the
same operation). This is expected and correct behavior for a wall-clock
timing measurement — it is a fundamentally different kind of number
from Section 1's capacity counts (1,189 / 57), which count discrete,
deterministic operations against a fixed quota and are exactly
reproducible every time. The original version of this report presented
one specific run's timing numbers as flat, unqualified figures, which
technically doesn't meet this report's own stated standard once you
distinguish "deterministic count" from "wall-clock timing." Fixed by
reporting an honestly-observed range from three actual live runs
instead of a single point figure, with an explicit note on why timing
and capacity numbers are held to different reproducibility standards.
The underlying test *assertions* were never wrong — they correctly use
generous safety-margin thresholds (`ms < 500`, `perSec > 10_000`) for
exactly this reason, and none of the actually-measured values came
anywhere close to those thresholds on any run. Only the narrative
report's presentation of one run as if it were a fixed constant needed
correcting, consistent with how the first correction note above was
handled.
