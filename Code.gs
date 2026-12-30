/**
 * Kerala Job Outreach CRM — Hardened Google Apps Script Sync Backend (API v2)
 *
 * SECURITY SETUP (REQUIRED — NO DEFAULT PIN FALLBACK):
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Paste this entire Code.gs file and Save.
 * 3. Either:
 *    - Select `setupSecretToken` in the function dropdown and click Run (once).
 *      Open View -> Execution log to copy your generated strong token (shown once).
 *    OR
 *    - Go to Project Settings -> Script Properties -> Add:
 *        Property: SYNC_SECRET_TOKEN
 *        Value:    <a random secret string, at least 24 characters>
 * 4. Click Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Copy the Web App URL (ends with /exec) and paste it + your Secret Token
 *    into the CRM's Sync Settings modal on your laptop and phone.
 *
 * NOTES:
 * - All authenticated calls use HTTP POST with JSON body (`Content-Type: text/plain`).
 *   Credentials are NEVER accepted from URL query parameters.
 * - `doGet` exposes only a non-sensitive health check.
 * - Every record is stored individually with version numbers for conflict detection,
 *   row-level locking, and idempotent operation replay protection.
 */

const TOKEN_PROP_KEY = "SYNC_SECRET_TOKEN";
const MIN_TOKEN_LENGTH = 16;
const MAX_PAYLOAD_BYTES = 1500000;
const MAX_OPS_PER_BATCH = 100;
const MAX_STRING_LEN = 4000;
const MAX_PROCESSED_OPS = 1500;
const RATE_LIMIT_PER_MIN = 60;
const FAILED_AUTH_LIMIT = 10;

const SHEETS = {
  companies: "CRM_Companies",
  contacts: "CRM_Contacts",
  applications: "CRM_Applications",
  vacancies: "CRM_Vacancies",
  logs: "CRM_Logs",
  settings: "CRM_Settings",
  processedOps: "CRM_ProcessedOps",
  legacyState: "App_State",
  mirrorTracker: "Tracker",
  mirrorContacts: "Contacts",
  mirrorApplications: "Applications",
  mirrorVacancies: "Vacancies",
  mirrorLogs: "Activity_Log"
};

