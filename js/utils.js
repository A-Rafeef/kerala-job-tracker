/**
 * Security, validation, formatting, CSV, and duplicate-detection helpers.
 */
(function (global) {
  "use strict";

  const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeStr(val, maxLen = 4000) {
    if (val == null) return "";
    return String(val)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .slice(0, maxLen);
  }

  /** Allows only http: and https: URLs. Blocks javascript:, data:, vbscript:, etc. */
  function safeUrl(val) {
    const raw = String(val || "").trim();
    if (!raw) return "";
    let candidate = raw;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
      if (/^[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}(\/[^\s]*)?$/.test(candidate)) {
        candidate = "https://" + candidate;
      } else {
        return "";
      }
    }
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      return parsed.href;
    } catch (e) {
      return "";
    }
  }

  function safeMailto(email, subject, body) {
    const cleanEmail = String(email || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return "";
    const params = [];
    if (subject) params.push("subject=" + encodeURIComponent(safeStr(subject, 200)));
    if (body) params.push("body=" + encodeURIComponent(safeStr(body, 2000)));
    return "mailto:" + encodeURIComponent(cleanEmail) + (params.length ? "?" + params.join("&") : "");
  }

  /** Neutralize CSV formula injection (=, +, -, @, tab, CR) and quote safely */
  function csvCell(val) {
    let s = val == null ? "" : String(val);
    s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function uid(prefix = "ID") {
    const rand = (global.crypto && global.crypto.randomUUID)
      ? global.crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
    return `${prefix}-${rand}`;
  }

  function stripProtoKeys(obj) {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(stripProtoKeys);
    const out = {};
    Object.keys(obj).forEach((k) => {
      if (FORBIDDEN_KEYS.has(k)) return;
      out[k] = stripProtoKeys(obj[k]);
    });
    return out;
  }

  function normalizeName(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/\b(pvt|private|ltd|limited|inc|llc|llp|corp|corporation|group|india|kerala|co|solutions|services|technologies)\b/g, "")
      .replace(/[^a-z0-9]/g, "");
  }

  function extractMobileNumbers(phoneText, primaryWa) {
    const nums = [];
    const add = (raw) => {
      let d = String(raw || "").replace(/\D/g, "");
      if (d.length === 10 && /^[6-9]/.test(d)) d = "91" + d;
      if (d.length >= 10 && d.length <= 15) {
        if (!nums.includes(d)) nums.push(d);
      }
    };
    if (primaryWa) add(primaryWa);
    const str = String(phoneText || "");
    const inMatches = str.match(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}|(?:\+91[\s-]?)?[6-9]\d{9}/g) || [];
    inMatches.forEach(add);
    // Also support explicit international format like +1 415 555 0199 or +971 50 123 4567
    const intlMatches = str.match(/\+(?!91[\s-]?[04]\d)\d{1,3}(?:[\s-]\d{2,5}){2,4}/g) || [];
    intlMatches.forEach((m) => {
      const d = m.replace(/\D/g, "");
      if (!d.startsWith("911800") && !d.startsWith("911860") && !/^91[04]\d/.test(d) && d.length >= 10 && d.length <= 15) add(d);
    });
    return nums;
  }

  function formatPhoneDisplay(digits) {
    const d = String(digits || "").replace(/\D/g, "");
    if (!d) return "";
    if (d.length === 12 && d.startsWith("91")) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
    return `+${d}`;
  }

  function findDuplicateCompanies(companies, candidateName, candidateCity, excludeId) {
    const norm = normalizeName(candidateName);
    const rawLow = String(candidateName || "").trim().toLowerCase();
    const cityLow = String(candidateCity || "").trim().toLowerCase();
    if (!norm && !rawLow) return [];
    return companies.filter((c) => {
      if (c.deletedAt || c.id === excludeId) return false;
      const cn = normalizeName(c.name);
      const cl = String(c.name || "").trim().toLowerCase();
      if (cl === rawLow) return true;
      if (norm && cn && norm.length >= 4 && cn === norm) return true;
      if (norm && cn && norm.length >= 6 && (cn.includes(norm) || norm.includes(cn))) {
        if (!cityLow || String(c.city || "").toLowerCase().includes(cityLow)) return true;
      }
      return false;
    });
  }

  function findDuplicateVacancies(vacancies, candidate, excludeId) {
    const titleNorm = normalizeName(candidate && candidate.jobTitle);
    const compId = String((candidate && candidate.companyId) || "").trim();
    const compName = normalizeName(candidate && candidate.companyName);
    const urlClean = safeUrl(candidate && candidate.applicationUrl).toLowerCase().replace(/\/+$/, "");
    const locLow = String((candidate && candidate.location) || "").trim().toLowerCase();
    if (!titleNorm && !urlClean) return [];
    return (vacancies || []).filter((v) => {
      if (!v || v.deletedAt || v.id === excludeId) return false;
      const vUrl = safeUrl(v.applicationUrl).toLowerCase().replace(/\/+$/, "");
      if (urlClean && vUrl && urlClean === vUrl) return true;
      const vt = normalizeName(v.jobTitle);
      if (!titleNorm || !vt || vt !== titleNorm) return false;
      if (compId && v.companyId && compId === v.companyId) return true;
      const vComp = normalizeName(v.companyName);
      if (compName && vComp && compName === vComp) return true;
      if (locLow && String(v.location || "").trim().toLowerCase() === locLow) return true;
      return false;
    });
  }

  function todayISO(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function dateKey(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return String(iso).slice(0, 10);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function daysSince(iso) {
    if (!iso) return 0;
    const d = new Date(iso);
    if (isNaN(d)) return 0;
    return Math.floor((Date.now() - d.getTime()) / 86400000);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return String(iso);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ", " +
      d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  }

  function fmtShortDate(iso) {
    if (!iso) return "";
    const d = new Date(iso + (String(iso).length === 10 ? "T00:00:00" : ""));
    if (isNaN(d)) return String(iso);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  }

  /** RFC-4180 aware CSV parser */
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cur = "";
    let inQuotes = false;
    const s = String(text || "").replace(/^\uFEFF/, "");
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const next = s[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') { cur += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cur += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ",") { row.push(cur); cur = ""; }
        else if (ch === "\r" && next === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; i++; }
        else if (ch === "\n" || ch === "\r") { row.push(cur); rows.push(row); row = []; cur = ""; }
        else cur += ch;
      }
    }
    if (cur.length > 0 || row.length > 0) {
      row.push(cur);
      if (row.some((cell) => String(cell).trim() !== "")) rows.push(row);
    }
    return rows;
  }

  /** Strictly validate imported JSON backup files (both v3 CRM format and legacy v1/v2 format) */
  function validateBackupJSON(rawText) {
    if (typeof rawText !== "string" || !rawText.trim()) {
      return { ok: false, error: "File is empty." };
    }
    if (rawText.length > MAX_BACKUP_BYTES) {
      return { ok: false, error: "Backup file exceeds the 5 MB safety limit." };
    }
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (e) {
      return { ok: false, error: "Invalid JSON syntax." };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Backup root must be a JSON object." };
    }
    const clean = stripProtoKeys(parsed);

    // Format A: New v3 normalized CRM backup
    if (clean.schemaVersion === 3 && clean.collections && typeof clean.collections === "object") {
      const cols = ["companies", "contacts", "applications", "vacancies", "logs", "settings"];
      const outCols = {};
      for (const c of cols) {
        const val = clean.collections[c];
        if (val == null) { outCols[c] = []; continue; }
        if (!Array.isArray(val)) return { ok: false, error: `Invalid collection "${c}" (expected array).` };
        if (val.length > 10000) return { ok: false, error: `Collection "${c}" exceeds record limit.` };
        outCols[c] = val.filter((rec) => rec && typeof rec === "object" && !Array.isArray(rec) && typeof rec.id === "string" && /^[A-Za-z0-9._:-]{2,80}$/.test(rec.id));
      }
      return { ok: true, format: "v3", collections: outCols };
    }

    // Format B: Legacy v1/v2 backup ({ tracks, customCompanies, profile, templates, dailyGoal })
    if (clean.tracks && typeof clean.tracks === "object" && !Array.isArray(clean.tracks)) {
      if (clean.customCompanies && !Array.isArray(clean.customCompanies)) {
        return { ok: false, error: "Invalid legacy customCompanies array." };
      }
      return { ok: true, format: "legacy", legacy: clean };
    }

    return { ok: false, error: "Unrecognized backup schema. Expected a Kerala Job CRM v3 or legacy v1/v2 JSON backup." };
  }

  function diffChangedFields(beforeObj, afterObj) {
    const keys = new Set([...Object.keys(beforeObj || {}), ...Object.keys(afterObj || {})]);
    const changed = [];
    for (const k of keys) {
      if (k === "version" || k === "updatedAt" || k === "updatedBy") continue;
      if (JSON.stringify((beforeObj || {})[k]) !== JSON.stringify((afterObj || {})[k])) {
        changed.push(k);
      }
    }
    return changed;
  }

  function copyText(txt, onDone) {
    const text = String(txt || "");
    if (global.navigator && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => onDone && onDone(true)).catch(() => fallback());
    } else {
      fallback();
    }
    function fallback() {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        onDone && onDone(true);
      } catch (e) {
        onDone && onDone(false);
      }
    }
  }

  global.CRMUtils = {
    esc,
    safeStr,
    safeUrl,
    safeMailto,
    csvCell,
    uid,
    stripProtoKeys,
    normalizeName,
    extractMobileNumbers,
    formatPhoneDisplay,
    findDuplicateCompanies,
    findDuplicateVacancies,
    todayISO,
    dateKey,
    daysSince,
    fmtTime,
    fmtShortDate,
    parseCsv,
    validateBackupJSON,
    diffChangedFields,
    copyText
  };
})(window);
