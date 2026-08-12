# Deploying Decision Compass

This is a static site — no build step, no server, no `npm install`.
Everything here is exactly what gets served. That makes deployment
genuinely just "put these files somewhere that serves static files over
HTTPS," but there are two real setup steps worth walking through
carefully: getting it onto **your** GitHub Pages, and (optionally)
connecting **your** Google Sheet.

---

## Part 1 — GitHub Pages (required)

You're deploying to `https://kabaa01.github.io/DCGlobal/`, using a
repository named **`DCGlobal`**. GitHub Pages has two different modes
depending on the repo name, and they produce different URLs:

### Recommended — project page under the repo name `DCGlobal`
This is the setup these docs assume from here on:

1. Create a new repository named exactly `DCGlobal`.
2. Copy every file from this folder into that repo's root (so
   `index.html` sits at the repo root, not inside a subfolder).
3. Commit and push to the `main` branch.
4. In **Settings → Pages**, set source to the `main` branch, root
   folder.
5. Wait 1-2 minutes, then visit `https://kabaa01.github.io/DCGlobal/`.

### Alternative — make it your main site instead (`kabaa01.github.io`)
If you'd rather Decision Compass replace your GitHub Pages homepage
entirely (so it lives at the bare `https://kabaa01.github.io/` with no
`/DCGlobal/` in the URL), use a repository named exactly
`kabaa01.github.io` instead and follow the same steps above. Only the
repository name changes — everything else about the app is identical
either way.

**Both options work identically otherwise** — every path in this
project (`manifest.json`, `service-worker.js`, all `<link>`/`<script>`
tags, every JS import) deliberately uses **relative** paths, never a
leading `/`, specifically so it works correctly under a project
subpath like `/DCGlobal/` without any changes.

### The simplest possible push, if you're not comfortable with git commands
GitHub's own web UI lets you drag-and-drop files directly:
1. Create the repository on github.com, named `DCGlobal` (empty, no README).
2. Click **"uploading an existing file"** on the empty repo page.
3. Drag the entire contents of this folder in (keeping the folder
   structure — `js/`, `css/`, `icons/`, etc. as subfolders).
4. Commit directly to `main`.
5. Turn on Pages as above.

### Verifying it actually deployed correctly
Once live, open the page and check:
- The five-lens wizard loads and you can step through all 3 steps.
- **Settings → Theme**: switching to Dark/High-contrast actually
  changes the page (confirms `applyTheme()` ran on load).
- Refresh the page while offline (DevTools → Network → "Offline," then
  reload) — the app shell should still load. This confirms the service
  worker registered and cached correctly; it can take one normal
  online visit first before this works, since the service worker needs
  its first `install` event to populate the cache.
- **AI Chat tab**: pick a model size, click "Load AI model," and
  confirm it actually downloads and you can send a message. This is
  the one piece that genuinely could not be tested before you deploy
  it (no browser/GPU in the build environment) — see
  `docs/QA_REPORT.md` for exactly what was and wasn't verifiable
  beforehand.

---

## Part 2 — Google Sheets sync (optional, ~2 minutes)

Skip this entirely if you're happy with everything saving locally in
the browser only (which is the default, and works fully without this).

1. Create a new Google Sheet (or open an existing one you want
   decisions logged into) at [sheets.google.com](https://sheets.google.com).
2. **Extensions → Apps Script**. This opens a script editor bound to
   that specific Sheet.
3. Delete whatever's in the default `Code.gs` file, and paste in the
   **entire contents** of this project's `apps-script/Code.gs`.
4. Click **Deploy → New deployment**.
5. Click the gear icon next to "Select type" and choose **Web app**.
6. Set:
   - **Execute as:** Me (your own account)
   - **Who has access:** Anyone
   (This sounds broader than it is — "Anyone" means anyone with the
   exact secret URL can POST a row to this one specific script action;
   it does not expose your Sheet, your Drive, or anything else about
   your account. See the comment at the top of `Code.gs` for the full
   reasoning.)
7. Click **Deploy**. The first time, Google will ask you to authorize
   the script — this is normal (it's a script you just wrote,
   accessing a Sheet you own).
8. Copy the **Web app URL** it gives you. It looks like:
   `https://script.google.com/macros/s/AKfycb.../exec`
9. In Decision Compass: **Settings → Google Sheets sync**, paste that
   URL, click **Test connection**. You should see a confirmation and a
   test row appear in a new "Decisions" tab in your Sheet (safe to
   delete that row).
10. Click **Save**. From now on, saving any analysis also pushes it to
    your Sheet.

### If "Test connection" fails
The error message in the app is written to tell you the actual likely
cause, but the two most common issues:
- **"Only myself" was selected instead of "Anyone"** for who has
  access — the app's browser JS is calling this URL directly, so it
  needs to be reachable without you being logged in at that moment
  from that context.
- **You copied the wrong URL** — make sure it's the `/exec` Web App
  URL from the Deploy dialog, not the Apps Script editor's own URL
  (which looks similar but won't work — the giveaway is the editor URL
  doesn't end in `/exec`).

### Redeploying after you edit Code.gs
If you ever change `Code.gs`, you need **Deploy → Manage deployments
→ Edit (pencil icon) → New version → Deploy** for changes to take
effect — simply saving the script file does not update the live Web
App URL's behaviour.

---

## Browser requirements

| Feature | Requirement |
|---|---|
| Core app (wizard, Coach, history, settings) | Any modern browser — works everywhere, no exceptions |
| Installable as an app / offline use | Any browser supporting Service Workers (effectively all modern browsers) |
| AI Chat | A browser with **WebGPU** — currently Chrome/Edge (desktop and Android) reliably; Safari and Firefox support is landing but was inconsistent as of when this was built. The app detects this and shows a clear message rather than silently failing if WebGPU isn't available — every other tab still works fully. |

---

## Updating the app later

Since there's no build step, updating is just: edit the files, commit,
push. One thing to know: the service worker's `CACHE_VERSION` constant
in `service-worker.js` (currently `"decision-compass-v2"` — it was
bumped from v1 during this project's stress-testing/i18n update, since
that update changed cached files) needs to be bumped again — to
`"decision-compass-v3"`, then `v4`, and so on — any time you change any
cached file, or returning visitors' browsers will keep serving the old
cached version instead of picking up your changes. Check the actual
current value in `service-worker.js` itself before you bump it, rather
than trusting the exact version number quoted here, since this note
can go stale the same way the exact number itself did once already.
This is standard service-worker cache-busting behaviour, not specific
to this project.