const VALID_COLLECTIONS = new Set(["companies", "contacts", "applications", "vacancies", "logs", "settings"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const ALLOWED_FIELDS = {
  companies: [
    "id", "sl", "name", "industry", "sector", "city", "district", "state", "country",
    "website", "careersUrl", "source", "verificationStatus", "lastVerifiedAt", "verified", "verifyFlag",
    "group", "waStatus", "phone", "waNumber", "waNumberUsed", "email", "emailRaw", "isHrEmail", "roleNote",
    "stage", "priority", "starred", "archived", "deletedAt",
    "waSent", "waSentAt", "waReplied", "waRepliedAt", "emailSent", "emailSentAt",
    "called", "calledAt", "cvSent", "cvSentAt", "interviewSet", "interviewSetAt",
    "followUpDate", "replyOutcome", "replySnippet", "resumeVersion", "roleApplied", "contactPerson",
    "notes", "version", "updatedAt", "updatedBy"
  ],
  contacts: [
    "id", "companyId", "fullName", "designation", "department", "phone", "whatsapp",
    "email", "linkedinUrl", "source", "verificationStatus", "lastContactedAt",
    "notes", "archived", "deletedAt", "version", "updatedAt", "updatedBy"
  ],
  applications: [
    "id", "companyId", "contactId", "vacancyId", "jobTitle", "vacancyUrl", "jobDescription",
    "appliedDate", "channel", "resumeVersion", "status", "followUpDate",
    "interviewDate", "salaryInfo", "location", "sector", "notes", "archived", "deletedAt",
    "version", "updatedAt", "updatedBy"
  ],
  vacancies: [
    "id", "companyId", "companyName", "jobTitle", "jobDescription", "requiredSkills",
    "qualification", "experienceReq", "employmentType", "workMode", "location", "state",
    "sector", "salaryRange", "source", "applicationUrl", "publishedDate", "deadline",
    "lastVerifiedAt", "status", "archived", "deletedAt", "createdAt", "notes",
    "version", "updatedAt", "updatedBy"
  ],
  logs: [
    "id", "companyId", "contactId", "applicationId", "ts", "text", "type",
    "version", "updatedAt", "updatedBy", "deletedAt"
  ],
  settings: [
    "id", "profile", "templates", "candidate", "matchWeights", "savedViews", "locations",
    "dailyGoal", "weeklyGoal", "version", "updatedAt", "updatedBy"
  ]
};

const URL_FIELDS = new Set(["website", "careersUrl", "linkedinUrl", "vacancyUrl", "applicationUrl"]);

/**
 * One-time helper: run from the Apps Script editor to generate & store a strong secret token.
 * Safe to skip if you already set SYNC_SECRET_TOKEN in Project Settings -> Script Properties.
 */
function setupSecretToken() {
  const props = PropertiesService.getScriptProperties();
  const existing = props.getProperty(TOKEN_PROP_KEY);
  if (existing && existing.length >= MIN_TOKEN_LENGTH) {
    Logger.log("SYNC_SECRET_TOKEN is already configured (length " + existing.length + "). Not overwritten.");
    return;
  }
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + ":" + Utilities.getUuid() + ":" + new Date().getTime() + ":" + Math.random()
  );
  const token = Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
  props.setProperty(TOKEN_PROP_KEY, token);
  Logger.log("Generated SYNC_SECRET_TOKEN (copy this now and keep it private):");
  Logger.log(token);
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function timingSafeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  const maxLen = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function checkRateLimit(bucket, limit, ttlSeconds) {
  try {
    const cache = CacheService.getScriptCache();
    const cur = Number(cache.get(bucket) || "0");
    if (cur >= limit) return false;
    cache.put(bucket, String(cur + 1), ttlSeconds);
    return true;
  } catch (e) {
    return true; // best-effort rate limiting
  }
}

function recordFailedAuth() {
  try {
    const cache = CacheService.getScriptCache();
    const key = "rl_auth_fail";
    const cur = Number(cache.get(key) || "0");
    cache.put(key, String(cur + 1), 600);
  } catch (e) {}
}

function isAuthLockedOut() {
  try {
    const cache = CacheService.getScriptCache();
    return Number(cache.get("rl_auth_fail") || "0") >= FAILED_AUTH_LIMIT;
  } catch (e) {
    return false;
  }
}

function validateAuth(token) {
  const configured = PropertiesService.getScriptProperties().getProperty(TOKEN_PROP_KEY) || "";
  if (configured.length < MIN_TOKEN_LENGTH) {
    return { ok: false, code: "SERVER_NOT_CONFIGURED", error: "Server sync token is not configured." };
  }
  if (isAuthLockedOut()) {
    return { ok: false, code: "RATE_LIMITED", error: "Too many failed attempts. Try again later." };
  }
  if (!token || typeof token !== "string" || token.length < MIN_TOKEN_LENGTH) {
    recordFailedAuth();
    return { ok: false, code: "UNAUTHORIZED", error: "Authentication failed." };
  }
  if (!timingSafeEqual(token.trim(), configured.trim())) {
    recordFailedAuth();
    return { ok: false, code: "UNAUTHORIZED", error: "Authentication failed." };
  }
  return { ok: true };
}

function sanitizeUrl(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (/^https?:\/\/[^\s]+$/i.test(s)) return s.slice(0, 1000);
  if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(\/[^\s]*)?$/i.test(s)) return ("https://" + s).slice(0, 1000);
  return "";
}

function sanitizeString(val, maxLen) {
  if (val == null) return "";
  const s = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  return s.slice(0, maxLen || MAX_STRING_LEN);
}

/** Neutralize Google Sheets formula injection on human-readable mirror tabs */
function sheetSafe(val) {
  if (val == null) return "";
  if (typeof val === "boolean" || typeof val === "number") return val;
  const s = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

function sanitizeRecord(collection, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const allowed = ALLOWED_FIELDS[collection];
  if (!allowed) return null;
  const out = {};
  for (let i = 0; i < allowed.length; i++) {
    const key = allowed[i];
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const v = input[key];
    if (URL_FIELDS.has(key)) {
      out[key] = sanitizeUrl(v);
    } else if (key === "profile" || key === "templates") {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const sub = {};
        Object.keys(v).forEach(function (sk) {
          if (!FORBIDDEN_KEYS.has(sk)) sub[sanitizeString(sk, 40)] = sanitizeString(v[sk], 2000);
        });
        out[key] = sub;
      }
    } else if (key === "candidate" || key === "matchWeights") {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const sub = {};
        Object.keys(v).slice(0, 30).forEach(function (sk) {
          if (FORBIDDEN_KEYS.has(sk)) return;
          const ck = sanitizeString(sk, 40);
          const sv = v[sk];
          if (Array.isArray(sv)) {
            sub[ck] = sv.slice(0, 100).map(function (item) { return sanitizeString(item, 120); }).filter(Boolean);
          } else if (typeof sv === "number") {
            sub[ck] = isFinite(sv) ? sv : 0;
          } else if (typeof sv === "boolean") {
            sub[ck] = sv;
          } else if (sv === null) {
            sub[ck] = null;
          } else {
            sub[ck] = sanitizeString(sv, 600);
          }
        });
        out[key] = sub;
      }
    } else if (key === "locations" && Array.isArray(v)) {
      out[key] = v.slice(0, 80).map(function (item) { return sanitizeString(item, 80); }).filter(Boolean);
    } else if (key === "savedViews" && Array.isArray(v)) {
      out[key] = v.slice(0, 40).map(function (item) {
        if (!item || typeof item !== "object" || Array.isArray(item)) return null;
        const cleanView = {
          id: sanitizeString(item.id || "", 60),
          name: sanitizeString(item.name || "", 80),
          tab: sanitizeString(item.tab || "companies", 24),
          filters: {}
        };
        if (item.filters && typeof item.filters === "object" && !Array.isArray(item.filters)) {
          Object.keys(item.filters).slice(0, 20).forEach(function (fk) {
            if (FORBIDDEN_KEYS.has(fk)) return;
            const fv = item.filters[fk];
            cleanView.filters[sanitizeString(fk, 32)] = typeof fv === "boolean" ? fv : sanitizeString(fv, 120);
          });
        }
        return cleanView.id && cleanView.name ? cleanView : null;
      }).filter(Boolean);
    } else if (typeof v === "boolean") {
      out[key] = v;
    } else if (typeof v === "number") {
      out[key] = isFinite(v) ? v : 0;
    } else if (v === null) {
      out[key] = null;
    } else {
      out[key] = sanitizeString(v, key === "jobDescription" || key === "notes" || key === "requiredSkills" ? 4000 : 1000);
    }
  }
  if (!out.id || typeof out.id !== "string" || !/^[A-Za-z0-9._:-]{2,80}$/.test(out.id)) return null;
  return out;
}

