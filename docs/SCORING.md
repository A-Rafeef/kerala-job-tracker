# Rule-Based Scoring, Recommendations & Analytics Definitions

This document explains every automated calculation in the **Job Outreach & Opportunity CRM**. No paid AI APIs or black-box models are used.

> **Important Disclaimer:** A **Compatibility Index (0–100%)** measures rule-based alignment between a vacancy's stated requirements and your configured **Candidate Profile**. It is **not** a probability of being shortlisted or hired.

---

## 1. Vacancy Compatibility Matching (`js/matching.js`)

### Insufficient-Data Guard
The engine **never fabricates a score** when data is insufficient:
- If a vacancy lacks a `jobTitle` **or** provides fewer than **2** of:
  1. `requiredSkills`
  2. `qualification`
  3. `experienceReq`
  4. `jobDescription` (at least 20 characters)
  → returns `scorable: false`, `score: null`, `label: "Insufficient Data"`.
- If the Candidate Profile has no skills, roles, qualifications, education, or preferred locations configured → returns `scorable: false`, `score: null`, `label: "Profile Incomplete"`.

### Default Weights (Configurable in `Profile → Matching Weights`)

| Criterion | Default Weight | Scoring Logic |
| --- | ---: | --- |
| Required Skills | `30` | `matchedSkills.length / requiredSkills.length` (case-insensitive substring match for tokens ≥ 3 chars) |
| Preferred Job Role | `20` | Exact/substring title match = `1.0`; partial word overlap = up to `0.85`; no overlap = `0.0` |
| Qualification Fit | `12` | `"Any Graduate"` / compatible degree = `1.0`; partial/unclear = `0.5`; mismatch = `0.2` |
| Experience Fit | `12` | Within range = `1.0`; 1 yr short = `0.55`; 2 yrs short = `0.25`; >2 yrs short = `0.05`; over-qualified (+2y) = `0.7` |
| Location Preference | `10` | Preferred state/city or Remote (when Remote preferred) = `1.0`; Remote when not explicitly checked = `0.75`; `"Other India"` = `0.7`; outside = `0.2` |
| Work Mode | `6` | Matches preferred mode (`On-site`, `Hybrid`, `Remote`) = `1.0`; else `0.25` |
| Vacancy Freshness | `5` | ≤ 7 days = `1.0`; ≤ 14d = `0.8`; ≤ 30d = `0.55`; ≤ 60d = `0.3`; older = `0.2` |
| Eligibility & Salary | `5` | Starts at `1.0`; `−0.5` if parsed max salary < `minSalaryLpa`; `−0.25` if `Unverified`; `0.0` if `Expired`/`Closed`/past deadline |

Scores are normalized strictly over the **sum of weights for criteria that actually have data**:

$$\text{Compatibility Score} = \text{round}\left(100 \times \frac{\sum_{i \in \text{available}} w_i \cdot r_i}{\sum_{i \in \text{available}} w_i}\right)$$

### Match Labels
- `75–100`: **High Match**
- `55–74`: **Good Match**
- `35–54`: **Partial Match**
- `0–34`: **Low Match**
- Past deadline / `Expired` / `Closed`: flagged **Expired / Closed**

---

## 2. Smart Company Recommendations (`recommendCompanies`)

Direct HR outreach recommendations explicitly distinguish opportunity quality:
- **`Verified Vacancy`**: company has ≥ 1 active, non-expired vacancy with `status: "Open"`.
- **`Unverified Vacancy`**: company has ≥ 1 active, non-expired vacancy with `status: "Unverified"`.
- **`Potential Employer`**: no active vacancy recorded — direct speculative HR outreach only.

Scoring factors (additive, floored at `0`):
- Open verified vacancy: `+30` (unverified vacancy: `+14`)
- Industry / sector matches candidate preference: `+15`
- Saved HR contact(s): `+15` (verified HR contact: `+10` bonus; direct HR email without contact record: `+12`)
- Verified company details: `+10`
- Official WhatsApp channel: `+8`
- Preferred location match: `+10`
- User priority: `High` (`+10`), `Medium` (`+4`), Starred (`+6`)
- Contact timing & anti-spam cooldown:
  - Never contacted: `+10`
  - Follow-up due today/overdue: `+16`
  - Contacted ≥ 14d ago with no reply and no application: `+8`
  - Contacted < 7d ago with no overdue follow-up and no open verified vacancy: `−25`
- Company marked `Needs Review`: `−12`

---

## 3. Daily Job Search Planner (`buildDailyPlan`)

Builds a **deduplicated** daily action list across 6 ordered buckets:
1. **Overdue & Due Today Follow-Ups** (companies & applications)
2. **Upcoming Interviews** (next 7 days)
3. **Suitable Open Vacancies** (excludes already-applied and expired/closed)
4. **High-Priority Pending Applications** (`Saved`, `Screening`, `Assignment` not already in overdue list)
5. **Contacts Requiring Verification** (`Needs Review` / `Unverified` HR contacts and companies)
6. **New Companies to Contact** (excludes any company already appearing in buckets 1–3, any company needing verification, and any company contacted within the last 14 days)

---

## 4. Advanced Analytics Definitions (`js/analytics.js`)

All metrics are computed strictly from real records matching active filters (`dateFrom`, `dateTo`, `location`, `sector`, `jobRole`, `channel`, `status`). **Zero denominators return `value: null` and display `"N/A"`.**

| Metric | Definition | Formula |
| --- | --- | --- |
| Total Applications | Count of non-archived, non-deleted filtered applications | `COUNT(applications)` |
| Response Rate | Share of contacted companies that replied or reached Interview/Offer | `Replied Companies ÷ Contacted Companies` |
| Interview Conversion Rate | Share of filtered applications reaching Interview or Offer | `(Interview + Offer Apps) ÷ Total Applications` |
| Offer Conversion Rate | Share of filtered applications resulting in an Offer | `Offer Apps ÷ Total Applications` |
| Average Response Time | Mean days between `sentAt` and `repliedAt` (only records with both valid timestamps where `repliedAt ≥ sentAt`) | `AVG(repliedAt − sentAt)` |
| WhatsApp / Email / Call Effectiveness | Reply or progression rate per outreach channel | `Channel Replied ÷ Channel Sent` |
| Follow-Up Effectiveness | Share of contacted companies with a scheduled/flagged follow-up that replied or progressed | `Progressed Follow-Ups ÷ Follow-Up Companies` |
| Weekly / Monthly Applications | Counts grouped by ISO Monday week (last 8 weeks) or `YYYY-MM` (last 6 months) | `COUNT(applications)` per bucket |
| Role / Location / Sector / Resume Breakdown | Grouped totals, interviews, offers, and conversion rates | `COUNT` & `Interviews ÷ Group Total` |
| Daily / Weekly Goal Progress | Unfiltered active outreach (`waSentAt`/`emailSentAt`/`calledAt`) and applications vs user-configured goals | `Actual ÷ Target` |
