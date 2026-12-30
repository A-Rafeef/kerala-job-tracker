/**
 * Kerala Non-IT Job Outreach Tracker — Google Sheets 2-Way Sync Backend
 *
 * SETUP:
 * 1. Open your Google Sheet: Kerala Non-IT Companies - WhatsApp Chance Numbers
 * 2. Go to Extensions -> Apps Script
 * 3. Delete any code in Code.gs and paste this entire file.
 * 4. Change SYNC_PIN below to your own private PIN (keep it secret!).
 * 5. Click Deploy -> New deployment -> Select type: Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 6. Authorize permissions and copy the Web App URL (ends with /exec).
 * 7. Open your Vercel website -> Sheet Sync -> paste Web App URL + PIN -> Connect & Pull!
 *
 * Tip: Every save updates:
 *   - App_State   (full JSON backup synced between mobile & laptop, chunked safely)
 *   - Tracker     (clean human-readable sheet view of all companies & statuses)
 *   - Activity_Log (chronological log of every new action)
 */

const SYNC_PIN = "CHANGE_ME_2026";
const STATE_SHEET = "App_State";
const TRACKER_SHEET = "Tracker";
const LOG_SHEET = "Activity_Log";
const CHUNK_SIZE = 45000; // safely below Google Sheets 50k chars/cell limit

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function checkPin(pin) {
  if (!SYNC_PIN || SYNC_PIN === "CHANGE_ME_2026") {
    return String(pin || "").length >= 4;
  }
  return String(pin || "") === String(SYNC_PIN);
}

function readState(ss) {
  const sh = ss.getSheetByName(STATE_SHEET);
  if (!sh) return null;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return null;
  const chunks = sh.getRange(2, 1, lastRow - 1, 1).getValues().map(r => String(r[0] || ""));
  const raw = chunks.join("");
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    return null;
  }
}

function writeState(ss, payload) {
  const sh = getOrCreateSheet(ss, STATE_SHEET);
  const raw = JSON.stringify(payload);
  sh.clearContents();
  sh.getRange(1, 1, 1, 2).setValues([["State JSON Chunks (Do not edit)", "Updated At: " + new Date().toISOString()]]);
  const rows = [];
  for (let i = 0; i < raw.length; i += CHUNK_SIZE) {
    rows.push([raw.slice(i, i + CHUNK_SIZE)]);
  }
  if (rows.length > 0) {
    sh.getRange(2, 1, rows.length, 1).setValues(rows);
  }
}

function writeTrackerMirror(ss, companies, tracks) {
  if (!Array.isArray(companies) || !companies.length) return;
  const sh = getOrCreateSheet(ss, TRACKER_SHEET);
  const headers = [
    "Sl. No", "Starred", "Company Name", "District", "Sector", "Channel",
    "Phone", "WA Number Used", "Email", "Stage", "Priority",
    "WA Sent", "WA Sent At", "WA Replied", "WA Replied At",
    "Email Sent", "CV Sent", "Called", "Interview Set",
    "Resume Version", "Follow-Up Date", "Reply Outcome", "Reply Quote",
    "Role Applied", "Contact Person", "Notes", "Last Updated"
  ];
  const rows = companies.map(c => {
    const t = (tracks && tracks[c.id]) || {};
    return [
      c.sl || "",
      t.starred ? "Yes" : "No",
      c.name || "",
      c.district || "",
      c.sector || "",
      c.waStatus || "",
      c.phone || "",
      t.waNumberUsed || c.waNumber || "",
      c.email || "",
      t.stage || "Not Contacted",
      t.priority || "Medium",
      t.waSent ? "Yes" : "No",
      t.waSentAt || "",
      t.waReplied ? "Yes" : "No",
      t.waRepliedAt || "",
      t.emailSent ? "Yes" : "No",
      t.cvSent ? "Yes" : "No",
      t.called ? "Yes" : "No",
      t.interviewSet ? "Yes" : "No",
      t.resumeVersion || "",
      t.followUpDate || "",
      t.replyOutcome || "",
      t.replySnippet || "",
      t.roleApplied || "",
      t.contactPerson || "",
      t.notes || "",
      t.updatedAt || ""
    ];
  });
  sh.clearContents();
  sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  sh.setFrozenRows(1);
}

function appendActivityLog(ss, events) {
  if (!Array.isArray(events) || !events.length) return;
  const sh = getOrCreateSheet(ss, LOG_SHEET);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, 4).setValues([["Timestamp", "Company ID", "Company Name", "Action"]]);
    sh.setFrozenRows(1);
  }
  const rows = events.slice(0, 200).map(ev => [
    ev.ts || new Date().toISOString(),
    ev.companyId || "",
    ev.companyName || "",
    ev.text || ""
  ]);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 4).setValues(rows);
}

function doGet(e) {
  try {
    const pin = (e && e.parameter && e.parameter.pin) || "";
    if (!checkPin(pin)) {
      return jsonResponse({ ok: false, error: "Invalid PIN" });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const state = readState(ss);
    return jsonResponse({
      ok: true,
      state: state,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!checkPin(body.pin)) {
      return jsonResponse({ ok: false, error: "Invalid PIN" });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (body.action === "push" && body.state) {
      writeState(ss, body.state);
      if (Array.isArray(body.companies)) {
        writeTrackerMirror(ss, body.companies, body.state.tracks || {});
      }
      if (Array.isArray(body.recentLogs) && body.recentLogs.length > 0) {
        appendActivityLog(ss, body.recentLogs);
      }
      return jsonResponse({
        ok: true,
        savedAt: new Date().toISOString()
      });
    }
    return jsonResponse({ ok: false, error: "Unknown action" });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