function getOrCreateSheet(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headers && headers.length) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
    }
  }
  return sh;
}

function loadCollectionMap(ss, collection) {
  const sh = getOrCreateSheet(ss, SHEETS[collection], ["id", "version", "updatedAt", "deleted", "payloadJson"]);
  const lastRow = sh.getLastRow();
  const map = {};
  const rowIndex = {};
  if (lastRow < 2) return { sh, map, rowIndex };
  const vals = sh.getRange(2, 1, lastRow - 1, 5).getValues();
  for (let i = 0; i < vals.length; i++) {
    const id = String(vals[i][0] || "");
    if (!id) continue;
    rowIndex[id] = i + 2;
    try {
      const rec = JSON.parse(String(vals[i][4] || "{}"));
      rec.id = id;
      rec.version = Number(vals[i][1]) || Number(rec.version) || 1;
      rec.updatedAt = String(vals[i][2] || rec.updatedAt || "");
      map[id] = rec;
    } catch (e) {}
  }
  return { sh, map, rowIndex };
}

function writeCollectionRecord(ctx, rec) {
  const rowData = [
    sheetSafe(rec.id),
    Number(rec.version) || 1,
    sheetSafe(rec.updatedAt || ""),
    rec.deletedAt ? "1" : "0",
    JSON.stringify(rec)
  ];
  const rIdx = ctx.rowIndex[rec.id];
  if (rIdx) {
    ctx.sh.getRange(rIdx, 1, 1, 5).setValues([rowData]);
  } else {
    const newRow = ctx.sh.getLastRow() + 1;
    ctx.sh.getRange(newRow, 1, 1, 5).setValues([rowData]);
    ctx.rowIndex[rec.id] = newRow;
  }
  ctx.map[rec.id] = rec;
}

