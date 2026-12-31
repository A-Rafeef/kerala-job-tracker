# v7 — Simple workspace

- Reduced repeated headings, controls, prominent badges and directory clutter.
- Moved advanced filters/saved views and detail fields into disclosures; overview metrics are opt-in on the Company directory.
- Simplified desktop table and mobile company rows, with an explicit selection mode for bulk actions and manual outreach still available in Company details.
- Preserved application pipeline, contacts, vacancies, insights, assistant, calendar export, Google Sheets sync and storage schema.
- Bumped offline app asset version and added interaction smoke tests using a mocked DOM. Live device/browser visual QA remains pending.

# v6 — Responsive workspace and local assistant

- Redesigned desktop sidebar, mobile bottom navigation, dashboard, forms, cards, dark mode and modal focus handling.
- Added application-level pipeline with stage updates and logged history; retained company outreach pipeline.
- Added local rules-based assistant and editable outreach drafts (no external AI or automatic sending).
- Added safe calendar file export with upcoming follow-ups and interviews; default 30-minute local interview events.
- Fixed future application follow-ups, Contacted/Replied KPI filter mismatch, cancelled vacancy conversion, and mobile bulk selection.
- Versioned and precached UI assets to avoid mixed-generation Service Worker files.
- No backend or storage schema migration required; 32 automated tests pass. Browser device-rendering and live integrations have not been verified in the current environment.

# Changelog

All notable changes to the Job Outreach & Opportunity CRM are documented in this file.

## [4.0.0] - 2026-12-30

### Added
- **Vacancy Tracker** (`js/intelligence-ui.js`, `js/db.js` IndexedDB schema v2, `Code.gs` `CRM_Vacancies` & formula-safe `Vacancies` mirror tab): full CRUD, archive/restore, soft delete, CSV bulk import with validation/duplicate detection/preview, formula-safe CSV export, live match preview, and one-click **Convert to Application** linking `vacancyId`, location, and sector with zero duplicate data entry.
- **Configurable Candidate Profile & Match Weights** (`#candidateModal`): education, qualifications, technical skills, experience years, preferred job roles, preferred industries, multi-state & Remote location checkboxes + custom locations, work modes, resume versions, optional minimum salary (LPA), weekly goal, and customizable scoring weight sliders.
- **Explainable Rule-Based Matching Engine** (`js/matching.js`): weighted compatibility index across required skills, role, qualification, experience, location, work mode, freshness, and eligibility/salary. Displays matched/missing skills, eligibility warnings, recommendation reasons, and explicit insufficient-data / incomplete-profile guards (`score: null` rather than fabricated scores). Clearly distinguishes compatibility score from hiring probability.
- **Smart Company Recommendations** (`recommendCompanies`): ranks direct HR outreach targets using industry relevance, HR contact availability/verification, preferred locations, open vacancies, outreach history, 7-day cooldown, and user priority — explicitly labeling **`Verified Vacancy`**, **`Unverified Vacancy`**, and **`Potential Employer`**.
- **Daily Job Search Planner** (`#view-planner`, `buildDailyPlan`): deduplicated daily action plan combining overdue follow-ups, upcoming interviews (7d), suitable open vacancies, high-priority pending applications, contacts requiring verification, and new recommended companies.
- **Advanced Analytics Dashboard** (`computeAdvancedAnalytics` in `js/analytics.js`, upgraded `#view-insights`): filters by date range, location, sector, job role, channel, and application status; displays total applications, response rate, interview conversion rate, offer conversion rate, average response time (strictly from valid `sentAt`/`repliedAt` timestamps), WhatsApp vs Email vs Call effectiveness, follow-up effectiveness, weekly (8w) & monthly (6m) application trends, role/location/sector/resume breakdowns, daily & weekly goal progress, data-completeness notices, and explicit numerators/denominators (`N/A` on zero denominators).
- **Expanded Geographical Coverage:** Added configurable multi-state & Remote defaults (`Kerala`, `Karnataka`, `Tamil Nadu`, `Telangana`, `Andhra Pradesh`, `Maharashtra`, `Delhi NCR`, `Other India`, `Remote`) across filters, Candidate Profile, Vacancies, and Analytics.
- **Saved Views & Enhanced Global Search (`⌘K`):** Save/apply/delete custom filter presets on both Companies and Vacancies; global search now queries Vacancies (with match score), Companies, HR Contacts, Applications, and quick views (`High-Match`, `Expiring`, `Recently Added`, `Planner`, `Starred`).
- **Scoring & Analytics Documentation** (`docs/SCORING.md`).
- **Expanded Automated Tests** (`tests/run-tests.js`): grew from 20 to 29 passing tests covering vacancy sync/mirror escaping, duplicate detection, matching guards/weights/expiry, company recommendations & cooldown, planner deduplication, and advanced analytics denominators/filters.

