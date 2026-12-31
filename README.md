# Job Outreach & Opportunity CRM

An offline-first, rule-based personal **Job Search & Outreach CRM** (originally built for Kerala Non-IT outreach and now expanded across **India & Remote**) with **vacancy tracking**, **configurable candidate matching**, **smart company recommendations**, a **deduplicated daily planner**, **advanced analytics**, and **conflict-free Google Sheets sync** — at zero monthly cost.

> See [`docs/SCORING.md`](./docs/SCORING.md) for the exact rule-based matching formula, weights, insufficient-data guard, company recommendation criteria, and analytics metric definitions/denominators.

## Simple workspace (v7)

- Company directory is the default screen, with a compact search toolbar, four quick filters and a single Add Company action. Overview metrics are collapsed by default on Companies and Analytics; open Overview when needed.
- Secondary filters, import, saved views and compact density controls are under Filters. The Filters count identifies active advanced criteria; Clear filters resets the view.
- Company rows show essential identity, channel, stage, shortlist and follow-up. Open a company to compose messages, log outreach actions, edit details, or see its apps and contacts. Select enables checkboxes and the bulk action controls; Done clears selection.
- Mobile uses a clean single-column list and bottom navigation. Desktop uses a simplified responsive table and sidebar. Themes, synchronization, assistant, and all eight sections remain available.
- No backend or storage schema changes. v7 static assets and offline cache are versioned together.

## Workspace refresh (v6)

- Responsive desktop sidebar and persistent mobile bottom navigation; all eight sections remain available.
- Redesigned dashboard, accessible keyboard controls, dark mode, touch-sized cards and collapsible overview.
- Application-level pipeline (drag or change status using a dropdown); the original company outreach pipeline is still accessible.
- Local rule-based job assistant: today's plan, replies, follow-ups, compatibility, interviews, progress and editable company-specific message drafts. It supports common English/Malayalam keywords and suggested queries. It is not an LLM, and it does not send messages or search online.
- Calendar export: download an .ics file containing future active follow-ups and scheduled interviews. Import it into your calendar manually. Interview times are local floating times with a default 30-minute event duration; no external calendar account is connected.
- Mobile bulk select, corrected Contacted / Replied filters, visibility of future application follow-ups, and handling of cancelled vacancy conversions.
- No data schema or Google Apps Script backend change in v6. Existing local records and sync settings remain compatible.

## Architecture

- `index.html` — Semantic app shell (`Companies`, `Daily Planner`, `Vacancies`, `HR Contacts`, `Applications`, `Pipeline`, `Follow-Ups`, `Analytics & Log`, Detail Drawer, Modals)
- `styles.css` — Self-contained light/dark theme stylesheet (zero runtime Tailwind CDN dependency)
- `sw.js` — Service Worker for offline app shell loading (`job-crm-shell-v7`)
- `manifest.json` — Installable PWA metadata
- `vercel.json` — Security headers (strict CSP, `no-referrer`, `nosniff`, `X-Frame-Options: DENY`, `sw.js` no-cache)
- `js/seed.js` — 110 verified Kerala Non-IT seed companies (zero fabricated vacancies or contacts)
- `js/utils.js` — XSS escaping, safe URL/mailto validation, CSV formula-injection guard, RFC-4180 CSV parser, JSON backup validator (with optional `vacancies` backward compatibility), company & vacancy duplicate detection
- `js/matching.js` — Transparent rule-based matching engine (`evaluateVacancyMatch`), company recommender (`recommendCompanies`), and deduplicated daily planner (`buildDailyPlan`)
- `js/analytics.js` — Pure outreach state-consistency module + `computeAdvancedAnalytics` (filters, exact denominators, zero-division `N/A` safety, response time, channel/role/location/sector/resume breakdowns, daily/weekly goals)
- `js/db.js` — IndexedDB persistence (`kerala_job_crm_v3`, schema v2 adding `vacancies` store) with `localStorage` fallback, legacy migration, and automatic `pre-migration`/`pre-import`/`pre-reset` snapshots
- `js/sync.js` — Record-level versioned sync engine (`companies`, `contacts`, `applications`, `vacancies`, `logs`, `settings`), persistent offline queue, exponential backoff, idempotent `opId`, pull protection, conflict resolution, and sanitized `lastError`
- `js/intelligence-ui.js` — UI controller for Vacancy Tracker, Vacancy CSV Import/Export, Candidate Profile & Match Weights, Daily Planner, Smart Company Recommendations, Saved Views, and Advanced Analytics
- `js/workspace.js` — Local assistant intent routing and safe calendar export
- `js/app.js` — Core CRM controller (Companies, Contacts, Applications, Pipeline, Follow-Ups, explicit WA/Email sent confirmation, Undo history logging, debounced search, rAF render coalescing, enhanced `⌘K` search)
- `Code.gs` — Hardened Google Apps Script API v2 backend (now includes `CRM_Vacancies`, formula-safe `Vacancies` mirror tab, and sanitized `candidate`/`matchWeights`/`savedViews`/`locations` settings)
- `docs/SCORING.md` — Transparent documentation of all scoring rules and analytics formulas
- `tests/run-tests.js` — Zero-dependency automated Node test suite