function loadProcessedOps(ss) {
  const sh = getOrCreateSheet(ss, SHEETS.processedOps, ["opId", "appliedAt"]);
  const set = new Set();
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    const start = Math.max(2, lastRow - MAX_PROCESSED_OPS + 1);
    const vals = sh.getRange(start, 1, lastRow - start + 1, 1).getValues();
    for (let i = 0; i < vals.length; i++) {
      const id = String(vals[i][0] || "");
      if (id) set.add(id);
    }
  }
  return { sh, set };
}

function recordProcessedOp(ctx, opId) {
  ctx.set.add(opId);
  const nextRow = ctx.sh.getLastRow() + 1;
  ctx.sh.getRange(nextRow, 1, 1, 2).setValues([[sheetSafe(opId), new Date().toISOString()]]);
  try {
    CacheService.getScriptCache().put("op_" + opId, "1", 21600);
  } catch (e) {}
}

function isOpProcessed(ctx, opId) {
  if (ctx.set.has(opId)) return true;
  try {
    return CacheService.getScriptCache().get("op_" + opId) === "1";
  } catch (e) {
    return false;
  }
}

/** Auto-migrate v1 App_State JSON blob into normalized v2 CRM sheets (non-destructive) */
function maybeMigrateLegacyState(ss) {
  const compCtx = loadCollectionMap(ss, "companies");
  if (Object.keys(compCtx.map).length > 0) return false;
  const legacySh = ss.getSheetByName(SHEETS.legacyState);
  if (!legacySh || legacySh.getLastRow() < 2) return false;
  const raw = legacySh.getRange(2, 1, legacySh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0] || ""); }).join("");
  if (!raw) return false;
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch (e) { return false; }
  if (!parsed || typeof parsed !== "object") return false;

  const now = new Date().toISOString();
  const tracks = parsed.tracks || {};
  const custom = Array.isArray(parsed.customCompanies) ? parsed.customCompanies : [];
  const logCtx = loadCollectionMap(ss, "logs");

  custom.forEach(function (c) {
    if (!c || !c.id) return;
    const merged = Object.assign({}, c, tracks[c.id] || {}, {
      state: c.state || "Kerala",
      country: c.country || "India",
      version: 1,
      updatedAt: (tracks[c.id] && tracks[c.id].updatedAt) || now,
      updatedBy: "legacy-migration"
    });
    delete merged.logs;
    const clean = sanitizeRecord("companies", merged);
    if (clean) writeCollectionRecord(compCtx, clean);
  });

  Object.keys(tracks).forEach(function (id) {
    const t = tracks[id];
    if (!t || typeof t !== "object") return;
    if (!compCtx.map[id]) {
      const stub = Object.assign({ id: id }, t, { version: 1, updatedAt: t.updatedAt || now, updatedBy: "legacy-migration" });
      delete stub.logs;
      const clean = sanitizeRecord("companies", stub);
      if (clean) writeCollectionRecord(compCtx, clean);
    }
    if (Array.isArray(t.logs)) {
      t.logs.forEach(function (l, idx) {
        if (!l || !l.text) return;
        const logRec = sanitizeRecord("logs", {
          id: "LOG-MIG-" + id + "-" + idx,
          companyId: id,
          ts: l.ts || now,
          text: l.text,
          type: l.type || "info",
          version: 1,
          updatedAt: l.ts || now,
          updatedBy: "legacy-migration"
        });
        if (logRec && !logCtx.map[logRec.id]) writeCollectionRecord(logCtx, logRec);
      });
    }
  });

  const setCtx = loadCollectionMap(ss, "settings");
  const profRec = sanitizeRecord("settings", {
    id: "profile",
    profile: parsed.profile || {},
    templates: parsed.templates || {},
    dailyGoal: Number(parsed.dailyGoal) || 10,
    version: 1,
    updatedAt: now,
    updatedBy: "legacy-migration"
  });
  if (profRec) writeCollectionRecord(setCtx, profRec);
  return true;
}

