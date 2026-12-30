# Kerala Job Outreach CRM

A modular, offline-first personal **Job Outreach CRM** built to track companies (Kerala and beyond), multiple HR contacts per company, multiple job applications per company, WhatsApp/Email outreach, interviews, and follow-ups — with **conflict-free Google Sheets sync**, **explicit outreach confirmation**, **automatic safety backups**, and **zero hardcoded credentials**.

## Architecture

- `index.html` — Semantic app shell (Companies, HR Contacts, Applications, Pipeline, Follow-Ups, Insights & Log, Detail Drawer, Modals)
- `styles.css` — Self-contained light/dark theme stylesheet (zero runtime Tailwind CDN dependency)
- `sw.js` — Service Worker for offline app shell loading (`job-crm-shell-v4`)
- `manifest.json` — Installable PWA metadata
- `vercel.json` — Security headers (strict CSP, `no-referrer`, `nosniff`, `X-Frame-Options: DENY`, `sw.js` no-cache)
- `js/seed.js` — 110 verified Kerala Non-IT seed companies
- `js/utils.js` — XSS escaping, safe URL/mailto validation, CSV formula-injection guard, RFC-4180 CSV parser, JSON backup schema validator, duplicate detection, prototype-pollution stripping
- `js/analytics.js` — Pure analytics & outreach state-consistency module (KPIs, streak, weekly series, grouped stats, action toggles, stage transitions)
- `js/db.js` — IndexedDB persistence (`kerala_job_crm_v3`) with `localStorage` fallback, automatic migration from legacy v1/v2 data, and automatic pre-migration/pre-import/pre-reset snapshots
- `js/sync.js` — Record-level versioned sync engine, persistent offline queue, exponential backoff retry, idempotent `opId`, pull protection for unsynced/conflicting records, conflict resolution, and sanitized `lastError` reporting
- `js/app.js` — UI controller with explicit WhatsApp/Email sent confirmation, Undo history logging, debounced search (`120ms`), and `requestAnimationFrame`-coalesced rendering
- `Code.gs` — Hardened Google Apps Script API v2 backend
- `tests/run-tests.js` — Zero-dependency automated Node test suite

## Running Automated Tests

Requires Node.js (no `npm install` needed):

```bash
node tests/run-tests.js
```

Covers: syntax checks (JS, `Code.gs`, JSON configs), static security & DOM ID integrity, Apps Script authentication & lockout, `LockService` contention handling, `opId` idempotency, formula-injection escaping, non-overlapping auto-merge & conflict detection, legacy `App_State` migration, offline queue persistence & pull protection, error redaction, JSON backup validation & auto-backup restore, XSS/URL/CSV helpers, phone extraction, duplicate detection, outreach state consistency, and analytics math.

## Security & Sync Setup (Fresh Deployment)

1. Open your Google Sheet → **Extensions → Apps Script**.
2. Replace `Code.gs` with [`Code.gs`](./Code.gs) and save.
3. Configure your strong secret token (no default PIN fallback):
   - Run **`setupSecretToken`** once from the Apps Script editor and copy the generated token from **Execution log**, **OR**
   - Go to **Project Settings → Script Properties** and add `SYNC_SECRET_TOKEN` (minimum 16 characters; 32+ recommended).
4. Click **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Copy the `/exec` Web App URL.
6. In your live CRM website, click **Sync** → paste the Web App URL and Secret Token → click **Save & Sync** (and **Seed / Push All** once if starting a fresh sheet).

## Redeploying an Existing Apps Script Backend

If you already deployed an earlier version of `Code.gs`:

1. Open your Google Sheet → **Extensions → Apps Script**.
2. Paste the latest [`Code.gs`](./Code.gs) into the editor and save (`Ctrl+S` / `Cmd+S`).
3. Verify `SYNC_SECRET_TOKEN` exists in **Project Settings → Script Properties** (at least 16 characters). If not, run **`setupSecretToken`** once and copy the generated token from **Execution log**.
4. Click **Deploy → Manage deployments**.
5. Click the **Edit** (pencil) icon next to your existing Web App deployment.
6. Under **Version**, choose **New version**.
7. Confirm **Execute as: Me** and **Who has access: Anyone**, then click **Deploy**.
   - Updating the existing deployment keeps the same `/exec` URL across all your devices.
8. On each device, open **Sync** in the CRM:
   - Enter the strong `SYNC_SECRET_TOKEN` (if upgrading from an older PIN-based setup).
   - Click **Save & Sync** to flush any queued offline changes and pull the latest normalized records.

> **Note:** Authenticated requests use `POST` JSON bodies (`Content-Type: text/plain;charset=utf-8` to avoid Apps Script CORS preflight) — credentials are never sent in URL query parameters or committed to GitHub.

## Google Sheet Tabs Managed Automatically

- `CRM_Companies`, `CRM_Contacts`, `CRM_Applications`, `CRM_Logs`, `CRM_Settings` — versioned record-level stores
- `CRM_ProcessedOps` — idempotency log preventing duplicate retries/logs
- `Tracker`, `Contacts`, `Applications`, `Activity_Log` — human-readable, formula-injection-safe mirror views

## Data Protection & Backward Compatibility

- Existing `localStorage` data (`kerala_nonit_job_tracker_v1` / `v2`) auto-migrates into IndexedDB on first load after saving an automatic pre-migration snapshot.
- Automatic snapshots are also saved before every JSON backup import and before destructive resets, and can be restored via **Sync → Restore Auto-Backup**.
- Resetting tracking data preserves your sender profile/templates, offers a **Download Backup First** button, and requires typing `RESET`.
- Existing `App_State` Google Sheet blobs auto-migrate into normalized `CRM_*` tabs on first pull.
- Both v3 and legacy v1/v2 JSON backups pass strict schema validation before import.

## Vercel Deployment

Vercel auto-deploys from `main`. No build step is required (Framework Preset: **Other**).

## Known Limitations

- **Live end-to-end verification:** Automated tests run `Code.gs` and frontend modules inside a sandboxed Node runtime with mocked Apps Script APIs. Live browser E2E against a deployed Google Apps Script Web App URL and physical mobile PWA installation still require manual testing after deployment.
- **Rate limiting is best-effort:** Google Apps Script `CacheService` is ephemeral and shared per script deployment, so auth lockout and request-rate limits reduce abuse but are not a hardened WAF.
- **Token storage:** The user's `SYNC_SECRET_TOKEN` is stored locally in IndexedDB/browser storage on each device the user connects; use a unique random token and rotate it in Script Properties if a device is lost or compromised.
- **Offline storage fallback:** When IndexedDB is disabled (e.g. certain restricted private browsing modes), `js/db.js` falls back to `localStorage`, which has smaller storage quotas (~5 MB).
- **Single-user personal sync:** Google Sheets + Apps Script is designed for personal multi-device sync (mobile + laptop), not high-concurrency multi-user teams.
- **Hosting setup:** Pushing to GitHub updates `main`, but connecting/importing the repo in Vercel and deploying `Code.gs` inside your Google account are manual steps.
