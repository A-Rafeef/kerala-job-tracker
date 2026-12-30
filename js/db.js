/**
 * IndexedDB Persistence Layer (with graceful localStorage fallback)
 * Stores normalized, versioned CRM records + persistent offline sync queue.
 */
(function (global) {
  "use strict";

  const DB_NAME = "kerala_job_crm_v3";
  const DB_VERSION = 2;
  const STORES = ["companies", "contacts", "applications", "vacancies", "logs", "settings", "queue", "meta"];
  const FALLBACK_KEY = "kerala_job_crm_v3_fallback";

  let dbPromise = null;
  let useFallback = false;
  let memFallback = null;

  function openDB() {
    if (useFallback) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (!global.indexedDB) {
        useFallback = true;
        resolve(null);
        return;
      }
      let settled = false;
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          STORES.forEach((name) => {
            if (!db.objectStoreNames.contains(name)) {
              const keyPath = name === "queue" ? "opId" : (name === "meta" ? "key" : "id");
              db.createObjectStore(name, { keyPath });
            }
          });
        };
        req.onsuccess = () => {
          if (!settled) { settled = true; resolve(req.result); }
        };
        req.onerror = () => {
          useFallback = true;
          if (!settled) { settled = true; resolve(null); }
        };
        req.onblocked = () => {
          useFallback = true;
          if (!settled) { settled = true; resolve(null); }
        };
      } catch (e) {
        useFallback = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

  function loadFallbackStore() {
    if (memFallback) return memFallback;
    try {
      const raw = localStorage.getItem(FALLBACK_KEY);
      if (raw) {
        memFallback = JSON.parse(raw);
        return memFallback;
      }
    } catch (e) {}
    memFallback = { companies: {}, contacts: {}, applications: {}, vacancies: {}, logs: {}, settings: {}, queue: {}, meta: {} };
    return memFallback;
  }

  function saveFallbackStore() {
    try { localStorage.setItem(FALLBACK_KEY, JSON.stringify(memFallback)); } catch (e) {}
  }

  function keyField(store) {
    return store === "queue" ? "opId" : (store === "meta" ? "key" : "id");
  }

  async function getAll(store) {
    const db = await openDB();
    if (!db) {
      const fb = loadFallbackStore();
      return Object.values(fb[store] || {});
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function get(store, key) {
    const db = await openDB();
    if (!db) {
      const fb = loadFallbackStore();
      return (fb[store] && fb[store][key]) || null;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function put(store, record) {
    const db = await openDB();
    if (!db) {
      const fb = loadFallbackStore();
      fb[store] = fb[store] || {};
      fb[store][record[keyField(store)]] = record;
      saveFallbackStore();
      return record;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function putMany(store, records) {
    if (!records || !records.length) return;
    const db = await openDB();
    if (!db) {
      const fb = loadFallbackStore();
      fb[store] = fb[store] || {};
      const kf = keyField(store);
      records.forEach((r) => { fb[store][r[kf]] = r; });
      saveFallbackStore();
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      const os = tx.objectStore(store);
      records.forEach((r) => os.put(r));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function del(store, key) {
    const db = await openDB();
    if (!db) {
      const fb = loadFallbackStore();
      if (fb[store]) delete fb[store][key];
      saveFallbackStore();
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearStore(store) {
    const db = await openDB();
    if (!db) {
      const fb = loadFallbackStore();
      fb[store] = {};
      saveFallbackStore();
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getMeta(key, defaultVal = null) {
    const row = await get("meta", key);
    return row ? row.value : defaultVal;
  }

  async function setMeta(key, value) {
    await put("meta", { key, value });
  }

  /** Hydrate the 110 verified seed companies into normalized v3 records */
  function buildSeedCompanies() {
    const sectors = global.SEED_SECTORS || [];
    const statuses = global.SEED_STATUSES || [];
    const rows = global.SEED_ROWS || [];
    return rows.map((r) => {
      const waStatus = statuses[r[2]] || "Landline only";
      const isWa = r[1] === 1;
      const isHr = r[12] === 1;
      let prio = "Medium";
      if (waStatus === "Official WhatsApp" || (isWa && isHr)) prio = "High";
      else if (!isWa && !isHr) prio = "Low";
      const verifyFlag = r[14] === 1;
      return {
        id: "C" + String(r[0]).padStart(3, "0"),
        sl: r[0],
        group: isWa ? "wa" : "nowa",
        waStatus,
        industry: isWa ? "Non-IT (Kerala Outreach)" : "Non-IT",
        sector: sectors[r[3]] || "Other",
        city: r[5] || "",
        district: r[4] || "",
        state: "Kerala",
        country: "India",
        name: r[6] || "",
        phone: r[7] || "",
        waNumber: r[8] || "",
        waNumberUsed: r[8] || "",
        roleNote: r[9] || waStatus,
        email: r[10] || "",
        emailRaw: r[11] || r[10] || "",
        isHrEmail: isHr,
        website: r[13] || "",
        careersUrl: r[13] || "",
        source: "Google Sheet (Non-IT)",
        verificationStatus: verifyFlag ? "Needs Review" : "Verified",
        lastVerifiedAt: verifyFlag ? "" : "2026-12-30",
        verifyFlag,
        verified: !verifyFlag,
        stage: "Not Contacted",
        priority: prio,
        starred: false,
        archived: false,
        deletedAt: null,
        waSent: false, waSentAt: "",
        waReplied: false, waRepliedAt: "",
        emailSent: false, emailSentAt: "",
        called: false, calledAt: "",
        cvSent: false, cvSentAt: "",
        interviewSet: false, interviewSetAt: "",
        followUpDate: "",
        replyOutcome: "",
        replySnippet: "",
        resumeVersion: "",
        roleApplied: "",
        contactPerson: "",
        notes: "",
        version: 1,
        updatedAt: "",
        updatedBy: "seed"
      };
    });
  }

  /** Migrate legacy v1/v2 localStorage data seamlessly into normalized collections */
  function convertLegacyPayload(legacy, seedList) {
    const compMap = {};
    seedList.forEach((c) => { compMap[c.id] = Object.assign({}, c); });
    const logs = [];
    const now = new Date().toISOString();

    const custom = Array.isArray(legacy.customCompanies) ? legacy.customCompanies : [];
    custom.forEach((cc) => {
      if (!cc || typeof cc !== "object" || !cc.id) return;
      const waStatus = cc.waStatus || "Mobile (WhatsApp Chance)";
      compMap[cc.id] = Object.assign({
        id: cc.id,
        sl: Number(cc.sl) || 999,
        group: cc.group || (cc.waNumber ? "wa" : "nowa"),
        waStatus,
        industry: cc.industry || "Other",
        sector: cc.sector || "Other",
        city: cc.city || "",
        district: cc.district || "",
        state: cc.state || "Kerala",
        country: cc.country || "India",
        name: cc.name || "Untitled Company",
        phone: cc.phone || "",
        waNumber: cc.waNumber || "",
        waNumberUsed: cc.waNumber || "",
        roleNote: cc.roleNote || waStatus,
        email: cc.email || "",
        emailRaw: cc.emailRaw || cc.email || "",
        isHrEmail: !!cc.isHrEmail,
        website: cc.url || "",
        careersUrl: cc.url || "",
        source: "Manual Entry",
        verificationStatus: "Unverified",
        lastVerifiedAt: "",
        verifyFlag: false,
        verified: false,
        stage: "Not Contacted",
        priority: "Medium",
        starred: false,
        archived: false,
        deletedAt: null,
        waSent: false, waSentAt: "",
        waReplied: false, waRepliedAt: "",
        emailSent: false, emailSentAt: "",
        called: false, calledAt: "",
        cvSent: false, cvSentAt: "",
        interviewSet: false, interviewSetAt: "",
        followUpDate: "",
        replyOutcome: "",
        replySnippet: "",
        resumeVersion: "",
        roleApplied: "",
        contactPerson: "",
        notes: "",
        version: 1,
        updatedAt: now,
        updatedBy: "legacy-local"
      });
    });

    const tracks = legacy.tracks && typeof legacy.tracks === "object" ? legacy.tracks : {};
    Object.keys(tracks).forEach((id) => {
      const t = tracks[id];
      if (!t || typeof t !== "object" || !compMap[id]) return;
      const c = compMap[id];
      const fields = [
        "stage", "priority", "starred", "verified", "waNumberUsed",
        "waSent", "waSentAt", "waReplied", "waRepliedAt", "emailSent", "emailSentAt",
        "called", "calledAt", "cvSent", "cvSentAt", "interviewSet", "interviewSetAt",
        "followUpDate", "replyOutcome", "replySnippet", "resumeVersion", "roleApplied",
        "contactPerson", "notes", "updatedAt"
      ];
      fields.forEach((f) => {
        if (Object.prototype.hasOwnProperty.call(t, f)) c[f] = t[f];
      });
      if (t.verified) {
        c.verificationStatus = "Verified";
        if (!c.lastVerifiedAt) c.lastVerifiedAt = (t.updatedAt || now).slice(0, 10);
      }
      if (Array.isArray(t.logs)) {
        t.logs.forEach((l, idx) => {
          if (!l || !l.text) return;
          logs.push({
            id: `LOG-MIG-${id}-${idx}`,
            companyId: id,
            contactId: "",
            applicationId: "",
            ts: l.ts || now,
            text: String(l.text),
            type: l.type || "info",
            version: 1,
            updatedAt: l.ts || now,
            updatedBy: "legacy-local",
            deletedAt: null
          });
        });
      }
    });

    const settings = {
      id: "profile",
      profile: legacy.profile || null,
      templates: legacy.templates || null,
      dailyGoal: Number(legacy.dailyGoal) || 10,
      version: 1,
      updatedAt: now,
      updatedBy: "legacy-local"
    };

    return {
      companies: Object.values(compMap),
      contacts: [],
      applications: [],
      logs,
      settings: [settings]
    };
  }

  /** Initialize DB and migrate from legacy localStorage automatically if first v3 boot */
  async function initAndMigrate(defaultProfile, defaultTemplates) {
    const initialized = await getMeta("initialized", false);
    if (!initialized) {
      const seed = buildSeedCompanies();
      let legacyRaw = null;
      try {
        legacyRaw = localStorage.getItem("kerala_nonit_job_tracker_v2") || localStorage.getItem("kerala_nonit_job_tracker_v1");
      } catch (e) {}

      if (legacyRaw) {
        try {
          const parsed = JSON.parse(legacyRaw);
          if (parsed && typeof parsed === "object") {
            // Preserve automatic pre-migration backup before upgrading schema
            await setMeta("lastAutoBackup", {
              reason: "pre-migration",
              createdAt: new Date().toISOString(),
              format: "legacy",
              legacy: parsed
            });
            try { localStorage.setItem("kerala_job_crm_pre_migration_backup", legacyRaw); } catch (e) {}

            const migrated = convertLegacyPayload(parsed, seed);
            await putMany("companies", migrated.companies);
            if (migrated.logs.length) await putMany("logs", migrated.logs);
            const profRec = migrated.settings[0];
            profRec.profile = Object.assign({}, defaultProfile, profRec.profile || {});
            profRec.templates = Object.assign({}, defaultTemplates, profRec.templates || {});
            await put("settings", profRec);
            await setMeta("sampleLoaded", !!parsed.sampleLoaded);
            await setMeta("initialized", true);
            await setMeta("migratedFromLegacy", true);
            return;
          }
        } catch (e) {}
      }

      await putMany("companies", seed);
      await put("settings", {
        id: "profile",
        profile: Object.assign({}, defaultProfile),
        templates: Object.assign({}, defaultTemplates),
        dailyGoal: 10,
        version: 1,
        updatedAt: "",
        updatedBy: "seed"
      });
      await setMeta("initialized", true);
    }

    // Also migrate old sync URL if present (without storing weak PIN)
    const oldCfg = await getMeta("syncConfig", null);
    if (!oldCfg) {
      try {
        const legacySync = JSON.parse(localStorage.getItem("kerala_job_tracker_sync_cfg_v1") || "null");
        if (legacySync && legacySync.url) {
          await setMeta("syncConfig", {
            url: String(legacySync.url || ""),
            token: "", // user must enter the new strong Script Properties token
            lastSyncedAt: "",
            lastPulledSince: ""
          });
        }
      } catch (e) {}
    }
  }

  async function saveAutoBackup(reason) {
    const [companies, contacts, applications, vacancies, logs, settings] = await Promise.all([
      getAll("companies"),
      getAll("contacts"),
      getAll("applications"),
      getAll("vacancies"),
      getAll("logs"),
      getAll("settings")
    ]);
    const snap = {
      reason: String(reason || "manual"),
      createdAt: new Date().toISOString(),
      schemaVersion: 3,
      collections: { companies, contacts, applications, vacancies, logs, settings }
    };
    await setMeta("lastAutoBackup", snap);
    return snap;
  }

  async function getAutoBackup() {
    return getMeta("lastAutoBackup", null);
  }

  async function restoreAutoBackup() {
    const snap = await getAutoBackup();
    if (!snap) return { ok: false, error: "No automatic backup available yet." };
    const cols = snap.format === "legacy"
      ? convertLegacyPayload(snap.legacy, buildSeedCompanies())
      : (snap.collections || {});
    for (const k of ["companies", "contacts", "applications", "vacancies", "logs", "settings"]) {
      if (Array.isArray(cols[k])) {
        await clearStore(k);
        if (cols[k].length) await putMany(k, cols[k]);
      }
    }
    return { ok: true, reason: snap.reason, createdAt: snap.createdAt };
  }

  async function isUsingFallback() {
    await openDB();
    return useFallback;
  }

  global.CRMDB = {
    openDB,
    getAll,
    get,
    put,
    putMany,
    del,
    clearStore,
    getMeta,
    setMeta,
    buildSeedCompanies,
    convertLegacyPayload,
    initAndMigrate,
    saveAutoBackup,
    getAutoBackup,
    restoreAutoBackup,
    isUsingFallback
  };
})(window);
