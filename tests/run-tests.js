#!/usr/bin/env node
/**
 * Kerala Job Outreach CRM — Automated Test Suite (Zero External Dependencies)
 * Run with: node tests/run-tests.js
 */
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  FAIL  ${name}\n        ${err && err.stack ? err.stack.split("\n").slice(0, 3).join("\n        ") : err}`);
  }
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); },
    _dump: () => Object.fromEntries(map.entries())
  };
}

function createMockEnv(opts = {}) {
  const localStorage = createMemoryStorage();
  const listeners = {};
  const navigator = { onLine: opts.online !== false };
  const windowObj = {
    localStorage,
    navigator,
    addEventListener: (ev, fn) => {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    dispatchEvent: (ev) => {
      (listeners[ev] || []).forEach((fn) => fn());
    },
    fetch: opts.fetch || (async () => { throw new Error("fetch not mocked"); })
  };
  windowObj.window = windowObj;

  const ctx = vm.createContext({
    window: windowObj,
    localStorage,
    navigator,
    fetch: windowObj.fetch,
    AbortController,
    URL,
    TextEncoder,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Promise,
    Error,
    Number,
    String,
    Array,
    Object,
    RegExp,
    console,
    setTimeout: (fn) => {
      const id = setTimeout(fn, 1);
      if (id && id.unref) id.unref();
      return id;
    },
    clearTimeout
  });

  for (const rel of ["js/seed.js", "js/utils.js", "js/matching.js", "js/analytics.js", "js/db.js", "js/sync.js", "js/workspace.js"]) {
    const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
    vm.runInContext(code, ctx, { filename: rel });
  }
  return { ctx, win: windowObj, localStorage, navigator, emit: (ev) => windowObj.dispatchEvent(ev) };
}

function createAppsScriptRuntime(opts = {}) {
  const propsStore = Object.assign({}, opts.props || {});
  const cacheStore = new Map();
  const sheets = new Map();
  let lockBusy = !!opts.lockBusy;

  function makeSheet(name) {
    const rows = [];
    const sheet = {
      _name: name,
      _rows: rows,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      appendRow: (arr) => { rows.push(arr.slice()); },
      clear: () => { rows.length = 0; },
      clearContents: () => { rows.length = 0; },
      setFrozenRows: () => {},
      autoResizeColumns: () => {},
      getRange: (r, c, numRows = 1, numCols = 1) => ({
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            const ri = r - 1 + i;
            if (!rows[ri]) rows[ri] = [];
            for (let j = 0; j < vals[i].length; j++) {
              rows[ri][c - 1 + j] = vals[i][j];
            }
          }
          return this;
        },
        getValues: () => {
          const out = [];
          for (let i = 0; i < numRows; i++) {
            const row = rows[r - 1 + i] || [];
            const slice = [];
            for (let j = 0; j < numCols; j++) {
              slice.push(row[c - 1 + j] !== undefined ? row[c - 1 + j] : "");
            }
            out.push(slice);
          }
          return out;
        },
        getValue: () => {
          const row = rows[r - 1] || [];
          return row[c - 1] !== undefined ? row[c - 1] : "";
        },
        setValue: (v) => {
          if (!rows[r - 1]) rows[r - 1] = [];
          rows[r - 1][c - 1] = v;
        },
        setFontWeight: () => ({ setBackground: () => ({ setFontColor: () => {} }), setFontColor: () => {} }),
        setBackground: () => ({ setFontWeight: () => {}, setFontColor: () => {} }),
        setFontColor: () => {}
      }),
      deleteRow: (rowIndex) => { rows.splice(rowIndex - 1, 1); },
      getDataRange: () => {
        const nr = Math.max(1, rows.length);
        const nc = Math.max(1, rows.reduce((m, r) => Math.max(m, r.length), 0));
        return sheet.getRange(1, 1, nr, nc);
      }
    };
    return sheet;
  }

  const ss = {
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => {
      const s = makeSheet(n);
      sheets.set(n, s);
      return s;
    }
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    RegExp,
    Error,
    Logger: { log: () => {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      computeDigest: (alg, text) => {
        const buf = require("crypto").createHash("sha256").update(String(text)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      base64EncodeWebSafe: (bytes) => {
        const u8 = Uint8Array.from(bytes.map((b) => (b < 0 ? b + 256 : b)));
        return Buffer.from(u8).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      },
      getUuid: () => "uuid-" + Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2)
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore[k] !== undefined ? propsStore[k] : null),
        setProperty: (k, v) => { propsStore[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => { cacheStore.set(k, String(v)); },
        remove: (k) => { cacheStore.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => !lockBusy,
        releaseLock: () => {}
      })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() { return this; },
        getContent() { return this._text; }
      })
    }
  };

  const ctx = vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(ROOT, "Code.gs"), "utf8");
  vm.runInContext(code, ctx, { filename: "Code.gs" });

  return {
    ctx,
    sheets,
    propsStore,
    cacheStore,
    setLockBusy: (b) => { lockBusy = !!b; },
    post: (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent()),
    get: () => JSON.parse(ctx.doGet().getContent()),
    seedLegacyTab: (payload) => {
      const s = ss.insertSheet("App_State");
      s.appendRow(["Legacy"]);
      s.appendRow([JSON.stringify(payload)]);
    }
  };
}

async function run() {
  console.log("\n=== 1. Syntax, Assets & Static Security ===");

  await test("All JS files and Code.gs pass Node syntax check", () => {
    const jsFiles = ["sw.js", "js/seed.js", "js/utils.js", "js/matching.js", "js/analytics.js", "js/db.js", "js/sync.js", "js/intelligence-ui.js", "js/app.js"];
    for (const f of jsFiles) {
      execFileSync(process.execPath, ["--check", path.join(ROOT, f)]);
    }
    const tmpGs = path.join(os.tmpdir(), `code_gs_check_${Date.now()}.js`);
    fs.copyFileSync(path.join(ROOT, "Code.gs"), tmpGs);
    try {
      execFileSync(process.execPath, ["--check", tmpGs]);
    } finally {
      fs.unlinkSync(tmpGs);
    }
  });

  await test("JSON configs are valid and vercel.json defines CSP/security headers", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    assert.ok(manifest.name && manifest.start_url);
    const allHeaders = (vercel.headers || []).flatMap((h) => h.headers || []);
    const headerKeys = new Set(allHeaders.map((h) => h.key.toLowerCase()));
    assert.ok(headerKeys.has("content-security-policy"), "Missing CSP");
    assert.ok(headerKeys.has("x-content-type-options"), "Missing X-Content-Type-Options");
    assert.ok(headerKeys.has("x-frame-options"), "Missing X-Frame-Options");
    assert.ok(headerKeys.has("referrer-policy"), "Missing Referrer-Policy");
  });

  await test("No Tailwind CDN, no default PIN, no query-param tokens, all DOM IDs exist", () => {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const appJs = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8");
    const intelJs = fs.readFileSync(path.join(ROOT, "js/intelligence-ui.js"), "utf8");
    const syncJs = fs.readFileSync(path.join(ROOT, "js/sync.js"), "utf8");
    const swJs = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
    const gs = fs.readFileSync(path.join(ROOT, "Code.gs"), "utf8");

    assert.ok(!/cdn\.tailwindcss\.com/i.test(html), "Tailwind CDN must be removed");
    assert.ok(html.includes("/js/analytics.js"), "index.html must load analytics.js");
    assert.ok(html.includes("/js/matching.js"), "index.html must load matching.js");
    assert.ok(html.includes("/js/intelligence-ui.js"), "index.html must load intelligence-ui.js");
    assert.ok(swJs.includes("/js/analytics.js"), "sw.js must precache analytics.js");
    assert.ok(swJs.includes("/js/matching.js"), "sw.js must precache matching.js");
    assert.ok(swJs.includes("/js/intelligence-ui.js"), "sw.js must precache intelligence-ui.js");
    assert.ok(!html.includes("dSendAndMark"), "Old mark-on-open WA button must be removed");
    assert.ok(!html.includes("dMailAndMark"), "Old mark-on-open Mail button must be removed");
    assert.ok(!/[?&]token=|[?&]pin=/i.test(syncJs), "sync.js must not put credentials in URL query params");
    assert.ok(!/DEFAULT_PIN\s*=|["']1234["']/i.test(gs), "Code.gs must not contain a weak/default PIN fallback");

    const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const missing = [...(appJs + "\n" + intelJs).matchAll(/\$\("([^"]+)"\)/g)]
      .map((m) => m[1])
      .filter((id) => !htmlIds.has(id));
    assert.deepStrictEqual([...new Set(missing)], [], `Missing DOM IDs referenced in JS: ${missing.join(", ")}`);
  });

  console.log("\n=== 2. Authentication & Rate Limiting (Code.gs) ===");

  const VALID_TOKEN = "xK9mP2vQ8nR4wT7yZ1aB3cD5eF6gH0jK";

  await test("doGet returns only health ping (no data, no secrets)", () => {
    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN } });
    const res = rt.get();
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.apiVersion, 2);
    assert.ok(!("collections" in res));
    assert.ok(!JSON.stringify(res).includes(VALID_TOKEN));
  });

  await test("Rejects unconfigured server, weak token, and wrong token", () => {
    const rtEmpty = createAppsScriptRuntime();
    const r1 = rtEmpty.post({ action: "ping", token: VALID_TOKEN });
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.code, "SERVER_NOT_CONFIGURED");

    const rtShort = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: "short" } });
    const r2 = rtShort.post({ action: "ping", token: "short" });
    assert.strictEqual(r2.ok, false);
    assert.strictEqual(r2.code, "SERVER_NOT_CONFIGURED");

    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN } });
    const r3 = rt.post({ action: "ping", token: "wrong_token_12345678901234567890" });
    assert.strictEqual(r3.ok, false);
    assert.strictEqual(r3.code, "UNAUTHORIZED");

    const r4 = rt.post({ action: "ping", token: VALID_TOKEN });
    assert.strictEqual(r4.ok, true);
  });

  await test("Locks out after 10 failed auth attempts", () => {
    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN } });
    let last;
    for (let i = 0; i < 11; i++) {
      last = rt.post({ action: "ping", token: "bad_token_12345678901234567890", clientId: "ATK-1" });
    }
    assert.strictEqual(last.ok, false);
    assert.strictEqual(last.code, "RATE_LIMITED");
  });

  await test("setupSecretToken generates strong token without overwriting existing", () => {
    const rt = createAppsScriptRuntime();
    rt.ctx.setupSecretToken();
    const t1 = rt.propsStore.SYNC_SECRET_TOKEN;
    assert.ok(typeof t1 === "string" && t1.length >= 24);
    rt.ctx.setupSecretToken();
    assert.strictEqual(rt.propsStore.SYNC_SECRET_TOKEN, t1);
  });

  console.log("\n=== 3. Sync, Locking, Idempotency & Conflict Resolution (Code.gs) ===");

  await test("LockService busy returns BUSY safely", () => {
    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN }, lockBusy: true });
    const r = rt.post({ action: "pushOps", token: VALID_TOKEN, ops: [{ opId: "OP-L1", collection: "companies", id: "C001", record: { id: "C001", name: "Test" } }] });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, "BUSY");
  });

  await test("Record upsert, opId idempotency, and spreadsheet formula neutralization", () => {
    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN } });
    const op = {
      opId: "OP-IDEM-1",
      collection: "companies",
      id: "C001",
      baseVersion: 0,
      record: {
        id: "C001",
        name: "=CMD|' /C calc'!A0",
        city: "Kochi",
        district: "Ernakulam",
        state: "Kerala",
        country: "India",
        sector: "Healthcare",
        industry: "Non-IT",
        website: "javascript:alert(1)",
        careersUrl: "https://example.com/careers",
        phone: "+91 9847012345",
        email: "hr@example.com",
        stage: "Not Contacted",
        priority: "Medium",
        notes: "+SUM(1,1)"
      }
    };
    const r1 = rt.post({ action: "pushOps", token: VALID_TOKEN, clientId: "DEV-A", ops: [op] });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.results[0].status, "applied");
    assert.strictEqual(r1.results[0].record.website, "", "Unsafe javascript: URL must be stripped");

    const r2 = rt.post({ action: "pushOps", token: VALID_TOKEN, clientId: "DEV-A", ops: [op] });
    assert.strictEqual(r2.results[0].status, "duplicate", "Replayed opId must be deduplicated");

    const trackerRows = rt.sheets.get("Tracker")._rows;
    const dataRow = trackerRows[1].map(String);
    assert.ok(dataRow.some((cell) => cell.startsWith("'=CMD")), "Formula cell must be escaped in mirror sheet");
    assert.ok(dataRow.some((cell) => cell.startsWith("'+SUM")), "Leading + cell must be escaped in mirror sheet");
  });

  await test("Non-overlapping edits auto-merge; overlapping edits return conflict until forced", () => {
    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN } });
    const base = {
      id: "C010", name: "Acme Kerala", city: "Kochi", district: "Ernakulam", state: "Kerala",
      country: "India", sector: "Retail", stage: "Not Contacted", priority: "Medium", notes: "init", followUpDate: ""
    };
    rt.post({
      action: "pushOps", token: VALID_TOKEN, clientId: "DEV-A",
      ops: [{ opId: "OP-1", collection: "companies", id: "C010", baseVersion: 0, record: base }]
    });

    // DEV-A updates notes (v1 -> v2)
    const devA = Object.assign({}, base, { notes: "Called reception", version: 1 });
    const ra = rt.post({
      action: "pushOps", token: VALID_TOKEN, clientId: "DEV-A",
      ops: [{ opId: "OP-2", collection: "companies", id: "C010", baseVersion: 1, baseSnapshot: base, changedFields: ["notes"], record: devA }]
    });
    assert.strictEqual(ra.results[0].status, "applied");
    assert.strictEqual(ra.results[0].record.version, 2);

    // DEV-B updates priority from stale v1 -> auto-merges cleanly!
    const devB = Object.assign({}, base, { priority: "High", version: 1 });
    const rb = rt.post({
      action: "pushOps", token: VALID_TOKEN, clientId: "DEV-B",
      ops: [{ opId: "OP-3", collection: "companies", id: "C010", baseVersion: 1, baseSnapshot: base, changedFields: ["priority"], record: devB }]
    });
    assert.strictEqual(rb.results[0].status, "merged");
    assert.strictEqual(rb.results[0].record.notes, "Called reception");
    assert.strictEqual(rb.results[0].record.priority, "High");
    assert.strictEqual(rb.results[0].record.version, 3);

    // DEV-C edits notes from stale v1 -> overlapping conflict!
    const devC = Object.assign({}, base, { notes: "Conflicting note", version: 1 });
    const rc = rt.post({
      action: "pushOps", token: VALID_TOKEN, clientId: "DEV-C",
      ops: [{ opId: "OP-4", collection: "companies", id: "C010", baseVersion: 1, baseSnapshot: base, changedFields: ["notes"], record: devC }]
    });
    assert.strictEqual(rc.results[0].status, "conflict");
    assert.strictEqual(rc.results[0].serverRecord.notes, "Called reception");

    // Force overwrite resolves conflict
    const rf = rt.post({
      action: "pushOps", token: VALID_TOKEN, clientId: "DEV-C",
      ops: [{ opId: "OP-5", collection: "companies", id: "C010", baseVersion: 3, force: true, record: devC }]
    });
    assert.strictEqual(rf.results[0].status, "applied");
    assert.strictEqual(rf.results[0].record.notes, "Conflicting note");
  });

  await test("Legacy App_State tab migrates into CRM_Companies seamlessly", () => {
    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN } });
    rt.seedLegacyTab({
      tracks: {
        C001: {
          stage: "Message Sent",
          waSent: true,
          notes: "Migrated note",
          logs: [{ text: "Legacy log", ts: "2026-01-01T10:00:00Z", type: "wa" }]
        }
      }
    });
    const res = rt.post({ action: "pull", token: VALID_TOKEN, clientId: "DEV-A", since: "" });
    assert.strictEqual(res.ok, true);
    const c1 = res.collections.companies.find((r) => r.id === "C001");
    assert.ok(c1 && c1.stage === "Message Sent" && c1.notes === "Migrated note");
    assert.ok(res.collections.logs.length >= 1);
  });

  console.log("\n=== 4. Offline Queue, Pull Protection & Error Redaction (db.js + sync.js) ===");

  await test("Offline edits persist, queue accumulates, reconnect syncs without dupes, pull protects pending ops", async () => {
    const serverOpsSeen = new Set();
    let remoteCompany = { id: "C002", name: "KIMS", notes: "Remote v5", version: 5, updatedAt: "2026-12-30T10:00:00Z" };
    let failNext = false;

    const env = createMockEnv({
      online: false,
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        assert.ok(!url.includes("token="), "Token must never appear in URL");
        assert.strictEqual(body.token, VALID_TOKEN);
        if (failNext) {
          return { ok: true, json: async () => ({ ok: false, code: "UNAUTHORIZED", error: "Invalid token=" + VALID_TOKEN }) };
        }
        if (body.action === "pushOps") {
          const results = body.ops.map((op) => {
            if (serverOpsSeen.has(op.opId)) return { opId: op.opId, status: "duplicate", collection: op.collection, id: op.id };
            serverOpsSeen.add(op.opId);
            return { opId: op.opId, status: "applied", collection: op.collection, id: op.id, record: Object.assign({}, op.record, { version: (op.record.version || 0) + 1 }) };
          });
          return { ok: true, json: async () => ({ ok: true, results }) };
        }
        if (body.action === "pull") {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              serverTime: "2026-12-30T11:00:00Z",
              collections: { companies: [remoteCompany] }
            })
          };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      }
    });

    await env.win.CRMDB.initAndMigrate({ name: "Test" }, {});
    await env.win.CRMSync.init();
    await env.win.CRMSync.saveConfig("https://script.google.com/macros/s/AKfycbTest123456789/exec", VALID_TOKEN);

    // Offline mutation
    const localRec = { id: "C002", name: "KIMS", notes: "Offline local edit", version: 2 };
    await env.win.CRMDB.put("companies", localRec);
    await env.win.CRMSync.enqueueOp("companies", localRec, { baseVersion: 1, changedFields: ["notes"] });

    let q = await env.win.CRMSync.getPendingQueue();
    assert.strictEqual(q.length, 1, "Op must stay queued while offline");

    // Reconnect and pull BEFORE flush: pull must NOT overwrite pending local C002
    env.navigator.onLine = true;
    await env.win.CRMSync.pull(true, false);
    const afterPull = await env.win.CRMDB.get("companies", "C002");
    assert.strictEqual(afterPull.notes, "Offline local edit", "Pull must protect queued record from overwrite");

    // Error redaction check
    failNext = true;
    const errRes = await env.win.CRMSync.flushQueue(true);
    assert.strictEqual(errRes.ok, false);
    assert.ok(!env.win.CRMSync.getLastError().includes(VALID_TOKEN), "lastError must redact token");

    // Recover and flush cleanly
    failNext = false;
    const okRes = await env.win.CRMSync.flushQueue(false);
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.applied, 1);
    assert.strictEqual(env.win.CRMSync.getLastError(), "", "lastError must clear on success");
    q = await env.win.CRMSync.getPendingQueue();
    assert.strictEqual(q.length, 0, "Queue must be empty after flush");
  });

  console.log("\n=== 5. Backup Validation, Auto-Backup & Migration ===");

  await test("validateBackupJSON accepts v3/legacy, strips __proto__, rejects invalid JSON", () => {
    const { win } = createMockEnv();
    const U = win.CRMUtils;

    assert.strictEqual(U.validateBackupJSON("{bad").ok, false);
    assert.strictEqual(U.validateBackupJSON(JSON.stringify({ hello: "world" })).ok, false);

    const v3 = U.validateBackupJSON('{"schemaVersion":3,"collections":{"companies":[{"id":"C1","name":"Test","__proto__":{"polluted":true}}]}}');
    assert.strictEqual(v3.ok, true);
    assert.strictEqual(v3.format, "v3");
    assert.strictEqual(({}).polluted, undefined, "Prototype must not be polluted");

    const legacy = U.validateBackupJSON(JSON.stringify({ tracks: { C001: { waSent: true } }, customCompanies: [] }));
    assert.strictEqual(legacy.ok, true);
    assert.strictEqual(legacy.format, "legacy");
  });

  await test("initAndMigrate creates automatic pre-migration backup; saveAutoBackup/restoreAutoBackup round-trip", async () => {
    const env = createMockEnv();
    env.localStorage.setItem("kerala_nonit_job_tracker_v2", JSON.stringify({
      tracks: { C001: { stage: "Message Sent", waSent: true, notes: "Pre-migration note", logs: [{ text: "Old log", ts: "2026-01-01T00:00:00Z", type: "wa" }] } },
      customCompanies: []
    }));

    await env.win.CRMDB.initAndMigrate({ name: "User" }, {});
    const preMig = await env.win.CRMDB.getAutoBackup();
    assert.ok(preMig && preMig.reason === "pre-migration");
    assert.ok(env.localStorage.getItem("kerala_job_crm_pre_migration_backup"));

    const migrated = await env.win.CRMDB.get("companies", "C001");
    assert.strictEqual(migrated.notes, "Pre-migration note");

    // Test manual auto-backup snapshot & restore after destructive wipe
    await env.win.CRMDB.saveAutoBackup("pre-reset");
    await env.win.CRMDB.clearStore("companies");
    assert.strictEqual((await env.win.CRMDB.getAll("companies")).length, 0);

    const restored = await env.win.CRMDB.restoreAutoBackup();
    assert.strictEqual(restored.ok, true);
    assert.strictEqual(restored.reason, "pre-reset");
    assert.ok((await env.win.CRMDB.get("companies", "C001")).notes === "Pre-migration note");
  });

  console.log("\n=== 6. Security Helpers & CSV Parsing (utils.js) ===");

  await test("XSS escaping, safeUrl, safeMailto, and CSV formula injection protection", () => {
    const { win } = createMockEnv();
    const U = win.CRMUtils;

    assert.strictEqual(U.esc(`<img src=x onerror="alert(1)">`), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    assert.strictEqual(U.safeUrl("javascript:alert(1)"), "");
    assert.strictEqual(U.safeUrl("data:text/html,<script>"), "");
    assert.strictEqual(U.safeUrl("https://example.com/jobs"), "https://example.com/jobs");
    assert.ok(U.safeMailto("hr@example.com", "Hi", "Body").startsWith("mailto:hr%40example.com"));
    assert.strictEqual(U.safeMailto("not-an-email", "Hi", "Body"), "");
    assert.strictEqual(U.csvCell("=1+1"), `"'=1+1"`);
    assert.strictEqual(U.csvCell("@SUM(A1)"), `"'@SUM(A1)"`);
    assert.strictEqual(U.csvCell("+91 98470"), `"'+91 98470"`);
  });

  await test("extractMobileNumbers handles India + international and excludes landlines/toll-free", () => {
    const { win } = createMockEnv();
    const U = win.CRMUtils;
    assert.deepStrictEqual(Array.from(U.extractMobileNumbers("+91 98470 12345")), ["919847012345"]);
    assert.deepStrictEqual(Array.from(U.extractMobileNumbers("+1 415 555 0199")), ["14155550199"]);
    assert.deepStrictEqual(Array.from(U.extractMobileNumbers("0484-2345678, 1800-425-1234")), []);
    assert.deepStrictEqual(Array.from(U.extractMobileNumbers("+91 1800 123 4567")), []);
  });

  await test("findDuplicateCompanies and parseCsv detect duplicates accurately", () => {
    const { win } = createMockEnv();
    const U = win.CRMUtils;
    const dupes = U.findDuplicateCompanies(
      [{ id: "C1", name: "Acme Technologies", city: "Kochi", phone: "+91 98470 12345" }],
      "Acme Technologies Pvt Ltd",
      "Kochi"
    );
    assert.strictEqual(dupes.length, 1);

    const parsed = U.parseCsv("name,city,state\n\"Test, Co\",Bengaluru,Karnataka\n");
    assert.strictEqual(parsed.length, 2);
    assert.strictEqual(parsed[1][0], "Test, Co");
  });

  console.log("\n=== 7. Outreach State Consistency & Analytics (analytics.js) ===");

  await test("applyActionToggle sets stage/followUp on enable and reverts cleanly on uncheck", () => {
    const { win } = createMockEnv();
    const A = win.CRMAnalytics;
    const c = { id: "C1", stage: "Not Contacted", waSent: false, emailSent: false, waReplied: false, interviewSet: false, followUpDate: "" };

    const r1 = A.applyActionToggle(c, "waSent", true, "2026-12-30T10:00:00.000Z");
    assert.strictEqual(r1.changed, true);
    assert.strictEqual(c.stage, "Message Sent");
    assert.strictEqual(c.followUpDate, "2027-01-02");

    // Re-applying same forced value is a no-op
    assert.strictEqual(A.applyActionToggle(c, "waSent", true, "2026-12-30T10:05:00.000Z").changed, false);

    // Unchecking reverts stage back to Not Contacted
    A.applyActionToggle(c, "waSent", false, "2026-12-30T10:10:00.000Z");
    assert.strictEqual(c.stage, "Not Contacted");
    assert.strictEqual(c.waSentAt, "");
  });

  await test("applyStageTransition maintains flags, timestamps, follow-ups, and resets on Not Contacted", () => {
    const { win } = createMockEnv();
    const A = win.CRMAnalytics;
    const c = { id: "C1", stage: "Not Contacted", waSent: false, emailSent: false, waReplied: false, interviewSet: false, followUpDate: "" };

    A.applyStageTransition(c, "Email Sent", "2026-12-30T10:00:00.000Z");
    assert.strictEqual(c.emailSent, true);
    assert.strictEqual(c.followUpDate, "2027-01-03");

    A.applyStageTransition(c, "Interview / Call", "2026-12-31T10:00:00.000Z");
    assert.strictEqual(c.interviewSet, true);
    assert.strictEqual(c.waReplied, true);

    A.applyStageTransition(c, "Not Contacted", "2027-01-01T10:00:00.000Z");
    assert.strictEqual(c.waSent, false);
    assert.strictEqual(c.emailSent, false);
    assert.strictEqual(c.waReplied, false);
    assert.strictEqual(c.interviewSet, false);
    assert.strictEqual(c.followUpDate, "");
  });

  await test("computeKPIs, computeWeeklySeries, computeGroupedStats, and getBatchIds work accurately", () => {
    const { win } = createMockEnv();
    const A = win.CRMAnalytics;
    const today = A.todayISO();
    const companies = [
      { id: "C1", sl: 1, group: "wa", waStatus: "Official WhatsApp", stage: "Message Sent", waSent: true, waSentAt: today + "T09:00:00Z", followUpDate: today, district: "Ernakulam", state: "Kerala", sector: "Retail" },
      { id: "C2", sl: 2, group: "wa", waStatus: "Mobile (WhatsApp Chance)", stage: "Replied", waSent: true, waReplied: true, waRepliedAt: today + "T10:00:00Z", district: "Kozhikode", state: "Kerala", sector: "Healthcare" },
      { id: "C3", sl: 3, group: "nowa", stage: "Not Contacted", district: "Bengaluru", state: "Karnataka", sector: "Retail" }
    ];
    const apps = [{ id: "A1", status: "Interview", followUpDate: today }];

    const k = A.computeKPIs(companies, apps, today);
    assert.strictEqual(k.total, 3);
    assert.strictEqual(k.contacted, 2);
    assert.strictEqual(k.replied, 1);
    assert.strictEqual(k.followupsDue, 2);
    assert.strictEqual(k.appInterviews, 1);
    assert.strictEqual(k.todayCount, 1);

    const series = A.computeWeeklySeries(companies, today);
    assert.strictEqual(series.length, 7);
    assert.strictEqual(series[6].sent, 1);
    assert.strictEqual(series[6].replied, 1);

    const grouped = A.computeGroupedStats(companies, A.primaryLocationLabel);
    assert.strictEqual(grouped.length, 3);
    assert.deepStrictEqual(A.getBatchIds(companies, 10), ["C3"]);
  });

  console.log("\n=== 8. Vacancy Sync, Duplicate Detection & Geography ===");

  await test("Code.gs syncs vacancies, sanitizes applicationUrl, and escapes Vacancies mirror formulas", () => {
    const rt = createAppsScriptRuntime({ props: { SYNC_SECRET_TOKEN: VALID_TOKEN } });
    const res = rt.post({
      action: "pushOps",
      token: VALID_TOKEN,
      clientId: "DEV-V",
      ops: [{
        opId: "OP-VAC-1",
        collection: "vacancies",
        id: "VAC-100",
        baseVersion: 0,
        record: {
          id: "VAC-100",
          companyId: "C001",
          companyName: "Acme Corp",
          jobTitle: "=HYPERLINK(\"bad\")",
          requiredSkills: "SQL, Excel, Power BI",
          workMode: "Hybrid",
          location: "Bengaluru",
          state: "Karnataka",
          status: "Open",
          applicationUrl: "javascript:alert(1)"
        }
      }]
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.results[0].status, "applied");
    assert.strictEqual(res.results[0].record.applicationUrl, "");
    const pulled = rt.post({ action: "pull", token: VALID_TOKEN, clientId: "DEV-V", since: "" });
    assert.strictEqual(pulled.collections.vacancies.length, 1);
    const vacRows = rt.sheets.get("Vacancies")._rows;
    assert.ok(vacRows[1].map(String).some((c) => c.startsWith("'=HYPERLINK")));
  });

  await test("findDuplicateVacancies catches duplicate URL and normalized company+title", () => {
    const { win } = createMockEnv();
    const U = win.CRMUtils;
    const existing = [
      { id: "V1", jobTitle: "Data Analyst", companyId: "C1", companyName: "Acme Pvt Ltd", applicationUrl: "https://example.com/jobs/101" }
    ];
    assert.strictEqual(U.findDuplicateVacancies(existing, { jobTitle: "Other Role", applicationUrl: "https://example.com/jobs/101/" }, null).length, 1);
    assert.strictEqual(U.findDuplicateVacancies(existing, { jobTitle: "Data Analyst", companyName: "Acme" }, null).length, 1);
    assert.strictEqual(U.findDuplicateVacancies(existing, { jobTitle: "HR Executive", companyName: "Beta Corp" }, null).length, 0);
  });

  await test("Backup validation supports v3 backups both with and without vacancies", () => {
    const { win } = createMockEnv();
    const U = win.CRMUtils;
    const oldV3 = U.validateBackupJSON(JSON.stringify({ schemaVersion: 3, collections: { companies: [{ id: "C1", name: "A" }] } }));
    assert.strictEqual(oldV3.ok, true);
    assert.deepStrictEqual(Array.from(oldV3.collections.vacancies), []);

    const newV3 = U.validateBackupJSON(JSON.stringify({ schemaVersion: 3, collections: { vacancies: [{ id: "VAC-1", jobTitle: "DA" }] } }));
    assert.strictEqual(newV3.ok, true);
    assert.strictEqual(newV3.collections.vacancies.length, 1);
  });

  console.log("\n=== 9. Rule-Based Matching & Company Recommendations ===");

  await test("evaluateVacancyMatch enforces insufficient-data and empty-profile guards", () => {
    const { win } = createMockEnv();
    const M = win.CRMMatching;
    const cand = { skills: ["SQL", "Excel"], preferredRoles: ["Data Analyst"], preferredLocations: ["Kerala"] };
    const sparse = M.evaluateVacancyMatch({ jobTitle: "Analyst" }, cand, null, "2026-12-30");
    assert.strictEqual(sparse.scorable, false);
    assert.strictEqual(sparse.score, null);
    assert.strictEqual(sparse.label, "Insufficient Data");

    const richVac = { jobTitle: "Data Analyst", requiredSkills: "SQL, Excel", qualification: "B.Tech", experienceReq: "0-2 years", workMode: "Remote", status: "Open" };
    const emptyCand = M.evaluateVacancyMatch(richVac, {}, null, "2026-12-30");
    assert.strictEqual(emptyCand.scorable, false);
    assert.strictEqual(emptyCand.score, null);
    assert.strictEqual(emptyCand.label, "Profile Incomplete");
  });

  await test("evaluateVacancyMatch computes matched/missing skills, warnings, custom weights & expiry", () => {
    const { win } = createMockEnv();
    const M = win.CRMMatching;
    const cand = {
      education: "B.Tech Computer Science",
      qualifications: ["B.Tech"],
      skills: ["SQL", "Excel", "Power BI"],
      experienceYears: 1,
      preferredRoles: ["Data Analyst"],
      preferredLocations: ["Karnataka", "Remote"],
      workModes: ["Hybrid", "Remote"],
      minSalaryLpa: 5
    };
    const strongVac = {
      jobTitle: "Junior Data Analyst",
      requiredSkills: "SQL, Excel, Power BI, Tableau",
      qualification: "B.Tech or Any Graduate",
      experienceReq: "0-2 years",
      workMode: "Hybrid",
      location: "Bengaluru",
      state: "Karnataka",
      salaryRange: "6-8 LPA",
      publishedDate: "2026-12-28",
      deadline: "2027-01-10",
      status: "Open"
    };
    const res = M.evaluateVacancyMatch(strongVac, cand, null, "2026-12-30");
    assert.strictEqual(res.scorable, true);
    assert.ok(res.score >= 75, `Expected High Match, got ${res.score}`);
    assert.deepStrictEqual(Array.from(res.matchedSkills), ["SQL", "Excel", "Power BI"]);
    assert.deepStrictEqual(Array.from(res.missingSkills), ["Tableau"]);
    assert.ok(res.disclaimer.toLowerCase().includes("not the probability"));

    // Custom weights prioritizing skills heavily changes score when skills are missing
    const noSkillVac = Object.assign({}, strongVac, { requiredSkills: "Spark, Scala, Hadoop, Kafka" });
    const defaultScore = M.evaluateVacancyMatch(noSkillVac, cand, null, "2026-12-30").score;
    const heavySkillScore = M.evaluateVacancyMatch(noSkillVac, cand, { skills: 90, role: 2, qualification: 2, experience: 2, location: 1, workMode: 1, freshness: 1, eligibility: 1 }, "2026-12-30").score;
    assert.ok(heavySkillScore < defaultScore, `Expected heavy skill weight (${heavySkillScore}) < default (${defaultScore})`);

    // Expired deadline sets isExpired and adds warning
    const expVac = Object.assign({}, strongVac, { deadline: "2026-12-01" });
    const expRes = M.evaluateVacancyMatch(expVac, cand, null, "2026-12-30");
    assert.strictEqual(expRes.isExpired, true);
    assert.ok(expRes.warnings.some((w) => w.toLowerCase().includes("deadline")));
  });

  await test("recommendCompanies distinguishes Verified Vacancy vs Potential Employer & applies cooldown", () => {
    const { win } = createMockEnv();
    const M = win.CRMMatching;
    const cand = { preferredIndustries: ["Healthcare"], preferredLocations: ["Kerala", "Telangana"] };
    const companies = [
      { id: "C1", name: "Verified Hospital", sector: "Healthcare", state: "Kerala", verificationStatus: "Verified", isHrEmail: true, priority: "High", stage: "Not Contacted" },
      { id: "C2", name: "Potential Corp", sector: "Healthcare", state: "Telangana", verificationStatus: "Verified", priority: "Medium", stage: "Not Contacted" },
      { id: "C3", name: "Recently Contacted Co", sector: "Healthcare", state: "Kerala", stage: "Message Sent", waSent: true, waSentAt: "2026-12-28T10:00:00Z" }
    ];
    const vacancies = [{ id: "V1", companyId: "C1", jobTitle: "Analyst", status: "Open", deadline: "2027-01-20" }];
    const recs = M.recommendCompanies(companies, [], vacancies, [], cand, "2026-12-30");
    assert.strictEqual(recs[0].company.id, "C1");
    assert.strictEqual(recs[0].opportunityType, "Verified Vacancy");
    assert.strictEqual(recs.find((r) => r.company.id === "C2").opportunityType, "Potential Employer");
    assert.ok(recs.find((r) => r.company.id === "C3").score < recs.find((r) => r.company.id === "C2").score);
  });

  console.log("\n=== 10. Daily Planner Deduplication ===");

  await test("buildDailyPlan deduplicates companies across overdue, vacancies, and new recommendations", () => {
    const { win } = createMockEnv();
    const M = win.CRMMatching;
    const companies = [
      { id: "C1", name: "Overdue Co", state: "Kerala", stage: "Message Sent", followUpDate: "2026-12-29", verificationStatus: "Verified" },
      { id: "C2", name: "Vacancy Co", state: "Karnataka", stage: "Not Contacted", verificationStatus: "Verified" },
      { id: "C3", name: "Fresh Co", state: "Tamil Nadu", stage: "Not Contacted", verificationStatus: "Verified" },
      { id: "C4", name: "Unverified Co", state: "Kerala", stage: "Not Contacted", verificationStatus: "Needs Review" }
    ];
    const vacancies = [
      { id: "V1", companyId: "C2", companyName: "Vacancy Co", jobTitle: "Data Analyst", requiredSkills: "SQL, Excel", qualification: "Any Graduate", status: "Open" }
    ];
    const plan = M.buildDailyPlan(companies, [], vacancies, [], { skills: ["SQL", "Excel"], preferredRoles: ["Data Analyst"] }, null, { dailyGoal: 5 }, "2026-12-30");
    assert.strictEqual(plan.overdueFollowUps.length, 1);
    assert.strictEqual(plan.suitableVacancies.length, 1);
    assert.ok(!plan.newCompanies.some((r) => r.company.id === "C1" || r.company.id === "C2"), "Overdue & vacancy companies must not duplicate in newCompanies");
    assert.ok(plan.newCompanies.some((r) => r.company.id === "C3"));
    assert.ok(plan.contactsToVerify.some((v) => v.id === "C4"));
  });

  console.log("\n=== 11. Advanced Analytics & Denominator Accuracy ===");

  await test("computeAdvancedAnalytics handles zero denominators and missing timestamps honestly", () => {
    const { win } = createMockEnv();
    const A = win.CRMAnalytics;
    const empty = A.computeAdvancedAnalytics({ companies: [], applications: [], vacancies: [] }, {}, "2026-12-30");
    assert.strictEqual(empty.totalApplications, 0);
    assert.strictEqual(empty.responseRate.value, null);
    assert.strictEqual(empty.responseRate.display, "N/A");
    assert.strictEqual(empty.interviewConversionRate.display, "N/A");
    assert.strictEqual(empty.offerConversionRate.display, "N/A");
    assert.strictEqual(empty.avgResponseTimeDays, null);
    assert.strictEqual(empty.followUpEffectiveness.display, "N/A");
  });

  await test("computeAdvancedAnalytics computes exact rates, avg response time, channels, breakdowns & filters", () => {
    const { win } = createMockEnv();
    const A = win.CRMAnalytics;
    const companies = [
      { id: "C1", name: "Co1", state: "Kerala", sector: "Healthcare", stage: "Replied", waSent: true, waSentAt: "2026-12-20T00:00:00Z", waReplied: true, waRepliedAt: "2026-12-22T00:00:00Z", followUpDate: "2026-12-25" },
      { id: "C2", name: "Co2", state: "Karnataka", sector: "IT", stage: "Email Sent", emailSent: true, emailSentAt: "2026-12-21T00:00:00Z", waReplied: false, followUpDate: "2026-12-26" },
      { id: "C3", name: "Co3", state: "Kerala", sector: "Healthcare", stage: "Replied", waSent: true, waSentAt: "2026-12-20T00:00:00Z", waReplied: true } // missing waRepliedAt -> excluded from avg
    ];
    const applications = [
      { id: "A1", companyId: "C1", jobTitle: "Data Analyst", status: "Interview", appliedDate: "2026-12-22", channel: "WhatsApp", resumeVersion: "DA_v2.pdf", location: "Kerala", sector: "Healthcare" },
      { id: "A2", companyId: "C2", jobTitle: "Business Analyst", status: "Offer", appliedDate: "2026-12-23", channel: "Email", resumeVersion: "BA_v1.pdf", location: "Karnataka", sector: "IT" },
      { id: "A3", companyId: "C3", jobTitle: "Data Analyst", status: "Applied", appliedDate: "2026-12-24", channel: "WhatsApp", resumeVersion: "DA_v2.pdf", location: "Kerala", sector: "Healthcare" }
    ];
    const adv = A.computeAdvancedAnalytics({ companies, applications, vacancies: [], goals: { dailyGoal: 5, weeklyGoal: 10 } }, {}, "2026-12-30");
    assert.strictEqual(adv.totalApplications, 3);
    assert.strictEqual(adv.responseRate.numerator, 2);
    assert.strictEqual(adv.responseRate.denominator, 3);
    assert.strictEqual(adv.responseRate.value, 66.7);
    assert.strictEqual(adv.interviewConversionRate.numerator, 2);
    assert.strictEqual(adv.interviewConversionRate.denominator, 3);
    assert.strictEqual(adv.offerConversionRate.numerator, 1);
    assert.strictEqual(adv.offerConversionRate.denominator, 3);
    assert.strictEqual(adv.avgResponseTimeDays, 2);
    assert.strictEqual(adv.avgResponseTimeSample, 1);
    assert.strictEqual(adv.dataQuality.missingReplyTimestamps, 1);
    assert.strictEqual(adv.channelEffectiveness[0].rate.value, 100); // WA: 2/2
    assert.strictEqual(adv.channelEffectiveness[1].rate.value, 0);   // Email: 0/1
    assert.strictEqual(adv.applicationsByWeek.length, 8);
    assert.strictEqual(adv.applicationsByMonth.length, 6);
    assert.strictEqual(adv.applicationsByRole[0].key, "Data Analyst");
    assert.strictEqual(adv.resumePerformance[0].key, "DA_v2.pdf");

    // Filtered analytics by location = Karnataka
    const ka = A.computeAdvancedAnalytics({ companies, applications, vacancies: [] }, { location: "Karnataka" }, "2026-12-30");
    assert.strictEqual(ka.totalApplications, 1);
    assert.strictEqual(ka.offerConversionRate.value, 100);
  });

  console.log("\n=== 12. Workspace UI & Offline Assistant ===");
  await test("Assistant routes supported English and Malayalam questions and rejects unsupported requests", () => {
    const { win } = createMockEnv();
    const W = win.CRMWorkspace;
    assert.equal(W.intent("ഇന്ന് ആരെ contact ചെയ്യണം?"), "today");
    assert.equal(W.intent("Which companies have not replied?"), "waiting");
    assert.equal(W.intent("Show overdue follow-ups"), "followups");
    assert.equal(W.intent("Best job matches"), "vacancies");
    assert.equal(W.intent("Next interview"), "interviews");
    assert.equal(W.intent("My progress"), "summary");
    assert.equal(W.intent("Tell me the weather"), "");
  });
  await test("Calendar export creates safe upcoming events, excludes closed/past/archived and deduplicates", () => {
    const { win } = createMockEnv();
    const companies = [
      {id:"C1", name:"Example, Co; Ltd\nATTENDEE:bad", stage:"Message Sent", followUpDate:"2026-12-31"},
      {id:"C2", name:"Closed", stage:"Rejected / Closed", followUpDate:"2027-01-01"},
      {id:"C3", name:"Archived", archived:true, followUpDate:"2027-01-01"}
    ];
    const a = {id:"A1", companyId:"C1", jobTitle:"Analyst", status:"Interview", followUpDate:"2027-01-01", interviewDate:"2027-01-02T10:30"};
    const r = win.CRMWorkspace.calendarExport(companies, [a,a,{...a,id:"A2",status:"Rejected"},{...a,id:"A3",followUpDate:"2026-12-01",interviewDate:"2026-12-01T10:30"}], "2026-12-30", new Date("2026-12-30T00:00:00Z"));
    const unfolded = r.text.replace(/\r\n /g, "");
    assert.equal(r.count,3);
    assert.ok(unfolded.includes("DTSTART;VALUE=DATE:20261231"));
    assert.ok(unfolded.includes("DTEND;VALUE=DATE:20270101"));
    assert.ok(unfolded.includes("DTSTART:20270102T103000"));
    assert.ok(unfolded.includes("DURATION:PT30M"));
    assert.ok(!unfolded.includes("\r\nATTENDEE:bad"));
    assert.ok(!unfolded.includes("Closed"));
    assert.ok(!unfolded.includes("Archived"));
    assert.equal((unfolded.match(/BEGIN:VEVENT/g)||[]).length,3);
  });
  await test("Navigation has unique IDs, all 8 sections, offline helper precached and no inline script", () => {
    const html = fs.readFileSync(path.join(ROOT,"index.html"),"utf8");
    const sw = fs.readFileSync(path.join(ROOT,"sw.js"),"utf8");
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(new Set(ids).size,ids.length);
    for(const tab of ["companies","planner","vacancies","contacts","applications","pipeline","followups","insights"]) {
      assert.ok(html.includes(`data-tab="${tab}"`)); assert.ok(html.includes(`id="view-${tab}"`));
    }
    assert.ok(sw.includes("/js/workspace.js"));
    assert.ok(html.includes('src="/js/workspace.js?v=7"'));
    assert.ok(!/<script(?![^>]*src=)[^>]*>/i.test(html));
  });

  console.log("\n=== 13. Simple Workspace Interaction Smoke Tests ===");
  function mockAppUI() {
    const { ctx, win } = createMockEnv();
    const elements = new Map();
    function element(id) {
      if (!elements.has(id)) {
        const classes = new Set();
        const attrs = new Map();
        elements.set(id, { id, textContent: "", innerHTML: "", checked: false, value: "", style: {}, dataset: {},
          classList: {
            toggle: (k, on) => { const next = on === undefined ? !classes.has(k) : !!on; next ? classes.add(k) : classes.delete(k); return next; },
            contains: k => classes.has(k), add: k => classes.add(k), remove: k => classes.delete(k)
          },
          setAttribute: (k,v) => attrs.set(k,String(v)), getAttribute: k => attrs.get(k), removeAttribute: k => attrs.delete(k)
        });
      }
      return elements.get(id);
    }
    ctx.document = { getElementById: element, querySelectorAll: () => [] };
    const code = fs.readFileSync(path.join(ROOT,"js/app.js"),"utf8");
    assert.ok(code.includes("\n  boot();"));
    vm.runInContext(code.replace("\n  boot();", "\n  window.__testApp = { ui, store, renderCompanies, updateWorkspaceChrome };"),ctx);
    return { app:win.__testApp, element };
  }
  await test("Simple company list renders escaped identities, stage and on-demand bulk selection", () => {
    const { app, element } = mockAppUI();
    app.store.companies.push(
      {id:"C1",sl:1,name:"Example <img src=x>",city:"Kochi",sector:"Retail",stage:"Not Contacted",group:"wa",waStatus:"Official WhatsApp",priority:"Medium"},
      {id:"C2",sl:2,name:"Second",city:"Kozhikode",sector:"IT",stage:"Message Sent",group:"wa",waSent:true,waStatus:"Mobile (WhatsApp Chance)",priority:"High"}
    );
    app.renderCompanies();
    assert.equal(element("resultCount").textContent,"Showing 2 of 2");
    const row=element("companyTableBody").innerHTML;
    const mobile=element("companyCardList").innerHTML;
    assert.ok(row.includes("Example &lt;img src=x&gt;"));
    assert.ok(row.includes("stage-select"));
    assert.ok(mobile.includes("simple-company-row"));
    assert.ok(mobile.includes("mobile-company-status"));
    assert.ok(!mobile.includes("quick-act"));
    assert.ok(!element("view-companies").classList.contains("selection-mode"));
    assert.ok(element("btnSelectMobile").classList.contains("hidden"));
    app.ui.selectionMode=true;
    app.renderCompanies();
    assert.ok(element("view-companies").classList.contains("selection-mode"));
    assert.equal(element("btnSelectionMode").textContent,"Done");
    app.ui.quick="awaiting";
    app.renderCompanies();
    assert.equal(element("resultCount").textContent,"Showing 1 of 2");
    assert.ok(!element("companyCardList").innerHTML.includes("Example"));
  });
  await test("Company overview remains collapsed by default; Planner is visible and manual override works", () => {
    const { app, element } = mockAppUI();
    app.updateWorkspaceChrome();
    assert.ok(element("overviewPanel").classList.contains("hidden"));
    assert.equal(element("btnOverview").getAttribute("aria-expanded"),"false");
    app.ui.overviewOpen=true;
    app.updateWorkspaceChrome();
    assert.ok(!element("overviewPanel").classList.contains("hidden"));
    app.ui.tab="planner";app.ui.overviewOpen=null;
    app.updateWorkspaceChrome();
    assert.ok(!element("overviewPanel").classList.contains("hidden"));
    app.ui.tab="applications";app.updateWorkspaceChrome();
    assert.ok(element("btnOverview").classList.contains("hidden"));
    assert.ok(element("overviewPanel").classList.contains("hidden"));
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
