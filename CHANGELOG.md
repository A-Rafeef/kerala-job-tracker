# Changelog

All notable changes to the Kerala Job Outreach CRM are documented in this file.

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