function updateMirrors(ss, touched) {
  if (touched.companies) {
    const ctx = loadCollectionMap(ss, "companies");
    const list = Object.keys(ctx.map).map(function (k) { return ctx.map[k]; }).filter(function (r) { return !r.deletedAt; });
    list.sort(function (a, b) { return (Number(a.sl) || 9999) - (Number(b.sl) || 9999); });
    const sh = getOrCreateSheet(ss, SHEETS.mirrorTracker);
    const headers = [
      "ID", "Sl. No", "Company Name", "Industry", "Sector", "City", "District", "State", "Country",
      "Website", "Careers URL", "Source", "Verification", "Last Verified",
      "Phone", "WA Used", "Email", "Stage", "Priority", "Starred", "Archived",
      "WA Sent", "WA Replied", "Email Sent", "CV Sent", "Called", "Follow-Up Date",
      "Outcome", "Resume Version", "Notes", "Version", "Last Updated"
    ];
    const rows = list.map(function (r) {
      return [
        r.id, r.sl || "", r.name || "", r.industry || "", r.sector || "", r.city || "", r.district || "", r.state || "Kerala", r.country || "India",
        r.website || "", r.careersUrl || "", r.source || "", r.verificationStatus || "", r.lastVerifiedAt || "",
        r.phone || "", r.waNumberUsed || r.waNumber || "", r.email || "", r.stage || "Not Contacted", r.priority || "Medium",
        r.starred ? "Yes" : "No", r.archived ? "Yes" : "No",
        r.waSent ? "Yes" : "No", r.waReplied ? "Yes" : "No", r.emailSent ? "Yes" : "No", r.cvSent ? "Yes" : "No", r.called ? "Yes" : "No",
        r.followUpDate || "", r.replyOutcome || "", r.resumeVersion || "", r.notes || "", r.version || 1, r.updatedAt || ""
      ].map(sheetSafe);
    });
    sh.clearContents();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sh.setFrozenRows(1);
  }

  if (touched.contacts) {
    const ctx = loadCollectionMap(ss, "contacts");
    const list = Object.keys(ctx.map).map(function (k) { return ctx.map[k]; }).filter(function (r) { return !r.deletedAt; });
    const sh = getOrCreateSheet(ss, SHEETS.mirrorContacts);
    const headers = ["ID", "Company ID", "Full Name", "Designation", "Department", "Phone", "WhatsApp", "Email", "LinkedIn", "Source", "Verification", "Last Contacted", "Archived", "Notes", "Version", "Updated At"];
    const rows = list.map(function (r) {
      return [
        r.id, r.companyId || "", r.fullName || "", r.designation || "", r.department || "",
        r.phone || "", r.whatsapp || "", r.email || "", r.linkedinUrl || "", r.source || "",
        r.verificationStatus || "", r.lastContactedAt || "", r.archived ? "Yes" : "No", r.notes || "", r.version || 1, r.updatedAt || ""
      ].map(sheetSafe);
    });
    sh.clearContents();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sh.setFrozenRows(1);
  }

  if (touched.applications) {
    const ctx = loadCollectionMap(ss, "applications");
    const list = Object.keys(ctx.map).map(function (k) { return ctx.map[k]; }).filter(function (r) { return !r.deletedAt; });
    const sh = getOrCreateSheet(ss, SHEETS.mirrorApplications);
    const headers = ["ID", "Company ID", "Contact ID", "Job Title", "Status", "Applied Date", "Channel", "Resume Version", "Follow-Up", "Interview Date", "Salary Info", "Vacancy URL", "Archived", "Notes", "Version", "Updated At"];
    const rows = list.map(function (r) {
      return [
        r.id, r.companyId || "", r.contactId || "", r.jobTitle || "", r.status || "",
        r.appliedDate || "", r.channel || "", r.resumeVersion || "", r.followUpDate || "",
        r.interviewDate || "", r.salaryInfo || "", r.vacancyUrl || "", r.archived ? "Yes" : "No",
        r.notes || "", r.version || 1, r.updatedAt || ""
      ].map(sheetSafe);
    });
    sh.clearContents();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sh.setFrozenRows(1);
  }

  if (touched.vacancies) {
    const ctx = loadCollectionMap(ss, "vacancies");
    const list = Object.keys(ctx.map).map(function (k) { return ctx.map[k]; }).filter(function (r) { return !r.deletedAt; });
    const sh = getOrCreateSheet(ss, SHEETS.mirrorVacancies);
    const headers = [
      "ID", "Company ID", "Company Name", "Job Title", "Status", "Work Mode", "Employment Type",
      "Location", "State", "Sector", "Required Skills", "Qualification", "Experience Req",
      "Salary Range", "Source", "Application URL", "Published", "Deadline", "Last Verified",
      "Archived", "Notes", "Version", "Updated At"
    ];
    const rows = list.map(function (r) {
      return [
        r.id, r.companyId || "", r.companyName || "", r.jobTitle || "", r.status || "Unverified",
        r.workMode || "", r.employmentType || "", r.location || "", r.state || "", r.sector || "",
        r.requiredSkills || "", r.qualification || "", r.experienceReq || "", r.salaryRange || "",
        r.source || "", r.applicationUrl || "", r.publishedDate || "", r.deadline || "", r.lastVerifiedAt || "",
        r.archived ? "Yes" : "No", r.notes || "", r.version || 1, r.updatedAt || ""
      ].map(sheetSafe);
    });
    sh.clearContents();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sh.setFrozenRows(1);
  }

  if (touched.logs) {
    const ctx = loadCollectionMap(ss, "logs");
    const list = Object.keys(ctx.map).map(function (k) { return ctx.map[k]; }).filter(function (r) { return !r.deletedAt; });
    list.sort(function (a, b) { return String(b.ts || "").localeCompare(String(a.ts || "")); });
    const capped = list.slice(0, 1000);
    const sh = getOrCreateSheet(ss, SHEETS.mirrorLogs);
    const headers = ["Log ID", "Timestamp", "Company ID", "Contact ID", "Application ID", "Type", "Action"];
    const rows = capped.map(function (r) {
      return [r.id, r.ts || "", r.companyId || "", r.contactId || "", r.applicationId || "", r.type || "info", r.text || ""].map(sheetSafe);
    });
    sh.clearContents();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sh.setFrozenRows(1);
  }
}

