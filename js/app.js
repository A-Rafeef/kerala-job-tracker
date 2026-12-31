/**
 * Kerala Job Outreach CRM — Main Application Controller
 * Modular, offline-first, XSS-safe, record-level versioned sync.
 */
(function () {
  "use strict";

  const DB = window.CRMDB;
  const SYNC = window.CRMSync;
  const U = window.CRMUtils;
  const A = window.CRMAnalytics;
  const M = window.CRMMatching;
  let intel = null;

  const THEME_KEY = "kerala_job_crm_theme";
  const COMPACT_KEY = "kerala_job_crm_compact";

  const DEFAULT_PROFILE = {
    name: "Rafeef",
    role: "Data Analyst / Business Analyst",
    exp: "skilled in Excel, SQL, Power BI, and Python",
    link: ""
  };

  const DEFAULT_TEMPLATES = {
    apply: "Hello {{company}} HR team,\n\nI'm {{name}}, interested in {{role}} opportunities at {{company}}{{city}}. I am {{exp}}. Are there any current openings where I could share my resume?{{link}}\n\nBest regards,\n{{name}}",
    askHr: "Hello {{company}} team,\n\nI am {{name}}, looking for {{role}} opportunities at your organization. Could you please share the HR email or WhatsApp contact for sharing my resume?{{link}}\n\nThank you for your help!",
    followup: "Hello {{company}} HR team,\n\nI wanted to kindly follow up on my earlier message regarding {{role}} opportunities. I am very interested in contributing to your team and would be glad to share my updated CV.{{link}}\n\nThank you,\n{{name}}",
    malayalam: "Hello {{company}} team,\n\nNjan {{name}} aanu. {{role}} role-il ningalude company-il openings undo ennu ariyan vendiyan message ayakkunnathu ({{exp}}). HR contact details/email onnu share cheyyamo?{{link}}\n\nThank you!"
  };

  const STAGES = [
    { id: "Not Contacted", short: "Not Contacted", color: "var(--muted-foreground)", badge: "badge", col: "not_contacted" },
    { id: "Message Sent", short: "WA Sent", color: "var(--success)", badge: "badge badge-success", col: "contacted" },
    { id: "Email Sent", short: "Email Sent", color: "var(--primary)", badge: "badge badge-primary", col: "contacted" },
    { id: "Follow-Up Needed", short: "Follow-Up", color: "var(--warning)", badge: "badge badge-warning", col: "replied_fu" },
    { id: "Replied", short: "Replied", color: "var(--link)", badge: "badge badge-link", col: "replied_fu" },
    { id: "No Reply", short: "No Reply", color: "var(--warning)", badge: "badge badge-warning", col: "contacted" },
    { id: "Interview / Call", short: "Interview", color: "var(--accent-2)", badge: "badge badge-accent", col: "interview" },
    { id: "Offer", short: "Offer", color: "var(--success)", badge: "badge badge-success", col: "closed" },
    { id: "Rejected / Closed", short: "Closed", color: "var(--error)", badge: "badge badge-error", col: "closed" }
  ];

  const KANBAN_COLS = [
    { id: "not_contacted", label: "Not Contacted", targetStage: "Not Contacted", dot: "var(--muted-foreground)" },
    { id: "contacted", label: "Outreach Sent / Waiting", targetStage: "Message Sent", dot: "var(--primary)" },
    { id: "replied_fu", label: "Replied & Follow-Up", targetStage: "Replied", dot: "var(--link)" },
    { id: "interview", label: "Interview / Call", targetStage: "Interview / Call", dot: "var(--accent-2)" },
    { id: "closed", label: "Offer / Closed", targetStage: "Rejected / Closed", dot: "var(--success)" }
  ];

  const APP_STATUS_BADGE = {
    Saved: "badge",
    Applied: "badge badge-primary",
    Screening: "badge badge-link",
    Interview: "badge badge-accent",
    Assignment: "badge badge-warning",
    Offer: "badge badge-success",
    Rejected: "badge badge-error",
    Withdrawn: "badge"
  };

  let store = {
    companies: [],
    contacts: [],
    applications: [],
    vacancies: [],
    logs: [],
    settings: {
      id: "profile",
      profile: Object.assign({}, DEFAULT_PROFILE),
      templates: Object.assign({}, DEFAULT_TEMPLATES),
      candidate: Object.assign({}, M.DEFAULT_CANDIDATE),
      matchWeights: Object.assign({}, M.DEFAULT_MATCH_WEIGHTS),
      savedViews: [],
      locations: M.DEFAULT_LOCATIONS.slice(),
      dailyGoal: 10,
      weeklyGoal: 30,
      version: 1
    }
  };

  let ui = {
    tab: "companies",
    dTab: "overview",
    composerTab: "wa",
    search: "",
    group: "all",
    showArchived: false,
    stage: "all",
    stateFilter: "all",
    district: "all",
    sector: "all",
    priority: "all",
    sort: "sl",
    quick: "",
    vacSearch: "",
    vacStatus: "all",
    vacMode: "all",
    vacLocation: "all",
    vacSort: "match",
    vacQuick: "",
    vacArchived: false,
    pendingVacancyId: "",
    anDateFrom: "",
    anDateTo: "",
    anLocation: "all",
    anSector: "all",
    anRole: "",
    anChannel: "all",
    anStatus: "all",
    contactSearch: "",
    contactsArchived: false,
    appSearch: "",
    appStatus: "all",
    appsArchived: false,
    kanbanFilter: "all",
    pipelineMode: "applications",
    overviewOpen: null,
    compact: localStorage.getItem(COMPACT_KEY) === "1",
    activeCompanyId: null,
    editingCompanyId: null,
    editingContactId: null,
    editingAppId: null,
    selectedIds: new Set(),
    undoAction: null,
    csvPreviewRows: [],
    confirmHandler: null,
    confirmExpect: "",
    confirmBackupHandler: null,
    swStatus: "Not registered"
  };

  const $ = (id) => document.getElementById(id);

  function applyTheme(t) {
    if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t);
    else document.documentElement.removeAttribute("data-theme");
  }

  function showToast(msg, undoFn = null) {
    $("toastMsg").textContent = msg;
    ui.undoAction = undoFn;
    $("toastUndo").classList.toggle("hidden", !undoFn);
    $("toast").classList.remove("hidden");
    clearTimeout(window.__crmToast);
    window.__crmToast = setTimeout(() => $("toast").classList.add("hidden"), undoFn ? 5000 : 2500);
  }

  function stageMeta(id) {
    return STAGES.find((s) => s.id === id) || STAGES[0];
  }

  function activeCompanies(includeArchived = false) {
    return store.companies.filter((c) => !c.deletedAt && (includeArchived || !c.archived));
  }

  function activeContacts(includeArchived = false, companyId = null) {
    return store.contacts.filter((ct) => !ct.deletedAt && (includeArchived || !ct.archived) && (!companyId || ct.companyId === companyId));
  }

  function activeApps(includeArchived = false, companyId = null) {
    return store.applications.filter((ap) => !ap.deletedAt && (includeArchived || !ap.archived) && (!companyId || ap.companyId === companyId));
  }

  function findCompany(id) { return store.companies.find((c) => c.id === id) || null; }
  function findContact(id) { return store.contacts.find((c) => c.id === id) || null; }
  function findApp(id) { return store.applications.find((a) => a.id === id) || null; }

  const primaryLocationLabel = (c) => A.primaryLocationLabel(c);
  const isFollowUpDue = (c) => A.isFollowUpDue(c);
  const isContacted = (c) => A.isContacted(c);
  const isAwaiting = (c) => A.isAwaiting(c);
  const isStale = (c) => A.isStale(c);
  const needsVerify = (c) => A.needsVerify(c);
  const getBatchIds = () => A.getBatchIds(activeCompanies(false), Number(store.settings.dailyGoal) || 10);

  async function reloadFromDB() {
    const [companies, contacts, applications, vacancies, logs, settings] = await Promise.all([
      DB.getAll("companies"),
      DB.getAll("contacts"),
      DB.getAll("applications"),
      DB.getAll("vacancies"),
      DB.getAll("logs"),
      DB.get("settings", "profile")
    ]);
    store.companies = companies;
    store.contacts = contacts;
    store.applications = applications;
    store.vacancies = vacancies || [];
    store.logs = logs.filter((l) => !l.deletedAt).sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || "")));
    if (settings) {
      store.settings = Object.assign(
        {
          id: "profile",
          dailyGoal: 10,
          weeklyGoal: 30,
          savedViews: [],
          locations: M.DEFAULT_LOCATIONS.slice(),
          version: 1
        },
        settings,
        {
          profile: Object.assign({}, DEFAULT_PROFILE, settings.profile || {}),
          templates: Object.assign({}, DEFAULT_TEMPLATES, settings.templates || {}),
          candidate: Object.assign({}, M.DEFAULT_CANDIDATE, settings.candidate || {}),
          matchWeights: Object.assign({}, M.DEFAULT_MATCH_WEIGHTS, settings.matchWeights || {}),
          savedViews: Array.isArray(settings.savedViews) ? settings.savedViews : [],
          locations: Array.isArray(settings.locations) && settings.locations.length ? settings.locations : M.DEFAULT_LOCATIONS.slice()
        }
      );
    }
    populateFilterOptions();
    renderAll();
  }

  async function saveRecord(collection, rec, baseSnapshot = null, force = false) {
    const arr = store[collection];
    const existing = collection === "settings" ? store.settings : arr.find((x) => x.id === rec.id);
    const baseVersion = baseSnapshot ? (Number(baseSnapshot.version) || 0) : (existing ? (Number(existing.version) || 0) : 0);
    const changedFields = baseSnapshot ? U.diffChangedFields(baseSnapshot, rec) : Object.keys(rec);

    rec.updatedAt = new Date().toISOString();
    rec.updatedBy = SYNC.getClientId() || "local";
    rec.version = (existing ? Number(existing.version) || 1 : 0) + 1;

    if (collection === "settings") {
      store.settings = rec;
    } else {
      const idx = arr.findIndex((x) => x.id === rec.id);
      if (idx >= 0) arr[idx] = rec;
      else arr.unshift(rec);
    }
    await DB.put(collection, rec);
    await SYNC.enqueueOp(collection, rec, { baseVersion, baseSnapshot, changedFields, force });
  }

  async function addLog(companyId, text, type = "info", contactId = "", applicationId = "") {
    const ts = new Date().toISOString();
    const rec = {
      id: U.uid("LOG"),
      companyId: companyId || "",
      contactId: contactId || "",
      applicationId: applicationId || "",
      ts,
      text: U.safeStr(text, 600),
      type,
      version: 1,
      updatedAt: ts,
      updatedBy: SYNC.getClientId() || "local",
      deletedAt: null
    };
    store.logs.unshift(rec);
    await DB.put("logs", rec);
    await SYNC.enqueueOp("logs", rec, { baseVersion: 0 });
  }

  function debounce(fn, ms = 120) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  function openConfirm(title, message, okLabel, onOk, opts = {}) {
    $("confirmTitle").textContent = title;
    $("confirmBody").textContent = message;
    $("confirmOkBtn").textContent = okLabel || "Confirm";
    ui.confirmHandler = onOk;
    ui.confirmExpect = opts.requireText ? String(opts.requireText) : "";
    ui.confirmBackupHandler = typeof opts.onBackup === "function" ? opts.onBackup : null;

    const wrap = $("confirmInputWrap");
    const inp = $("confirmInput");
    if (ui.confirmExpect) {
      $("confirmExpectedText").textContent = ui.confirmExpect;
      wrap.classList.remove("hidden");
      inp.value = "";
      $("confirmOkBtn").disabled = true;
    } else {
      wrap.classList.add("hidden");
      inp.value = "";
      $("confirmOkBtn").disabled = false;
    }

    const bkBtn = $("confirmBackupBtn");
    if (ui.confirmBackupHandler) {
      bkBtn.classList.remove("hidden");
      bkBtn.textContent = opts.backupLabel || "Download Backup First";
    } else {
      bkBtn.classList.add("hidden");
    }

    $("confirmModal").classList.remove("hidden");
    if (ui.confirmExpect) setTimeout(() => inp.focus(), 20);
  }

  function buildTemplate(c, kind) {
    const p = store.settings.profile || DEFAULT_PROFILE;
    const tpl = (store.settings.templates && store.settings.templates[kind]) || DEFAULT_TEMPLATES[kind] || DEFAULT_TEMPLATES.apply;
    const lnk = p.link ? `\nResume/Profile: ${U.safeUrl(p.link) || p.link}` : "";
    const city = c.city ? ` (${c.city})` : "";
    return tpl
      .replace(/\{\{company\}\}/g, c.name || "")
      .replace(/\{\{city\}\}/g, city)
      .replace(/\{\{name\}\}/g, p.name || "[Your Name]")
      .replace(/\{\{role\}\}/g, p.role || "[Target Role]")
      .replace(/\{\{exp\}\}/g, p.exp || "")
      .replace(/\{\{link\}\}/g, lnk);
  }

  function buildEmailSubject(c) {
    const p = store.settings.profile || DEFAULT_PROFILE;
    return `Application for ${p.role || "Open Role"} — ${p.name || ""} (${c.name})`;
  }

  function channelBadgeHtml(c) {
    if (c.waStatus === "Official WhatsApp") return `<span class="badge badge-success">Official WA</span>`;
    if (c.waStatus === "Mobile (Original List)") return `<span class="badge badge-link">Mobile (Verified)</span>`;
    if (c.waStatus === "Mobile (WhatsApp Chance)") return `<span class="badge badge-primary">WA Chance</span>`;
    if (c.waStatus === "Toll-free only") return `<span class="badge">Toll-free</span>`;
    if (c.waStatus === "Toll-free & Landline only") return `<span class="badge">Toll-free/Landline</span>`;
    return `<span class="badge">Landline only</span>`;
  }

  function verifyBadgeHtml(status) {
    if (status === "Verified") return `<span class="badge badge-success">✓ Verified</span>`;
    if (status === "Needs Review") return `<span class="badge badge-warning">Needs Review</span>`;
    return `<span class="badge">Unverified</span>`;
  }

  function populateFilterOptions() {
    const stageOpts = STAGES.map((s) => `<option value="${U.esc(s.id)}">${U.esc(s.id)}</option>`).join("");
    $("filterStage").innerHTML = `<option value="all">All Stages</option>` + stageOpts;
    $("dStage").innerHTML = stageOpts;
    $("bulkStageSelect").innerHTML = `<option value="">Stage...</option>` + stageOpts;

    const all = activeCompanies(true);
    const states = [...new Set([...(store.settings.locations || M.DEFAULT_LOCATIONS), ...all.map((c) => c.state || "Kerala")].filter(Boolean))].sort();
    const curState = ui.stateFilter;
    $("filterState").innerHTML = `<option value="all">All States</option>` + states.map((s) => `<option value="${U.esc(s)}" ${s === curState ? "selected" : ""}>${U.esc(s)}</option>`).join("");

    const dists = [...new Set(all.map((c) => (c.district || "").split("/")[0].trim()).filter(Boolean))].sort();
    $("filterDistrict").innerHTML = `<option value="all">All Districts</option>` + dists.map((d) => `<option value="${U.esc(d)}" ${d === ui.district ? "selected" : ""}>${U.esc(d)}</option>`).join("");

    const secs = [...new Set(all.map((c) => c.sector || "Other").filter(Boolean))].sort();
    $("filterSector").innerHTML = `<option value="all">All Sectors</option>` + secs.map((s) => `<option value="${U.esc(s)}" ${s === ui.sector ? "selected" : ""}>${U.esc(s)}</option>`).join("");

    const compOpts = activeCompanies(true).sort((a, b) => a.name.localeCompare(b.name)).map((c) =>
      `<option value="${U.esc(c.id)}">${U.esc(c.name)}${c.archived ? " (Archived)" : ""}</option>`
    ).join("");
    $("ctCompany").innerHTML = compOpts;
    $("apCompany").innerHTML = compOpts;
    if (intel) intel.populateIntelOptions();
  }

  function populateAppContactSelect(companyId, selectedContactId = "") {
    const cts = activeContacts(false, companyId);
    $("apContact").innerHTML = `<option value="">— None —</option>` + cts.map((ct) =>
      `<option value="${U.esc(ct.id)}" ${ct.id === selectedContactId ? "selected" : ""}>${U.esc(ct.fullName)}${ct.designation ? " (" + U.esc(ct.designation) + ")" : ""}</option>`
    ).join("");
  }

  function getFilteredCompanies() {
    const q = ui.search.trim().toLowerCase();
    const batchSet = ui.quick === "batch" ? new Set(getBatchIds()) : null;
    const list = store.companies.filter((c) => {
      if (c.deletedAt) return false;
      if (ui.showArchived ? !c.archived : c.archived) return false;
      if (ui.group !== "all" && c.group !== ui.group) return false;
      if (ui.stage !== "all" && c.stage !== ui.stage) return false;
      if (ui.stateFilter !== "all" && (c.state || "Kerala") !== ui.stateFilter) return false;
      if (ui.district !== "all" && (c.district || "").split("/")[0].trim() !== ui.district) return false;
      if (ui.sector !== "all" && c.sector !== ui.sector) return false;
      if (ui.priority !== "all" && c.priority !== ui.priority) return false;
      if (ui.quick === "starred" && !c.starred) return false;
      if (ui.quick === "batch" && !batchSet.has(c.id)) return false;
      if (ui.quick === "official" && c.waStatus !== "Official WhatsApp") return false;
      if (ui.quick === "hr" && !c.isHrEmail) return false;
      if (ui.quick === "contacted" && !isContacted(c)) return false;
      if (ui.quick === "awaiting" && !isAwaiting(c)) return false;
      if (ui.quick === "stale" && !isStale(c)) return false;
      if (ui.quick === "replied" && !(c.waReplied || ["Replied", "Interview / Call", "Offer"].includes(c.stage))) return false;
      if (ui.quick === "due" && !isFollowUpDue(c)) return false;
      if (ui.quick === "verify" && !needsVerify(c)) return false;
      if (q) {
        const hay = [c.name, c.industry, c.sector, c.city, c.district, c.state, c.country, c.phone, c.email, c.emailRaw, c.source, c.notes, c.replySnippet, c.resumeVersion].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const prioRank = { High: 0, Medium: 1, Low: 2 };
    list.sort((a, b) => {
      if (ui.sort === "priority") return (prioRank[a.priority] - prioRank[b.priority]) || ((a.sl || 9999) - (b.sl || 9999));
      if (ui.sort === "updated") return String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")) || ((a.sl || 9999) - (b.sl || 9999));
      if (ui.sort === "followup") return String(a.followUpDate || "9999-99-99").localeCompare(String(b.followUpDate || "9999-99-99")) || ((a.sl || 9999) - (b.sl || 9999));
      if (ui.sort === "name") return a.name.localeCompare(b.name);
      return (a.sl || 9999) - (b.sl || 9999);
    });
    return list;
  }

  function updateKPIs() {
    const active = activeCompanies(false);
    const ctsCount = activeContacts(false).length;
    const apps = activeApps(false);
    const k = A.computeKPIs(active, apps);
    const goal = Number(store.settings.dailyGoal) || 10;

    $("dailyRing").textContent = `${k.todayCount}/${goal}`;
    $("dailyStreak").textContent = `${k.streak}-day streak`;
    $("dailyStatusText").textContent = k.todayCount >= goal ? `Goal reached (${k.todayCount} today)` : `${k.todayCount} of ${goal} contacted today`;
    $("dailyProgressBar").style.width = `${Math.min(100, Math.round((k.todayCount / goal) * 100))}%`;
    $("dailyGoalSelect").value = String(goal);

    $("headerBadge").textContent = `${k.total} companies`;
    $("tabCountCompanies").textContent = String(k.total);
    $("tabCountVacancies").textContent = String((store.vacancies || []).filter((v) => !v.deletedAt && !v.archived && v.status !== "Closed" && v.status !== "Expired").length);
    $("tabCountContacts").textContent = String(ctsCount);
    $("tabCountApps").textContent = String(k.appCount);
    $("tabCountFollowups").textContent = String(k.followupsDue);
    $("tabCountFollowups").className = `badge tabular ${k.followupsDue > 0 ? "badge-error" : ""}`;
    $("tabCountPlanner").textContent = String(k.followupsDue + (store.vacancies || []).filter((v) => !v.deletedAt && !v.archived && v.status === "Open").length);
    $("chipVerify").textContent = `Needs Review (${k.verifyCount})`;

    $("kpiTotal").textContent = String(k.total);
    $("kpiTotalSub").textContent = `${k.waTotal} WA · ${k.nowaTotal} No WA`;
    $("kpiContacted").textContent = String(k.contacted);
    $("kpiContactedSub").textContent = `${k.contactedPct}% of active`;
    $("kpiAwaiting").textContent = String(k.awaiting);
    $("kpiAwaitingSub").textContent = `${k.stale} stale (3+ days)`;
    $("kpiReplied").textContent = String(k.replied);
    $("kpiRepliedSub").textContent = `${k.replyRate}% reply rate`;
    $("kpiApps").textContent = String(k.appCount);
    $("kpiAppsSub").textContent = `${k.appInterviews} interview/offer`;
    $("kpiFollowup").textContent = String(k.followupsDue);
    $("kpiFollowupDot").style.background = k.followupsDue > 0 ? "var(--error)" : "var(--warning)";

    const sc = k.stageCounts;
    $("progressSummary").textContent = `${k.contacted} / ${k.total} contacted (${k.contactedPct}%) · ${k.replied} replied · ${k.awaiting} awaiting`;
    const segs = [
      { label: "Interview / Offer", val: (sc["Interview / Call"] || 0) + (sc["Offer"] || 0), color: "var(--accent-2)" },
      { label: "Replied", val: sc["Replied"] || 0, color: "var(--link)" },
      { label: "Sent / Follow-Up", val: (sc["Message Sent"] || 0) + (sc["Email Sent"] || 0) + (sc["Follow-Up Needed"] || 0) + (sc["No Reply"] || 0), color: "var(--primary)" },
      { label: "Closed", val: sc["Rejected / Closed"] || 0, color: "var(--error)" }
    ];
    $("funnelBar").innerHTML = segs.filter((s) => s.val > 0).map((s) => `<div style="width:${k.total ? (s.val / k.total) * 100 : 0}%; background:${s.color};" title="${U.esc(s.label)}: ${s.val}"></div>`).join("");
    $("funnelLegend").innerHTML = segs.map((s) => `<span class="row tabular"><span class="dot" style="background:${s.color};"></span>${U.esc(s.label)}: <strong>${s.val}</strong></span>`).join("") +
      `<span class="tabular">Not Contacted: <strong>${sc["Not Contacted"] || 0}</strong></span>`;
  }

  function updateBulkBar(visibleList) {
    const n = ui.selectedIds.size;
    $("bulkBar").classList.toggle("hidden", n === 0);
    $("bulkCount").textContent = `${n} selected`;
    $("bulkArchive").textContent = ui.showArchived ? "Restore" : "Archive";
    $("selectAllBox").checked = visibleList.length > 0 && visibleList.every((c) => ui.selectedIds.has(c.id));
    $("btnSelectMobile").textContent = $("selectAllBox").checked ? "Clear selection" : "Select all";
  }

  function renderCompanies() {
    const list = getFilteredCompanies();
    const total = activeCompanies(ui.showArchived).length;
    $("resultCount").textContent = `Showing ${list.length} of ${total}${ui.showArchived ? " (archived)" : ""}`;
    $("clearSearch").classList.toggle("hidden", !ui.search);
    const hasFilters = ui.search || ui.group !== "all" || ui.stage !== "all" || ui.stateFilter !== "all" || ui.district !== "all" || ui.sector !== "all" || ui.priority !== "all" || ui.quick;
    $("btnResetFilters").classList.toggle("hidden", !hasFilters);
    $("btnShowArchived").classList.toggle("active", ui.showArchived);
    $("companyTable").classList.toggle("compact", ui.compact);
    $("btnDensity").textContent = `Compact: ${ui.compact ? "On" : "Off"}`;
    updateBulkBar(list);

    const tbody = $("companyTableBody");
    const cards = $("companyCardList");
    if (!list.length) {
      tbody.innerHTML = "";
      $("emptyTableState").classList.remove("hidden");
      cards.innerHTML = `<div class="surface empty-state">${ui.showArchived ? "No archived companies." : "No companies match your filters."}</div>`;
      return;
    }
    $("emptyTableState").classList.add("hidden");

    const stageOpts = (cur) => STAGES.map((s) => `<option value="${U.esc(s.id)}" ${s.id === cur ? "selected" : ""}>${U.esc(s.short)}</option>`).join("");

    tbody.innerHTML = list.map((c) => {
      const ctCount = activeContacts(false, c.id).length;
      const apCount = activeApps(false, c.id).length;
      const due = isFollowUpDue(c);
      const stale = isStale(c);
      const num = c.waNumberUsed || c.waNumber;
      const loc = [c.city || c.district, c.state && c.state !== "Kerala" ? c.state : "", c.country && c.country !== "India" ? c.country : ""].filter(Boolean).join(", ");
      return `
        <tr>
          <td><input type="checkbox" class="row-select" data-id="${U.esc(c.id)}" ${ui.selectedIds.has(c.id) ? "checked" : ""} /></td>
          <td style="text-align:center;"><button class="star-btn ${c.starred ? "starred" : ""}" data-star="${U.esc(c.id)}" title="Star">${c.starred ? "★" : "☆"}</button></td>
          <td class="text-xs muted tabular">${U.esc(c.sl || "—")}</td>
          <td>
            <button class="open-detail" data-id="${U.esc(c.id)}" style="background:none;border:0;padding:0;text-align:left;cursor:pointer;width:100%;">
              <div class="fw-600 text-sm">${U.esc(c.name)}${needsVerify(c) ? ` <span class="dot dot-sm" style="background:var(--warning);" title="Needs verification"></span>` : ""}</div>
              <div class="text-xs muted truncate" style="max-width:290px;">${U.esc(loc || c.district)} · ${U.esc(c.sector || c.industry || "Other")}</div>
              <div class="row-wrap mt-1">
                ${c.isHrEmail ? `<span class="badge badge-primary">HR Email</span>` : ""}
                ${ctCount ? `<span class="badge badge-link">${ctCount} HR</span>` : ""}
                ${apCount ? `<span class="badge badge-accent">${apCount} App${apCount > 1 ? "s" : ""}</span>` : ""}
                ${stale ? `<span class="badge badge-error">Stale ${U.daysSince(c.waSentAt || c.emailSentAt)}d</span>` : ""}
                ${c.archived ? `<span class="badge badge-warning">Archived</span>` : ""}
              </div>
            </button>
          </td>
          <td>
            ${channelBadgeHtml(c)}
            <div class="text-xs muted mt-1 tabular truncate" style="max-width:140px;">${U.esc(num ? U.formatPhoneDisplay(num) : (c.phone || "—"))}</div>
          </td>
          <td>
            <div class="row-wrap">
              <button class="quick-act toggle-pill ${c.waSent ? "on-wa" : ""}" data-id="${U.esc(c.id)}" data-act="waSent">${c.waSent ? "✓ WA" : "WA"}</button>
              <button class="quick-act toggle-pill ${c.waReplied ? "on-reply" : ""}" data-id="${U.esc(c.id)}" data-act="waReplied">${c.waReplied ? "✓ Reply" : "Reply"}</button>
              <button class="quick-act toggle-pill ${c.emailSent ? "on-mail" : ""}" data-id="${U.esc(c.id)}" data-act="emailSent">${c.emailSent ? "✓ Mail" : "Mail"}</button>
              <button class="quick-act toggle-pill ${c.cvSent ? "on-cv" : ""}" data-id="${U.esc(c.id)}" data-act="cvSent">${c.cvSent ? "✓ CV" : "CV"}</button>
              <button class="quick-act toggle-pill ${c.called ? "on-call" : ""}" data-id="${U.esc(c.id)}" data-act="called">${c.called ? "✓ Call" : "Call"}</button>
            </div>
            <div class="text-xs muted mt-1 tabular">${c.updatedAt ? `Updated ${U.esc(U.fmtTime(c.updatedAt))}` : "No actions yet"}</div>
          </td>
          <td><select class="stage-select field text-xs" data-id="${U.esc(c.id)}" style="padding:4px 6px;">${stageOpts(c.stage)}</select></td>
          <td class="text-xs tabular">${c.followUpDate ? `<span class="badge ${due ? "badge-error" : ""}">${due ? "Due · " : ""}${U.esc(U.fmtShortDate(c.followUpDate))}</span>` : `<span class="muted">—</span>`}</td>
          <td style="text-align:right;"><button class="btn btn-sm open-detail" data-id="${U.esc(c.id)}">Open</button></td>
        </tr>
      `;
    }).join("");

    cards.innerHTML = list.map((c) => {
      const ctCount = activeContacts(false, c.id).length;
      const apCount = activeApps(false, c.id).length;
      const due = isFollowUpDue(c);
      const sm = stageMeta(c.stage);
      const loc = [c.city || c.district, c.state && c.state !== "Kerala" ? c.state : ""].filter(Boolean).join(", ");
      return `
        <div class="surface list-card">
          <div class="row-between" style="align-items:flex-start;">
            <div class="row flex-1" style="align-items:flex-start;">
              <div class="stack-sm"><button class="star-btn ${c.starred ? "starred" : ""}" data-star="${U.esc(c.id)}" aria-label="Toggle shortlist">${c.starred ? "★" : "☆"}</button><input type="checkbox" class="row-select" data-id="${U.esc(c.id)}" aria-label="Select ${U.esc(c.name)}" ${ui.selectedIds.has(c.id) ? "checked" : ""}></div>
              <button class="open-detail flex-1" data-id="${U.esc(c.id)}" style="background:none;border:0;padding:0;text-align:left;cursor:pointer;">
                <div class="row-wrap mb-1">
                  <span class="text-xs muted tabular">#${U.esc(c.sl || "—")}</span>
                  ${channelBadgeHtml(c)}
                  ${ctCount ? `<span class="badge badge-link">${ctCount} HR</span>` : ""}
                  ${apCount ? `<span class="badge badge-accent">${apCount} App</span>` : ""}
                  ${isStale(c) ? `<span class="badge badge-error">Stale 3+d</span>` : ""}
                </div>
                <div class="fw-600 text-sm">${U.esc(c.name)}</div>
                <div class="text-xs muted">${U.esc(loc)} · ${U.esc(c.sector || "")}</div>
              </button>
            </div>
            <span class="${sm.badge}">${U.esc(sm.short)}</span>
          </div>
          <div class="row-wrap">
            <button class="quick-act toggle-pill ${c.waSent ? "on-wa" : ""}" data-id="${U.esc(c.id)}" data-act="waSent">${c.waSent ? "✓ WA" : "WA"}</button>
            <button class="quick-act toggle-pill ${c.waReplied ? "on-reply" : ""}" data-id="${U.esc(c.id)}" data-act="waReplied">${c.waReplied ? "✓ Reply" : "Reply"}</button>
            <button class="quick-act toggle-pill ${c.emailSent ? "on-mail" : ""}" data-id="${U.esc(c.id)}" data-act="emailSent">${c.emailSent ? "✓ Mail" : "Mail"}</button>
            <button class="quick-act toggle-pill ${c.cvSent ? "on-cv" : ""}" data-id="${U.esc(c.id)}" data-act="cvSent">${c.cvSent ? "✓ CV" : "CV"}</button>
            <button class="quick-act toggle-pill ${c.called ? "on-call" : ""}" data-id="${U.esc(c.id)}" data-act="called">${c.called ? "✓ Call" : "Call"}</button>
          </div>
          <div class="divider-top row-between text-xs">
            <span class="tabular ${due ? "" : "muted"}" style="${due ? "color:var(--error);font-weight:600;" : ""}">${c.followUpDate ? `Follow-up: ${U.esc(U.fmtShortDate(c.followUpDate))}` : U.esc(c.country || "India")}</span>
            <button class="btn btn-primary btn-sm open-detail" data-id="${U.esc(c.id)}">Open CRM</button>
          </div>
        </div>
      `;
    }).join("");
  }

  function renderContactCard(ct, showCompany = true) {
    const comp = findCompany(ct.companyId);
    const waDigits = U.extractMobileNumbers(ct.whatsapp || ct.phone, "")[0] || "";
    const waUrl = waDigits ? `https://wa.me/${waDigits}` : "";
    const mailUrl = U.safeMailto(ct.email, "", "");
    const liUrl = U.safeUrl(ct.linkedinUrl);
    return `
      <div class="surface list-card">
        <div class="row-between" style="align-items:flex-start;">
          <div class="flex-1">
            <div class="fw-600 text-sm">${U.esc(ct.fullName)} ${ct.archived ? `<span class="badge badge-warning">Archived</span>` : ""}</div>
            <div class="text-xs muted">${U.esc([ct.designation, ct.department].filter(Boolean).join(" · ") || "HR Contact")}${showCompany && comp ? ` · <strong>${U.esc(comp.name)}</strong>` : ""}</div>
          </div>
          ${verifyBadgeHtml(ct.verificationStatus)}
        </div>
        <div class="row-wrap text-xs">
          ${ct.phone ? `<span class="badge tabular">☎ ${U.esc(ct.phone)}</span>` : ""}
          ${ct.email ? `<span class="badge break-all">✉ ${U.esc(ct.email)}</span>` : ""}
          ${ct.lastContactedAt ? `<span class="badge">Last: ${U.esc(U.fmtShortDate(ct.lastContactedAt))}</span>` : ""}
          ${ct.source ? `<span class="badge">${U.esc(ct.source)}</span>` : ""}
        </div>
        ${ct.notes ? `<div class="text-xs muted">${U.esc(ct.notes)}</div>` : ""}
        <div class="row-between divider-top">
          <div class="row-wrap">
            ${waUrl ? `<a class="btn btn-sm" href="${U.esc(waUrl)}" target="_blank" rel="noopener noreferrer">WhatsApp ↗</a>` : ""}
            ${mailUrl ? `<a class="btn btn-sm" href="${U.esc(mailUrl)}">Email</a>` : ""}
            ${liUrl ? `<a class="btn btn-sm" href="${U.esc(liUrl)}" target="_blank" rel="noopener noreferrer">LinkedIn ↗</a>` : ""}
          </div>
          <button class="btn btn-sm edit-contact" data-id="${U.esc(ct.id)}">Edit / Log</button>
        </div>
      </div>
    `;
  }

  function renderAppCard(ap, showCompany = true) {
    const comp = findCompany(ap.companyId);
    const ct = ap.contactId ? findContact(ap.contactId) : null;
    const vacUrl = U.safeUrl(ap.vacancyUrl);
    return `
      <div class="surface list-card">
        <div class="row-between" style="align-items:flex-start;">
          <div class="flex-1">
            <div class="fw-600 text-sm">${U.esc(ap.jobTitle)} ${ap.archived ? `<span class="badge badge-warning">Archived</span>` : ""}</div>
            <div class="text-xs muted">${showCompany && comp ? `<strong>${U.esc(comp.name)}</strong> · ` : ""}${U.esc(ap.channel || "—")}${ap.appliedDate ? ` · Applied ${U.esc(U.fmtShortDate(ap.appliedDate))}` : ""}</div>
          </div>
          <span class="${APP_STATUS_BADGE[ap.status] || "badge"}">${U.esc(ap.status)}</span>
        </div>
        <div class="row-wrap text-xs">
          ${ct ? `<span class="badge badge-link">HR: ${U.esc(ct.fullName)}</span>` : ""}
          ${ap.resumeVersion ? `<span class="badge">CV: ${U.esc(ap.resumeVersion)}</span>` : ""}
          ${ap.salaryInfo ? `<span class="badge badge-success">${U.esc(ap.salaryInfo)}</span>` : ""}
          ${ap.interviewDate ? `<span class="badge badge-accent">Interview: ${U.esc(U.fmtTime(ap.interviewDate))}</span>` : ""}
          ${ap.followUpDate ? `<span class="badge ${ap.followUpDate <= U.todayISO() ? "badge-error" : "badge-warning"}">Follow-up: ${U.esc(U.fmtShortDate(ap.followUpDate))}</span>` : ""}
        </div>
        ${ap.notes ? `<div class="text-xs muted">${U.esc(ap.notes)}</div>` : ""}
        <div class="row-between divider-top">
          <div>${vacUrl ? `<a class="btn btn-sm" href="${U.esc(vacUrl)}" target="_blank" rel="noopener noreferrer">Vacancy / JD ↗</a>` : ""}</div>
          <button class="btn btn-sm edit-app" data-id="${U.esc(ap.id)}">Edit / History</button>
        </div>
      </div>
    `;
  }

  function renderGlobalContacts() {
    $("btnContactsArchived").classList.toggle("active", ui.contactsArchived);
    const q = ui.contactSearch.trim().toLowerCase();
    const list = activeContacts(ui.contactsArchived).filter((ct) => {
      if (ui.contactsArchived && !ct.archived) return false;
      if (!ui.contactsArchived && ct.archived) return false;
      if (!q) return true;
      const comp = findCompany(ct.companyId);
      return [ct.fullName, ct.designation, ct.department, ct.phone, ct.whatsapp, ct.email, ct.source, ct.notes, comp && comp.name].join(" ").toLowerCase().includes(q);
    });
    $("globalContactsList").innerHTML = list.length
      ? list.map((ct) => renderContactCard(ct, true)).join("")
      : `<div class="surface empty-state span-2">No HR contacts added yet. Click <strong>+ Add Contact</strong> or open any company.</div>`;
  }

  function renderGlobalApps() {
    $("btnAppsArchived").classList.toggle("active", ui.appsArchived);
    const q = ui.appSearch.trim().toLowerCase();
    const list = activeApps(ui.appsArchived).filter((ap) => {
      if (ui.appsArchived && !ap.archived) return false;
      if (!ui.appsArchived && ap.archived) return false;
      if (ui.appStatus !== "all" && ap.status !== ui.appStatus) return false;
      if (!q) return true;
      const comp = findCompany(ap.companyId);
      return [ap.jobTitle, ap.channel, ap.resumeVersion, ap.salaryInfo, ap.status, ap.notes, ap.jobDescription, comp && comp.name].join(" ").toLowerCase().includes(q);
    });
    $("globalAppsList").innerHTML = list.length
      ? list.map((ap) => renderAppCard(ap, true)).join("")
      : `<div class="surface empty-state span-2">No job applications tracked yet. Click <strong>+ New Application</strong> or open any company.</div>`;
  }

  async function moveApplication(id, status) {
    const ap = findApp(id);
    if (!ap || !Object.prototype.hasOwnProperty.call(APP_STATUS_BADGE, status) || status === ap.status) return;
    const before = Object.assign({}, ap);
    const next = Object.assign({}, ap, { status });
    if (status === "Applied" && !next.appliedDate) next.appliedDate = U.todayISO();
    await saveRecord("applications", next, before);
    await addLog(ap.companyId, `Application stage: ${ap.status} → ${status}`, "app", ap.contactId, ap.id);
    renderAll();
    showToast(`Moved to ${status}`);
  }

  function renderApplicationKanban() {
    const statuses = Object.keys(APP_STATUS_BADGE);
    const apps = activeApps(false);
    const board = $("kanbanBoard");
    board.innerHTML = statuses.map((status, i) => {
      const items = apps.filter(ap => ap.status === status);
      return `<section class="kanban-col surface-subtle" data-app-drop="${U.esc(status)}">
        <div class="row-between p-2"><strong class="text-sm">${U.esc(status)}</strong><span class="${APP_STATUS_BADGE[status]}">${items.length}</span></div>
        <div class="kanban-list">
          ${items.length ? items.map(ap => {
            const comp = findCompany(ap.companyId);
            return `<article class="surface kanban-card stack-sm" draggable="true" data-app-drag="${U.esc(ap.id)}">
              <strong>${U.esc(ap.jobTitle)}</strong><span class="muted text-xs">${U.esc(comp ? comp.name : "Company unavailable")}</span>
              ${ap.followUpDate ? `<span class="text-xs muted">Follow-up: ${U.esc(U.fmtShortDate(ap.followUpDate))}</span>` : ""}
              <div class="row-between"><button class="btn btn-sm edit-app" data-id="${U.esc(ap.id)}">Edit</button>
              <select class="field text-xs app-pipeline-select" aria-label="Move ${U.esc(ap.jobTitle)}" data-app-id="${U.esc(ap.id)}" style="max-width:130px;">${statuses.map(st => `<option ${st===status?"selected":""}>${U.esc(st)}</option>`).join("")}</select></div>
            </article>`;
          }).join("") : '<div class="empty-state">No applications</div>'}
        </div></section>`;
    }).join("");
    board.querySelectorAll("[data-app-drag]").forEach(el => el.addEventListener("dragstart", e => e.dataTransfer.setData("text/plain", el.dataset.appDrag)));
    board.querySelectorAll("[data-app-drop]").forEach(el => {
      el.addEventListener("dragover", e => { e.preventDefault(); el.classList.add("drop-active"); });
      el.addEventListener("dragleave", () => el.classList.remove("drop-active"));
      el.addEventListener("drop", e => { e.preventDefault(); el.classList.remove("drop-active"); moveApplication(e.dataTransfer.getData("text/plain"), el.dataset.appDrop); });
    });
    board.querySelectorAll(".app-pipeline-select").forEach(el => el.addEventListener("change", () => moveApplication(el.dataset.appId, el.value)));
  }

  function renderKanban() {
    const isApp = ui.pipelineMode === "applications";
    $("pipelineApps").classList.toggle("active", isApp);
    $("pipelineCompanies").classList.toggle("active", !isApp);
    $("companyPipelineFilters").classList.toggle("hidden", isApp);
    $("pipelineHint").textContent = isApp ? "Drag cards or change status using the dropdown." : "Drag cards or use the arrows to move outreach.";
    if (isApp) return renderApplicationKanban();
    const comps = activeCompanies(false).filter((c) => {
      if (ui.kanbanFilter === "wa") return c.group === "wa";
      if (ui.kanbanFilter === "hr") return c.isHrEmail;
      return true;
    });
    const board = $("kanbanBoard");
    board.innerHTML = KANBAN_COLS.map((col, idx) => {
      const items = comps.filter((c) => stageMeta(c.stage).col === col.id);
      const cap = col.id === "not_contacted" ? 20 : 100;
      const shown = items.slice(0, cap);
      const prevTarget = idx > 0 ? KANBAN_COLS[idx - 1].targetStage : "";
      const nextTarget = idx < KANBAN_COLS.length - 1 ? KANBAN_COLS[idx + 1].targetStage : "";
      return `
        <div class="kanban-col surface-subtle" data-drop-stage="${U.esc(col.targetStage)}">
          <div class="row-between mb-1" style="padding:2px 4px 8px; border-bottom:1px solid var(--border);">
            <span class="row text-xs fw-600"><span class="dot" style="background:${col.dot};"></span>${U.esc(col.label)}</span>
            <span class="badge tabular">${items.length}</span>
          </div>
          <div class="kanban-list mt-2">
            ${shown.length ? shown.map((c) => `
              <div class="kanban-card surface" draggable="true" data-drag-id="${U.esc(c.id)}" data-id="${U.esc(c.id)}">
                <div class="row-between" style="align-items:flex-start;">
                  <div class="text-xs fw-600">${c.starred ? "★ " : ""}${U.esc(c.name)}</div>
                  <span class="text-xs muted tabular">#${U.esc(c.sl || "—")}</span>
                </div>
                <div class="text-xs muted mt-1 truncate">${U.esc(primaryLocationLabel(c))}</div>
                <div class="row-wrap mt-2">
                  ${c.waSent ? `<span class="badge badge-success">WA</span>` : ""}
                  ${c.waReplied ? `<span class="badge badge-link">Reply</span>` : ""}
                  ${c.emailSent ? `<span class="badge badge-primary">Mail</span>` : ""}
                  ${isStale(c) ? `<span class="badge badge-error">3+d</span>` : ""}
                </div>
                <div class="row-between divider-top mt-2" style="padding-top:6px;">
                  ${prevTarget ? `<button class="btn btn-ghost btn-sm kanban-move" data-id="${U.esc(c.id)}" data-target="${U.esc(prevTarget)}">←</button>` : `<span></span>`}
                  ${nextTarget ? `<button class="btn btn-ghost btn-sm kanban-move" data-id="${U.esc(c.id)}" data-target="${U.esc(nextTarget)}">→</button>` : `<span></span>`}
                </div>
              </div>
            `).join("") : `<div class="empty-state" style="padding:20px; border:1px dashed var(--border); border-radius:8px;">Drop card here</div>`}
          </div>
        </div>
      `;
    }).join("");

    board.querySelectorAll("[data-drag-id]").forEach((card) => {
      card.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", card.dataset.dragId));
      card.addEventListener("click", (e) => {
        if (e.target.closest(".kanban-move")) return;
        openDetail(card.dataset.id);
      });
    });
    board.querySelectorAll(".kanban-move").forEach((btn) => {
      btn.addEventListener("click", (e) => { e.stopPropagation(); setCompanyStage(btn.dataset.id, btn.dataset.target); });
    });
    board.querySelectorAll("[data-drop-stage]").forEach((colEl) => {
      colEl.addEventListener("dragover", (e) => { e.preventDefault(); colEl.classList.add("drop-active"); });
      colEl.addEventListener("dragleave", () => colEl.classList.remove("drop-active"));
      colEl.addEventListener("drop", (e) => {
        e.preventDefault();
        colEl.classList.remove("drop-active");
        const id = e.dataTransfer.getData("text/plain");
        if (id) setCompanyStage(id, colEl.dataset.dropStage);
      });
    });
  }

  function renderFollowUps() {
    const today = U.todayISO();
    const due = [], waiting = [], upcoming = [];
    activeCompanies(false).forEach((c) => {
      if (isFollowUpDue(c)) due.push({ kind: "company", c, date: c.followUpDate, label: `Due ${U.fmtShortDate(c.followUpDate)}` });
      else if (c.followUpDate && c.followUpDate > today && !["Offer", "Rejected / Closed"].includes(c.stage)) {
        upcoming.push({ kind: "company", c, date: c.followUpDate, label: U.fmtShortDate(c.followUpDate) });
      }
      if (isAwaiting(c)) waiting.push(c);
    });
    activeApps(false).forEach((ap) => {
      const comp = findCompany(ap.companyId);
      if (!comp || ["Offer", "Rejected", "Withdrawn"].includes(ap.status)) return;
      if (ap.interviewDate && U.dateKey(ap.interviewDate) >= today) {
        upcoming.push({ kind: "app", ap, c: comp, date: U.dateKey(ap.interviewDate), label: `Interview ${U.fmtTime(ap.interviewDate)}` });
      }
      if (ap.followUpDate && ap.followUpDate <= today) {
        due.push({ kind: "app", ap, c: comp, date: ap.followUpDate, label: `App Follow-up ${U.fmtShortDate(ap.followUpDate)}` });
      } else if (ap.followUpDate && ap.followUpDate > today) {
        upcoming.push({ kind: "app", ap, c: comp, date: ap.followUpDate, label: `App follow-up ${U.fmtShortDate(ap.followUpDate)}` });
      }
    });
    due.sort((a, b) => a.date.localeCompare(b.date));
    upcoming.sort((a, b) => a.date.localeCompare(b.date));

    const itemHtml = (x, badgeCls) => x.kind === "app"
      ? `<button class="surface-subtle list-card edit-app" data-id="${U.esc(x.ap.id)}" style="width:100%;text-align:left;cursor:pointer;">
           <div class="fw-600 text-xs">${U.esc(x.ap.jobTitle)} · ${U.esc(x.c.name)}</div>
           <div class="row-between text-xs"><span class="badge ${badgeCls}">${U.esc(x.label)}</span><span style="color:var(--primary);">Open →</span></div>
         </button>`
      : `<button class="surface-subtle list-card open-detail" data-id="${U.esc(x.c.id)}" style="width:100%;text-align:left;cursor:pointer;">
           <div class="fw-600 text-xs">${x.c.starred ? "★ " : ""}${U.esc(x.c.name)}</div>
           <div class="row-between text-xs"><span class="badge ${badgeCls}">${U.esc(x.label)}</span><span style="color:var(--primary);">Open →</span></div>
         </button>`;

    $("fuDueCount").textContent = String(due.length);
    $("fuDueList").innerHTML = due.length ? due.map((x) => itemHtml(x, "badge-error")).join("") : `<div class="empty-state">No overdue follow-ups.</div>`;
    $("fuWaitingCount").textContent = String(waiting.length);
    $("fuWaitingList").innerHTML = waiting.length ? waiting.map((c) => {
      const sent = c.waSentAt || c.emailSentAt;
      const stale = isStale(c);
      return `<button class="surface-subtle list-card open-detail" data-id="${U.esc(c.id)}" style="width:100%;text-align:left;cursor:pointer;">
        <div class="fw-600 text-xs">${U.esc(c.name)}</div>
        <div class="row-between text-xs"><span class="badge ${stale ? "badge-error" : "badge-warning"}">${stale ? `Stale ${U.daysSince(sent)}d` : `Sent ${U.fmtShortDate(sent)}`}</span><span style="color:var(--primary);">Follow up →</span></div>
      </button>`;
    }).join("") : `<div class="empty-state">Nothing waiting for reply.</div>`;
    $("fuUpcomingCount").textContent = String(upcoming.length);
    $("fuUpcomingList").innerHTML = upcoming.length ? upcoming.map((x) => itemHtml(x, x.kind === "app" ? "badge-accent" : "badge-primary")).join("") : `<div class="empty-state">No upcoming reminders yet.</div>`;

    const recs = getBatchIds().slice(0, 6).map(findCompany).filter(Boolean);
    $("recommendedQueue").innerHTML = recs.length ? recs.map((c) => `
      <button class="surface-subtle list-card open-detail" data-id="${U.esc(c.id)}" style="text-align:left;cursor:pointer;">
        <div class="row-wrap">${channelBadgeHtml(c)}${c.isHrEmail ? `<span class="badge badge-primary">HR Email</span>` : ""}</div>
        <div class="fw-600 text-sm">${U.esc(c.name)}</div>
        <div class="text-xs muted">${U.esc(c.city || c.district)} · ${U.esc(c.state || "Kerala")}</div>
      </button>
    `).join("") : `<div class="empty-state">Every active company has been contacted!</div>`;
  }

  function renderInsights() {
    const comps = activeCompanies(false);
    const days = A.computeWeeklySeries(comps);
    const maxV = Math.max(1, ...days.map((d) => Math.max(d.sent, d.replied)));
    $("weeklyChart").innerHTML = days.map((d) => {
      const sh = d.sent ? Math.max(8, Math.round((d.sent / maxV) * 100)) : 2;
      const rh = d.replied ? Math.max(8, Math.round((d.replied / maxV) * 100)) : 2;
      return `<div class="bar-col">
        <div class="bar-pair">
          <div class="bar-stick" style="height:${sh}%; background:${d.sent ? "var(--primary)" : "color-mix(in srgb, var(--foreground) 12%, transparent)"};" title="${d.key}: ${d.sent} sent"></div>
          <div class="bar-stick" style="height:${rh}%; background:${d.replied ? "var(--success)" : "color-mix(in srgb, var(--foreground) 12%, transparent)"};" title="${d.key}: ${d.replied} replied"></div>
        </div>
        <span class="text-xs muted">${U.esc(d.label)}</span>
      </div>`;
    }).join("");

    $("activityCount").textContent = `${store.logs.length} action${store.logs.length === 1 ? "" : "s"}`;
    $("globalActivityList").innerHTML = store.logs.length ? store.logs.slice(0, 100).map((l) => {
      const comp = l.companyId ? findCompany(l.companyId) : null;
      const col = l.type === "reply" ? "var(--link)" : l.type === "wa" ? "var(--success)" : l.type === "mail" ? "var(--primary)" : l.type === "app" ? "var(--accent-2)" : "var(--warning)";
      return `<button class="timeline-item open-detail" data-id="${U.esc(l.companyId)}" style="width:100%;border-left:0;border-right:0;border-top:0;background:transparent;text-align:left;cursor:pointer;">
        <span class="dot dot-sm" style="margin-top:6px;background:${col};"></span>
        <div class="flex-1"><div class="text-xs">${comp ? `<strong>${U.esc(comp.name)}</strong> — ` : ""}${U.esc(l.text)}</div><div class="text-xs muted tabular">${U.esc(U.fmtTime(l.ts))}</div></div>
      </button>`;
    }).join("") : `<div class="empty-state">No actions logged yet.</div>`;

    const chGroups = [
      { label: "Official WhatsApp", items: comps.filter((c) => c.waStatus === "Official WhatsApp"), color: "var(--success)" },
      { label: "Mobile (Original Verified)", items: comps.filter((c) => c.waStatus === "Mobile (Original List)"), color: "var(--link)" },
      { label: "Mobile (WA Chance)", items: comps.filter((c) => c.waStatus === "Mobile (WhatsApp Chance)"), color: "var(--primary)" },
      { label: "Landline / Toll-free Only", items: comps.filter((c) => c.group === "nowa"), color: "var(--muted-foreground)" }
    ];
    $("channelChart").innerHTML = chGroups.map((g) => {
      const done = g.items.filter(isContacted).length;
      const pct = g.items.length ? Math.round((done / g.items.length) * 100) : 0;
      return `<div class="stack-sm text-xs"><div class="row-between"><span>${U.esc(g.label)}</span><span class="muted tabular">${done}/${g.items.length}</span></div><div class="progress-track" style="height:7px;"><div class="progress-fill" style="width:${pct}%;background:${g.color};"></div></div></div>`;
    }).join("");

    const locStats = A.computeGroupedStats(comps, primaryLocationLabel).slice(0, 8);
    $("districtChart").innerHTML = locStats.map((st) => {
      const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
      return `<button class="chart-row-btn drill-loc" data-loc="${U.esc(st.key)}"><div class="row-between text-xs mb-1"><strong>${U.esc(st.key)}</strong><span class="muted tabular">${st.done}/${st.total} →</span></div><div class="progress-track" style="height:6px;"><div class="progress-fill" style="width:${pct}%;background:var(--primary);"></div></div></button>`;
    }).join("");

    const secStats = A.computeGroupedStats(comps, (c) => c.sector || "Other");
    $("sectorChart").innerHTML = secStats.map((st) =>
      `<button class="chart-row-btn drill-sector row-between text-xs" data-sector="${U.esc(st.key)}"><span class="truncate">${U.esc(st.key)}</span><span class="muted tabular">${st.done}/${st.total} →</span></button>`
    ).join("");
  }

  let renderPending = false;
  function performRenderAll() {
    renderPending = false;
    updateKPIs();
    if (intel) intel.renderSavedViews("companies");
    if (ui.tab === "companies") renderCompanies();
    if (ui.tab === "planner" && intel) intel.renderPlanner();
    if (ui.tab === "vacancies" && intel) intel.renderVacancies();
    if (ui.tab === "contacts") renderGlobalContacts();
    if (ui.tab === "applications") renderGlobalApps();
    if (ui.tab === "pipeline") renderKanban();
    if (ui.tab === "followups") renderFollowUps();
    if (ui.tab === "insights") {
      renderInsights();
      if (intel) intel.renderAdvancedAnalytics();
    }
    if (ui.activeCompanyId) syncDetailDrawer(ui.activeCompanyId);
    renderConflictBanner();
  }

  function renderAll() {
    if (renderPending) return;
    renderPending = true;
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(performRenderAll);
    else setTimeout(performRenderAll, 0);
  }

  function renderConflictBanner() {
    const cfs = SYNC.getConflicts();
    $("conflictBanner").classList.toggle("hidden", cfs.length === 0);
    $("conflictBannerText").textContent = `${cfs.length} sync conflict${cfs.length === 1 ? "" : "s"}`;
  }

  const PAGE_META = {
    companies: ["Companies", "Manage prospects, contacts and outreach in one place.", "+ Add company", "btnAddCompany"],
    planner: ["Today's plan", "Prioritize follow-ups, interviews and suitable opportunities.", "+ Add vacancy", "btnPlannerAddVac"],
    vacancies: ["Vacancies", "Track real openings and compare your compatibility.", "+ Add vacancy", "btnVacAdd"],
    contacts: ["HR contacts", "Keep your recruitment connections organized.", "+ Add contact", "btnAddGlobalContact"],
    applications: ["Applications", "Track every role from saved opportunity to offer.", "+ New application", "btnAddGlobalApp"],
    pipeline: ["Pipeline", "Move your applications and outreach through their stages.", "+ New application", "btnAddGlobalApp"],
    followups: ["Follow-ups", "Keep track of replies, reminders and upcoming interviews.", "Export calendar", "btnCalendarExport"],
    insights: ["Analytics", "Understand your outreach and application performance.", "Open planner", ""]
  };
  function closeMenus() {
    $("toolsMenu").classList.add("hidden");
    $("btnTools").setAttribute("aria-expanded", "false");
    $("extraNav").classList.remove("open");
    $("btnMoreNav").setAttribute("aria-expanded", "false");
  }
  function updateWorkspaceChrome() {
    const meta = PAGE_META[ui.tab] || PAGE_META.companies;
    $("pageTitle").textContent = meta[0];
    $("pageSubtitle").textContent = meta[1];
    $("pageDate").textContent = new Intl.DateTimeFormat("en-IN", { weekday:"long", month:"long", day:"numeric" }).format(new Date());
    $("btnPageAction").textContent = meta[2];
    const hasOverview = ["companies", "planner", "insights"].includes(ui.tab);
    const open = ui.overviewOpen === null ? !window.matchMedia("(max-width:639px)").matches || ui.tab === "planner" : ui.overviewOpen;
    $("btnOverview").classList.toggle("hidden", !hasOverview);
    $("overviewPanel").classList.toggle("hidden", !hasOverview || !open);
    $("btnOverview").textContent = open ? "Hide overview" : "Show overview";
    $("btnOverview").setAttribute("aria-expanded", String(open));
    document.querySelectorAll("header .tab-btn[data-tab]").forEach(b => {
      if (b.dataset.tab === ui.tab) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    $("btnMoreNav").classList.toggle("active", ["contacts","pipeline","followups","insights"].includes(ui.tab));
  }
  function switchTab(tab) {
    if (!PAGE_META[tab]) return;
    const changed = ui.tab !== tab;
    ui.tab = tab;
    document.querySelectorAll("header .tab-btn[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    ["companies", "planner", "vacancies", "contacts", "applications", "pipeline", "followups", "insights"].forEach((k) => {
      $("view-" + k).classList.toggle("hidden", k !== tab);
    });
    closeMenus();
    updateWorkspaceChrome();
    if (changed) window.scrollTo({ top: 0, behavior: "instant" });
    renderAll();
  }

  function setDrawerTab(tab) {
    ui.dTab = tab;
    document.querySelectorAll("[data-dtab]").forEach((b) => b.classList.toggle("active", b.dataset.dtab === tab));
    ["overview", "contacts", "apps", "history"].forEach((k) => {
      $("dPane-" + k).classList.toggle("hidden", k !== tab);
    });
  }

  function setComposerTab(tab) {
    ui.composerTab = tab;
    $("compTabWa").classList.toggle("active", tab === "wa");
    $("compTabEmail").classList.toggle("active", tab === "email");
    $("compWaPane").classList.toggle("hidden", tab !== "wa");
    $("compEmailPane").classList.toggle("hidden", tab !== "email");
  }

  async function toggleCompanyAction(id, act, forceValue = null) {
    const c = findCompany(id);
    if (!c) return;
    const before = Object.assign({}, c);
    const res = A.applyActionToggle(c, act, forceValue);
    if (!res.changed) return;
    await saveRecord("companies", c, before);
    await addLog(c.id, res.logText, res.logType);
    renderAll();
    showToast(res.logText, async () => {
      await saveRecord("companies", before, c, true);
      await addLog(c.id, `Undid: ${res.logText}`, "info");
      renderAll();
      showToast("Undone");
    });
  }

  async function setCompanyStage(id, newStage, silentToast = false) {
    const c = findCompany(id);
    if (!c || c.stage === newStage) return null;
    const before = Object.assign({}, c);
    const res = A.applyStageTransition(c, newStage);
    if (!res.changed) return null;
    await saveRecord("companies", c, before);
    await addLog(c.id, res.logText, res.logType);
    if (!silentToast) {
      renderAll();
      showToast(`Moved to ${newStage}`, async () => {
        await saveRecord("companies", before, c, true);
        await addLog(c.id, `Undid: ${res.logText}`, "info");
        renderAll();
        showToast("Undone");
      });
    }
    return { before, after: Object.assign({}, c), logText: res.logText };
  }

  function hideConfirmBars() {
    $("waConfirmBar").classList.add("hidden");
    $("mailConfirmBar").classList.add("hidden");
  }

  function openDetail(id) {
    const c = findCompany(id);
    if (!c) return;
    ui.activeCompanyId = id;
    hideConfirmBars();
    $("detailModal").classList.remove("hidden");
    const low = (c.roleNote || "").toLowerCase();
    $("dTemplateSelect").value = (low.includes("customer") || low.includes("patient") || low.includes("telemedicine") || low.includes("classified")) ? "askHr" : "apply";
    $("dWaText").value = buildTemplate(c, $("dTemplateSelect").value);
    $("dEmailSubject").value = buildEmailSubject(c);
    $("dEmailBody").value = buildTemplate(c, "apply");
    const nums = U.extractMobileNumbers(c.phone, c.waNumber);
    setComposerTab(nums.length ? "wa" : "email");
    setDrawerTab("overview");
    syncDetailDrawer(id);
  }

  function syncDetailDrawer(id) {
    const c = findCompany(id);
    if (!c) return;
    const list = getFilteredCompanies();
    const pos = list.findIndex((x) => x.id === id);
    $("dPos").textContent = pos >= 0 ? `${pos + 1} / ${list.length}` : `#${c.sl || "—"}`;
    $("dStarBtn").classList.toggle("starred", !!c.starred);
    $("dStarBtn").textContent = c.starred ? "★" : "☆";
    $("dSl").textContent = `#${c.sl || "—"}`;
    $("dName").textContent = c.name;
    $("dMeta").textContent = [c.city, c.district, c.state, c.country].filter(Boolean).join(", ") + " · " + (c.sector || c.industry || "Other");
    $("dChannelBadge").outerHTML = channelBadgeHtml(c).replace("<span ", `<span id="dChannelBadge" `);
    $("dArchivedBadge").classList.toggle("hidden", !c.archived);
    $("dHrBadge").classList.toggle("hidden", !c.isHrEmail);
    $("dStaleBadge").classList.toggle("hidden", !isStale(c));
    $("dVerifyBtn").textContent = c.verificationStatus === "Verified" ? "✓ Verified" : (c.verificationStatus === "Needs Review" ? "⚠ Needs Review" : "Unverified");
    $("dVerifyBtn").className = c.verificationStatus === "Verified" ? "badge badge-success" : (c.verificationStatus === "Needs Review" ? "badge badge-warning" : "badge");
    $("dArchiveBtn").textContent = c.archived ? "Restore Company" : "Archive Company";

    $("dPhone").textContent = c.phone || "Not listed";
    const nums = U.extractMobileNumbers(c.phone, c.waNumber);
    $("dNumberPickerWrap").classList.toggle("hidden", !nums.length);
    if (nums.length) {
      const selNum = c.waNumberUsed && nums.includes(c.waNumberUsed) ? c.waNumberUsed : nums[0];
      $("dNumberPicker").innerHTML = nums.map((n) => `<button class="num-pill tabular ${selNum === n ? "selected" : ""}" data-pick-num="${U.esc(n)}">${selNum === n ? "✓ " : ""}${U.esc(U.formatPhoneDisplay(n))}</button>`).join("");
    }
    $("dEmail").textContent = c.emailRaw || c.email || "Not publicly listed";
    const mailHref = U.safeMailto(c.email, buildEmailSubject(c), "");
    $("dMailto").classList.toggle("hidden", !mailHref);
    if (mailHref) $("dMailto").href = mailHref;
    $("dCopyEmail").classList.toggle("hidden", !c.email);

    const webHref = U.safeUrl(c.website);
    const carHref = U.safeUrl(c.careersUrl);
    $("dWebsiteLink").classList.toggle("hidden", !webHref);
    if (webHref) $("dWebsiteLink").href = webHref;
    $("dCareersLink").classList.toggle("hidden", !carHref || carHref === webHref);
    if (carHref) $("dCareersLink").href = carHref;
    $("dSourceInfo").textContent = [c.source ? `Source: ${c.source}` : "", c.lastVerifiedAt ? `Verified: ${U.fmtShortDate(c.lastVerifiedAt)}` : ""].filter(Boolean).join(" · ");

    const clsMap = { waSent: "on-wa", waReplied: "on-reply", emailSent: "on-mail", called: "on-call", cvSent: "on-cv", interviewSet: "on-reply" };
    document.querySelectorAll(".d-toggle").forEach((btn) => {
      const act = btn.dataset.act;
      const on = !!c[act];
      btn.classList.remove("on-wa", "on-reply", "on-mail", "on-call", "on-cv");
      if (on) btn.classList.add(clsMap[act]);
      $("ts-" + act).textContent = on && c[act + "At"] ? U.fmtTime(c[act + "At"]) : (on ? "Logged" : "Not yet");
    });

    $("compTabWa").classList.toggle("hidden", !nums.length);
    $("compTabEmail").classList.toggle("hidden", !c.email);
    $("dComposerBox").classList.toggle("hidden", !nums.length && !c.email);

    const setSafe = (elId, val) => { const el = $(elId); if (document.activeElement !== el) el.value = val || ""; };
    setSafe("dStage", c.stage);
    setSafe("dPriority", c.priority);
    setSafe("dReplyOutcome", c.replyOutcome);
    setSafe("dResumeVersion", c.resumeVersion);
    setSafe("dFollowUp", c.followUpDate);
    setSafe("dReplySnippet", c.replySnippet);
    setSafe("dNotes", c.notes);

    const cts = activeContacts(true, c.id);
    const aps = activeApps(true, c.id);
    const logs = store.logs.filter((l) => l.companyId === c.id);
    $("dContactsCount").textContent = String(cts.filter((x) => !x.archived).length);
    $("dAppsCount").textContent = String(aps.filter((x) => !x.archived).length);
    $("dLogCount").textContent = String(logs.length);

    $("dContactsList").innerHTML = cts.length ? cts.map((ct) => renderContactCard(ct, false)).join("") : `<div class="empty-state">No HR contacts yet. Add recruiters or hiring managers for this company.</div>`;
    $("dAppsList").innerHTML = aps.length ? aps.map((ap) => renderAppCard(ap, false)).join("") : `<div class="empty-state">No applications logged under this company yet.</div>`;
    $("dTimeline").innerHTML = logs.length ? logs.map((l) => `<div class="timeline-item"><span class="dot dot-sm" style="margin-top:6px;background:var(--primary);"></span><div class="flex-1"><div class="text-xs">${U.esc(l.text)}</div><div class="text-xs muted tabular">${U.esc(U.fmtTime(l.ts))}</div></div></div>`).join("") : `<div class="empty-state">No history yet.</div>`;
  }

  function stepDetail(dir) {
    const list = getFilteredCompanies();
    if (!list.length) return;
    const idx = list.findIndex((c) => c.id === ui.activeCompanyId);
    openDetail(list[(idx + dir + list.length) % list.length].id);
  }

  // Company Add/Edit modal
  function openCompanyModal(companyId = null) {
    ui.editingCompanyId = companyId;
    const c = companyId ? findCompany(companyId) : null;
    $("cmTitle").textContent = c ? "Edit Company" : "Add Company";
    $("cmName").value = c ? c.name : "";
    $("cmIndustry").value = c ? (c.industry || "") : "";
    $("cmSector").value = c ? (c.sector || "") : "";
    $("cmCity").value = c ? (c.city || "") : "";
    $("cmDistrict").value = c ? (c.district || "") : "";
    $("cmState").value = c ? (c.state || "Kerala") : "Kerala";
    $("cmCountry").value = c ? (c.country || "India") : "India";
    $("cmWebsite").value = c ? (c.website || "") : "";
    $("cmCareers").value = c ? (c.careersUrl || "") : "";
    $("cmPhone").value = c ? (c.phone || "") : "";
    $("cmWaStatus").value = c ? (c.waStatus || "Mobile (WhatsApp Chance)") : "Mobile (WhatsApp Chance)";
    $("cmEmail").value = c ? (c.email || "") : "";
    $("cmSource").value = c ? (c.source || "") : "Manual Entry";
    $("cmVerify").value = c ? (c.verificationStatus || "Unverified") : "Unverified";
    $("cmLastVerified").value = c ? (c.lastVerifiedAt || "") : "";
    $("cmNotes").value = c ? (c.notes || "") : "";
    $("cmDupWarn").classList.add("hidden");
    $("companyModal").classList.remove("hidden");
  }

  function checkCompanyDuplicates() {
    const name = $("cmName").value.trim();
    const city = $("cmCity").value.trim();
    const dups = U.findDuplicateCompanies(store.companies, name, city, ui.editingCompanyId);
    const el = $("cmDupWarn");
    if (dups.length) {
      el.textContent = `Possible duplicate(s): ${dups.slice(0, 3).map((d) => `${d.name}${d.city ? " (" + d.city + ")" : ""}`).join(", ")}`;
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  }

  async function saveCompanyModal() {
    const name = U.safeStr($("cmName").value.trim(), 200);
    if (!name) { showToast("Company name is required"); return; }
    const existing = ui.editingCompanyId ? findCompany(ui.editingCompanyId) : null;
    const before = existing ? Object.assign({}, existing) : null;
    const phone = U.safeStr($("cmPhone").value.trim(), 200);
    const waStatus = $("cmWaStatus").value;
    const mobileNums = U.extractMobileNumbers(phone, "");
    const isWa = !waStatus.toLowerCase().includes("landline") && !waStatus.toLowerCase().includes("toll-free") && mobileNums.length > 0;
    const email = U.safeStr($("cmEmail").value.trim(), 200);
    const nextSl = existing ? existing.sl : (Math.max(0, ...store.companies.map((x) => Number(x.sl) || 0)) + 1);
    const rec = Object.assign(
      existing ? Object.assign({}, existing) : {
        id: U.uid("CMP"),
        sl: nextSl,
        stage: "Not Contacted",
        priority: isWa ? "High" : "Medium",
        starred: false, archived: false, deletedAt: null,
        waSent: false, waSentAt: "", waReplied: false, waRepliedAt: "",
        emailSent: false, emailSentAt: "", called: false, calledAt: "",
        cvSent: false, cvSentAt: "", interviewSet: false, interviewSetAt: "",
        followUpDate: "", replyOutcome: "", replySnippet: "", resumeVersion: "", roleApplied: "", contactPerson: "", version: 0
      },
      {
        name,
        industry: U.safeStr($("cmIndustry").value.trim(), 120),
        sector: U.safeStr($("cmSector").value.trim(), 120) || "Other",
        city: U.safeStr($("cmCity").value.trim(), 120),
        district: U.safeStr($("cmDistrict").value.trim(), 120),
        state: U.safeStr($("cmState").value.trim(), 120) || "Kerala",
        country: U.safeStr($("cmCountry").value.trim(), 120) || "India",
        website: U.safeUrl($("cmWebsite").value.trim()),
        careersUrl: U.safeUrl($("cmCareers").value.trim()),
        phone,
        waStatus,
        group: isWa ? "wa" : "nowa",
        waNumber: mobileNums[0] || "",
        waNumberUsed: (existing && existing.waNumberUsed) || mobileNums[0] || "",
        email,
        emailRaw: email,
        isHrEmail: /hr|career|job|recruit|talent/i.test(email),
        source: U.safeStr($("cmSource").value.trim(), 120),
        verificationStatus: $("cmVerify").value,
        verified: $("cmVerify").value === "Verified",
        verifyFlag: $("cmVerify").value === "Needs Review",
        lastVerifiedAt: $("cmLastVerified").value || ($("cmVerify").value === "Verified" ? U.todayISO() : ""),
        notes: U.safeStr($("cmNotes").value.trim(), 4000)
      }
    );
    await saveRecord("companies", rec, before);
    await addLog(rec.id, existing ? "Updated company details" : "Company added to CRM", "info");
    populateFilterOptions();
    $("companyModal").classList.add("hidden");
    renderAll();
    showToast(existing ? "Company updated" : `${rec.name} added!`);
  }

  // Contact Add/Edit Modal
  function openContactModal(contactId = null, defaultCompanyId = null) {
    ui.editingContactId = contactId;
    const ct = contactId ? findContact(contactId) : null;
    $("ctTitle").textContent = ct ? "Edit HR Contact" : "Add HR Contact";
    $("ctCompany").value = (ct && ct.companyId) || defaultCompanyId || ui.activeCompanyId || (activeCompanies(false)[0] && activeCompanies(false)[0].id) || "";
    $("ctName").value = ct ? ct.fullName : "";
    $("ctDesignation").value = ct ? (ct.designation || "") : "";
    $("ctDept").value = ct ? (ct.department || "") : "";
    $("ctSource").value = ct ? (ct.source || "") : "";
    $("ctPhone").value = ct ? (ct.phone || "") : "";
    $("ctWa").value = ct ? (ct.whatsapp || "") : "";
    $("ctEmail").value = ct ? (ct.email || "") : "";
    $("ctLinkedin").value = ct ? (ct.linkedinUrl || "") : "";
    $("ctVerify").value = ct ? (ct.verificationStatus || "Unverified") : "Unverified";
    $("ctLastContacted").value = ct ? (ct.lastContactedAt || "") : "";
    $("ctNotes").value = ct ? (ct.notes || "") : "";
    $("ctArchiveBtn").classList.toggle("hidden", !ct);
    $("ctArchiveBtn").textContent = ct && ct.archived ? "Restore" : "Archive";
    $("ctDeleteBtn").classList.toggle("hidden", !ct);
    $("ctLogSection").classList.toggle("hidden", !ct);
    if (ct) renderSubLogs("ctHistoryList", store.logs.filter((l) => l.contactId === ct.id));
    $("contactModal").classList.remove("hidden");
  }

  function renderSubLogs(targetId, logs) {
    $(targetId).innerHTML = logs.length ? logs.map((l) => `<div class="timeline-item"><span class="dot dot-sm" style="margin-top:6px;background:var(--link);"></span><div class="flex-1"><div class="text-xs">${U.esc(l.text)}</div><div class="text-xs muted tabular">${U.esc(U.fmtTime(l.ts))}</div></div></div>`).join("") : `<div class="empty-state" style="padding:14px;">No interactions logged yet.</div>`;
  }

  async function saveContactModal() {
    const fullName = U.safeStr($("ctName").value.trim(), 160);
    const companyId = $("ctCompany").value;
    if (!fullName || !companyId) { showToast("Company and contact name are required"); return; }
    const existing = ui.editingContactId ? findContact(ui.editingContactId) : null;
    const before = existing ? Object.assign({}, existing) : null;
    const rec = {
      id: existing ? existing.id : U.uid("CT"),
      companyId,
      fullName,
      designation: U.safeStr($("ctDesignation").value.trim(), 120),
      department: U.safeStr($("ctDept").value.trim(), 120),
      phone: U.safeStr($("ctPhone").value.trim(), 80),
      whatsapp: U.safeStr($("ctWa").value.trim(), 80),
      email: U.safeStr($("ctEmail").value.trim(), 200),
      linkedinUrl: U.safeUrl($("ctLinkedin").value.trim()),
      source: U.safeStr($("ctSource").value.trim(), 120),
      verificationStatus: $("ctVerify").value,
      lastContactedAt: $("ctLastContacted").value || "",
      notes: U.safeStr($("ctNotes").value.trim(), 2000),
      archived: existing ? !!existing.archived : false,
      deletedAt: null,
      version: existing ? existing.version : 0
    };
    await saveRecord("contacts", rec, before);
    await addLog(companyId, `${existing ? "Updated" : "Added"} HR contact: ${fullName}`, "info", rec.id);
    $("contactModal").classList.add("hidden");
    renderAll();
    showToast(existing ? "Contact updated" : "HR contact added!");
  }

  // Application Add/Edit Modal
  function openAppModal(appId = null, defaultCompanyId = null) {
    ui.editingAppId = appId;
    const ap = appId ? findApp(appId) : null;
    const cid = (ap && ap.companyId) || defaultCompanyId || ui.activeCompanyId || (activeCompanies(false)[0] && activeCompanies(false)[0].id) || "";
    $("apTitle").textContent = ap ? "Edit Job Application" : "Add Job Application";
    $("apCompany").value = cid;
    populateAppContactSelect(cid, ap ? ap.contactId : "");
    $("apJobTitle").value = ap ? ap.jobTitle : "";
    $("apStatus").value = ap ? ap.status : "Applied";
    $("apAppliedDate").value = ap ? (ap.appliedDate || "") : U.todayISO();
    $("apChannel").value = ap ? (ap.channel || "WhatsApp") : "WhatsApp";
    $("apResume").value = ap ? (ap.resumeVersion || "") : "";
    $("apSalary").value = ap ? (ap.salaryInfo || "") : "";
    $("apFollowUp").value = ap ? (ap.followUpDate || "") : U.todayISO(4);
    $("apInterview").value = ap ? (ap.interviewDate || "") : "";
    $("apVacancyUrl").value = ap ? (ap.vacancyUrl || "") : "";
    $("apDesc").value = ap ? (ap.jobDescription || "") : "";
    $("apNotes").value = ap ? (ap.notes || "") : "";
    $("apArchiveBtn").classList.toggle("hidden", !ap);
    $("apArchiveBtn").textContent = ap && ap.archived ? "Restore" : "Archive";
    $("apDeleteBtn").classList.toggle("hidden", !ap);
    $("apLogSection").classList.toggle("hidden", !ap);
    if (ap) renderSubLogs("apHistoryList", store.logs.filter((l) => l.applicationId === ap.id));
    $("appModal").classList.remove("hidden");
  }

  async function saveAppModal() {
    const jobTitle = U.safeStr($("apJobTitle").value.trim(), 180);
    const companyId = $("apCompany").value;
    if (!jobTitle || !companyId) { showToast("Company and job title are required"); return; }
    const existing = ui.editingAppId ? findApp(ui.editingAppId) : null;
    const before = existing ? Object.assign({}, existing) : null;
    const comp = findCompany(companyId);
    const vacId = ui.pendingVacancyId || (existing && existing.vacancyId) || "";
    const vac = vacId && intel ? intel.findVacancy(vacId) : null;
    const rec = {
      id: existing ? existing.id : U.uid("APP"),
      companyId,
      contactId: $("apContact").value || "",
      vacancyId: vacId,
      jobTitle,
      status: $("apStatus").value,
      appliedDate: $("apAppliedDate").value || "",
      channel: $("apChannel").value,
      resumeVersion: U.safeStr($("apResume").value.trim(), 120),
      salaryInfo: U.safeStr($("apSalary").value.trim(), 120),
      followUpDate: $("apFollowUp").value || "",
      interviewDate: $("apInterview").value || "",
      vacancyUrl: U.safeUrl($("apVacancyUrl").value.trim()),
      location: (vac && (vac.location || vac.state)) || (existing && existing.location) || (comp ? (comp.state || comp.city) : ""),
      sector: (vac && vac.sector) || (existing && existing.sector) || (comp ? (comp.sector || comp.industry) : ""),
      jobDescription: U.safeStr($("apDesc").value.trim(), 4000),
      notes: U.safeStr($("apNotes").value.trim(), 3000),
      archived: existing ? !!existing.archived : false,
      deletedAt: null,
      version: existing ? existing.version : 0
    };
    ui.pendingVacancyId = "";
    await saveRecord("applications", rec, before);
    await addLog(companyId, `${existing ? "Updated" : "Logged"} application: ${jobTitle} (${rec.status})`, "app", rec.contactId, rec.id);
    $("appModal").classList.add("hidden");
    renderAll();
    showToast(existing ? "Application updated" : "Application added!");
  }

  // CSV Bulk Import with Validation, Duplicate Detection & Preview
  function buildCsvPreview(csvText) {
    const rows = U.parseCsv(csvText);
    if (rows.length < 2) {
      ui.csvPreviewRows = [];
      $("csvPreviewSummary").textContent = "Need a header row plus at least 1 data row.";
      $("csvPreviewWrap").classList.add("hidden");
      $("btnConfirmCsvImport").disabled = true;
      return;
    }
    const headers = rows[0].map((h) => String(h || "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
    const colIdx = (...aliases) => headers.findIndex((h) => aliases.includes(h));
    const idx = {
      name: colIdx("name", "company", "companyname", "organization"),
      industry: colIdx("industry"),
      sector: colIdx("sector", "category"),
      city: colIdx("city", "location", "citylocation"),
      district: colIdx("district", "region"),
      state: colIdx("state", "province"),
      country: colIdx("country"),
      website: colIdx("website", "site", "url"),
      careersUrl: colIdx("careersurl", "careers", "careerspage", "jobsurl"),
      phone: colIdx("phone", "mobile", "phonenumber", "whatsapp", "contact"),
      email: colIdx("email", "hremail", "careersemail"),
      source: colIdx("source", "contactsource"),
      verificationStatus: colIdx("verification", "verificationstatus", "verified"),
      notes: colIdx("notes", "note")
    };
    if (idx.name === -1) {
      $("csvPreviewSummary").textContent = "Missing required 'name' / 'company' column header.";
      $("btnConfirmCsvImport").disabled = true;
      return;
    }

    const seenInCsv = [];
    const preview = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const get = (k) => (idx[k] >= 0 ? String(r[idx[k]] || "").trim() : "");
      const name = get("name");
      const city = get("city");
      const issues = [];
      let status = "new";
      if (!name) {
        status = "invalid";
        issues.push("Missing company name");
      } else {
        const dupExisting = U.findDuplicateCompanies(store.companies, name, city, null);
        const dupCsv = U.findDuplicateCompanies(seenInCsv, name, city, null);
        if (dupExisting.length || dupCsv.length) {
          status = "duplicate";
          issues.push(dupExisting.length ? `Matches existing: ${dupExisting[0].name}` : "Duplicate within CSV");
        }
        seenInCsv.push({ id: "TMP-" + i, name, city });
      }
      const rawWeb = get("website");
      const rawCar = get("careersUrl");
      const web = U.safeUrl(rawWeb);
      const car = U.safeUrl(rawCar);
      if (rawWeb && !web) issues.push("Unsafe/invalid website dropped");
      if (rawCar && !car) issues.push("Unsafe/invalid careers URL dropped");
      const email = get("email");
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) issues.push("Check email format");
      const phone = get("phone");
      const mobiles = U.extractMobileNumbers(phone, "");

      preview.push({
        status,
        issues: issues.join("; "),
        record: {
          name: U.safeStr(name, 200),
          industry: U.safeStr(get("industry"), 120),
          sector: U.safeStr(get("sector"), 120) || "Other",
          city: U.safeStr(city, 120),
          district: U.safeStr(get("district"), 120),
          state: U.safeStr(get("state"), 120) || "Kerala",
          country: U.safeStr(get("country"), 120) || "India",
          website: web,
          careersUrl: car,
          phone: U.safeStr(phone, 200),
          waNumber: mobiles[0] || "",
          waNumberUsed: mobiles[0] || "",
          waStatus: mobiles.length ? "Mobile (WhatsApp Chance)" : "Landline only",
          group: mobiles.length ? "wa" : "nowa",
          email: U.safeStr(email, 200),
          emailRaw: U.safeStr(email, 200),
          isHrEmail: /hr|career|job|recruit|talent/i.test(email),
          source: U.safeStr(get("source"), 120) || "CSV Import",
          verificationStatus: ["Verified", "Needs Review"].includes(get("verificationStatus")) ? get("verificationStatus") : "Unverified",
          notes: U.safeStr(get("notes"), 3000)
        }
      });
    }

    ui.csvPreviewRows = preview;
    const nNew = preview.filter((p) => p.status === "new").length;
    const nDup = preview.filter((p) => p.status === "duplicate").length;
    const nInv = preview.filter((p) => p.status === "invalid").length;
    $("csvPreviewSummary").textContent = `${preview.length} rows parsed · ${nNew} new · ${nDup} duplicate · ${nInv} invalid`;
    $("csvPreviewBody").innerHTML = preview.slice(0, 120).map((p) => `
      <tr>
        <td><span class="badge ${p.status === "new" ? "badge-success" : p.status === "duplicate" ? "badge-warning" : "badge-error"}">${U.esc(p.status)}</span></td>
        <td class="fw-500">${U.esc(p.record.name)}</td>
        <td>${U.esc([p.record.city, p.record.state, p.record.country].filter(Boolean).join(", "))}</td>
        <td>${U.esc(p.record.sector)}</td>
        <td>${U.esc(p.record.phone || p.record.email || "—")}</td>
        <td class="muted">${U.esc(p.issues || "OK")}</td>
      </tr>
    `).join("");
    $("csvPreviewWrap").classList.remove("hidden");
    $("btnConfirmCsvImport").disabled = preview.filter((p) => p.status !== "invalid").length === 0;
  }

  async function commitCsvImport() {
    const skipDupes = $("csvSkipDupes").checked;
    const toImport = ui.csvPreviewRows.filter((p) => p.status === "new" || (!skipDupes && p.status === "duplicate"));
    if (!toImport.length) { showToast("No rows selected to import"); return; }
    let nextSl = Math.max(0, ...store.companies.map((c) => Number(c.sl) || 0)) + 1;
    for (const item of toImport) {
      const rec = Object.assign({
        id: U.uid("CMP"),
        sl: nextSl++,
        stage: "Not Contacted",
        priority: item.record.group === "wa" ? "High" : "Medium",
        starred: false, archived: false, deletedAt: null, verified: item.record.verificationStatus === "Verified", verifyFlag: item.record.verificationStatus === "Needs Review",
        lastVerifiedAt: item.record.verificationStatus === "Verified" ? U.todayISO() : "",
        waSent: false, waSentAt: "", waReplied: false, waRepliedAt: "",
        emailSent: false, emailSentAt: "", called: false, calledAt: "",
        cvSent: false, cvSentAt: "", interviewSet: false, interviewSetAt: "",
        followUpDate: "", replyOutcome: "", replySnippet: "", resumeVersion: "", roleApplied: "", contactPerson: "", version: 0
      }, item.record);
      await saveRecord("companies", rec, null);
    }
    populateFilterOptions();
    $("csvImportModal").classList.add("hidden");
    $("csvPasteBox").value = "";
    $("csvPreviewWrap").classList.add("hidden");
    $("btnConfirmCsvImport").disabled = true;
    renderAll();
    showToast(`Imported ${toImport.length} companies!`);
  }

  // Conflict Resolution Modal
  function openConflictModal() {
    const cfs = SYNC.getConflicts();
    $("conflictList").innerHTML = cfs.length ? cfs.map((cf) => {
      const label = cf.clientRecord.name || cf.clientRecord.fullName || cf.clientRecord.jobTitle || cf.id;
      const fields = U.diffChangedFields(cf.serverRecord, cf.clientRecord).slice(0, 12);
      return `
        <div class="surface-subtle p-3 stack-sm">
          <div class="row-between">
            <div><strong class="text-sm">${U.esc(label)}</strong> <span class="badge">${U.esc(cf.collection)}</span></div>
            <span class="text-xs muted tabular">Server v${U.esc(cf.serverRecord.version)}</span>
          </div>
          <div class="conflict-diff text-xs">
            <div class="surface p-2">
              <div class="fw-600 mb-1" style="color:var(--primary);">Your Local Edit</div>
              ${fields.map((f) => `<div><span class="muted">${U.esc(f)}:</span> ${U.esc(String(cf.clientRecord[f] ?? "—").slice(0, 100))}</div>`).join("") || "<div class='muted'>Metadata differs</div>"}
            </div>
            <div class="surface p-2">
              <div class="fw-600 mb-1" style="color:var(--success);">Server Version (Other Device)</div>
              ${fields.map((f) => `<div><span class="muted">${U.esc(f)}:</span> ${U.esc(String(cf.serverRecord[f] ?? "—").slice(0, 100))}</div>`).join("") || "<div class='muted'>Metadata differs</div>"}
            </div>
          </div>
          <div class="row-between mt-1">
            <button class="btn btn-sm resolve-cf" data-cf="${U.esc(cf.conflictId)}" data-pick="server">Take Server</button>
            <button class="btn btn-primary btn-sm resolve-cf" data-cf="${U.esc(cf.conflictId)}" data-pick="client">Keep Mine (Overwrite)</button>
          </div>
        </div>
      `;
    }).join("") : `<div class="empty-state">All conflicts resolved!</div>`;
    $("conflictModal").classList.remove("hidden");
  }

  async function refreshSyncModalStats() {
    const fb = await DB.isUsingFallback();
    const q = await SYNC.getPendingQueue();
    const cfg = SYNC.getConfig();
    const lastErr = SYNC.getLastError ? SYNC.getLastError() : "";
    const autoBk = DB.getAutoBackup ? await DB.getAutoBackup() : null;
    $("stStorageEngine").textContent = fb ? "localStorage (fallback)" : "IndexedDB (persistent)";
    $("stLastSync").textContent = cfg.lastSyncedAt ? U.fmtTime(cfg.lastSyncedAt) : "Never";
    $("stPendingCount").textContent = `${q.length} op${q.length === 1 ? "" : "s"}`;
    $("stConflictCount").textContent = String(SYNC.getConflicts().length);
    $("stSwStatus").textContent = ui.swStatus;
    $("stLastErrorRow").classList.toggle("hidden", !lastErr);
    $("stLastError").textContent = lastErr;
    if (autoBk && autoBk.createdAt) {
      $("stAutoBackupInfo").textContent = `Last auto-backup: ${U.fmtTime(autoBk.createdAt)} (${autoBk.reason || "snapshot"})`;
      $("btnRestoreAutoBackup").disabled = false;
    } else {
      $("stAutoBackupInfo").textContent = "No automatic snapshot saved yet.";
      $("btnRestoreAutoBackup").disabled = true;
    }
    $("syncUrlInput").value = cfg.url || "";
    $("syncTokenInput").value = cfg.token || "";
  }

  function showSyncMsg(msg, kind = "info") {
    const el = $("syncModalMsg");
    el.className = "alert-box " + (kind === "err" ? "alert-err" : kind === "ok" ? "alert-ok" : "alert-info");
    el.textContent = msg;
    el.classList.remove("hidden");
  }

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 500);
  }

  function exportCompaniesCsv(onlyIds = null) {
    const cols = ["ID", "Sl. No", "Name", "Industry", "Sector", "City", "District", "State", "Country", "Website", "Careers URL", "Source", "Verification", "Last Verified", "Phone", "WA Number", "Email", "Stage", "Priority", "Starred", "Archived", "WA Sent", "WA Replied", "Email Sent", "CV Sent", "Called", "Follow-Up", "Outcome", "Reply Quote", "Resume Version", "Notes", "Updated At"];
    const src = onlyIds ? store.companies.filter((c) => !c.deletedAt && onlyIds.has(c.id)) : activeCompanies(true);
    const lines = [cols.map(U.csvCell).join(",")];
    src.forEach((c) => lines.push([c.id, c.sl, c.name, c.industry, c.sector, c.city, c.district, c.state, c.country, c.website, c.careersUrl, c.source, c.verificationStatus, c.lastVerifiedAt, c.phone, c.waNumberUsed || c.waNumber, c.email, c.stage, c.priority, c.starred ? "Yes" : "No", c.archived ? "Yes" : "No", c.waSent ? "Yes" : "No", c.waReplied ? "Yes" : "No", c.emailSent ? "Yes" : "No", c.cvSent ? "Yes" : "No", c.called ? "Yes" : "No", c.followUpDate, c.replyOutcome, c.replySnippet, c.resumeVersion, c.notes, c.updatedAt].map(U.csvCell).join(",")));
    downloadFile(lines.join("\n"), `companies_${U.todayISO()}.csv`, "text/csv;charset=utf-8;");
    showToast(`Exported ${src.length} companies (formula-safe CSV)`);
  }

  function exportContactsCsv() {
    const cols = ["ID", "Company", "Full Name", "Designation", "Department", "Phone", "WhatsApp", "Email", "LinkedIn", "Source", "Verification", "Last Contacted", "Archived", "Notes"];
    const lines = [cols.map(U.csvCell).join(",")];
    activeContacts(true).forEach((ct) => {
      const comp = findCompany(ct.companyId);
      lines.push([ct.id, comp ? comp.name : ct.companyId, ct.fullName, ct.designation, ct.department, ct.phone, ct.whatsapp, ct.email, ct.linkedinUrl, ct.source, ct.verificationStatus, ct.lastContactedAt, ct.archived ? "Yes" : "No", ct.notes].map(U.csvCell).join(","));
    });
    downloadFile(lines.join("\n"), `hr_contacts_${U.todayISO()}.csv`, "text/csv;charset=utf-8;");
    showToast("Exported HR contacts CSV");
  }

  function exportAppsCsv() {
    const cols = ["ID", "Company", "HR Contact", "Job Title", "Status", "Applied Date", "Channel", "Resume Version", "Salary Info", "Follow-Up Date", "Interview Schedule", "Vacancy URL", "Archived", "Notes"];
    const lines = [cols.map(U.csvCell).join(",")];
    activeApps(true).forEach((ap) => {
      const comp = findCompany(ap.companyId);
      const ct = ap.contactId ? findContact(ap.contactId) : null;
      lines.push([ap.id, comp ? comp.name : ap.companyId, ct ? ct.fullName : "", ap.jobTitle, ap.status, ap.appliedDate, ap.channel, ap.resumeVersion, ap.salaryInfo, ap.followUpDate, ap.interviewDate, ap.vacancyUrl, ap.archived ? "Yes" : "No", ap.notes].map(U.csvCell).join(","));
    });
    downloadFile(lines.join("\n"), `job_applications_${U.todayISO()}.csv`, "text/csv;charset=utf-8;");
    showToast("Exported applications CSV");
  }

  async function loadSampleCRM() {
    const daysAgo = (d) => { const dt = new Date(); dt.setDate(dt.getDate() - d); return dt.toISOString(); };
    const kims = findCompany("C002");
    if (kims) {
      const b = Object.assign({}, kims);
      Object.assign(kims, { starred: true, stage: "Replied", waSent: true, waSentAt: daysAgo(3), waReplied: true, waRepliedAt: daysAgo(2), emailSent: true, emailSentAt: daysAgo(2), cvSent: true, cvSentAt: daysAgo(2), followUpDate: U.todayISO(0), replyOutcome: "Asked to Email CV", replySnippet: "Please share your CV to our HR mail with Data Analyst in subject.", resumeVersion: "Resume_DA_v2.pdf" });
      await saveRecord("companies", kims, b);
    }
    const oxy = findCompany("C101");
    if (oxy) {
      const b = Object.assign({}, oxy);
      Object.assign(oxy, { starred: true, stage: "Interview / Call", waSent: true, waSentAt: daysAgo(4), waReplied: true, waRepliedAt: daysAgo(3), cvSent: true, cvSentAt: daysAgo(3), called: true, calledAt: daysAgo(1), interviewSet: true, interviewSetAt: daysAgo(1), followUpDate: U.todayISO(1), replyOutcome: "Positive / Interested" });
      await saveRecord("companies", oxy, b);
    }
    const sit = findCompany("C093");
    if (sit) {
      const b = Object.assign({}, sit);
      Object.assign(sit, { stage: "Message Sent", waSent: true, waSentAt: daysAgo(4), followUpDate: U.todayISO(-1), replyOutcome: "No Response" });
      await saveRecord("companies", sit, b);
    }
    const ct1 = { id: "CT-SAMPLE-1", companyId: "C002", fullName: "Anjali Nair", designation: "HR Recruiter", department: "Talent Acquisition", phone: "+91 9847011223", whatsapp: "+91 9847011223", email: "hr@kimsglobal.example", linkedinUrl: "https://linkedin.com", source: "LinkedIn", verificationStatus: "Verified", lastContactedAt: U.todayISO(-2), notes: "Sample HR contact — responds quickly on WhatsApp.", archived: false, deletedAt: null, version: 0 };
    await saveRecord("contacts", ct1, null);
    const ap1 = { id: "APP-SAMPLE-1", companyId: "C002", contactId: "CT-SAMPLE-1", jobTitle: "Data Analyst (MIS)", vacancyUrl: "", jobDescription: "SQL, Power BI, Excel reporting", appliedDate: U.todayISO(-2), channel: "Email", resumeVersion: "Resume_DA_v2.pdf", status: "Screening", followUpDate: U.todayISO(0), interviewDate: "", salaryInfo: "₹4.5–6 LPA", notes: "Sample application record.", archived: false, deletedAt: null, version: 0 };
    const ap2 = { id: "APP-SAMPLE-2", companyId: "C101", contactId: "", jobTitle: "Business Operations Analyst", vacancyUrl: "", jobDescription: "Retail analytics and operations tracking", appliedDate: U.todayISO(-4), channel: "WhatsApp", resumeVersion: "Resume_BA_v1.pdf", status: "Interview", followUpDate: U.todayISO(1), interviewDate: `${U.todayISO(1)}T11:00`, salaryInfo: "", notes: "Sample interview scheduled.", archived: false, deletedAt: null, version: 0 };
    await saveRecord("applications", ap1, null);
    await saveRecord("applications", ap2, null);
    await addLog("C002", "Sample CRM records loaded", "app", ct1.id, ap1.id);
    renderAll();
    $("syncModal").classList.add("hidden");
    showToast("Sample CRM data loaded!");
  }

  function syncFilterUI() {
    $("searchInput").value = ui.search;
    $("filterStage").value = ui.stage;
    $("filterState").value = ui.stateFilter;
    $("filterDistrict").value = ui.district;
    $("filterSector").value = ui.sector;
    $("filterPriority").value = ui.priority;
    $("sortBy").value = ui.sort;
    document.querySelectorAll("[data-group]").forEach((b) => b.classList.toggle("active", b.dataset.group === ui.group));
    document.querySelectorAll("[data-quick]").forEach((b) => b.classList.toggle("active", b.dataset.quick === ui.quick));
  }

  function openCmd() {
    $("cmdModal").classList.remove("hidden");
    $("cmdInput").value = "";
    renderCmd("");
    setTimeout(() => $("cmdInput").focus(), 20);
  }

  function renderCmd(q) {
    const ql = q.trim().toLowerCase();
    const hits = [];
    if (!ql) {
      [
        { kind: "view", id: "vac-high", title: "High-Match Opportunities (75+)", sub: "Smart View · Vacancies", badge: "View" },
        { kind: "view", id: "vac-expiring", title: "Expiring Vacancies", sub: "Smart View · Vacancies", badge: "View" },
        { kind: "view", id: "vac-recent", title: "Recently Added Jobs (7d)", sub: "Smart View · Vacancies", badge: "View" },
        { kind: "view", id: "planner", title: "Daily Job Search Planner & Recommendations", sub: "Smart View · Planner", badge: "View" },
        { kind: "view", id: "starred", title: "Starred Companies", sub: "Smart View · Companies", badge: "View" }
      ].forEach((v) => hits.push(v));
    }
    if (intel) {
      const cand = intel.getCandidate();
      const weights = intel.getWeights();
      intel.activeVacancies(true).forEach((v) => {
        if (!ql || `${v.jobTitle} ${v.companyName} ${v.requiredSkills} ${v.location} ${v.state} ${v.workMode}`.toLowerCase().includes(ql)) {
          const m = M.evaluateVacancyMatch(v, cand, weights);
          hits.push({ kind: "vacancy", id: v.id, title: v.jobTitle, sub: `${v.companyName} · ${v.location || v.workMode || "Vacancy"}`, badge: m.scorable ? `${m.score}%` : m.label });
        }
      });
    }
    activeCompanies(true).forEach((c) => {
      if (!ql || `${c.name} ${c.city} ${c.district} ${c.state} ${c.sector}`.toLowerCase().includes(ql)) {
        hits.push({ kind: "company", id: c.id, title: c.name, sub: `${c.city || c.district || c.state} · Company`, badge: stageMeta(c.stage).short });
      }
    });
    activeContacts(false).forEach((ct) => {
      if (!ql || `${ct.fullName} ${ct.designation} ${ct.email}`.toLowerCase().includes(ql)) {
        hits.push({ kind: "contact", id: ct.id, title: ct.fullName, sub: `${ct.designation || "HR Contact"}`, badge: "HR" });
      }
    });
    activeApps(false).forEach((ap) => {
      if (!ql || `${ap.jobTitle} ${ap.status}`.toLowerCase().includes(ql)) {
        hits.push({ kind: "app", id: ap.id, title: ap.jobTitle, sub: "Job Application", badge: ap.status });
      }
    });
    $("cmdResults").innerHTML = hits.slice(0, 18).map((h) => `
      <button class="timeline-item cmd-pick" data-kind="${h.kind}" data-id="${U.esc(h.id)}" style="width:100%;border-left:0;border-right:0;border-top:0;background:transparent;text-align:left;cursor:pointer;">
        <div class="flex-1"><div class="text-xs fw-600">${U.esc(h.title)}</div><div class="text-xs muted">${U.esc(h.sub)}</div></div>
        <span class="badge">${U.esc(h.badge)}</span>
      </button>
    `).join("") || `<div class="empty-state">No matches</div>`;
  }

  function askAssistant(query) {
    const intent = window.CRMWorkspace.intent(query);
    const comps = activeCompanies(false);
    const apps = activeApps(false);
    const k = A.computeKPIs(comps, apps);
    const plan = M.buildDailyPlan(comps, activeContacts(false), store.vacancies, apps, store.settings.candidate, store.settings.matchWeights, store.settings);
    const rows = [];
    let summary = "", nav = "";
    if (intent === "today") {
      summary = `${plan.overdueFollowUps.length} due follow-ups · ${plan.upcomingInterviews.length} upcoming interviews · ${plan.newCompanies.length} outreach recommendations`;
      rows.push(...plan.newCompanies.map(r => ({ kind:"company", id:r.company.id, title:r.company.name, sub:r.opportunityType })));
      nav = "planner";
    } else if (intent === "waiting") {
      const waiting = comps.filter(c => isAwaiting(c));
      summary = `${waiting.length} companies are waiting for a reply.`;
      rows.push(...waiting.map(c => ({kind:"company",id:c.id,title:c.name,sub:c.stage})));
      nav = "followups";
    } else if (intent === "followups") {
      summary = `${plan.overdueFollowUps.length} follow-ups due today or overdue.`;
      rows.push(...plan.overdueFollowUps.map(f => ({kind:f.kind,id:f.id,title:f.title,sub:U.fmtShortDate(f.dueDate)})));
      nav = "followups";
    } else if (intent === "vacancies") {
      const matches = plan.suitableVacancies.filter(x => x.match.scorable);
      summary = matches.length ? `${matches.length} matching tracked vacancies. Scores indicate compatibility, not hiring probability.` : "No scored matching vacancies yet. Add verified openings and complete your profile to compare.";
      rows.push(...matches.map(x => ({kind:"vacancy",id:x.vacancy.id,title:x.vacancy.jobTitle,sub:`${x.match.score}% fit · ${x.vacancy.companyName || ""}`})));
      nav = "vacancies";
    } else if (intent === "interviews") {
      summary = `${plan.upcomingInterviews.length} interviews scheduled in the next 7 days.`;
      rows.push(...plan.upcomingInterviews.map(x => ({kind:"application",id:x.id,title:x.title,sub:U.fmtTime(x.interviewDate)})));
      nav = "planner";
    } else if (intent === "summary") {
      summary = `${k.contacted} contacted out of ${k.total} companies · ${k.replied} replies · ${k.appCount} applications · ${k.appInterviews} interview/offer.`;
      nav = "insights";
    } else {
      summary = "I can summarize your tracker, show today's plan, waiting replies, overdue follow-ups, matches and interviews. Choose a suggestion above. I do not search external websites or use an AI model.";
    }
    $("assistantResult").innerHTML = `<div class="assistant-summary">${U.esc(summary)}</div>
      <div class="assistant-results">${rows.slice(0,10).map(r => `<button class="btn" data-assistant-kind="${U.esc(r.kind)}" data-assistant-id="${U.esc(r.id)}"><span><strong>${U.esc(r.title)}</strong> <span class="muted text-xs">${U.esc(r.sub || "")}</span></span><span aria-hidden="true">→</span></button>`).join("")}</div>
      ${nav ? `<button class="btn" data-assistant-tab="${U.esc(nav)}">Open ${U.esc(PAGE_META[nav][0])} →</button>` : ""}`;
  }

  function openAssistant() {
    $("assistantCompany").innerHTML = '<option value="">Choose a company</option>' + activeCompanies(false).map(c => `<option value="${U.esc(c.id)}">${U.esc(c.name)}</option>`).join("");
    $("assistantInput").value = "";
    $("assistantDraftText").value = "";
    $("assistantModal").classList.remove("hidden");
    askAssistant("today");
    $("assistantInput").focus();
  }

  function exportCalendar() {
    const result = window.CRMWorkspace.calendarExport(activeCompanies(false), activeApps(false), U.todayISO());
    if (!result.count) return showToast("No upcoming calendar events to export");
    downloadFile(result.text, `job-crm-calendar-${U.todayISO()}.ics`, "text/calendar;charset=utf-8");
    showToast(`Exported ${result.count} events. Import into your calendar.`);
  }

  function bindEvents() {
    $("pipelineApps").addEventListener("click", () => { ui.pipelineMode = "applications"; renderKanban(); });
    $("pipelineCompanies").addEventListener("click", () => { ui.pipelineMode = "companies"; renderKanban(); });
    $("btnCalendarExport").addEventListener("click", exportCalendar);
    $("btnAssistant").addEventListener("click", openAssistant);
    $("assistantAsk").addEventListener("click", () => askAssistant($("assistantInput").value));
    $("assistantInput").addEventListener("keydown", e => { if (e.key === "Enter") askAssistant(e.target.value); });
    document.querySelectorAll("[data-assist]").forEach(b => b.addEventListener("click", () => askAssistant(b.dataset.assist)));
    $("assistantResult").addEventListener("click", e => {
      const tab = e.target.closest("[data-assistant-tab]");
      const item = e.target.closest("[data-assistant-kind]");
      if (!tab && !item) return;
      $("assistantModal").classList.add("hidden");
      if (tab) return switchTab(tab.dataset.assistantTab);
      if (item.dataset.assistantKind === "company") openDetail(item.dataset.assistantId);
      if (item.dataset.assistantKind === "application") openAppModal(item.dataset.assistantId);
      if (item.dataset.assistantKind === "vacancy" && intel) intel.openVacancyModal(item.dataset.assistantId);
    });
    $("assistantDraft").addEventListener("click", () => {
      const c = findCompany($("assistantCompany").value);
      if (!c) return showToast("Choose a company first");
      $("assistantDraftText").value = buildTemplate(c, $("assistantTemplate").value);
    });
    $("assistantCopy").addEventListener("click", () => {
      const value = $("assistantDraftText").value.trim();
      if (!value) return showToast("Generate or write a draft first");
      U.copyText(value, () => showToast("Draft copied"));
    });
    document.querySelectorAll("header .tab-btn[data-tab]").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    document.querySelectorAll("[data-dtab]").forEach((b) => b.addEventListener("click", () => setDrawerTab(b.dataset.dtab)));
    document.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => {
      const id = el.dataset.close;
      $(id).classList.add("hidden");
      if (id === "detailModal") ui.activeCompanyId = null;
      if (id === "appModal") ui.pendingVacancyId = "";
    }));
    $("dClose").addEventListener("click", () => { $("detailModal").classList.add("hidden"); ui.activeCompanyId = null; });
    $("toastUndo").addEventListener("click", async () => {
      if (ui.undoAction) { const fn = ui.undoAction; ui.undoAction = null; $("toast").classList.add("hidden"); await fn(); }
    });
    $("confirmInput").addEventListener("input", (e) => {
      if (!ui.confirmExpect) return;
      $("confirmOkBtn").disabled = e.target.value.trim() !== ui.confirmExpect;
    });
    $("confirmBackupBtn").addEventListener("click", () => {
      if (ui.confirmBackupHandler) ui.confirmBackupHandler();
    });
    $("confirmOkBtn").addEventListener("click", async () => {
      if (ui.confirmExpect && $("confirmInput").value.trim() !== ui.confirmExpect) return;
      const fn = ui.confirmHandler;
      ui.confirmHandler = null;
      ui.confirmExpect = "";
      ui.confirmBackupHandler = null;
      $("confirmModal").classList.add("hidden");
      if (fn) await fn();
    });

    $("btnTools").addEventListener("click", () => {
      const open = $("toolsMenu").classList.contains("hidden");
      closeMenus();
      $("toolsMenu").classList.toggle("hidden", !open);
      $("btnTools").setAttribute("aria-expanded", String(open));
    });
    $("btnMoreNav").addEventListener("click", () => {
      const open = !$("extraNav").classList.contains("open");
      closeMenus();
      $("extraNav").classList.toggle("open", open);
      $("btnMoreNav").setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", e => {
      if (!e.target.closest(".tools-wrap") && !e.target.closest(".tabs-bar")) closeMenus();
    });
    $("toolsMenu").addEventListener("click", e => { if (e.target.closest("button")) closeMenus(); });
    $("btnPageAction").addEventListener("click", () => {
      const action = PAGE_META[ui.tab][3];
      if (action) $(action).click(); else switchTab("planner");
    });
    $("btnOverview").addEventListener("click", () => {
      ui.overviewOpen = $("overviewPanel").classList.contains("hidden");
      updateWorkspaceChrome();
    });
    window.addEventListener("resize", updateWorkspaceChrome);
    updateWorkspaceChrome();
    // Lock the background and keep keyboard focus within the topmost open dialog.
    const dialogs = [...document.querySelectorAll(".overlay")];
    const visibleDialog = () => dialogs.filter(d => !d.classList.contains("hidden")).at(-1);
    let lastDialog = null, returnFocus = null;
    const focusables = dialog => [...dialog.querySelectorAll("button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex='0']")].filter(e => e.getClientRects().length);
    const onDialogChange = () => {
      const dialog = visibleDialog();
      document.body.classList.toggle("dialog-open", !!dialog);
      if (dialog && dialog !== lastDialog) {
        if (!lastDialog) returnFocus = document.activeElement;
        if (!dialog.contains(document.activeElement)) focusables(dialog)[0]?.focus({preventScroll:true});
      } else if (!dialog && lastDialog && returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
      lastDialog = dialog;
    };
    const observer = new MutationObserver(onDialogChange);
    dialogs.forEach(d => observer.observe(d, {attributes:true, attributeFilter:["class"]}));
    document.addEventListener("keydown", e => {
      if (e.key !== "Tab") return;
      const dialog = visibleDialog();
      if (!dialog) return;
      const els = focusables(dialog);
      if (!els.length) return;
      if (e.shiftKey && (document.activeElement === els[0] || !dialog.contains(document.activeElement))) {
        e.preventDefault(); els.at(-1).focus();
      } else if (!e.shiftKey && (document.activeElement === els.at(-1) || !dialog.contains(document.activeElement))) {
        e.preventDefault(); els[0].focus();
      }
    });
    $("btnTheme").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      const nxt = cur === "dark" ? "light" : "dark";
      applyTheme(nxt);
      localStorage.setItem(THEME_KEY, nxt);
    });
    $("btnCmd").addEventListener("click", openCmd);
    $("cmdInput").addEventListener("input", (e) => renderCmd(e.target.value));
    $("cmdResults").addEventListener("click", (e) => {
      const p = e.target.closest(".cmd-pick");
      if (!p) return;
      $("cmdModal").classList.add("hidden");
      const k = p.dataset.kind, id = p.dataset.id;
      if (k === "company") openDetail(id);
      if (k === "vacancy" && intel) intel.openVacancyModal(id);
      if (k === "contact") openContactModal(id);
      if (k === "app") openAppModal(id);
      if (k === "view") {
        if (id === "planner") switchTab("planner");
        else if (id === "starred") { ui.quick = "starred"; syncFilterUI(); switchTab("companies"); }
        else if (id === "vac-high") { ui.vacQuick = "highmatch"; switchTab("vacancies"); }
        else if (id === "vac-expiring") { ui.vacQuick = "expiring"; switchTab("vacancies"); }
        else if (id === "vac-recent") { ui.vacQuick = "recent"; switchTab("vacancies"); }
      }
    });

    $("dailyGoalSelect").addEventListener("change", async (e) => {
      const before = Object.assign({}, store.settings);
      await saveRecord("settings", Object.assign({}, store.settings, { dailyGoal: Number(e.target.value) || 10 }), before);
      renderAll();
    });
    $("btnStartBatch").addEventListener("click", () => {
      ui.group = "all"; ui.showArchived = false; ui.stage = "all"; ui.stateFilter = "all"; ui.district = "all"; ui.sector = "all"; ui.priority = "all"; ui.search = ""; ui.quick = "batch";
      syncFilterUI(); switchTab("companies");
    });

    $("btnSelectMobile").addEventListener("click", () => {
      const list = getFilteredCompanies();
      if (list.length && list.every(c => ui.selectedIds.has(c.id))) list.forEach(c => ui.selectedIds.delete(c.id));
      else list.forEach(c => ui.selectedIds.add(c.id));
      renderCompanies();
    });
    document.querySelectorAll("[data-kpi]").forEach(card => card.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); card.click(); }
    }));
    // KPI click shortcuts
    document.querySelectorAll("[data-kpi]").forEach((card) => card.addEventListener("click", () => {
      const k = card.dataset.kpi;
      if (k === "followup") { switchTab("followups"); return; }
      if (k === "apps") { switchTab("applications"); return; }
      ui.group = "all"; ui.showArchived = false; ui.stage = "all"; ui.stateFilter = "all"; ui.district = "all"; ui.sector = "all"; ui.priority = "all"; ui.search = ""; ui.quick = "";
      if (k === "contacted") ui.quick = "contacted";
      if (k === "awaiting") ui.quick = "awaiting";
      if (k === "replied") ui.quick = "replied";
      syncFilterUI(); switchTab("companies");
    }));

    // Companies filters (debounced search reduces redundant DOM re-renders on mobile)
    const debouncedCompanySearch = debounce((val) => { ui.search = val; renderCompanies(); }, 120);
    $("searchInput").addEventListener("input", (e) => debouncedCompanySearch(e.target.value));
    $("clearSearch").addEventListener("click", () => { ui.search = ""; $("searchInput").value = ""; renderCompanies(); });
    $("toggleFiltersMobile").addEventListener("click", () => {
      const open = $("secondaryFilters").classList.toggle("mobile-expanded");
      $("toggleFiltersMobile").setAttribute("aria-expanded", String(open));
      $("toggleFiltersMobile").textContent = open ? "Hide filters" : "Filters";
    });
    $("btnShowArchived").addEventListener("click", () => { ui.showArchived = !ui.showArchived; ui.selectedIds.clear(); renderCompanies(); });
    $("btnDensity").addEventListener("click", () => { ui.compact = !ui.compact; localStorage.setItem(COMPACT_KEY, ui.compact ? "1" : "0"); renderCompanies(); });
    document.querySelectorAll("[data-group]").forEach((b) => b.addEventListener("click", () => { ui.group = b.dataset.group; syncFilterUI(); renderCompanies(); }));
    document.querySelectorAll("[data-quick]").forEach((b) => b.addEventListener("click", () => { ui.quick = ui.quick === b.dataset.quick ? "" : b.dataset.quick; syncFilterUI(); renderCompanies(); }));
    [["filterStage", "stage"], ["filterState", "stateFilter"], ["filterDistrict", "district"], ["filterSector", "sector"], ["filterPriority", "priority"], ["sortBy", "sort"]].forEach(([id, key]) => {
      $(id).addEventListener("change", (e) => { ui[key] = e.target.value; renderCompanies(); });
    });
    $("btnResetFilters").addEventListener("click", () => {
      ui.search = ""; ui.group = "all"; ui.showArchived = false; ui.stage = "all"; ui.stateFilter = "all"; ui.district = "all"; ui.sector = "all"; ui.priority = "all"; ui.quick = ""; ui.sort = "sl";
      syncFilterUI(); renderCompanies();
    });

    // Bulk bar
    $("selectAllBox").addEventListener("change", (e) => {
      getFilteredCompanies().forEach((c) => { if (e.target.checked) ui.selectedIds.add(c.id); else ui.selectedIds.delete(c.id); });
      renderCompanies();
    });
    $("bulkClear").addEventListener("click", () => { ui.selectedIds.clear(); renderCompanies(); });
    $("bulkMarkWa").addEventListener("click", async () => {
      const ids = [...ui.selectedIds];
      const undoItems = [];
      for (const id of ids) {
        const c = findCompany(id);
        if (!c || c.waSent) continue;
        const b = Object.assign({}, c);
        const res = A.applyActionToggle(c, "waSent", true);
        if (!res.changed) continue;
        await saveRecord("companies", c, b);
        await addLog(c.id, "Bulk marked WhatsApp sent", "wa");
        undoItems.push({ before: b, after: Object.assign({}, c) });
      }
      ui.selectedIds.clear();
      renderAll();
      if (!undoItems.length) { showToast("Selected companies are already marked WA Sent"); return; }
      showToast(`Marked ${undoItems.length} WA Sent`, async () => {
        for (const item of undoItems) {
          await saveRecord("companies", item.before, item.after, true);
          await addLog(item.before.id, "Undid: Bulk marked WhatsApp sent", "info");
        }
        renderAll();
        showToast("Undone");
      });
    });
    $("bulkFollowUp3").addEventListener("click", async () => {
      const d = U.todayISO(3);
      for (const id of ui.selectedIds) {
        const c = findCompany(id);
        if (!c) continue;
        const b = Object.assign({}, c);
        c.followUpDate = d;
        await saveRecord("companies", c, b);
        await addLog(c.id, `Bulk follow-up set for ${U.fmtShortDate(d)}`, "info");
      }
      ui.selectedIds.clear(); renderAll(); showToast("Follow-up set (+3d)");
    });
    $("bulkPrioritySelect").addEventListener("change", async (e) => {
      if (!e.target.value) return;
      const p = e.target.value;
      for (const id of ui.selectedIds) {
        const c = findCompany(id); if (!c) continue;
        const b = Object.assign({}, c); c.priority = p; await saveRecord("companies", c, b);
      }
      e.target.value = ""; ui.selectedIds.clear(); renderAll(); showToast("Priority updated");
    });
    $("bulkStageSelect").addEventListener("change", async (e) => {
      if (!e.target.value) return;
      const st = e.target.value;
      const undoItems = [];
      for (const id of ui.selectedIds) {
        const changed = await setCompanyStage(id, st, true);
        if (changed) undoItems.push(changed);
      }
      e.target.value = "";
      ui.selectedIds.clear();
      renderAll();
      if (!undoItems.length) { showToast(`No stage changes needed`); return; }
      showToast(`Moved ${undoItems.length} to ${st}`, async () => {
        for (const item of undoItems) {
          await saveRecord("companies", item.before, item.after, true);
          await addLog(item.before.id, `Undid: ${item.logText}`, "info");
        }
        renderAll();
        showToast("Undone");
      });
    });
    $("bulkArchive").addEventListener("click", async () => {
      const next = !ui.showArchived;
      for (const id of ui.selectedIds) {
        const c = findCompany(id); if (!c) continue;
        const b = Object.assign({}, c); c.archived = next; await saveRecord("companies", c, b);
      }
      ui.selectedIds.clear(); renderAll(); showToast(next ? "Companies archived" : "Companies restored");
    });
    $("bulkExportCsv").addEventListener("click", () => exportCompaniesCsv(new Set(ui.selectedIds)));

    // Contacts & Applications tabs
    const debouncedContactSearch = debounce((val) => { ui.contactSearch = val; renderGlobalContacts(); }, 120);
    const debouncedAppSearch = debounce((val) => { ui.appSearch = val; renderGlobalApps(); }, 120);
    $("contactSearchInput").addEventListener("input", (e) => debouncedContactSearch(e.target.value));
    $("btnContactsArchived").addEventListener("click", () => { ui.contactsArchived = !ui.contactsArchived; renderGlobalContacts(); });
    $("btnAddGlobalContact").addEventListener("click", () => openContactModal(null, null));
    $("appSearchInput").addEventListener("input", (e) => debouncedAppSearch(e.target.value));
    $("appStatusFilter").addEventListener("change", (e) => { ui.appStatus = e.target.value; renderGlobalApps(); });
    $("btnAppsArchived").addEventListener("click", () => { ui.appsArchived = !ui.appsArchived; renderGlobalApps(); });
    $("btnAddGlobalApp").addEventListener("click", () => openAppModal(null, null));

    // Kanban filter chips
    [["kanbanFilterAll", "all"], ["kanbanFilterWA", "wa"], ["kanbanFilterHR", "hr"]].forEach(([id, v]) => {
      $(id).addEventListener("click", () => {
        ui.kanbanFilter = v;
        ["kanbanFilterAll", "kanbanFilterWA", "kanbanFilterHR"].forEach((k) => $(k).classList.toggle("active", k === id));
        renderKanban();
      });
    });

    // Delegated main clicks
    document.querySelector("main").addEventListener("click", async (e) => {
      const qa = e.target.closest(".quick-act");
      if (qa) { e.stopPropagation(); await toggleCompanyAction(qa.dataset.id, qa.dataset.act); return; }
      const st = e.target.closest("[data-star]");
      if (st) {
        e.stopPropagation();
        const c = findCompany(st.dataset.star);
        if (c) { const b = Object.assign({}, c); c.starred = !c.starred; await saveRecord("companies", c, b); renderAll(); }
        return;
      }
      const ec = e.target.closest(".edit-contact");
      if (ec) { openContactModal(ec.dataset.id); return; }
      const ea = e.target.closest(".edit-app");
      if (ea) { openAppModal(ea.dataset.id); return; }
      const dl = e.target.closest(".drill-loc");
      if (dl) {
        ui.quick = ""; ui.sector = "all"; ui.stateFilter = "all"; ui.district = "all";
        const val = dl.dataset.loc;
        if (store.companies.some((c) => c.state === val && val !== "Kerala")) ui.stateFilter = val;
        else ui.district = val;
        syncFilterUI(); switchTab("companies"); return;
      }
      const ds = e.target.closest(".drill-sector");
      if (ds) { ui.sector = ds.dataset.sector; ui.quick = ""; ui.district = "all"; syncFilterUI(); switchTab("companies"); return; }
      const od = e.target.closest(".open-detail");
      if (od && od.dataset.id) openDetail(od.dataset.id);
    });
    document.querySelector("main").addEventListener("change", (e) => {
      if (e.target.classList.contains("stage-select")) setCompanyStage(e.target.dataset.id, e.target.value);
      if (e.target.classList.contains("row-select")) {
        if (e.target.checked) ui.selectedIds.add(e.target.dataset.id);
        else ui.selectedIds.delete(e.target.dataset.id);
        document.querySelectorAll(".row-select").forEach(el => { if (el.dataset.id === e.target.dataset.id) el.checked = e.target.checked; });
        updateBulkBar(getFilteredCompanies());
      }
    });

    // Drawer events
    $("dPrev").addEventListener("click", () => stepDetail(-1));
    $("dNext").addEventListener("click", () => stepDetail(1));
    $("dEditCompanyBtn").addEventListener("click", () => ui.activeCompanyId && openCompanyModal(ui.activeCompanyId));
    $("dStarBtn").addEventListener("click", async () => {
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      const b = Object.assign({}, c); c.starred = !c.starred; await saveRecord("companies", c, b); renderAll();
    });
    $("dVerifyBtn").addEventListener("click", async () => {
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      const b = Object.assign({}, c);
      c.verificationStatus = c.verificationStatus === "Verified" ? "Needs Review" : "Verified";
      c.verified = c.verificationStatus === "Verified";
      c.verifyFlag = c.verificationStatus === "Needs Review";
      if (c.verified) c.lastVerifiedAt = U.todayISO();
      await saveRecord("companies", c, b);
      await addLog(c.id, `Verification status → ${c.verificationStatus}`, "info");
      renderAll(); showToast(`Marked ${c.verificationStatus}`);
    });
    $("dNumberPicker").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-pick-num]"); if (!btn || !ui.activeCompanyId) return;
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      const b = Object.assign({}, c); c.waNumberUsed = btn.dataset.pickNum;
      await saveRecord("companies", c, b); syncDetailDrawer(c.id);
      showToast(`Selected ${U.formatPhoneDisplay(c.waNumberUsed)}`);
    });
    document.querySelectorAll(".d-toggle").forEach((b) => b.addEventListener("click", () => ui.activeCompanyId && toggleCompanyAction(ui.activeCompanyId, b.dataset.act)));
    $("compTabWa").addEventListener("click", () => setComposerTab("wa"));
    $("compTabEmail").addEventListener("click", () => setComposerTab("email"));
    $("dTemplateSelect").addEventListener("change", (e) => {
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      $("dWaText").value = buildTemplate(c, e.target.value);
      $("dEmailBody").value = buildTemplate(c, e.target.value);
    });
    $("dCopyPhone").addEventListener("click", () => { const c = findCompany(ui.activeCompanyId); c && U.copyText(c.phone || c.waNumber, () => showToast("Phone copied")); });
    $("dCopyEmail").addEventListener("click", () => { const c = findCompany(ui.activeCompanyId); c && c.email && U.copyText(c.email, () => showToast("Email copied")); });
    $("dCopyWaText").addEventListener("click", () => U.copyText($("dWaText").value, () => showToast("Copied")));
    $("dCopyEmailBody").addEventListener("click", () => U.copyText($("dEmailBody").value, () => showToast("Copied")));
    const openWa = () => {
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      const num = c.waNumberUsed || U.extractMobileNumbers(c.phone, c.waNumber)[0];
      if (!num) { showToast("No valid WhatsApp mobile number found"); return; }
      window.open(`https://wa.me/${num}?text=${encodeURIComponent($("dWaText").value)}`, "_blank", "noopener,noreferrer");
      if (!c.waSent) {
        $("waConfirmBar").classList.remove("hidden");
        showToast("WhatsApp opened — confirm once sent");
      }
    };
    $("dOpenWaOnly").addEventListener("click", openWa);
    $("btnCancelWaSent").addEventListener("click", () => $("waConfirmBar").classList.add("hidden"));
    $("btnConfirmWaSent").addEventListener("click", async () => {
      $("waConfirmBar").classList.add("hidden");
      if (ui.activeCompanyId) await toggleCompanyAction(ui.activeCompanyId, "waSent", true);
    });

    const openMail = () => {
      const c = findCompany(ui.activeCompanyId); if (!c || !c.email) return;
      const href = U.safeMailto(c.email, $("dEmailSubject").value, $("dEmailBody").value);
      if (!href) { showToast("Invalid email address"); return; }
      window.location.href = href;
      if (!c.emailSent) {
        $("mailConfirmBar").classList.remove("hidden");
        showToast("Email draft opened — confirm once sent");
      }
    };
    $("dOpenMailOnly").addEventListener("click", openMail);
    $("btnCancelMailSent").addEventListener("click", () => $("mailConfirmBar").classList.add("hidden"));
    $("btnConfirmMailSent").addEventListener("click", async () => {
      $("mailConfirmBar").classList.add("hidden");
      if (ui.activeCompanyId) await toggleCompanyAction(ui.activeCompanyId, "emailSent", true);
    });

    $("dStage").addEventListener("change", (e) => ui.activeCompanyId && setCompanyStage(ui.activeCompanyId, e.target.value));
    [["dPriority", "priority"], ["dReplyOutcome", "replyOutcome"], ["dResumeVersion", "resumeVersion"], ["dFollowUp", "followUpDate"], ["dReplySnippet", "replySnippet"], ["dNotes", "notes"]].forEach(([elId, key]) => {
      $(elId).addEventListener("change", async (e) => {
        const c = findCompany(ui.activeCompanyId); if (!c) return;
        const b = Object.assign({}, c); c[key] = U.safeStr(e.target.value, key === "notes" ? 4000 : 1000);
        await saveRecord("companies", c, b); renderAll();
      });
    });
    document.querySelectorAll("[data-fu-days]").forEach((btn) => btn.addEventListener("click", async () => {
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      const b = Object.assign({}, c);
      c.followUpDate = btn.dataset.fuDays === "clear" ? "" : U.todayISO(Number(btn.dataset.fuDays));
      await saveRecord("companies", c, b);
      await addLog(c.id, c.followUpDate ? `Follow-up set for ${U.fmtShortDate(c.followUpDate)}` : "Follow-up cleared", "info");
      renderAll(); showToast("Follow-up updated");
    }));
    $("dArchiveBtn").addEventListener("click", async () => {
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      const b = Object.assign({}, c); c.archived = !c.archived;
      await saveRecord("companies", c, b);
      await addLog(c.id, c.archived ? "Company archived" : "Company restored", "info");
      renderAll(); showToast(c.archived ? "Archived" : "Restored");
    });
    $("dDeleteBtn").addEventListener("click", () => {
      const c = findCompany(ui.activeCompanyId); if (!c) return;
      openConfirm("Delete company?", `Remove "${c.name}" from your CRM? (Synced as a soft delete so other devices update too.)`, "Delete", async () => {
        const b = Object.assign({}, c);
        c.deletedAt = new Date().toISOString();
        await saveRecord("companies", c, b);
        $("detailModal").classList.add("hidden");
        ui.activeCompanyId = null;
        populateFilterOptions(); renderAll();
        showToast("Company deleted", async () => {
          const restored = Object.assign({}, b, { deletedAt: null });
          await saveRecord("companies", restored, c, true);
          populateFilterOptions(); renderAll();
        });
      });
    });
    $("dAddContactBtn").addEventListener("click", () => openContactModal(null, ui.activeCompanyId));
    $("dAddAppBtn").addEventListener("click", () => openAppModal(null, ui.activeCompanyId));
    $("dContactsList").addEventListener("click", (e) => { const b = e.target.closest(".edit-contact"); if (b) openContactModal(b.dataset.id); });
    $("dAppsList").addEventListener("click", (e) => { const b = e.target.closest(".edit-app"); if (b) openAppModal(b.dataset.id); });
    const postDrawerLog = async () => {
      const txt = $("dNewLog").value.trim(); if (!txt || !ui.activeCompanyId) return;
      await addLog(ui.activeCompanyId, txt, "info"); $("dNewLog").value = ""; renderAll(); showToast("Logged");
    };
    $("dAddLog").addEventListener("click", postDrawerLog);
    $("dNewLog").addEventListener("keydown", (e) => { if (e.key === "Enter") postDrawerLog(); });

    // Company modal
    $("btnAddCompany").addEventListener("click", () => openCompanyModal(null));
    $("cmName").addEventListener("input", checkCompanyDuplicates);
    $("cmCity").addEventListener("input", checkCompanyDuplicates);
    $("cmSaveBtn").addEventListener("click", saveCompanyModal);

    // Contact modal
    $("ctSaveBtn").addEventListener("click", saveContactModal);
    $("ctArchiveBtn").addEventListener("click", async () => {
      const ct = findContact(ui.editingContactId); if (!ct) return;
      const b = Object.assign({}, ct); ct.archived = !ct.archived;
      await saveRecord("contacts", ct, b); $("contactModal").classList.add("hidden"); renderAll();
      showToast(ct.archived ? "Contact archived" : "Contact restored");
    });
    $("ctDeleteBtn").addEventListener("click", () => {
      const ct = findContact(ui.editingContactId); if (!ct) return;
      openConfirm("Remove HR contact?", `Remove "${ct.fullName}"?`, "Remove", async () => {
        const b = Object.assign({}, ct); ct.deletedAt = new Date().toISOString();
        await saveRecord("contacts", ct, b); $("contactModal").classList.add("hidden"); renderAll(); showToast("Contact removed");
      });
    });
    $("ctAddLogBtn").addEventListener("click", async () => {
      const ct = findContact(ui.editingContactId); const txt = $("ctNewLog").value.trim();
      if (!ct || !txt) return;
      await addLog(ct.companyId, `${ct.fullName}: ${txt}`, "info", ct.id);
      const b = Object.assign({}, ct); ct.lastContactedAt = U.todayISO(); await saveRecord("contacts", ct, b);
      $("ctNewLog").value = ""; renderSubLogs("ctHistoryList", store.logs.filter((l) => l.contactId === ct.id)); renderAll();
    });

    // Application modal
    $("apCompany").addEventListener("change", (e) => populateAppContactSelect(e.target.value, ""));
    $("apSaveBtn").addEventListener("click", saveAppModal);
    $("apArchiveBtn").addEventListener("click", async () => {
      const ap = findApp(ui.editingAppId); if (!ap) return;
      const b = Object.assign({}, ap); ap.archived = !ap.archived;
      await saveRecord("applications", ap, b); $("appModal").classList.add("hidden"); renderAll();
      showToast(ap.archived ? "Application archived" : "Application restored");
    });
    $("apDeleteBtn").addEventListener("click", () => {
      const ap = findApp(ui.editingAppId); if (!ap) return;
      openConfirm("Remove application?", `Remove "${ap.jobTitle}"?`, "Remove", async () => {
        const b = Object.assign({}, ap); ap.deletedAt = new Date().toISOString();
        await saveRecord("applications", ap, b); $("appModal").classList.add("hidden"); renderAll(); showToast("Application removed");
      });
    });
    $("apAddLogBtn").addEventListener("click", async () => {
      const ap = findApp(ui.editingAppId); const txt = $("apNewLog").value.trim();
      if (!ap || !txt) return;
      await addLog(ap.companyId, `[${ap.jobTitle}] ${txt}`, "app", ap.contactId, ap.id);
      $("apNewLog").value = ""; renderSubLogs("apHistoryList", store.logs.filter((l) => l.applicationId === ap.id)); renderAll();
    });

    // CSV Bulk Import modal
    const openCsv = () => $("csvImportModal").classList.remove("hidden");
    $("btnImportCsv").addEventListener("click", openCsv);
    $("btnImportCsvMobile").addEventListener("click", openCsv);
    $("btnDownloadCsvSample").addEventListener("click", () => {
      downloadFile(
        "name,industry,sector,city,district,state,country,website,careersUrl,phone,email,source,verificationStatus,notes\n" +
        "Example Analytics Pvt Ltd,IT,Data & Analytics,Bengaluru,Bengaluru Urban,Karnataka,India,https://example.com,https://example.com/careers,+91 9847012345,hr@example.com,LinkedIn,Verified,Outside-Kerala example",
        "job_crm_import_sample.csv",
        "text/csv;charset=utf-8;"
      );
    });
    $("csvFileInput").addEventListener("change", (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > 3 * 1024 * 1024) { showToast("CSV exceeds 3 MB limit"); return; }
      const r = new FileReader();
      r.onload = () => { $("csvPasteBox").value = String(r.result || ""); buildCsvPreview($("csvPasteBox").value); };
      r.readAsText(f);
    });
    $("btnParseCsvPreview").addEventListener("click", () => buildCsvPreview($("csvPasteBox").value));
    $("btnConfirmCsvImport").addEventListener("click", commitCsvImport);

    // Conflicts modal
    $("btnOpenConflicts").addEventListener("click", openConflictModal);
    $("conflictList").addEventListener("click", async (e) => {
      const b = e.target.closest(".resolve-cf"); if (!b) return;
      await SYNC.resolveConflict(b.dataset.cf, b.dataset.pick);
      await reloadFromDB();
      openConflictModal();
      showToast(b.dataset.pick === "client" ? "Kept your version (queued sync)" : "Applied server version");
    });

    // Sync & Backup Modal
    const openSync = async () => {
      $("syncModalMsg").classList.add("hidden");
      await refreshSyncModalStats();
      $("syncModal").classList.remove("hidden");
    };
    $("btnSync").addEventListener("click", openSync);
    $("syncStatusPill").addEventListener("click", () => SYNC.getConflicts().length ? openConflictModal() : openSync());
    $("btnToggleToken").addEventListener("click", () => {
      const i = $("syncTokenInput"); const show = i.type === "password";
      i.type = show ? "text" : "password"; $("btnToggleToken").textContent = show ? "Hide" : "Show";
    });
    $("btnSyncPull").addEventListener("click", async () => {
      try {
        await SYNC.saveConfig($("syncUrlInput").value, $("syncTokenInput").value);
        await SYNC.flushQueue(false);
        const res = await SYNC.pull(false, false);
        await reloadFromDB();
        await refreshSyncModalStats();
        showSyncMsg(`Synced! Updated ${res.updated || 0} record(s) from Google Sheet.`, "ok");
      } catch (err) { showSyncMsg(err.message, "err"); }
    });
    $("btnSyncFlush").addEventListener("click", async () => {
      try {
        await SYNC.saveConfig($("syncUrlInput").value, $("syncTokenInput").value);
        const res = await SYNC.flushQueue(false);
        await reloadFromDB();
        await refreshSyncModalStats();
        showSyncMsg(`Flushed queue: ${res.applied || 0} applied, ${res.conflicts || 0} conflicts.`, res.conflicts ? "warn" : "ok");
      } catch (err) { showSyncMsg(err.message, "err"); }
    });
    $("btnSyncPushAll").addEventListener("click", async () => {
      try {
        await SYNC.saveConfig($("syncUrlInput").value, $("syncTokenInput").value);
        const res = await SYNC.pushAllRecords();
        await reloadFromDB();
        await refreshSyncModalStats();
        showSyncMsg(`Seeded sheet: ${res.applied || 0} record(s) synced.`, "ok");
      } catch (err) { showSyncMsg(err.message, "err"); }
    });
    $("btnSyncDisconnect").addEventListener("click", async () => {
      await SYNC.disconnect();
      await refreshSyncModalStats();
      showSyncMsg("Disconnected. Local IndexedDB records remain safe.", "info");
    });

    $("btnExportCompaniesCsv").addEventListener("click", () => exportCompaniesCsv(null));
    $("btnExportContactsCsv").addEventListener("click", exportContactsCsv);
    $("btnExportAppsCsv").addEventListener("click", exportAppsCsv);
    const exportJsonBackup = () => {
      const payload = {
        schemaVersion: 3,
        exportedAt: new Date().toISOString(),
        collections: {
          companies: store.companies,
          contacts: store.contacts,
          applications: store.applications,
          vacancies: store.vacancies,
          logs: store.logs,
          settings: [store.settings]
        }
      };
      downloadFile(JSON.stringify(payload, null, 2), `job_crm_backup_${U.todayISO()}.json`, "application/json");
      showToast("JSON backup downloaded");
    };
    $("btnExportJson").addEventListener("click", exportJsonBackup);
    $("inputImportJson").addEventListener("change", (e) => {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        const check = U.validateBackupJSON(String(r.result || ""));
        if (!check.ok) { showToast("Import blocked: " + check.error); return; }
        if (DB.saveAutoBackup) await DB.saveAutoBackup("pre-import");
        const cols = check.format === "v3" ? check.collections : DB.convertLegacyPayload(check.legacy, DB.buildSeedCompanies());
        for (const k of ["companies", "contacts", "applications", "vacancies", "logs", "settings"]) {
          if (cols[k] && cols[k].length) await DB.putMany(k, cols[k]);
        }
        await reloadFromDB();
        await refreshSyncModalStats();
        $("syncModal").classList.add("hidden");
        showToast(`Backup imported (${check.format})! Auto-backup saved.`);
      };
      r.readAsText(f);
      e.target.value = "";
    });
    $("btnRestoreAutoBackup").addEventListener("click", () => {
      openConfirm(
        "Restore automatic backup?",
        "Replaces current local records with your last automatic snapshot saved before migration, import, or reset.",
        "Restore",
        async () => {
          const res = await DB.restoreAutoBackup();
          if (!res.ok) { showToast(res.error || "No backup found"); return; }
          await reloadFromDB();
          await refreshSyncModalStats();
          showToast(`Restored auto-backup (${res.reason})`);
        }
      );
    });
    $("btnSample").addEventListener("click", loadSampleCRM);
    $("btnResetAll").addEventListener("click", () => {
      openConfirm(
        "Reset tracking data?",
        "This clears contacts, applications, vacancies, logs, and pending sync queue on this device and restores the clean 110 seed companies. Your sender profile, candidate profile, and templates are preserved, and an automatic snapshot will be saved first.",
        "Reset Data",
        async () => {
          if (DB.saveAutoBackup) await DB.saveAutoBackup("pre-reset");
          await DB.clearStore("companies");
          await DB.clearStore("contacts");
          await DB.clearStore("applications");
          await DB.clearStore("vacancies");
          await DB.clearStore("logs");
          await DB.clearStore("queue");
          await DB.putMany("companies", DB.buildSeedCompanies());
          await DB.setMeta("syncConflicts", []);
          await DB.setMeta("syncLastError", "");
          $("syncModal").classList.add("hidden");
          await reloadFromDB();
          await refreshSyncModalStats();
          showToast("Reset complete — auto-backup saved if you need to undo");
        },
        { requireText: "RESET", onBackup: exportJsonBackup, backupLabel: "Download Backup First" }
      );
    });

    // Templates & Profile Modal
    const switchPm = (w) => {
      $("pmTabProfile").classList.toggle("active", w === "profile");
      $("pmTabTemplates").classList.toggle("active", w === "templates");
      $("pmPaneProfile").classList.toggle("hidden", w !== "profile");
      $("pmPaneTemplates").classList.toggle("hidden", w !== "templates");
    };
    $("pmTabProfile").addEventListener("click", () => switchPm("profile"));
    $("pmTabTemplates").addEventListener("click", () => switchPm("templates"));
    $("btnProfile").addEventListener("click", () => {
      const p = store.settings.profile || DEFAULT_PROFILE;
      const t = store.settings.templates || DEFAULT_TEMPLATES;
      $("pName").value = p.name || ""; $("pRole").value = p.role || ""; $("pExp").value = p.exp || ""; $("pLink").value = p.link || "";
      $("tplApply").value = t.apply || ""; $("tplAskHr").value = t.askHr || ""; $("tplFollowup").value = t.followup || ""; $("tplMalayalam").value = t.malayalam || "";
      switchPm("profile");
      $("profileModal").classList.remove("hidden");
    });
    $("btnResetTemplates").addEventListener("click", () => {
      $("tplApply").value = DEFAULT_TEMPLATES.apply;
      $("tplAskHr").value = DEFAULT_TEMPLATES.askHr;
      $("tplFollowup").value = DEFAULT_TEMPLATES.followup;
      $("tplMalayalam").value = DEFAULT_TEMPLATES.malayalam;
      showToast("Defaults loaded (click Save)");
    });
    $("btnSaveProfile").addEventListener("click", async () => {
      const before = Object.assign({}, store.settings);
      const next = Object.assign({}, store.settings, {
        profile: {
          name: U.safeStr($("pName").value.trim(), 120),
          role: U.safeStr($("pRole").value.trim(), 160),
          exp: U.safeStr($("pExp").value.trim(), 300),
          link: U.safeUrl($("pLink").value.trim())
        },
        templates: {
          apply: U.safeStr($("tplApply").value, 2000) || DEFAULT_TEMPLATES.apply,
          askHr: U.safeStr($("tplAskHr").value, 2000) || DEFAULT_TEMPLATES.askHr,
          followup: U.safeStr($("tplFollowup").value, 2000) || DEFAULT_TEMPLATES.followup,
          malayalam: U.safeStr($("tplMalayalam").value, 2000) || DEFAULT_TEMPLATES.malayalam
        }
      });
      await saveRecord("settings", next, before);
      $("profileModal").classList.add("hidden");
      renderAll(); showToast("Profile & templates saved");
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      const inField = ["INPUT", "TEXTAREA", "SELECT"].includes((document.activeElement && document.activeElement.tagName) || "");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openCmd(); return; }
      if (e.key === "Escape") {
        closeMenus();
        ["detailModal", "companyModal", "contactModal", "appModal", "vacancyModal", "vacCsvModal", "candidateModal", "csvImportModal", "conflictModal", "syncModal", "profileModal", "confirmModal", "cmdModal", "assistantModal"].forEach((m) => $(m).classList.add("hidden"));
        ui.activeCompanyId = null;
        ui.pendingVacancyId = "";
        return;
      }
      if (!inField && e.key === "/" && !ui.activeCompanyId) { e.preventDefault(); switchTab("companies"); $("searchInput").focus(); return; }
      if (!inField && ui.activeCompanyId) {
        if (e.key === "ArrowLeft") stepDetail(-1);
        if (e.key === "ArrowRight") stepDetail(1);
      }
    });

    // Auto-pull on tab return without overwriting pending local ops
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && SYNC.isConfigured()) {
        SYNC.flushQueue(true).then(() => SYNC.pull(false, true));
      }
    });

    if (intel) intel.bindIntelEvents();
  }

  async function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      try {
        await navigator.serviceWorker.register("/sw.js");
        ui.swStatus = "Active (offline ready)";
      } catch (e) {
        ui.swStatus = "Unavailable";
      }
    } else {
      ui.swStatus = "Unsupported";
    }
  }

  async function boot() {
    applyTheme(localStorage.getItem(THEME_KEY) || "");
    await DB.initAndMigrate(DEFAULT_PROFILE, DEFAULT_TEMPLATES);
    await SYNC.init();

    if (window.CRMIntelUI) {
      intel = window.CRMIntelUI.createController({
        $,
        getStore: () => store,
        getUI: () => ui,
        saveRecord,
        addLog,
        showToast,
        openConfirm,
        openDetail,
        openContactModal,
        openAppModal,
        switchTab,
        downloadFile,
        renderAll,
        syncFilterUI,
        reloadFromDB,
        DB
      });
    }

    SYNC.onStatus((st) => {
      const dot = $("syncDot");
      const txt = $("syncText");
      const colorMap = {
        idle: "var(--muted-foreground)",
        offline: "var(--warning)",
        pending: "var(--warning)",
        syncing: "var(--primary)",
        ok: "var(--success)",
        conflict: "var(--error)",
        error: "var(--error)"
      };
      dot.style.background = colorMap[st.state] || colorMap.idle;
      txt.textContent = st.detail || st.state;
      const errRow = $("stLastErrorRow");
      const errEl = $("stLastError");
      if (errRow && errEl) {
        const msg = st.lastError || "";
        errRow.classList.toggle("hidden", !msg);
        errEl.textContent = msg;
      }
      renderConflictBanner();
    });
    SYNC.onRemoteUpdate(async () => { await reloadFromDB(); });

    await reloadFromDB();
    bindEvents();
    await registerServiceWorker();
    if (SYNC.isConfigured() && navigator.onLine !== false) {
      await SYNC.flushQueue(true);
      await SYNC.pull(false, true);
    }
  }

  boot();
})();