### Changed
- Broadened visible app title/subtitle and `manifest.json` copy to reflect multi-state India & Remote coverage while keeping all existing Phase 1 & 2 data, repo name, and backward compatibility intact.
- Bumped Service Worker cache (`sw.js`) to `job-crm-shell-v5` precaching `/js/matching.js` and `/js/intelligence-ui.js`.
- Extended `validateBackupJSON`, auto-backups, and `exportJsonBackup`/`inputImportJson`/`btnResetAll` to support `vacancies` while remaining backward compatible with older v3 backups without `vacancies`.

### Fixed
- Fixed empty-profile guard in `evaluateVacancyMatch` so default `preferredLocations` alone do not mark an unconfigured candidate profile as complete.

## [3.1.0] - 2026-12-30

### Added
- **Pure analytics & state-consistency module** (`js/analytics.js`) shared by the UI, bulk actions, Kanban, and automated tests (`computeKPIs`, `computeWeeklySeries`, `computeGroupedStats`, `getBatchIds`, `applyActionToggle`, `applyStageTransition`).
- **Explicit outreach sent confirmation** in the detail drawer (`#waConfirmBar` and `#mailConfirmBar`) so opening WhatsApp or an email draft never marks a message as sent automatically.
- **Undo activity logging:** Clicking Undo on single action toggles, stage transitions, bulk WhatsApp marks, and bulk stage moves restores prior state and appends an explicit `"Undid: ..."` entry to activity history.
- **Automatic safety backups** (`js/db.js`): saves `lastAutoBackup` snapshots before legacy migration (`pre-migration`, plus raw `kerala_job_crm_pre_migration_backup`), before JSON import (`pre-import`), and before tracking reset (`pre-reset`).
- **Restore Auto-Backup** control and **Last Sync Error** display in the Sync & Backup modal (`index.html`, `js/sync.js`, `js/app.js`).
- **Stronger reset protection:** Reset confirmation now requires typing `RESET`, includes a **Download Backup First** button, saves an automatic pre-reset snapshot, and preserves sender profile and templates.
- **Zero-dependency automated test suite** (`tests/run-tests.js`) covering syntax, static security/DOM IDs, Apps Script auth/lockout, locking, idempotency, formula injection, auto-merge/conflicts, legacy migration, offline queue/pull protection, error redaction, backup validation/auto-backup restore, XSS/URL/CSV helpers, phone extraction, duplicate detection, and outreach/analytics consistency.

### Changed
- **Unified state transitions** across single toggles, row dropdowns, detail drawer, Kanban, and bulk updates so stages, action flags, timestamps, and default follow-up dates stay consistent (and revert cleanly when unchecked or moved back to `Not Contacted`).
- **Performance optimizations:** Added `120ms` debounce on company, contact, and application search inputs and `requestAnimationFrame`-coalesced `renderAll()` scheduling.
- **Service Worker cache** (`sw.js`) bumped to `job-crm-shell-v4` and updated to precache `/js/analytics.js`.
- **Sync error reporting** (`js/sync.js`) now persists sanitized `lastError` in metadata (redacting token fragments), displays it live in the Sync modal, and clears it on successful sync or disconnect.

## [3.0.0] - 2026-12-30

### Added
- Full **Job Outreach CRM**: company CRUD/archive/restore/delete, duplicate detection, outside-Kerala location fields (`state`, `country`, `industry`), contact verification tracking, CSV bulk import with validation & preview.
- Multiple **HR Contacts** per company with individual communication history.
- Multiple **Job Applications** per company with status, resume version, salary info, follow-up, interview schedule, and history.
- Hardened **Google Apps Script API v2** (`Code.gs`): `PropertiesService` secret token (`SYNC_SECRET_TOKEN`), `timingSafeEqual`, `CacheService` rate limit & failed-auth lockout, `LockService` locking, `CRM_ProcessedOps` idempotency, row-per-record `CRM_*` tabs, non-overlapping auto-merge + conflict detection, formula-safe mirror sheets, and legacy `App_State` migration.
- **Offline-first PWA**: IndexedDB persistence (`js/db.js`) with `localStorage` fallback, persistent sync queue with exponential backoff (`js/sync.js`), conflict-resolution UI, and Service Worker (`sw.js`).
- Self-contained stylesheet (`styles.css`) replacing runtime Tailwind CDN, plus strict CSP and security headers (`vercel.json`).