function handlePull(ss, body) {
  maybeMigrateLegacyState(ss);
  const since = sanitizeString(body.since || "", 60);
  const out = {};
  ["companies", "contacts", "applications", "vacancies", "logs", "settings"].forEach(function (col) {
    const ctx = loadCollectionMap(ss, col);
    out[col] = Object.keys(ctx.map)
      .map(function (k) { return ctx.map[k]; })
      .filter(function (rec) { return !since || String(rec.updatedAt || "") > since; });
  });
  return { ok: true, apiVersion: 2, serverTime: new Date().toISOString(), collections: out };
}

function handlePushOps(ss, body) {
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (ops.length > MAX_OPS_PER_BATCH) {
    return { ok: false, code: "BATCH_TOO_LARGE", error: "Maximum " + MAX_OPS_PER_BATCH + " operations per request." };
  }
  const clientId = sanitizeString(body.clientId || "unknown", 64);
  const procCtx = loadProcessedOps(ss);
  const contexts = {};
  const touched = {};
  const results = [];
  const conflicts = [];

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || typeof op !== "object") {
      results.push({ status: "rejected", error: "Invalid operation" });
      continue;
    }
    const opId = sanitizeString(op.opId || "", 90);
    const col = sanitizeString(op.collection || "", 32);
    if (!opId || !VALID_COLLECTIONS.has(col)) {
      results.push({ opId: opId, status: "rejected", error: "Invalid opId or collection" });
      continue;
    }
    if (isOpProcessed(procCtx, opId)) {
      results.push({ opId: opId, collection: col, status: "duplicate" });
      continue;
    }

    if (!contexts[col]) contexts[col] = loadCollectionMap(ss, col);
    const ctx = contexts[col];
    const clean = sanitizeRecord(col, op.record);
    if (!clean) {
      results.push({ opId: opId, collection: col, status: "rejected", error: "Invalid record payload" });
      continue;
    }

    const existing = ctx.map[clean.id];
    const baseVersion = Number(op.baseVersion) || 0;
    const now = new Date().toISOString();

    // Logs are append-only & idempotent by ID
    if (col === "logs") {
      if (!existing) {
        clean.version = 1;
        clean.updatedAt = clean.updatedAt || now;
        clean.updatedBy = clientId;
        writeCollectionRecord(ctx, clean);
        touched.logs = true;
      }
      recordProcessedOp(procCtx, opId);
      results.push({ opId: opId, collection: col, id: clean.id, status: "applied", record: ctx.map[clean.id] });
      continue;
    }

    // Conflict detection: server has a newer version written by another client
    if (existing && existing.version > baseVersion && !op.force && existing.updatedBy !== clientId) {
      const changed = Array.isArray(op.changedFields) ? op.changedFields : [];
      if (changed.length > 0 && op.baseSnapshot && typeof op.baseSnapshot === "object") {
        // Attempt safe non-overlapping field auto-merge
        const overlapping = [];
        for (let f = 0; f < changed.length; f++) {
          const fld = changed[f];
          if (FORBIDDEN_KEYS.has(fld) || fld === "version" || fld === "updatedAt" || fld === "updatedBy") continue;
          const prevVal = JSON.stringify(op.baseSnapshot[fld]);
          const srvVal = JSON.stringify(existing[fld]);
          const cliVal = JSON.stringify(clean[fld]);
          if (srvVal !== prevVal && cliVal !== srvVal) overlapping.push(fld);
        }
        if (overlapping.length === 0) {
          const merged = Object.assign({}, existing);
          for (let f = 0; f < changed.length; f++) {
            const fld = changed[f];
            if (!FORBIDDEN_KEYS.has(fld) && Object.prototype.hasOwnProperty.call(clean, fld)) {
              merged[fld] = clean[fld];
            }
          }
          merged.version = existing.version + 1;
          merged.updatedAt = now;
          merged.updatedBy = clientId;
          writeCollectionRecord(ctx, merged);
          recordProcessedOp(procCtx, opId);
          touched[col] = true;
          results.push({ opId: opId, collection: col, id: merged.id, status: "merged", record: merged });
          continue;
        }
      }
      conflicts.push({
        opId: opId,
        collection: col,
        id: clean.id,
        serverRecord: existing,
        clientRecord: clean
      });
      results.push({ opId: opId, collection: col, id: clean.id, status: "conflict", serverRecord: existing });
      continue;
    }

    clean.version = existing ? existing.version + 1 : 1;
    clean.updatedAt = now;
    clean.updatedBy = clientId;
    writeCollectionRecord(ctx, clean);
    recordProcessedOp(procCtx, opId);
    touched[col] = true;
    results.push({ opId: opId, collection: col, id: clean.id, status: "applied", record: clean });
  }

  try {
    updateMirrors(ss, touched);
  } catch (mirrorErr) {
    // Mirror failure must not lose committed record ops
  }

  return {
    ok: true,
    apiVersion: 2,
    serverTime: new Date().toISOString(),
    results: results,
    conflicts: conflicts
  };
}

