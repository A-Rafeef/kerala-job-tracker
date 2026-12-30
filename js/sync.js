/**
 * Conflict-Free Record-Level Sync Engine
 * - All authenticated calls use HTTP POST body (NO credentials in URL query params)
 * - Persistent IndexedDB pending queue with idempotent opId
 * - Exponential backoff retries
 * - Never overwrites records with unsynchronized local ops during pull
 * - Surfaces unsafe overlapping edits as explicit conflicts for user resolution
 */
(function (global) {
  "use strict";

  const DB = global.CRMDB;
  const U = global.CRMUtils;

  const MAX_BATCH = 50;
  const BASE_BACKOFF_MS = 2000;
  const MAX_BACKOFF_MS = 60000;

  let clientId = "";
  let syncConfig = { url: "", token: "", lastSyncedAt: "", lastPulledSince: "" };
  let conflicts = [];
  let lastError = "";
  let retryAttempt = 0;
  let retryTimer = null;
  let pushTimer = null;
  let isSyncing = false;
  let statusListeners = [];
  let dataListeners = [];

  function onStatus(fn) { statusListeners.push(fn); }
  function onRemoteUpdate(fn) { dataListeners.push(fn); }

  function sanitizeError(msg) {
    return String(msg || "").replace(/token["']?\s*[:=]\s*["']?[^"',\s]+/gi, "token=[redacted]").slice(0, 240);
  }

  function emitStatus(state, detail = "") {
    statusListeners.forEach((fn) => fn({
      state, // idle | offline | pending | syncing | ok | conflict | error
      detail,
      lastError,
      online: navigator.onLine !== false,
      lastSyncedAt: syncConfig.lastSyncedAt || "",
      conflictCount: conflicts.length
    }));
  }

  function isValidEndpoint(url) {
    const clean = U.safeUrl(url);
    return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i.test(clean);
  }

  async function init() {
    clientId = await DB.getMeta("clientId", "");
    if (!clientId) {
      clientId = U.uid("DEV");
      await DB.setMeta("clientId", clientId);
    }
    syncConfig = Object.assign(
      { url: "", token: "", lastSyncedAt: "", lastPulledSince: "" },
      await DB.getMeta("syncConfig", {}) || {}
    );
    conflicts = await DB.getMeta("syncConflicts", []) || [];
    lastError = String(await DB.getMeta("syncLastError", "") || "");

    window.addEventListener("online", () => {
      updateBadgeFromQueue();
      scheduleFlush(400);
    });
    window.addEventListener("offline", () => updateBadgeFromQueue());

    await updateBadgeFromQueue();
  }

  function getConfig() {
    return Object.assign({}, syncConfig);
  }

  function getConflicts() {
    return conflicts.slice();
  }

  function isConfigured() {
    return isValidEndpoint(syncConfig.url) && String(syncConfig.token || "").length >= 16;
  }

  async function saveConfig(url, token) {
    const trimmedUrl = String(url || "").trim();
    const trimmedTok = String(token || "").trim();
    if (trimmedUrl && !isValidEndpoint(trimmedUrl)) {
      throw new Error("URL must be a Google Apps Script /exec endpoint (https://script.google.com/macros/s/.../exec).");
    }
    if (trimmedTok && trimmedTok.length < 16) {
      throw new Error("Secret token must be at least 16 characters long.");
    }
    syncConfig = {
      url: trimmedUrl,
      token: trimmedTok,
      lastSyncedAt: syncConfig.lastSyncedAt || "",
      lastPulledSince: syncConfig.lastPulledSince || ""
    };
    await DB.setMeta("syncConfig", syncConfig);
    await updateBadgeFromQueue();
  }

  async function disconnect() {
    clearTimeout(retryTimer);
    clearTimeout(pushTimer);
    syncConfig = { url: "", token: "", lastSyncedAt: "", lastPulledSince: "" };
    lastError = "";
    await DB.setMeta("syncConfig", syncConfig);
    await DB.setMeta("syncLastError", "");
    await updateBadgeFromQueue();
  }

  async function getPendingQueue() {
    const items = await DB.getAll("queue");
    return items.sort((a, b) => (a.enqueuedAt || 0) - (b.enqueuedAt || 0));
  }

  async function updateBadgeFromQueue() {
    const q = await getPendingQueue();
    if (conflicts.length > 0) {
      emitStatus("conflict", `${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} · ${q.length} queued`);
    } else if (!isConfigured()) {
      emitStatus("idle", navigator.onLine === false ? "Offline · Local only" : "Local only");
    } else if (navigator.onLine === false) {
      emitStatus("offline", q.length ? `Offline (${q.length} queued)` : "Offline");
    } else if (q.length > 0) {
      emitStatus("pending", `${q.length} pending`);
    } else if (syncConfig.lastSyncedAt) {
      emitStatus("ok", "Synced");
    } else {
      emitStatus("idle", "Sync ready");
    }
  }

  /** Enqueue an idempotent record-level mutation */
  async function enqueueOp(collection, record, options = {}) {
    const op = {
      opId: U.uid("OP"),
      collection,
      id: record.id,
      baseVersion: Number(options.baseVersion != null ? options.baseVersion : (record.version || 0)),
      baseSnapshot: options.baseSnapshot || null,
      changedFields: Array.isArray(options.changedFields) ? options.changedFields : [],
      force: !!options.force,
      record: U.stripProtoKeys(JSON.parse(JSON.stringify(record))),
      enqueuedAt: Date.now()
    };
    await DB.put("queue", op);
    await updateBadgeFromQueue();
    scheduleFlush(900);
    return op;
  }

  function scheduleFlush(delayMs = 900) {
    if (!isConfigured() || navigator.onLine === false) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { flushQueue(true); }, delayMs);
  }

  function scheduleRetry() {
    if (!isConfigured() || navigator.onLine === false) return;
    clearTimeout(retryTimer);
    const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 6);
    retryTimer = setTimeout(() => { flushQueue(true); }, delay);
  }

  async function postJson(payload) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      // Content-Type: text/plain avoids CORS preflight on Apps Script Web Apps while keeping credentials in POST body
      const res = await fetch(syncConfig.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(Object.assign({}, payload, { token: syncConfig.token, clientId })),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !data.ok) {
        const msg = (data && data.error) || "Sync request rejected.";
        const err = new Error(msg);
        err.code = data && data.code;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function ping() {
    if (!isConfigured()) throw new Error("Enter a valid Web App URL and Secret Token (min 16 chars).");
    return postJson({ action: "ping" });
  }

  /** Push pending queue ops in idempotent batches */
  async function flushQueue(silent = false) {
    if (!isConfigured() || navigator.onLine === false || isSyncing) {
      await updateBadgeFromQueue();
      return { ok: false, skipped: true };
    }
    const queue = await getPendingQueue();
    if (queue.length === 0) {
      await updateBadgeFromQueue();
      return { ok: true, applied: 0 };
    }

    isSyncing = true;
    emitStatus("syncing", `Syncing ${queue.length}...`);
    let totalApplied = 0;

    try {
      for (let i = 0; i < queue.length; i += MAX_BATCH) {
        const batch = queue.slice(i, i + MAX_BATCH);
        const resp = await postJson({ action: "pushOps", ops: batch });
        const results = Array.isArray(resp.results) ? resp.results : [];

        for (const r of results) {
          if (r.status === "applied" || r.status === "merged" || r.status === "duplicate") {
            await DB.del("queue", r.opId);
            if (r.record && r.collection) {
              await DB.put(r.collection, r.record);
              totalApplied++;
            }
          } else if (r.status === "conflict") {
            const origOp = batch.find((o) => o.opId === r.opId);
            await DB.del("queue", r.opId);
            if (origOp) {
              const existingIdx = conflicts.findIndex((c) => c.collection === r.collection && c.id === r.id);
              const entry = {
                conflictId: U.uid("CF"),
                collection: r.collection,
                id: r.id,
                serverRecord: r.serverRecord,
                clientRecord: origOp.record,
                detectedAt: new Date().toISOString()
              };
              if (existingIdx >= 0) conflicts[existingIdx] = entry;
              else conflicts.push(entry);
            }
          } else if (r.status === "rejected") {
            await DB.del("queue", r.opId);
          }
        }
        await DB.setMeta("syncConflicts", conflicts);
      }

      retryAttempt = 0;
      lastError = "";
      syncConfig.lastSyncedAt = new Date().toISOString();
      await DB.setMeta("syncLastError", "");
      await DB.setMeta("syncConfig", syncConfig);
      dataListeners.forEach((fn) => fn({ source: "push", count: totalApplied }));
      await updateBadgeFromQueue();
      return { ok: true, applied: totalApplied, conflicts: conflicts.length };
    } catch (err) {
      lastError = sanitizeError(err && err.message ? err.message : "Sync failed");
      await DB.setMeta("syncLastError", lastError);
      if (err.code !== "UNAUTHORIZED" && err.code !== "SERVER_NOT_CONFIGURED") {
        scheduleRetry();
      }
      emitStatus("error", lastError || "Sync failed");
      if (!silent) throw err;
      return { ok: false, error: lastError };
    } finally {
      isSyncing = false;
    }
  }

  /** Pull remote updates without overwriting records that have pending unsynced local ops */
  async function pull(full = false, silent = false) {
    if (!isConfigured() || navigator.onLine === false || isSyncing) {
      await updateBadgeFromQueue();
      return { ok: false, skipped: true };
    }
    isSyncing = true;
    emitStatus("syncing", "Pulling...");

    try {
      const since = full ? "" : (syncConfig.lastPulledSince || "");
      const resp = await postJson({ action: "pull", since });
      const queue = await getPendingQueue();
      const pendingKeys = new Set(queue.map((op) => `${op.collection}:${op.id}`));
      const conflictKeys = new Set(conflicts.map((c) => `${c.collection}:${c.id}`));

      const cols = resp.collections || {};
      let updatedCount = 0;

      for (const col of ["companies", "contacts", "applications", "vacancies", "logs", "settings"]) {
        const incoming = Array.isArray(cols[col]) ? cols[col] : [];
        if (!incoming.length) continue;
        const localAll = await DB.getAll(col);
        const localMap = {};
        localAll.forEach((r) => { localMap[r.id] = r; });

        const toWrite = [];
        for (const rec of incoming) {
          if (!rec || !rec.id) continue;
          const key = `${col}:${rec.id}`;
          // Protect unsynced local mutations & unresolved conflicts from being overwritten!
          if (pendingKeys.has(key) || conflictKeys.has(key)) continue;
          const cur = localMap[rec.id];
          if (!cur || (Number(rec.version) || 0) >= (Number(cur.version) || 0)) {
            if (!cur || JSON.stringify(cur) !== JSON.stringify(rec)) {
              toWrite.push(rec);
            }
          }
        }
        if (toWrite.length) {
          await DB.putMany(col, toWrite);
          updatedCount += toWrite.length;
        }
      }

      retryAttempt = 0;
      lastError = "";
      const serverTime = resp.serverTime || new Date().toISOString();
      syncConfig.lastPulledSince = serverTime;
      syncConfig.lastSyncedAt = new Date().toISOString();
      await DB.setMeta("syncLastError", "");
      await DB.setMeta("syncConfig", syncConfig);

      if (updatedCount > 0) {
        dataListeners.forEach((fn) => fn({ source: "pull", count: updatedCount }));
      }
      await updateBadgeFromQueue();
      return { ok: true, updated: updatedCount };
    } catch (err) {
      lastError = sanitizeError(err && err.message ? err.message : "Pull failed");
      await DB.setMeta("syncLastError", lastError);
      emitStatus("error", lastError || "Pull failed");
      if (!silent) throw err;
      return { ok: false, error: lastError };
    } finally {
      isSyncing = false;
    }
  }

  /** Push every local record to seed an empty sheet safely */
  async function pushAllRecords() {
    if (!isConfigured()) throw new Error("Configure Web App URL and Secret Token first.");
    const cols = ["companies", "contacts", "applications", "vacancies", "logs", "settings"];
    let count = 0;
    for (const col of cols) {
      const items = await DB.getAll(col);
      for (const rec of items) {
        // Skip untouched seed companies to keep first seed fast; push all customized/added records or all if needed
        if (col === "companies" && rec.updatedBy === "seed" && !rec.updatedAt) continue;
        await enqueueOp(col, rec, { baseVersion: Number(rec.version) || 0, force: true });
        count++;
      }
    }
    if (count === 0) {
      // Nothing edited yet — still push settings profile so sheet confirms connection
      const prof = await DB.get("settings", "profile");
      if (prof) await enqueueOp("settings", prof, { baseVersion: Number(prof.version) || 0, force: true });
    }
    return flushQueue(false);
  }

  async function resolveConflict(conflictId, choice) {
    const idx = conflicts.findIndex((c) => c.conflictId === conflictId);
    if (idx < 0) return;
    const cf = conflicts[idx];
    conflicts.splice(idx, 1);
    await DB.setMeta("syncConflicts", conflicts);

    if (choice === "server") {
      await DB.put(cf.collection, cf.serverRecord);
    } else if (choice === "client") {
      const forced = Object.assign({}, cf.clientRecord, {
        version: Number(cf.serverRecord.version) || 1,
        updatedAt: new Date().toISOString(),
        updatedBy: clientId
      });
      await DB.put(cf.collection, forced);
      await enqueueOp(cf.collection, forced, { baseVersion: Number(cf.serverRecord.version) || 0, force: true });
    }
    dataListeners.forEach((fn) => fn({ source: "conflict-resolved", count: 1 }));
    await updateBadgeFromQueue();
  }

  global.CRMSync = {
    init,
    onStatus,
    onRemoteUpdate,
    getConfig,
    getConflicts,
    getPendingQueue,
    isConfigured,
    isValidEndpoint,
    saveConfig,
    disconnect,
    enqueueOp,
    flushQueue,
    pull,
    ping,
    pushAllRecords,
    resolveConflict,
    updateBadgeFromQueue,
    getLastError: () => lastError,
    getClientId: () => clientId
  };
})(window);
