# Kerala Job Outreach CRM

A modular, offline-first personal **Job Outreach CRM** built to track companies (Kerala and beyond), multiple HR contacts per company, multiple job applications per company, WhatsApp/Email outreach, interviews, and follow-ups — with **conflict-free Google Sheets sync** and **zero hardcoded credentials**.

## Architecture

- `index.html` — Semantic app shell (Companies, HR Contacts, Applications, Pipeline, Follow-Ups, Insights & Log, Detail Drawer, Modals)
- `styles.css` — Self-contained light/dark theme stylesheet (zero external CDN dependency)
- `sw.js` — Service Worker for offline app shell loading (`job-crm-shell-v3`)
- `manifest.json` — Installable PWA metadata
- `vercel.json` — Security headers (strict CSP, `no-referrer`, `nosniff`, `X-Frame-Options: DENY`)
- `js/seed.js` — 110 verified Kerala Non-IT seed companies
- `js/utils.js` — XSS escaping, safe URL/mailto validation, CSV formula-injection guard, RFC-4180 CSV parser, JSON backup schema validator, duplicate detection
- `js/db.js` — IndexedDB persistence (`kerala_job_crm_v3`) with `localStorage` fallback & automatic migration from legacy v1/v2 data
- `js/sync.js` — Record-level versioned sync engine, persistent offline queue, exponential backoff retry, idempotent `opId`, conflict detection & resolution
- `Code.gs` — Hardened Google Apps Script API v2 backend

## Security & Sync Setup (One-Time)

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

> **Note:** Authenticated requests use `POST` JSON bodies (`Content-Type: text/plain` to avoid Apps Script CORS preflight) — credentials are never sent in URL query parameters or committed to GitHub.

## Google Sheet Tabs Managed Automatically

- `CRM_Companies`, `CRM_Contacts`, `CRM_Applications`, `CRM_Logs`, `CRM_Settings` — versioned record-level stores
- `CRM_ProcessedOps` — idempotency log preventing duplicate retries/logs
- `Tracker`, `Contacts`, `Applications`, `Activity_Log` — human-readable, formula-injection-safe mirror views

## Backward Compatibility

- Existing `localStorage` data (`kerala_nonit_job_tracker_v1` / `v2`) auto-migrates into IndexedDB on first load.
- Existing `App_State` Google Sheet blobs auto-migrate into normalized `CRM_*` tabs on first pull.
- Both v3 and legacy v1/v2 JSON backups pass strict schema validation before import.

## Vercel Deployment

Vercel auto-deploys from `main`. No build step is required (Framework Preset: **Other**).
