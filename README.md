<div align="center">

# ICSE Class X Resources

**A fast, glassy library of ICSE Class 10 papers, specimen papers, notes and solutions.**
Read every PDF in the browser, run a timed exam on any paper, and manage it all from a hidden admin page.

[**icse.shekharjha.tech**](https://icse.shekharjha.tech) &nbsp;·&nbsp; Plain HTML, CSS and JavaScript &nbsp;·&nbsp; Hosted on Cloudflare Pages &nbsp;·&nbsp; No framework, no database

</div>

---

## Contents

1. [Features](#features)
2. [Project layout](#project-layout)
3. [How it fits together](#how-it-fits-together)
4. [Deploying on Cloudflare Pages](#deploying-on-cloudflare-pages)
5. [Adding resources](#adding-resources)
6. [The admin page](#the-admin-page)
7. [Timed exam mode](#timed-exam-mode)
8. [Settings reference](#settings-reference)
9. [Data reference](#data-reference)
10. [Search and Google](#search-and-google)
11. [Accounts and sync](#accounts-and-sync)
12. [Student Hub: leaderboards and duels](#student-hub-leaderboards-and-duels)
13. [Running locally](#running-locally)
14. [Troubleshooting](#troubleshooting)

---

## Features

| For students | For Me |
| --- | --- |
| **Smart search.** Type "ICSE Computer paper 2025" and the right filters switch on by themselves. | **Hidden admin** at `/admin`: upload, edit, drafts, bulk edit, undo, JSON backup. |
| **Multi-select filters** for class, subject, type and year. Pick everything and it resets to All. | **Autoread on upload.** Subject, type and year from the file name, keywords, a description, time allowed, total marks and marking scheme page from the PDF. |
| **Sorting:** Latest year (default, newest year first), Oldest added, Most downloaded. | **Every change is one Git commit**, so Cloudflare Pages redeploys on its own and Undo is one click. |
| **In-page PDF reader** with zoom, page jump, fullscreen, pinch and swipe. A chapterwise question bank also gets a collapsible **Contents** sidebar, built automatically from its own text. | **SEO built at deploy time:** a page for every subject, type, year and paper, plus a sitemap. |
| **Timed exams** with reading time, a countdown, a beep, History and scores. The marking scheme stays hidden until time is up. | **Per-subject exam defaults** for writing time and total marks, editable in the admin. |
| **Bookmarks, share links, QR codes, WhatsApp share** and a "Report an error" button. **Free accounts** (email or Google, needed to download) sync bookmarks, history, progress and theme, with a "Continue where you left off" row. | **Download, open and timed exam counters** kept in your own Firebase project (two small Firestore documents), shown on every card. |
| **Countdown to ICSE 2027**, read from the server clock, so a wrong phone clock cannot change it. | **Light and dark mode** on the site and the admin. They follow the device until you pick one. |
| **Student Hub** (`/acc/`): Daily, Weekly, Monthly and All-Time **leaderboards** and async 1v1 **paper duels** (a private link or the public Stranger Lobby). | **Arena tab** in the admin: see the boards, open lobby and recent duels, remove entries, prune stale ones. **Analytics tab** for Google Analytics numbers. |

```text
.
├── index.html                 The library page (served at the site root)
├── about/index.html           About page, also the shell for generated paper pages
├── acc/index.html             Student Hub: account, leaderboards, duels
├── auth/action/index.html     Page for email links (verify, reset password)
├── admin/index.html           The admin console (served at /admin)
├── data/
│   ├── resources.json         Subjects, types, every resource, exam defaults
│   └── exams.json             The exam countdown (date, time, label)
├── pdfs/                      The PDF files (kept in the repo, not in zip copies)
├── assets/
│   ├── css/style.css          All public styles, light and dark
│   ├── css/acc.css            Student Hub styles (phone layout included)
│   ├── css/admin.css          Admin-only styles, including the Arena tab
│   ├── js/config.js           Site settings. Edit this one most often
│   ├── js/app.js              Search, filters, sorting, cards, bookmarks, share, History
│   ├── js/viewer.js           The PDF reader
│   ├── js/exam.js             Timed exam mode, and the PDF reading shared with the admin
│   ├── js/theme.js            Light / dark switch
│   ├── js/account.js          Sign up, log in, log out and the sync of bookmarks, history, progress, settings, duels, leaderboard totals
│   ├── js/acc.js              Student Hub: leaderboards, duels, lobby
│   ├── js/counter.js          Download, open, exam and live-viewer counters, paper requests, poll
│   ├── js/compare.js          Side-by-side compare for question banks
│   ├── js/nav.js              Top bar and menu
│   ├── js/action.js           The email-link page (verify, reset, undo email change)
│   ├── js/paper-page.js       Buttons on generated paper pages
│   ├── js/analytics.js        Google Analytics loader and the account_status property
│   ├── js/firebase-config.js  Your Firebase keys (paste them here to turn accounts on)
│   ├── js/theme-boot.js       Sets the theme before first paint (admin)
│   ├── js/admin.js            The admin console
│   ├── js/admin-gh.js         GitHub client (reads and commits through the API)
│   ├── js/admin-keywords.js   Keyword and description suggestions
│   ├── js/admin-arena.js      The Arena tab: leaderboards, lobby, duels
│   ├── js/admin-analytics.js  The Analytics tab
│   ├── js/admin-config.js     Admin settings: repo, branch, allowed users
│   ├── vendor/                PDF.js, the QR library and a small Firebase build, self-hosted
│   ├── og.jpg                 Share image for WhatsApp and social previews
│   └── beep.mp3               Exam start, writing start and time-up sound
├── functions/pdfs/[[path]].js  Cloudflare function that serves /pdfs/ (blocks plain direct links, see Good to know)
├── scripts/
│   ├── build-seo.js           Runs on every deploy: landing pages and sitemap
│   └── check-links.js         Checks every PDF path in resources.json exists
├── firestore.rules            Security rules for the whole database (publish in Firebase; see Student Hub)
├── _headers                   Cloudflare Pages: security and cache headers
├── _redirects                 Cloudflare Pages: the /resource redirects
├── robots.txt                 Keeps /admin out of search, points to the sitemap
└── favicon.svg
```

---

## How it fits together

```text
 I (admin page) ──token──▶ GitHub repo, branch "website" ──auto deploy──▶ Cloudflare Pages
                                   │                                          │
                         data/resources.json + pdfs/                 node scripts/build-seo.js
                                                                               │
 Student's browser ◀── static files, landing pages, sitemap.xml ◀─────────────┘
```

- **No backend.** The site is static files. The admin talks to GitHub directly from the browser.
- **One commit per action.** Uploading, editing or deleting commits the PDF and `resources.json` together. Commits start with `[admin]`, which is how Undo finds them.
- **The build adds SEO, nothing else.** `build-seo.js` regenerates landing pages, paper pages, `sitemap.xml` and the crawlable links on `index.html` at deploy time. None of it is committed, and if it fails the plain site still deploys.
- **Without an account, exam history and bookmarks live in the visitor's browser** and do not sync between devices. With an account (optional), they follow the student everywhere. See [Accounts and sync](#accounts-and-sync).

---

## Deploying on Cloudflare Pages

The project is a **Pages** project connected directly to the GitHub repo.

| Setting | Value |
| --- | --- |
| Production branch | `website` |
| Build command | `node scripts/write-firebase-config.js && node scripts/build-seo.js` |
| Build output directory | `/` |
| Root directory | `/` (leave blank unless the site is in a sub-folder) |
| Environment variable | `SITE_URL = https://icse.shekharjha.tech` (used by `build-seo.js` for canonical links and the sitemap) |
| Custom domain | `icse.shekharjha.tech`, added under the Pages project's **Custom domains** tab |

**Domain (registered on get.tech, DNS kept at get.tech)**

The domain's nameservers stay with get.tech — only the DNS records were changed, Cloudflare is not the authoritative DNS for the zone. This works because `icse.shekharjha.tech` is a subdomain, which can simply be a `CNAME`:

1. In the Cloudflare Pages project, open **Custom domains** → **Set up a custom domain** → enter `icse.shekharjha.tech`. Cloudflare shows a `CNAME` target (your project's `*.pages.dev` address) to add at the DNS provider.
2. At get.tech's DNS records page (not nameservers), add a `CNAME` record: host `icse`, value the `*.pages.dev` target Cloudflare gave you.
3. Back in Cloudflare Pages, the custom domain moves from "Pending" to "Active" once it detects the record and issues the SSL certificate — usually within minutes, sometimes up to a few hours depending on get.tech's DNS propagation.
4. If anything stays stuck on "Pending" for a long time, double check the record at get.tech is a `CNAME` (not an `A` record) and that get.tech isn't proxying or caching DNS responses.

(Note: a bare root/apex domain, e.g. `shekharjha.tech` itself with no subdomain, generally can't use a `CNAME` — that would need either Cloudflare-managed nameservers or get.tech's ALIAS/ANAME support, if it has one. Not a concern here since the site lives on the `icse` subdomain.)

**Redirects and headers**

Cloudflare Pages reads `_redirects` and `_headers` from the repo root automatically — no dashboard configuration needed. `/about`, `/admin`, `/privpol`, `/tos` and `/auth/action` are real folders with their own `index.html`, so Cloudflare serves them at those clean paths without any rewrite rule.

`_redirects`:

| Type | From | To |
| --- | --- | --- |
| Redirect | `/resource` | `/` |
| Redirect | `/resource/*` | `/*` |

`_headers`:

| Path | Header |
| --- | --- |
| `/admin`, `/admin/*` | `X-Robots-Tag: noindex, nofollow, noarchive` and `Cache-Control: no-store` |
| `/assets/*` | `Cache-Control: public, max-age=300, must-revalidate` |
| `/data/*` | `Cache-Control: public, max-age=60` |
| `/pdfs/*` | `Cache-Control: public, max-age=3600` |
| `/sitemap.xml` | `Cache-Control: public, max-age=3600` |

Because assets are cached for five minutes, a change can take a few minutes to show on a device that already loaded the site. A hard refresh skips the wait.

**Keeping the keys out of Git on Cloudflare Pages:** add `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` (and optionally `GOOGLE_ONE_TAP_CLIENT_ID`) as environment variables on the Pages project (Settings → Environment variables, for the Production environment). The build command already runs `write-firebase-config.js` first, which fills them into `firebase-config.js` at build time.

---

## Adding resources

**Easiest: the admin page.** Open `/admin`, choose a PDF, check the filled-in fields, press **Publish**. See [The admin page](#the-admin-page).

**By hand:**

1. Put the PDF in `pdfs/`.
2. Add one entry to `resources` in `data/resources.json`:

```json
{
  "id": "maths-2025-specimen-paper",
  "title": "ICSE SPECIMEN 2025 Mathematics",
  "subject": "maths",
  "class": "X",
  "type": "Specimen Papers",
  "year": 2025,
  "file": "/pdfs/maths-2025-specimen-paper.pdf",
  "pages": 20,
  "size_kb": 1180,
  "added": "2026-10-11",
  "downloads": 0,
  "description": "Specimen paper and marking scheme of Mathematics.",
  "tags": ["specimen paper", "maths", "2025"]
}
```

Rules of thumb: `id` becomes the share link (`/?file=maths-2025-specimen-paper`), so keep it short, lowercase and hyphenated. `subject` must match a subject `id`, and `type` must be one of the `types`. When more than one `class` exists, a Class filter appears by itself.

---

## The admin page

Open `icse.shekharjha.tech/admin`. It is not linked from the site and is hidden from search (a `noindex` tag, an `X-Robots-Tag` header and `robots.txt`).

### Signing in

1. GitHub, Settings, Developer settings, **Fine-grained personal access tokens**, Generate new token.
2. Repository access: **Only select repositories**, pick `jhakumarshekhar11/icse`.
3. Permissions, Repository: **Contents: Read and write**. Leave the rest.
4. Choose a short expiry (30 days), generate, paste it into the sign-in box.

Only accounts listed in `allowedUsers` (in `admin-config.js`) are accepted. The token stays in that browser tab and is cleared on sign out, tab close or 30 idle minutes. Revoke it on GitHub if a device is lost.

> **Why not a password?** Anything checked inside a web page can be read from the page source, so it would not protect the repository. The GitHub token is the real lock.

### What it does

| Tab | What I can do |
| --- | --- |
| **Upload** | Drop a PDF. Subject, type, year and title are guessed from the file name. Keywords, a one-line description, time allowed, total marks and the marking scheme page are read from the PDF. A live preview shows the card. **Publish** or **Save as draft**. |
| **Library** | Search, filter by subject, type, year or status (**Clear filters** resets them), sort by update, upload order or site order. Shows 60 papers at a time with **Show more**. Preview in the reader (with a Cancel button), edit, delete, or select several for bulk edit and delete. Edit and Delete stay visible at the right edge. A **Timer** badge marks papers that get a timed exam: *auto* means time, marks and marking scheme are read from the PDF when a student starts, *fixed* means you set them. |
| **Subjects and types** | Add, rename and recolour subjects (with numeric and alpha codes), manage types, and set **Timed exam defaults** per subject. Use the arrows to **reorder**. A subject or type that papers still use has a **Move…** button that sends its papers elsewhere in one commit, after which it can be removed. A mistake in a field outlines that field and jumps to it. |
| **Upload, bulk** | The Upload tab also has **Bulk upload**: queue many PDFs of one type, check each row, then publish or save them all as drafts in one commit. |
| **Activity** | Recent uploads and the Git history, with links to each commit, the ads poll result, and the newest 100 missing-paper requests. Each request has **Upload this paper** (opens the upload form with subject and year filled in), **Copy** and **Hide**. Hide is remembered in this browser only, because the rules do not allow deleting requests. |
| **Analytics** | Google Analytics numbers. See [Analytics page](#analytics-page). |
| **Arena** | The Student Hub's leaderboards, open lobby and recent duels. See [Student Hub](#student-hub-leaderboards-and-duels). |

The top bar has **Undo last change** (reverts the latest `[admin]` commit as a new commit, nothing is erased), **Export JSON** (a backup of `resources.json`), the **Theme** button and Sign out.

### Good to know

- **Tabs have addresses** (`/admin/#library`). Back, refresh and bookmarks work, and signing in again returns you to the tab you were on. A dot on a tab means it holds changes that are not saved yet.
- **When is it live?** After every save, a chip in the header shows **Deploying…** and turns to **Live on the site ✓** once the public site serves your change. After 8 minutes without it, the chip says so; check the deployment in Cloudflare Pages.
- **Idle sign-out** always warns for 30 seconds first ("Still there?") with a button to stay signed in, whether or not anything is unsaved.
- **Messages.** Confirmations disappear after a few seconds; problems stay about 9 seconds. Tap any message to dismiss it.
- **Forms point at the problem.** In the upload and edit forms the fields that block saving are outlined, and Publish jumps to the first one. Warnings in the "Publish with warnings?" box have a **Fix** button. Fields guessed from the file name are marked "from file name" until you edit them. Choosing several PDFs while a single form is half filled asks before switching to bulk upload, and **Suggest from PDF** and **Read from the PDF** ask before replacing a description or exam settings you set yourself.
- **Delete** explains that shared links break and that the paper leaves students' saved lists, and offers **Move to drafts** as the safer choice.
- **Drafts** are hidden from the public list, but the PDF is still reachable by its direct address. Never put anything private in a draft.
- **Replacing a PDF** saves it under a new name (`-v2`, `-v3`) so old caches never serve the wrong file, and deletes the old one.
- **Branch:** the admin commits to the branch in `admin-config.js` (`website`). If it ever commits to `main`, that file has the wrong `branch`.
- **Large files:** the limit is `maxPdfMB` (25 MB). GitHub itself stops at 100 MB.
- **Two people (or two tabs) editing.** Subjects and types, tiers and the Upload list are checked against the newest copy on GitHub when you save. If someone changed them since you opened the tab, the save is refused with a message instead of overwriting their work: reload and redo the change.
- **Link names and file names.** A new resource cannot take a link name whose PDF path is already in use, including the `-v2` names that replacing a PDF creates, so it can never overwrite another paper's file.
- **Renaming a type that has a timer.** Timed exams, the no-marking-scheme rule and automatic titles are tied to the type names in `config.js` (`exam.types`, `exam.noSchemeTypes`, Specimen and Previous Year Papers). Renaming or removing one asks for confirmation, because papers of that type lose their timer until `config.js` is updated to match.
- **Bulk edit** clears a paper's timer settings if you move it to a type that has no timer, and its marking scheme page if the new type has no marking scheme.
- **The token lives in sessionStorage** (this tab only). Keep the site free of third-party scripts, as the security policy does, because anything that runs on the page could read it.

---

## Analytics page

The admin **Analytics** tab shows your Google Analytics 4 numbers: visitors right now (last 30 minutes), visits over a chosen period compared with the period before, visitors per day, signed in against guest visitors, new sign ups and log ins, countries, devices, where visits come from, and the most opened papers.

It reads Google directly from your browser. There is no server and no secret key on the site: you press **Connect Google Analytics**, sign in with Google, and get an access token that lasts about an hour. The token is kept for that browser tab only (sessionStorage), so a refresh keeps the numbers on screen, and it is dropped when you press Disconnect or sign out of admin. This browser also remembers (in localStorage, with no token) that you allowed Analytics, and uses the Google account you are signed in with on the site as a hint, so the next time the button reads **Continue as your@email** and needs one tap. If the browser allows it, the tab reconnects by itself when you open it. **Disconnect** forgets this and revokes Google's access.

**One-time setup** (the tab shows the same steps):

1. Copy the numeric **Property ID** (Analytics, Admin, Property details) into `assets/js/admin-config.js` as `analytics.propertyId`.
2. In Google Cloud Console (the Firebase project works), enable **Google Analytics Data API**.
3. OAuth consent screen: External, add yourself under Test users. Testing mode is fine.
4. Credentials, OAuth client ID, **Web application**, Authorised JavaScript origin `https://icse.shekharjha.tech`. Copy the Client ID into `admin-config.js` as `analytics.clientId`.
5. For the signed in / guest split: Analytics, Admin, Custom definitions, **Create custom dimension**, name `Account status`, scope **User**, user property `account_status`. It fills in from the day you create it.

**What the site sends to Analytics:** `analytics.js` sets a user property `account_status` (`signed_in` or `guest`), and `account.js` sends the standard `sign_up` and `login` events with a `method` (`google` or `email`). Never an email, name or account id. Sign ups before you deployed this are not counted, and the page cannot show the total number of accounts ever created (that lives in Firebase, which the browser cannot list).

The admin page's security policy (`<meta http-equiv="Content-Security-Policy">` in `admin/index.html`) allows Google's sign-in script and `analyticsdata.googleapis.com` for this tab only.

## Open and timed exam counts

Every card shows three small numbers in its footer: **downloads**, **opens** and, on papers that get a timer, **timed exams taken**.

| Count | When it goes up |
| --- | --- |
| Downloads | Every click on a Download button (unchanged). |
| Opens | A paper is opened in any way: the Read button, a share link or `?file=` address, Resume on *Continue where you left off*, a timed exam, the second paper picked in Compare, a Download click, or a visit to the paper's own page. **Once per paper per browser tab session**, so reloading or reopening the same paper does not inflate it. |
| Timed exams | A timed exam is started on the paper (the moment the reading or writing time begins). Cancelling later does not take it back. |

How it is stored: one Firestore document, `stats/activity`, with a field per paper and kind: `o-<paper id>` for opens and `e-<paper id>` for exams. The library reads it once (cached for `counter.cacheMinutes`, like the downloads). Each count is one write that adds exactly 1 to one field, the same shape as the download counter.

**One-time setup:** publish the updated `firestore.rules` (it adds a `stats/activity` block next to `stats/downloads`; the first count creates the document by itself, no seeding needed). Until then the cards simply show 0 for opens and exams.

`resources.json` may carry optional starting values, `"opens": 0` and `"exams": 0`, like `downloads`. Live counts are added on top.

---

## Timed exam mode

Every paper type listed in `exam.types` gets a **Timed exam** button on its card, in the reader and on its own page.

**Signed-in students only.** The button stays visible and enabled for everyone, so a guest can always see that exam mode exists. Pressing it as a guest shows a welcoming sign-up prompt instead of the real setup dialog, explaining what an account unlocks (reading time and hidden marking schemes, exam history and scores, synced across devices), with **Create free account**, **I already have an account** and **Maybe later**. This only applies on deployments that actually have accounts turned on (`firebase-config.js` filled in); on a deployment with no accounts at all, there is nowhere to sign up, so exam mode stays open to everyone there, exactly as before.

### What a student sees

1. Press **Timed exam**. The dialog shows the **writing time** (adjustable), the fixed **total marks**, an optional **reading time** and a beep switch.
2. A timer chip counts down. It turns amber at 10 minutes and red at 5, with a message at 30, 10, 5 and 1 minutes.
3. The timer keeps running if the paper or page is closed. A banner on the library page brings the student back.
4. When time is up, or the student presses **Finish**, the marking scheme unlocks and the attempt is saved to **History** with a score box.

### Where the time and marks come from

For each setting, the first of these that exists wins:

| Priority | Time | Total marks |
| --- | --- | --- |
| 1. Set on the paper (admin Edit sheet or `resources.json`) | `minutes` | `marks` |
| 2. Read from the PDF's first two pages | "Time allowed: Two hours", "(Two hours)", "Two and a half hours", "2½ hours", "150 minutes" | "Maximum Marks: 80", "Max. Marks – 80", "Full Marks: 80" |
| 3. Subject defaults saved in the admin (`examDefaults`) | per subject | per subject |
| 4. `config.js` | `exam.minutes` | `exam.maxMarks` |

The **total marks cannot be changed by the student**. The score box has only a "marks scored" field, and marks above the total are refused.

### The marking scheme

- **Specimen papers from `exam.schemeFromYear`** (2025) carry the marking scheme at the end of the same PDF. When an exam starts, the reader finds the first page (from page 2) whose opening text contains a word from `exam.schemeWords`, then hides that page and everything after it. The Download and Share buttons are switched off for that paper until the exam ends.
- **Previous year papers have no marking scheme.** The types in `exam.noSchemeTypes` are never scanned or locked, and a stray `msFrom` on them is ignored. In the admin their marking scheme setting is switched off.
- This is self-discipline, not proctoring. The PDF address itself is public.

### Overrides on a paper

```json
"minutes": 150,    // writing time in minutes
"marks": 100,      // total marks
"msFrom": 13       // marking scheme starts on page 13  (0 = this paper has none)
```

### In the admin

- **Edit sheet, "Timed exam" box** (paper types only): writing time, total marks and the marking scheme page. Empty boxes are worked out by the site when an exam starts. **Read from the PDF** refills them.
- **Autoread on upload** fills the same boxes from the file. Check them against the paper.
- **Library:** a **Timer** badge. Green means time and marks are both fixed on the paper, blue "auto" means the site works them out. Hover for details. The status filter has **Has a timer**.
- **Subjects and types, "Timed exam defaults":** writing time and total marks per subject.

### History, sound and screen

- **History** (top bar pill) lists every finished attempt with its score bar. Cancelled exams are not saved. An exam that ends while the page is closed is saved when the page next opens.
- **Beep:** put your sound at `assets/beep.mp3` (or change `exam.beep.src`). Students can switch it off in the start dialog.
- **Screen:** `exam.keepAwake` keeps a phone screen on while an exam runs.

### Checking every paper at once

Paste into the browser console on the live site to see what the scan finds for each 2025+ specimen paper:

```js
const list = (await (await fetch('/data/resources.json')).json()).resources
  .filter(r => r.type === 'Specimen Papers' && r.year >= 2025);
for (const r of list) {
  const doc = await pdfjsLib.getDocument(r.file).promise;
  const i = await Exam.info(doc);
  console.log(r.id, '| time', i.minutes || 'not found', '| marks', i.marks || 'not found',
    '| scheme from', (await Exam.detect(doc)) || 'NOT FOUND');
}
```

---

## Settings reference

### `assets/js/config.js` (site)

| Setting | What it does |
| --- | --- |
| `dataUrl`, `basePath` | Where the resource list lives, and the site's public path (`/`). |
| `portfolioUrl`, `notice` | The back link and the footer line. |
| `reportEmail` | Where "Report an error" emails go. |
| `newDays` | A resource is **New** for this many days. |
| `tiers` | Download badges, lowest first: `id`, `name`, `min` (downloads). Default: sixteen tiers from The Null Pointer (5+) to while(true) { Centum(); } (200+). A card shows only the highest tier it has reached; each tier has a colour and a tooltip. |
| `counter` | Download, open and exam counters: `enabled`, `doc` (the Firestore document for downloads, default `stats/downloads`), `activityDoc` (opens and exams, default `stats/activity`), `cacheMinutes`, `shards`. Needs the rules in `firestore.rules.counter`. Failed counts are retried 3 times. If counts still go missing in busy periods (exam season), set `shards` to e.g. 5 and allow the extra documents `stats/downloads-1` to `stats/downloads-4` in the same rules (copy the rule for `stats/downloads` to `match /stats/{doc}` limited to those names). With `shards: 1` nothing changes. |
| `subjectOrder` | Order of subjects (by id) when no filter or search is active. |
| `quickSearches` | The suggestion chips under the search bar. |
| `exam.types` | Types that get a timed exam. |
| `exam.minutes` | Writing time per subject id, plus `default`. |
| `exam.readingMinutes` | Optional reading time before writing starts (`0` removes it). |
| `exam.schemeFromYear` | Specimen papers from this year have a marking scheme at the end. |
| `exam.noSchemeTypes` | Types that never have a marking scheme. Default: Previous Year Papers. |
| `exam.schemeWords` | Words that mark the first page of a marking scheme. |
| `exam.maxMarks` | Total marks when a paper does not state them: a number, or `{ default: 80, computer: 100 }`. |
| `exam.keepAwake`, `exam.beep` | Screen wake lock, and the sound file and its default. |

### `assets/js/admin-config.js` (admin)

| Setting | What it does |
| --- | --- |
| `owner`, `repo`, `branch` | The repository and branch the admin commits to. |
| `allowedUsers` | GitHub accounts allowed to sign in. |
| `basePath`, `dataPath`, `pdfDir` | Where the site, the data file and the PDFs sit in the repo. |
| `maxPdfMB`, `idleMinutes` | Upload size limit, and auto sign-out time. |
| `commitPrefix` | Marks commits made by the admin (Undo relies on it). |

### `data/exams.json` (countdown & collapsible datesheet)

```json
{
  "title": "ICSE Class X Board Exams 2027",
  "label": "Exams begin on",
  "date": "2027-02-15",
  "time": "10:00",
  "timezone": "+05:30",
  "rules": {
    "readingMinutes": 15,
    "slots": [{ "start": "10:15", "reading": "10:00", "seatBy": "09:45" }]
  },
  "papers": [
    { "date": "2027-02-15", "time": "10:15", "reading": "10:00", "seatBy": "09:45",
      "duration": "2 hrs.", "subject": "English Language", "detail": "ENGLISH Paper 1", "show": true }
  ]
}
```

The countdown reads the **server's** clock from the response headers, then ticks with a monotonic timer, so a wrong date or time on the visitor's device does not change it. Entries in `papers` with `"show": true` render as standalone floating countdown cards in datesheet order inside a fade-masked scroll-snap stack; scrolling or tapping reveals previous and upcoming exams, and the stack automatically scrolls to the next upcoming paper on load. Long elective cards support a collapsible `groups` list shown in a panel below the stack.

---

## Data reference

`data/resources.json` has four top-level keys.

| Key | Contents |
| --- | --- |
| `subjects` | `id`, `name`, `accent` (a hex colour), optional `code` and `altCode` (CISCE codes). |
| `types` | The list of type names, in display order. |
| `resources` | One object per resource (below). |
| `examDefaults` | Optional. `{ "minutes": { "maths": 150 }, "marks": { "computer": 100 } }`, written by the admin. |

**A resource**

| Field | Notes |
| --- | --- |
| `id`, `title` | The id is the share link. Keep it short, lowercase, hyphenated. |
| `subject`, `type`, `class`, `year` | `subject` and `type` must exist in the lists above. |
| `file`, `pages`, `size_kb` | The PDF path, and facts shown on the card. |
| `added`, `updated` | `YYYY-MM-DD`. `added` drives the New badge and the Just added row. |
| `downloads`, `tier` | Starting count. `"tier": "hot"` (an id from `tiers`) sets the lowest badge the paper can show; it still moves up as downloads grow. The old `"popular": true` counts as the first tier and is replaced by `tier` the next time the paper is saved in the admin. |
| `draft` | `true` hides it from the public site. |
| `rev` | Bumped when the PDF is replaced. |
| `description`, `tags` | A line for the card, and words that make search find it. |
| `minutes`, `marks`, `msFrom` | Optional exam overrides, see [Timed exam mode](#timed-exam-mode). |

---

## Search and Google

**On the site.** The search box understands plain phrases: "Icse Computer paper 2025" turns on Computer Applications and 2025. Links work too:

```text
/?q=physics specimen 2025
/?subject=maths,physics&type=specimen-papers&year=2025,2026
/?file=maths-2025-specimen-paper&page=3          opens the reader on page 3
/?file=maths-2025-specimen-paper&exam=1          opens the reader with the timer dialog
```

**For Google.** On every deploy the build creates:

- landing pages for every subject, type and year combination, such as `/computer-applications/specimen-papers/2025/`, which open the library with those filters already on;
- a page for every paper;
- `sitemap.xml`, title and description tags, structured data and crawlable "Browse" links.

After the first deploy, submit `https://icse.shekharjha.tech/sitemap.xml` in Google Search Console. Pages are indexed over days to weeks.

**Share previews.** WhatsApp and social apps use `assets/og.jpg` (1200 × 630, under 100 KB). They cache a preview per address, so to refresh it use the Facebook Sharing Debugger ("Scrape Again") or share a new address such as `/?v=2`.

---

## Accounts and sync

Reading is open to everyone, but **downloading needs an account**. A guest who presses Download (on a card, in the reader or on a paper's own page) sees a sign-in card listing what an account gives (downloads, timed exams, history, synced bookmarks and progress); after signing in or signing up, the download starts by itself. On a deployment with no Firebase keys there are no accounts, so downloads stay open. A student who signs up or logs in (email and password, or Google) gets these saved to their account and shared across their devices:

| Saved | Details |
| --- | --- |
| **Bookmarks** | The Saved list. |
| **Exam history and scores** | Every finished timed exam, with the score a student entered. |
| **Reading progress** | The last page opened in each paper. Drives the **Continue where you left off** row (shown only when logged in, up to 8 papers, each with Resume and a remove button). Reaching the last page of a paper (more than one page long) asks, once per paper per browser tab, whether to remove it from this row — "Keep it" leaves it, "Remove" drops it immediately. If the student closes the reader right at that moment (before the question would normally appear), the reader holds off closing until they answer, so the question is never left hanging over an already-closed paper. |
| **Preferences** | Light or dark theme, sort order and the exam beep switch. |

It uses **Firebase Authentication** and **Cloud Firestore** (free Spark plan is plenty). There is still no server of your own.

### How it behaves

- **Email check.** Accounts made with an email and password must confirm the email (a link is sent on sign up). Until then nothing is saved to the account and the menu shows **I have verified** and **Resend email**. The site notices when the student comes back from the email tab. Google accounts are already verified. `firestore.rules` enforces this, so republish it after upgrading.
- **Invitations for guests.** A quiet "Create a free account" message appears once per device after the first bookmark and after the first finished exam. A guest who taps **Saved** or **History** with nothing there yet is offered the sign up dialog.
- **Account settings.** The menu has **Account settings** to change the name and (for email accounts) the password.

- **Local first.** Everything is still written to the browser first, so the site is fast and works offline. When logged in, each change is also queued and sent to Firestore. The queue is saved in the browser, so a change made offline is sent next time the site opens.
- **Signing in merges, never replaces.** Bookmarks, history and progress already on that device are added to the account. If both have a theme or sort order, the account's wins.
- **Live sync.** A bookmark or theme changed on a phone appears on the laptop within a second or two.
- **Logging out clears the synced data from that browser** (bookmarks, history, progress), so the next person on a shared computer does not see it. It stays safe in the account. Theme and sort order stay, since they describe the device. If there are unsynced changes (offline), the student is asked before signing out.
- **Light on the first visit.** The Firebase code (about 175 KB compressed) is downloaded only when someone opens the Log in dialog, or when a signed-in student returns.
- **Account data** is one Firestore document per student, `users/{uid}`, holding the maps `saved`, `history`, `progress` and `prefs`. Only that student can read or write it (see `firestore.rules`).

### One-time setup (about 10 minutes)

1. **Firebase console** (console.firebase.google.com): open your project, or **Add project**.
2. **Add a web app:** Project settings (gear), Your apps, **</>** (Web). Copy the `firebaseConfig` values into `assets/js/firebase-config.js` (`apiKey`, `authDomain`, `projectId`, `appId`). These keys are public by design.
3. **Authentication:** Build, Authentication, **Get started**. Under **Sign-in method** turn on **Email/Password** and **Google** (pick a support email for Google).
4. **Authorized domains:** Authentication, Settings, **Authorized domains**. Add `icse.shekharjha.tech` (and your `*.pages.dev` address if you test there). `localhost` is already allowed.
5. **Firestore:** Build, **Firestore Database**, Create database (production mode, region near India such as `asia-south1`). Open the **Rules** tab, paste the contents of `firestore.rules`, **Publish**.
6. Commit and deploy. A **Log in** button appears in the top bar.

While `apiKey` is empty, no account button appears and nothing changes.

### Keeping the keys out of Git (optional)

On Cloudflare Pages, add environment variables `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID` and `FIREBASE_APP_ID` on the Pages project. The build command (`node scripts/write-firebase-config.js && node scripts/build-seo.js`) writes them into `firebase-config.js` at build time. Leave the committed file empty. This only keeps them out of the repository: a Firebase web key is always visible in the browser, so protect it with the key restrictions and Firestore rules described above.

### Settings (`assets/js/firebase-config.js`)

| Setting | What it does |
| --- | --- |
| `ICSE_FIREBASE` | Your Firebase web app values. Empty `apiKey` switches accounts off. |
| `ICSE_ACCOUNT.google`, `.email` | Show or hide "Continue with Google" and the email form. |
| `ICSE_ACCOUNT.minPassword` | Shortest password accepted when signing up (default 8). |
| `ICSE_ACCOUNT.maxProgress`, `.maxHistory` | How many papers to remember for Continue (60), and how many finished exams to keep (200). |

### Good to know

- **Forgot password** sends Firebase's reset email from the Log in dialog (customise the wording under Authentication, Templates).
- **The admin page is unrelated.** It still signs in with a GitHub token. Student accounts have no access to it.
- **Firebase bundle.** `assets/vendor/firebase-lite.js` is a build of just the parts used. To rebuild after a Firebase upgrade, see the first lines of `scripts/firebase-entry.js`.
- **Costs and limits.** A student's whole account is one small document (limits are enforced in `firestore.rules`). Reads and writes are well inside the free quota for a study site of this size. Writes are batched, a page turn is sent at most every couple of seconds.
- **Privacy.** The site stores each student's email (and name or Google profile photo if given) in Firebase Authentication, and their saved data in Firestore. Consider a line about this in your About page.

---

### Your own page for email links

Confirm-email, reset-password and undo-email-change links open `/auth/action/` on this site instead of the plain Firebase page. One-time setup: Firebase console > Authentication > Templates > click the pencil on "Email address verification" > "Customize action URL" > enter `https://icse.shekharjha.tech/auth/action/` > Save. It applies to all the email templates. The page is `auth/action/index.html` with `assets/js/action.js`; it is hidden from search engines.


### Google One Tap (optional)

Guests on the home page see Google's "Continue as <name>" prompt. It is off until you set a client ID.

1. Firebase console > Authentication > Sign-in method > Google > **Web SDK configuration**: copy the **Web client ID**.
2. Paste it into `oneTapClientId` in `assets/js/firebase-config.js`, or set the Cloudflare Pages environment variable `GOOGLE_ONE_TAP_CLIENT_ID`.
3. Google Cloud console > APIs & Services > Credentials > that Web client > **Authorized JavaScript origins**: add `https://icse.shekharjha.tech` (and your `*.pages.dev` address if you test there).
4. Redeploy. The prompt only appears on the home page, to guests, and Google decides how often to show it after a dismissal.

Only Google's small script loads for guests. The Firebase bundle loads when the student taps their account. `firebase-lite.js` was rebuilt so it also exports `signInWithCredential` (see `scripts/firebase-entry.js`).

## Student Hub: leaderboards and duels

`/acc/` is the Student Hub. Guests see a sign-in prompt; **leaderboards and duels need a verified account** (email confirmed, or Google). Three tabs: **Account** (profile, public nickname, totals, recent exams, saved papers), **Leaderboard** and **Duels**.

### Nickname

Boards and duels show a public **nickname** (3 to 20 letters, numbers, `_` or `-`), never the real name or email. A student without one is not listed.

### Study XP and the boards

| Part | Value |
| --- | --- |
| XP | 50 per timed exam, 30 per duel win, 15 per duel played, and on the **All-Time** board 10 per streak day. |
| Boards | **Daily** (`d-YYYY-MM-DD`), **Weekly** (`w-YYYY-Www`), **Monthly** (`m-YYYY-MM`) and **All-Time** (`global`). Periods use the student's own calendar. |
| Columns | XP, Exams, Duel Wins, Streak. A streak is consecutive days with an exam, ending today or yesterday. |

How it works:

- **Computed in the browser** from the student's exam history and duels, then written to the board document by the student's own account. After a finished exam or duel the board syncs by itself; **Sync** forces it. Boards are cached for 5 minutes.
- **Lifetime totals.** History keeps the last 200 exams and 50 duels, so the all-time numbers come from lifetime totals saved in the account (`prefs.life`) and keep growing past those limits. They sync between devices; whichever device has counted more wins.
- **Never goes down.** The sync reads the board first and only raises an entry, so an older or second device cannot lower a score.
- **Speed limits (enforced by `firestore.rules`).** A first write is at most 2000 XP, 40 exams and 20 wins. After that an entry can rise by at most 150 XP, 3 exams and 2 wins per write, at least 60 seconds apart, so a large history catches up over a few minutes.
- **Size.** One board is one document. The All-Time board holds about 950 students per document and overflows into `global-2`, `global-3` and `global-4` (about 3,800 in all). The app and the admin read all of them. Daily, weekly and monthly boards stay small.

### Using the hub

- **Tabs have addresses** (`/acc/#leaderboard`, `/acc/#duels`), work with the arrow keys, and a refresh keeps you on the same tab.
- **Where you stand.** A line above the board says "Your rank: #4 of 120", also when you are below the top 100 (your row is added under the list) or not on the board yet.
- **Boards are labelled with dates** ("Today, 20 Dec", "This week, from Monday 15 Dec") instead of internal ids. If a board cannot load there is a **Try again** button.
- **Unverified email.** A banner on the hub says so, with a button to the account settings.
- **Invited by a link.** Someone who opens a duel link while signed out sees which duel they were invited to. After signing in the duel opens, and the `?duel=` part of the address is replaced by `#duels`, so a refresh does not keep reopening it.
- **Join by code or link.** The box accepts a 6 to 10 character code or a whole pasted link.

### Paper duels

1. **Create.** On the Duels tab, pick a finished timed exam **that has a score** (set scores in History; an attempt without one shows a disabled Duel button and says why). A line under the list shows the score and time your opponent has to beat. Both come from that record and cannot be typed in, and you play under the nickname from the Account tab, which a duel never changes. Choose **Stranger Lobby** (public, up to 80 open challenges, listed for 7 days) or private (share the 6-character code or link).
2. **Accept and lock.** An opponent opens the duel and presses **Accept & Lock**. It is theirs for **4 hours**; after that anyone can take it. **Release lock** puts a public duel back in the lobby.
3. **Play.** The opponent takes a **timed exam on the same paper, started after accepting** (older attempts are not accepted), then presses **Submit My Score**. Their time used is saved too.
4. **Result.** Higher score wins. On equal scores the one who used less time wins; if no time was recorded, the challenger wins. Only the two players get XP, dated by when the duel was accepted. The challenger's hub checks unfinished duels when it opens, or on **Refresh**.
5. Your recent duels say whether you won or lost, and a locked duel shows how long your lock has left. A time that was never recorded is shown as "not recorded".
6. A creator can delete a duel until it is done. A duel that was deleted disappears from the other student's list.

Signing out clears the open duel, lists and cached boards from the page.

### Admin: Arena tab

Press **Sign in with Google** on the tab (rules allow any verified account to read the boards, so use your own). It shows how many students are ranked, active today, open lobby entries and recent duels; the leaderboards by period with a filter (rank stays the true rank while filtering); the open lobby with **Remove** and **Prune stale**; and recent duels, with a code box to inspect one. A failed removal says so. If the Arena cannot load, a message stays on the tab with **Try again** (a pop-up used to vanish). Why a separate sign-in: this tab reads Firebase, which has its own Google sign-in, apart from your GitHub token.

**Moderation.** Each leaderboard row has **Remove** (deletes that student's entry from the board on screen, including every all-time shard) and **Copy ID**. Two small lists in `firestore.rules` make these work:

- `isAdmin()` holds your own verified Google email (replace `REPLACE_WITH_YOUR_GOOGLE_EMAIL`). Until you do, Remove is refused and the tab says so.
- `bannedUids()` is empty. A removed student returns on their next sync, so to keep someone off for good, paste their ID (from **Copy ID**) into that list and publish the rules. A banned account can no longer read or write leaderboards, the lobby or duels.

### Firestore documents and rules

`firestore.rules` is the single file to publish. Everything else is denied.

| Document | Who | What |
| --- | --- | --- |
| `users/{uid}` | That student only | `saved`, `history` (300), `progress` (100), `duels` (50), `prefs` (10 keys). |
| `leaderboards/{boardId}` | Verified students read; each writes only their own entry. Your admin account (`isAdmin()`) can also delete one entry. Accounts in `bannedUids()` are shut out. | One map per board, keyed by uid: `n`, `xp`, `ex`, `dw`, `st`, `at`. `at` must be within 10 minutes of the server clock. |
| `stats/duel-lobby` | Verified students | Open public duels. One add per write (an item you own, or a released or expired one that matches the real duel); anyone verified can remove entries. |
| `duels/{code}` | Verified students | `open`, then `claimed` (4 h lock, time checked against the server), then `done` (only by the opponent who holds the lock). |
| `stats/downloads`, `stats/activity`, `stats/poll`, `stats/live` | Anyone | Counters that go up by 1 per write, the poll, and live viewers. |
| `requests/{id}` | Anyone writes, never edits | Missing-paper requests, with a believable timestamp. |

**Limits of the design.** There is no server, so a student's own scores are self-reported: someone who edits their exam scores, or calls the database directly, can climb as fast as the speed limits above allow. Counters, and removing lobby entries, are open to anyone with the public key. Stopping that needs server-side code (for example Cloud Functions) to check scores and manage the lobby.

### Privacy and the legal pages

`privpol/` and `tos/` describe what the Student Hub stores and shows (nickname, XP, exam count, duel wins, streak, duel scores and times, visible to other signed-in students), the open counters and live-viewer list, the fact that **missing-paper requests are publicly readable**, and the leaderboard and duel conduct rules. They were last updated on 20 December 2026. **Update both pages and their date whenever you add a feature that stores something new.**

`assets/js/firebase-config.js` is a public file. The admin e-mail hashes in it are one-way, but never write the plain address in a comment next to them (an earlier version did; the comments are removed, though the addresses remain in the Git history).

**Unknown addresses.** Cloudflare Pages has no `404.html` here on purpose: the library page builds paths such as `/physics/question-banks/2027/` for every filter combination, and only the busier combinations have a generated page, so the rest rely on the fallback to the library page. The side effect is that a mistyped address opens the library instead of a "not found" page.

---

## Running locally

PDF.js needs a web server, not `file://`.

```bash
python3 -m http.server 8000      # in this folder, then open http://localhost:8000
node scripts/check-links.js      # every PDF path in resources.json exists, no duplicate ids
```

> `node scripts/build-seo.js` **rewrites `index.html`** and creates folders. Run it on a copy of the project, never on your working folder.

**Keyboard shortcuts.** Library: `/` or `Ctrl+K` focuses search, `Esc` clears it. Reader: `←` `→` change page, `+` `-` zoom, `0` fit width, `G` jump to page, `F` fullscreen, `Esc` close. Touch: pinch to zoom, swipe to change page.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| The admin commits to `main` | Set `branch: "website"` in `assets/js/admin-config.js`. |
| A change is not showing | JavaScript and CSS are cached for an hour (`_headers`). Hard refresh, or wait. |
| WhatsApp shows no share image | Check `/assets/og.jpg` opens in a browser, then refresh the preview with the Facebook Sharing Debugger. |
| "Timed exam" start dialog says it could not check for a marking scheme | The PDF loaded slowly or failed. Set `msFrom` on the paper by hand. |
| Wrong time or marks in an exam | Set `minutes` and `marks` on the paper (admin Edit sheet), or fix the subject defaults. |
| Opens or exam counts stay at 0 | The rules for `stats/activity` are not published (see *Open and timed exam counts*). Press F12, Console, and look for "Activity counter" warnings. |
| Download counts stay at the starting number | Firebase is not set up, the rules from `firestore.rules` are not published, or Firestore is unreachable. Press F12, Network, and look at the request to `firestore.googleapis.com` (a 403 means the rules). The site still works. Counts are public and can be inflated, so treat them as a rough guide. |
| "This website address is not allowed yet" when signing in | Add the domain under Firebase, Authentication, Settings, Authorized domains. |
| "This sign-in method is not turned on yet" | Enable Email/Password and Google under Authentication, Sign-in method. |
| Menu says "Sync is paused" | Create the Firestore database and publish `firestore.rules` (the newest version). Press F12, Console, for the exact reason. Data stays on the device meanwhile. |
| Email account says "Waiting for email verification" | The student opens the link in the email (check spam), then returns to the site. **Resend email** sends it again. |
| Google sign-in popup does not appear | Allow popups for the site. The site falls back to a redirect on browsers that block them. |
| Leaderboard says sync failed | The newest `firestore.rules` is not published, or the device clock is more than 10 minutes wrong. Press F12, Console, for the reason. |
| A duel cannot be submitted | The exam must be on the same paper, **started after accepting**, and have a score (add it in History). The lock lasts 4 hours. |
| Arena: "Firebase refused" when removing an entry | Your Google email is not in `isAdmin()` in `firestore.rules`, or the new rules are not published. |
| Header shows "Not live yet" | The site still serves the old list 8 minutes after your save. Open the deployment in Cloudflare Pages and check the build. |
| Admin says "changed somewhere else" | Another tab or person saved subjects, types or tiers first. Reload the page and redo the change. |
| The library page is blank | Almost always blocked cookies or storage in a private or in-app browser. The page now still loads; if it does not, press F12, Console. |
| A PDF will not load | Check the `file` path in `resources.json` and that the file is in `pdfs/` on the `website` branch. |

---

<div align="center">

**ICSE Resources is an independent educational reference project.** It is not affiliated with, endorsed by or sponsored by the Council for the Indian School Certificate Examinations (CISCE). All exam names and specimen materials belong to their respective governing bodies.

Made by [Shekhar Kumar Jha](https://shekharjha.tech)

</div>