/** Health ping only — NO data and NO token auth accepted on GET query parameters */
function doGet() {
  return jsonResponse({ ok: true, status: "healthy", apiVersion: 2 });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (!checkRateLimit("rl_global_min", RATE_LIMIT_PER_MIN, 60)) {
      return jsonResponse({ ok: false, code: "RATE_LIMITED", error: "Rate limit exceeded. Retry shortly." });
    }
    const rawBody = (e && e.postData && e.postData.contents) || "";
    if (!rawBody || rawBody.length > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ ok: false, code: "INVALID_PAYLOAD", error: "Request body is missing or too large." });
    }
    let body;
    try {
      body = JSON.parse(rawBody);
    } catch (parseErr) {
      return jsonResponse({ ok: false, code: "INVALID_JSON", error: "Malformed JSON request." });
    }
    if (!body || typeof body !== "object") {
      return jsonResponse({ ok: false, code: "INVALID_PAYLOAD", error: "Invalid request payload." });
    }

    const auth = validateAuth(body.token);
    if (!auth.ok) {
      return jsonResponse(auth);
    }

    const action = sanitizeString(body.action || "", 24);
    if (action === "ping") {
      return jsonResponse({ ok: true, apiVersion: 2, serverTime: new Date().toISOString() });
    }
    if (action === "pull") {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      return jsonResponse(handlePull(ss, body));
    }
    if (action === "pushOps") {
      const gotLock = lock.tryLock(15000);
      if (!gotLock) {
        return jsonResponse({ ok: false, code: "BUSY", error: "Concurrent update in progress. Retry shortly." });
      }
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      return jsonResponse(handlePushOps(ss, body));
    }

    return jsonResponse({ ok: false, code: "UNKNOWN_ACTION", error: "Unsupported action." });
  } catch (err) {
    Logger.log("doPost internal error: " + (err && err.stack ? err.stack : String(err)));
    return jsonResponse({ ok: false, code: "INTERNAL_ERROR", error: "An internal sync error occurred." });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