## Running Automated Tests

Requires Node.js (no `npm install` needed):

```bash
node tests/run-tests.js
```

Covers 34 tests across syntax, static security/DOM IDs, Apps Script auth/lockout, `LockService`, `opId` idempotency, formula-injection escaping, auto-merge & conflicts, offline queue & pull protection, error redaction, backup validation & auto-backup restore, XSS/URL/CSV helpers, outreach consistency, vacancy sync & duplicate detection, rule-based matching & insufficient-data guards, company recommendations, daily planner deduplication, and advanced analytics denominators/filters.

## Security & Sync Setup (Fresh or Upgrade)

### Fresh Deployment
1. Open your Google Sheet → **Extensions → Apps Script**.
2. Replace `Code.gs` with [`Code.gs`](./Code.gs) and save.
3. Run **`setupSecretToken`** once and copy the generated token from **Execution log** (or set `SYNC_SECRET_TOKEN` in **Project Settings → Script Properties**, min 16 chars; 32+ recommended).
4. Click **Deploy → New deployment → Web app** (**Execute as: Me**, **Who has access: Anyone**).
5. Copy the `/exec` URL into your CRM **Sync** modal with your Secret Token → **Save & Sync**.

### Upgrading / Redeploying Existing Backend (Required for Vacancy & Profile Sync)
1. Paste the latest [`Code.gs`](./Code.gs) into **Extensions → Apps Script** and save.
2. Confirm `SYNC_SECRET_TOKEN` is set in **Project Settings → Script Properties**.
3. Click **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy** (**Execute as: Me**, **Who has access: Anyone**). This preserves your existing `/exec` URL.
4. Refresh your CRM on each device, click **Sync → Save & Sync**. The new `CRM_Vacancies` and `Vacancies` tabs are created automatically on first vacancy push.

## Google Sheet Tabs Managed Automatically

- `CRM_Companies`, `CRM_Contacts`, `CRM_Applications`, `CRM_Vacancies`, `CRM_Logs`, `CRM_Settings` — versioned record-level stores
- `CRM_ProcessedOps` — idempotency log preventing duplicate retries/logs
- `Tracker`, `Contacts`, `Applications`, `Vacancies`, `Activity_Log` — human-readable, formula-injection-safe mirror views

## Data Protection & Backward Compatibility

- Existing IndexedDB v1 data automatically upgrades to v2 (`vacancies` store added non-destructively).
- Existing `localStorage` data (`kerala_nonit_job_tracker_v1` / `v2`) and `App_State` sheets migrate automatically with a saved `pre-migration` backup snapshot.
- JSON backups remain backward compatible whether or not `vacancies` is present.
- Destructive resets require typing `RESET`, offer **Download Backup First**, save a `pre-reset` auto-backup, and preserve sender profile, candidate profile, and templates.
- No fabricated vacancies or contacts are bundled — only the 110 verified real companies from the original Google Sheet.

## Updating an existing installation

1. Export a JSON backup from Sync before updating.
2. Update the repository files. Vercel can redeploy without a build command.
3. Reload the same deployment URL; versioned static assets prevent an old Service Worker from serving a mismatched new shell. If using an installed PWA, close and reopen it after the update.
4. Confirm the company count, existing records and sync status. Do not clear site data (it may contain unsynchronized changes).
5. Check mobile navigation (More), desktop navigation, filters, an application pipeline edit, assistant drafting, calendar export, and light/dark themes.

## Vercel Deployment

Vercel auto-deploys from `main`. No build step is required (Framework Preset: **Other**).

## Known Limitations

- **Live browser E2E not run from this VM:** Automated tests execute `Code.gs` and frontend modules in a sandboxed Node runtime with mocked Apps Script APIs. The v6 responsive layout has been statically checked, but browser rendering and interaction testing could not run because the local browser executable was unavailable and the remote browser could not reach the local preview. Live Apps Script synchronization, physical mobile PWA installation and calendar import still require manual testing after deployment.
- **No automatic job-board scraping:** Vacancies are added manually or via CSV import to remain zero-cost, legal, and free of fabricated listings.
- **Compatibility ≠ Hiring Probability:** Match scores are explainable rule-based indicators, not ML hiring predictions.
- **Rate limiting is best-effort:** Apps Script `CacheService` is ephemeral per deployment.
- **Fallback storage limit:** If IndexedDB is disabled, `js/db.js` falls back to `localStorage` (~5 MB).
- **Single-user personal sync:** Designed for personal laptop + mobile sync rather than multi-user teams.
