/**
 * Intelligence UI Module
 * Handles Vacancy Tracker, Candidate Profile & Match Weights, Daily Planner,
 * Smart Company Recommendations, Saved Views, and Advanced Analytics rendering.
 */
(function (global) {
  "use strict";

  const U = global.CRMUtils;
  const M = global.CRMMatching;
  const A = global.CRMAnalytics;

  const WEIGHT_LABELS = {
    skills: "Required Skills",
    role: "Preferred Job Role",
    qualification: "Qualification Fit",
    experience: "Experience Fit",
    location: "Location Preference",
    workMode: "Work Mode",
    freshness: "Vacancy Freshness",
    eligibility: "Eligibility & Salary"
  };

  function badgeClassForTone(tone) {
    if (tone === "success") return "badge badge-success";
    if (tone === "primary") return "badge badge-primary";
    if (tone === "warning") return "badge badge-warning";
    if (tone === "error") return "badge badge-error";
    return "badge";
  }

  function createController(ctx) {
    const { $, getStore, getUI, saveRecord, addLog, showToast, openConfirm, openDetail, openContactModal, openAppModal, switchTab, downloadFile, renderAll, syncFilterUI, reloadFromDB, DB } = ctx;

    let editingVacancyId = null;
    let vacCsvPreviewRows = [];
    let draftWeights = Object.assign({}, M.DEFAULT_MATCH_WEIGHTS);

    const activeVacancies = (includeArchived = false) =>
      (getStore().vacancies || []).filter((v) => v && !v.deletedAt && (includeArchived || !v.archived));

    const findVacancy = (id) => (getStore().vacancies || []).find((v) => v.id === id) || null;
    const getCandidate = () => Object.assign({}, M.DEFAULT_CANDIDATE, getStore().settings.candidate || {});
    const getWeights = () => M.normalizeWeights(getStore().settings.matchWeights || M.DEFAULT_MATCH_WEIGHTS);
    const getLocations = () => {
      const configured = Array.isArray(getStore().settings.locations) && getStore().settings.locations.length
        ? getStore().settings.locations
        : M.DEFAULT_LOCATIONS;
      return configured;
    };

    function populateIntelOptions() {
      const store = getStore();
      const ui = getUI();
      const locs = new Set(getLocations());
      (store.companies || []).forEach((c) => { if (c.state) locs.add(c.state); });
      activeVacancies(true).forEach((v) => { if (v.state) locs.add(v.state); if (v.workMode === "Remote") locs.add("Remote"); });
      const sortedLocs = [...locs].filter(Boolean).sort();

      $("vmStateOptions").innerHTML = sortedLocs.map((l) => `<option value="${U.esc(l)}"></option>`).join("");

      const curVacLoc = ui.vacLocation || "all";
      $("vacLocationFilter").innerHTML = `<option value="all">All Locations</option>` +
        sortedLocs.map((l) => `<option value="${U.esc(l)}" ${l === curVacLoc ? "selected" : ""}>${U.esc(l)}</option>`).join("");

      const curAnLoc = ui.anLocation || "all";
      $("anLocation").innerHTML = `<option value="all">All Locations</option>` +
        sortedLocs.map((l) => `<option value="${U.esc(l)}" ${l === curAnLoc ? "selected" : ""}>${U.esc(l)}</option>`).join("");

      const secs = new Set();
      (store.companies || []).forEach((c) => { if (!c.deletedAt && (c.sector || c.industry)) secs.add(c.sector || c.industry); });
      activeVacancies(true).forEach((v) => { if (v.sector) secs.add(v.sector); });
      const curAnSec = ui.anSector || "all";
      $("anSector").innerHTML = `<option value="all">All Sectors</option>` +
        [...secs].sort().map((s) => `<option value="${U.esc(s)}" ${s === curAnSec ? "selected" : ""}>${U.esc(s)}</option>`).join("");

      // Populate company select in Vacancy modal
      const compOpts = `<option value="">— External / Not in CRM —</option>` +
        (store.companies || []).filter((c) => !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name))
          .map((c) => `<option value="${U.esc(c.id)}">${U.esc(c.name)}${c.archived ? " (Archived)" : ""}</option>`).join("");
      $("vmCompanySelect").innerHTML = compOpts;

      // Sync candidate resume versions into #resumeOptions datalist
      const resumes = M.parseList(getCandidate().resumeVersions);
      if (resumes.length) {
        $("resumeOptions").innerHTML = resumes.map((r) => `<option value="${U.esc(r)}"></option>`).join("");
      }
    }

    /* ---------------- Saved Views ---------------- */
    function renderSavedViews(tab) {
      const views = (getStore().settings.savedViews || []).filter((v) => v.tab === tab);
      const container = $(tab === "vacancies" ? "vacSavedViews" : "companySavedViews");
      if (!container) return;
      container.classList.toggle("hidden", views.length === 0);
      container.innerHTML = `<span class="text-xs muted">Saved views:</span>` + views.map((v) =>
        `<span class="chip saved-view-chip">
          <button type="button" class="btn-link apply-saved-view" data-view-id="${U.esc(v.id)}" style="color:inherit; text-decoration:none;">${U.esc(v.name)}</button>
          <button type="button" class="saved-view-del" data-del-view="${U.esc(v.id)}" title="Delete view">✕</button>
        </span>`
      ).join("");
    }

    async function saveCurrentView(tab) {
      const ui = getUI();
      const name = (global.prompt ? global.prompt("Name for this saved filter view:") : "") || "";
      const cleanName = U.safeStr(name.trim(), 50);
      if (!cleanName) return;
      const filters = tab === "vacancies"
        ? { vacSearch: ui.vacSearch, vacStatus: ui.vacStatus, vacMode: ui.vacMode, vacLocation: ui.vacLocation, vacSort: ui.vacSort, vacQuick: ui.vacQuick }
        : { search: ui.search, group: ui.group, stage: ui.stage, stateFilter: ui.stateFilter, district: ui.district, sector: ui.sector, priority: ui.priority, sort: ui.sort, quick: ui.quick };
      const before = Object.assign({}, getStore().settings);
      const list = Array.isArray(before.savedViews) ? before.savedViews.slice() : [];
      list.push({ id: U.uid("VIEW"), name: cleanName, tab, filters });
      await saveRecord("settings", Object.assign({}, before, { savedViews: list.slice(-30) }), before);
      renderSavedViews(tab);
      showToast(`Saved view "${cleanName}"`);
    }

    function applySavedView(viewId) {
      const view = (getStore().settings.savedViews || []).find((v) => v.id === viewId);
      if (!view) return;
      const ui = getUI();
      Object.assign(ui, view.filters || {});
      if (view.tab === "vacancies") {
        $("vacSearchInput").value = ui.vacSearch || "";
        $("vacStatusFilter").value = ui.vacStatus || "all";
        $("vacModeFilter").value = ui.vacMode || "all";
        $("vacLocationFilter").value = ui.vacLocation || "all";
        $("vacSortBy").value = ui.vacSort || "match";
        document.querySelectorAll("[data-vac-quick]").forEach((b) => b.classList.toggle("active", b.dataset.vacQuick === ui.vacQuick));
        switchTab("vacancies");
      } else {
        syncFilterUI();
        switchTab("companies");
      }
      showToast(`Applied view "${view.name}"`);
    }

    async function deleteSavedView(viewId) {
      const before = Object.assign({}, getStore().settings);
      const nextViews = (before.savedViews || []).filter((v) => v.id !== viewId);
      await saveRecord("settings", Object.assign({}, before, { savedViews: nextViews }), before);
      renderSavedViews("companies");
      renderSavedViews("vacancies");
      showToast("Saved view removed");
    }

    /* ---------------- Vacancy Tracker ---------------- */
    function getFilteredVacancies() {
      const ui = getUI();
      const cand = getCandidate();
      const weights = getWeights();
      const q = (ui.vacSearch || "").trim().toLowerCase();

      let list = activeVacancies(ui.vacArchived).map((v) => ({
        v,
        match: M.evaluateVacancyMatch(v, cand, weights)
      }));

      if (q) {
        list = list.filter(({ v }) =>
          `${v.jobTitle} ${v.companyName} ${v.requiredSkills} ${v.qualification} ${v.location} ${v.state} ${v.sector} ${v.jobDescription} ${v.source}`.toLowerCase().includes(q)
        );
      }
      if (ui.vacStatus && ui.vacStatus !== "all") list = list.filter(({ v }) => v.status === ui.vacStatus);
      if (ui.vacMode && ui.vacMode !== "all") list = list.filter(({ v }) => v.workMode === ui.vacMode);
      if (ui.vacLocation && ui.vacLocation !== "all") {
        const lf = ui.vacLocation.toLowerCase();
        list = list.filter(({ v }) => `${v.state || ""} ${v.location || ""} ${v.workMode || ""}`.toLowerCase().includes(lf));
      }
      if (ui.vacQuick === "highmatch") list = list.filter(({ match }) => match.scorable && match.score >= 75 && !match.isExpired);
      if (ui.vacQuick === "recommended") list = list.filter(({ match }) => match.scorable && match.score >= 55 && !match.isExpired);
      if (ui.vacQuick === "expiring") list = list.filter(({ match }) => match.isExpiringSoon);
      if (ui.vacQuick === "recent") list = list.filter(({ match, v }) => match.isRecent || (v.createdAt && U.daysSince(v.createdAt) <= 7));
      if (ui.vacQuick === "open") list = list.filter(({ v, match }) => v.status === "Open" && !match.isExpired);

      list.sort((a, b) => {
        if (ui.vacSort === "deadline") return String(a.v.deadline || "9999-12-31").localeCompare(String(b.v.deadline || "9999-12-31"));
        if (ui.vacSort === "recent") return String(b.v.publishedDate || b.v.createdAt || "").localeCompare(String(a.v.publishedDate || a.v.createdAt || ""));
        if (ui.vacSort === "title") return String(a.v.jobTitle || "").localeCompare(String(b.v.jobTitle || ""));
        const sa = a.match.scorable ? a.match.score : -1;
        const sb = b.match.scorable ? b.match.score : -1;
        return sb - sa || String(a.v.deadline || "9999-12-31").localeCompare(String(b.v.deadline || "9999-12-31"));
      });
      return list;
    }

    function renderVacancies() {
      const ui = getUI();
      const filtered = getFilteredVacancies();
      const total = activeVacancies(ui.vacArchived).length;
      const appliedIds = new Set((getStore().applications || []).filter((a) => !a.deletedAt && a.vacancyId).map((a) => a.vacancyId));

      $("vacResultCount").textContent = `Showing ${filtered.length} of ${total}`;
      $("btnVacArchived").classList.toggle("active", !!ui.vacArchived);
      const hasFilters = ui.vacSearch || ui.vacStatus !== "all" || ui.vacMode !== "all" || ui.vacLocation !== "all" || ui.vacQuick;
      $("btnVacResetFilters").classList.toggle("hidden", !hasFilters);
      document.querySelectorAll("[data-vac-quick]").forEach((b) => b.classList.toggle("active", b.dataset.vacQuick === ui.vacQuick));
      renderSavedViews("vacancies");

      $("vacList").innerHTML = filtered.length ? filtered.map(({ v, match }) => {
        const applied = appliedIds.has(v.id);
        const url = U.safeUrl(v.applicationUrl);
        const statusBadge = v.status === "Open" ? "badge-success" : (v.status === "Unverified" ? "badge-warning" : "badge-error");
        const scoreLabel = match.scorable ? `${match.score}% · ${match.label}` : match.label;
        const matchedHtml = match.matchedSkills.slice(0, 5).map((s) => `<span class="skill-pill">✓ ${U.esc(s)}</span>`).join("");
        const missingHtml = match.missingSkills.slice(0, 4).map((s) => `<span class="skill-miss">− ${U.esc(s)}</span>`).join("");
        const warnHtml = match.warnings.length ? `<div class="text-xs" style="color:var(--warning);">${U.esc(match.warnings[0])}</div>` : "";
        return `<div class="surface list-card">
          <div class="row-between" style="align-items:flex-start; gap:8px;">
            <div style="min-width:0;">
              <div class="fw-600 text-sm">${U.esc(v.jobTitle)}</div>
              <div class="text-xs muted">${U.esc(v.companyName || "Unknown company")} · ${U.esc([v.location, v.state, v.workMode].filter(Boolean).join(" · "))}</div>
            </div>
            <span class="${badgeClassForTone(match.tone)} tabular shrink-0" title="${U.esc(M.DISCLAIMER)}">${U.esc(scoreLabel)}</span>
          </div>
          <div class="row-wrap text-xs">
            <span class="badge ${statusBadge}">${U.esc(v.status)}</span>
            ${v.employmentType ? `<span class="badge">${U.esc(v.employmentType)}</span>` : ""}
            ${v.experienceReq ? `<span class="badge">${U.esc(v.experienceReq)}</span>` : ""}
            ${v.salaryRange ? `<span class="badge">${U.esc(v.salaryRange)}</span>` : ""}
            ${v.deadline ? `<span class="badge ${match.isExpiringSoon ? "badge-error" : ""} tabular">Due ${U.esc(U.fmtShortDate(v.deadline))}</span>` : ""}
            ${applied ? `<span class="badge badge-primary">Applied</span>` : ""}
          </div>
          ${(matchedHtml || missingHtml) ? `<div class="row-wrap">${matchedHtml}${missingHtml}</div>` : ""}
          ${match.reasons.length ? `<div class="text-xs muted">${U.esc(match.reasons.slice(0, 2).join(" "))}</div>` : ""}
          ${warnHtml}
          <div class="row-between divider-top" style="padding-top:8px; margin-top:2px;">
            <div class="row-wrap text-xs muted">
              ${url ? `<a href="${U.esc(url)}" target="_blank" rel="noopener noreferrer" class="btn-link">Apply Link ↗</a>` : `<span>${U.esc(v.source || "Manual entry")}</span>`}
            </div>
            <div class="row-wrap">
              <button class="btn btn-sm vac-edit" data-vid="${U.esc(v.id)}">Edit</button>
              <button class="btn btn-primary btn-sm vac-convert" data-vid="${U.esc(v.id)}">${applied ? "Add Another App" : "Convert to App"}</button>
            </div>
          </div>
        </div>`;
      }).join("") : `<div class="surface empty-state span-2">No vacancies match your filters yet. Click <strong>+ Vacancy</strong> or <strong>Import CSV</strong> to add real job openings.</div>`;
    }

    function readVacancyForm() {
      const compId = $("vmCompanySelect").value;
      const comp = compId ? (getStore().companies || []).find((c) => c.id === compId) : null;
      return {
        jobTitle: U.safeStr($("vmJobTitle").value.trim(), 160),
        companyId: compId || "",
        companyName: U.safeStr($("vmCompanyName").value.trim() || (comp ? comp.name : ""), 180),
        status: $("vmStatus").value || "Open",
        workMode: $("vmWorkMode").value || "On-site",
        employmentType: $("vmEmploymentType").value || "Full-time",
        sector: U.safeStr($("vmSector").value.trim() || (comp ? (comp.sector || comp.industry) : ""), 100),
        location: U.safeStr($("vmLocation").value.trim() || (comp ? comp.city : ""), 120),
        state: U.safeStr($("vmState").value.trim() || (comp ? comp.state : ""), 80),
        qualification: U.safeStr($("vmQualification").value.trim(), 200),
        experienceReq: U.safeStr($("vmExperienceReq").value.trim(), 120),
        salaryRange: U.safeStr($("vmSalaryRange").value.trim(), 100),
        source: U.safeStr($("vmSource").value.trim(), 100),
        publishedDate: $("vmPublishedDate").value || "",
        deadline: $("vmDeadline").value || "",
        lastVerifiedAt: $("vmLastVerified").value || "",
        applicationUrl: U.safeUrl($("vmApplicationUrl").value.trim()),
        requiredSkills: U.safeStr($("vmRequiredSkills").value.trim(), 2000),
        jobDescription: U.safeStr($("vmJobDescription").value.trim(), 4000),
        notes: U.safeStr($("vmNotes").value.trim(), 4000)
      };
    }

    function updateVacancyModalPreview() {
      const draft = readVacancyForm();
      const dupes = U.findDuplicateVacancies(getStore().vacancies || [], draft, editingVacancyId);
      const dw = $("vmDupWarning");
      dw.classList.toggle("hidden", dupes.length === 0);
      if (dupes.length) {
        dw.textContent = `Possible duplicate vacancy detected: ${dupes.map((d) => `"${d.jobTitle}" (${d.companyName || "—"})`).slice(0, 3).join(", ")}`;
      }
      const mp = $("vmMatchPreview");
      const m = M.evaluateVacancyMatch(draft, getCandidate(), getWeights());
      mp.classList.remove("hidden");
      mp.className = "alert-box " + (m.scorable ? (m.score >= 75 ? "alert-ok" : (m.score >= 55 ? "alert-info" : "alert-warn")) : "alert-info");
      mp.innerHTML = m.scorable
        ? `<strong>Compatibility Index: ${m.score}% (${U.esc(m.label)})</strong> — ${U.esc(m.reasons.slice(0, 2).join(" ") || "Weighted fit computed.")}${m.missingSkills.length ? `<div class="mt-1">Missing skills: ${U.esc(m.missingSkills.slice(0, 6).join(", "))}</div>` : ""}<div class="metric-def mt-1">${U.esc(M.DISCLAIMER)}</div>`
        : `<strong>${U.esc(m.label)}:</strong> ${U.esc(m.reasons[0] || "")}`;
    }

    function openVacancyModal(vacId = null) {
      populateIntelOptions();
      editingVacancyId = vacId;
      const v = vacId ? findVacancy(vacId) : null;
      $("vmTitle").textContent = v ? "Edit Vacancy" : "Add Vacancy";
      $("vmJobTitle").value = v ? v.jobTitle : "";
      $("vmCompanySelect").value = v ? (v.companyId || "") : "";
      $("vmCompanyName").value = v ? (v.companyName || "") : "";
      $("vmStatus").value = v ? (v.status || "Open") : "Open";
      $("vmWorkMode").value = v ? (v.workMode || "On-site") : "On-site";
      $("vmEmploymentType").value = v ? (v.employmentType || "Full-time") : "Full-time";
      $("vmSector").value = v ? (v.sector || "") : "";
      $("vmLocation").value = v ? (v.location || "") : "";
      $("vmState").value = v ? (v.state || "") : "";
      $("vmQualification").value = v ? (v.qualification || "") : "";
      $("vmExperienceReq").value = v ? (v.experienceReq || "") : "";
      $("vmSalaryRange").value = v ? (v.salaryRange || "") : "";
      $("vmSource").value = v ? (v.source || "") : "";
      $("vmPublishedDate").value = v ? (v.publishedDate || "") : U.todayISO();
      $("vmDeadline").value = v ? (v.deadline || "") : "";
      $("vmLastVerified").value = v ? (v.lastVerifiedAt || "") : U.todayISO();
      $("vmApplicationUrl").value = v ? (v.applicationUrl || "") : "";
      $("vmRequiredSkills").value = v ? (v.requiredSkills || "") : "";
      $("vmJobDescription").value = v ? (v.jobDescription || "") : "";
      $("vmNotes").value = v ? (v.notes || "") : "";
      $("vmConvertBtn").classList.toggle("hidden", !v);
      $("vmArchiveBtn").classList.toggle("hidden", !v);
      $("vmDeleteBtn").classList.toggle("hidden", !v);
      if (v) $("vmArchiveBtn").textContent = v.archived ? "Restore" : "Archive";
      updateVacancyModalPreview();
      $("vacancyModal").classList.remove("hidden");
    }

    async function saveVacancyModal() {
      const data = readVacancyForm();
      if (!data.jobTitle) { showToast("Job title is required"); return; }
      if (!data.companyName) { showToast("Company name is required"); return; }
      const rawUrl = $("vmApplicationUrl").value.trim();
      if (rawUrl && !data.applicationUrl) { showToast("Application URL must be a valid http(s) link"); return; }

      const existing = editingVacancyId ? findVacancy(editingVacancyId) : null;
      const before = existing ? Object.assign({}, existing) : null;
      const rec = existing
        ? Object.assign(existing, data)
        : Object.assign({ id: U.uid("VAC"), createdAt: new Date().toISOString(), archived: false, deletedAt: null, version: 0 }, data);

      await saveRecord("vacancies", rec, before);
      if (rec.companyId) await addLog(rec.companyId, `${existing ? "Updated" : "Added"} vacancy: ${rec.jobTitle}`, "info");
      $("vacancyModal").classList.add("hidden");
      populateIntelOptions();
      renderAll();
      showToast(existing ? "Vacancy updated" : "Vacancy added");
    }

    async function convertVacancyToApp(vacId) {
      const v = findVacancy(vacId);
      if (!v) return;
      let companyId = v.companyId;
      // Ensure there is a linked company record (create lightweight one if external)
      if (!companyId || !(getStore().companies || []).some((c) => c.id === companyId && !c.deletedAt)) {
        const matchCo = (getStore().companies || []).find((c) => !c.deletedAt && U.normalizeName(c.name) === U.normalizeName(v.companyName));
        if (matchCo) {
          companyId = matchCo.id;
        } else {
          const newCo = {
            id: U.uid("C"),
            sl: (getStore().companies || []).length + 1,
            name: v.companyName || "Unknown Company",
            industry: v.sector || "General",
            sector: v.sector || "Other",
            city: v.location || "",
            district: v.location || "",
            state: v.state || "Other India",
            country: "India",
            website: "",
            careersUrl: v.applicationUrl || "",
            source: v.source || "Vacancy Tracker",
            verificationStatus: v.status === "Open" ? "Verified" : "Unverified",
            lastVerifiedAt: v.lastVerifiedAt || "",
            verifyFlag: false,
            verified: v.status === "Open",
            group: "nowa",
            waStatus: "No WhatsApp",
            stage: "Not Contacted",
            priority: "Medium",
            starred: false,
            archived: false,
            deletedAt: null,
            notes: `Auto-linked from vacancy: ${v.jobTitle}`,
            version: 0
          };
          await saveRecord("companies", newCo, null);
          companyId = newCo.id;
        }
        const vb = Object.assign({}, v);
        v.companyId = companyId;
        await saveRecord("vacancies", v, vb);
      }

      $("vacancyModal").classList.add("hidden");
      openAppModal(null, companyId);
      $("apJobTitle").value = v.jobTitle || "";
      $("apVacancyUrl").value = v.applicationUrl || "";
      $("apDesc").value = [v.requiredSkills ? `Skills: ${v.requiredSkills}` : "", v.jobDescription || ""].filter(Boolean).join("\n");
      $("apSalary").value = v.salaryRange || "";
      $("apChannel").value = v.source && ["LinkedIn", "Referral", "WhatsApp", "Email"].includes(v.source) ? v.source : "Careers Portal";
      $("apFollowUp").value = v.deadline || U.todayISO(4);
      $("apNotes").value = `Converted from vacancy ${v.id}`;
      // Attach vacancyId temporarily for saveAppModal
      getUI().pendingVacancyId = v.id;
      showToast("Pre-filled application from vacancy — review and save!");
    }

    /* ---------------- Vacancy CSV Import & Export ---------------- */
    function buildVacCsvPreview(csvText) {
      const rows = U.parseCsv(csvText);
      if (rows.length < 2) {
        $("vacCsvPreviewSummary").textContent = "Need a header row plus at least one vacancy row.";
        $("btnConfirmVacCsvImport").disabled = true;
        return;
      }
      const headers = rows[0].map((h) => String(h || "").trim().toLowerCase());
      const col = (r, ...names) => {
        for (const n of names) {
          const idx = headers.indexOf(n.toLowerCase());
          if (idx >= 0 && r[idx] != null) return String(r[idx]).trim();
        }
        return "";
      };
      const existing = activeVacancies(true);
      const cand = getCandidate();
      const weights = getWeights();
      vacCsvPreviewRows = [];

      rows.slice(1).forEach((r) => {
        const rawUrl = col(r, "applicationUrl", "url", "link", "applyUrl");
        const cleanUrl = U.safeUrl(rawUrl);
        const item = {
          jobTitle: U.safeStr(col(r, "jobTitle", "title", "role"), 160),
          companyName: U.safeStr(col(r, "companyName", "company"), 180),
          requiredSkills: U.safeStr(col(r, "requiredSkills", "skills"), 2000),
          qualification: U.safeStr(col(r, "qualification", "education"), 200),
          experienceReq: U.safeStr(col(r, "experienceReq", "experience"), 120),
          employmentType: U.safeStr(col(r, "employmentType", "type") || "Full-time", 60),
          workMode: ["On-site", "Hybrid", "Remote"].includes(col(r, "workMode", "mode")) ? col(r, "workMode", "mode") : "On-site",
          location: U.safeStr(col(r, "location", "city"), 120),
          state: U.safeStr(col(r, "state", "region"), 80),
          sector: U.safeStr(col(r, "sector", "industry"), 100),
          salaryRange: U.safeStr(col(r, "salaryRange", "salary"), 100),
          source: U.safeStr(col(r, "source"), 100),
          applicationUrl: cleanUrl,
          publishedDate: col(r, "publishedDate", "published"),
          deadline: col(r, "deadline"),
          status: ["Open", "Unverified", "Expired", "Closed"].includes(col(r, "status")) ? col(r, "status") : "Unverified",
          jobDescription: U.safeStr(col(r, "jobDescription", "description"), 4000)
        };
        const issues = [];
        if (!item.jobTitle) issues.push("Missing jobTitle");
        if (!item.companyName) issues.push("Missing companyName");
        if (rawUrl && !cleanUrl) issues.push("Unsafe URL stripped");
        const dupes = U.findDuplicateVacancies(existing.concat(vacCsvPreviewRows.map((x) => x.item)), item, null);
        const match = M.evaluateVacancyMatch(item, cand, weights);
        const status = (!item.jobTitle || !item.companyName) ? "invalid" : (dupes.length ? "duplicate" : "ready");
        vacCsvPreviewRows.push({ item, status, issues: issues.concat(dupes.length ? ["Duplicate"] : []), match });
      });

      const ready = vacCsvPreviewRows.filter((x) => x.status === "ready").length;
      const dupes = vacCsvPreviewRows.filter((x) => x.status === "duplicate").length;
      const bad = vacCsvPreviewRows.filter((x) => x.status === "invalid").length;
      $("vacCsvPreviewSummary").textContent = `${ready} valid · ${dupes} duplicate(s) · ${bad} invalid`;
      $("vacCsvPreviewWrap").classList.remove("hidden");
      $("vacCsvPreviewBody").innerHTML = vacCsvPreviewRows.slice(0, 100).map((x) => `
        <tr>
          <td><span class="badge ${x.status === "ready" ? "badge-success" : (x.status === "duplicate" ? "badge-warning" : "badge-error")}">${x.status}</span></td>
          <td>${U.esc(x.item.jobTitle || "—")}</td>
          <td>${U.esc(x.item.companyName || "—")}</td>
          <td>${U.esc([x.item.location, x.item.workMode].filter(Boolean).join(" / "))}</td>
          <td class="tabular">${x.match.scorable ? `${x.match.score}%` : "N/A"}</td>
          <td>${U.esc(x.issues.join("; "))}</td>
        </tr>
      `).join("");
      $("btnConfirmVacCsvImport").disabled = (ready + ($("vacCsvSkipDupes").checked ? 0 : dupes)) === 0;
    }

    async function commitVacCsvImport() {
      const skipDupes = $("vacCsvSkipDupes").checked;
      const toImport = vacCsvPreviewRows.filter((x) => x.status === "ready" || (!skipDupes && x.status === "duplicate"));
      let count = 0;
      for (const row of toImport) {
        const matchCo = (getStore().companies || []).find((c) => !c.deletedAt && U.normalizeName(c.name) === U.normalizeName(row.item.companyName));
        const rec = Object.assign({
          id: U.uid("VAC"),
          companyId: matchCo ? matchCo.id : "",
          lastVerifiedAt: row.item.status === "Open" ? U.todayISO() : "",
          createdAt: new Date().toISOString(),
          notes: "",
          archived: false,
          deletedAt: null,
          version: 0
        }, row.item);
        await saveRecord("vacancies", rec, null);
        count++;
      }
      $("vacCsvModal").classList.add("hidden");
      populateIntelOptions();
      renderAll();
      showToast(`Imported ${count} vacancy record(s)`);
    }

    function exportVacanciesCsv() {
      const cols = ["ID", "Job Title", "Company", "Status", "Work Mode", "Employment Type", "Location", "State", "Sector", "Required Skills", "Qualification", "Experience Req", "Salary Range", "Source", "Application URL", "Published Date", "Deadline", "Last Verified", "Archived", "Notes"];
      const lines = [cols.map(U.csvCell).join(",")];
      activeVacancies(true).forEach((v) => {
        lines.push([v.id, v.jobTitle, v.companyName, v.status, v.workMode, v.employmentType, v.location, v.state, v.sector, v.requiredSkills, v.qualification, v.experienceReq, v.salaryRange, v.source, v.applicationUrl, v.publishedDate, v.deadline, v.lastVerifiedAt, v.archived ? "Yes" : "No", v.notes].map(U.csvCell).join(","));
      });
      downloadFile(lines.join("\n"), `vacancies_${U.todayISO()}.csv`, "text/csv;charset=utf-8;");
      showToast("Exported vacancies CSV (formula-safe)");
    }

    /* ---------------- Daily Planner & Recommendations ---------------- */
    function renderPlanner() {
      const store = getStore();
      const plan = M.buildDailyPlan(
        store.companies,
        store.contacts,
        store.vacancies,
        store.applications,
        getCandidate(),
        getWeights(),
        { dailyGoal: store.settings.dailyGoal || 10, weeklyGoal: store.settings.weeklyGoal || 30 }
      );
      const badgeTotal = plan.overdueFollowUps.length + plan.upcomingInterviews.length + plan.suitableVacancies.length;
      $("tabCountPlanner").textContent = String(badgeTotal);

      $("plOverdueCount").textContent = String(plan.overdueFollowUps.length);
      $("plOverdueList").innerHTML = plan.overdueFollowUps.length ? plan.overdueFollowUps.map((f) =>
        `<button class="surface-subtle list-card planner-open" data-kind="${f.kind}" data-id="${U.esc(f.id)}" style="text-align:left; cursor:pointer;">
          <div class="row-between"><strong class="text-xs">${U.esc(f.title)}</strong><span class="badge badge-error tabular">${U.esc(U.fmtShortDate(f.dueDate))}</span></div>
          <div class="text-xs muted">${U.esc(f.sub)}</div>
        </button>`
      ).join("") : `<div class="empty-state">No overdue follow-ups.</div>`;

      $("plInterviewCount").textContent = String(plan.upcomingInterviews.length);
      $("plInterviewList").innerHTML = plan.upcomingInterviews.length ? plan.upcomingInterviews.map((iv) =>
        `<button class="surface-subtle list-card planner-open" data-kind="application" data-id="${U.esc(iv.id)}" style="text-align:left; cursor:pointer;">
          <div class="row-between"><strong class="text-xs">${U.esc(iv.title)}</strong><span class="badge badge-accent tabular">${U.esc(U.fmtTime(iv.interviewDate))}</span></div>
          <div class="text-xs muted">${U.esc(iv.companyName)} · ${U.esc(iv.status)}</div>
        </button>`
      ).join("") : `<div class="empty-state">No interviews scheduled in the next 7 days.</div>`;

      $("plVacCount").textContent = String(plan.suitableVacancies.length);
      $("plVacList").innerHTML = plan.suitableVacancies.length ? plan.suitableVacancies.map(({ vacancy: v, match }) =>
        `<div class="surface-subtle list-card">
          <div class="row-between"><strong class="text-xs">${U.esc(v.jobTitle)}</strong><span class="${badgeClassForTone(match.tone)} tabular">${match.scorable ? `${match.score}%` : U.esc(match.label)}</span></div>
          <div class="text-xs muted">${U.esc(v.companyName)} · ${U.esc([v.location, v.workMode].filter(Boolean).join(" · "))}</div>
          <div class="row-between mt-1">
            <span class="text-xs muted">${match.isExpiringSoon ? `Due ${U.esc(U.fmtShortDate(v.deadline))}` : U.esc(v.status)}</span>
            <button class="btn btn-primary btn-sm vac-convert" data-vid="${U.esc(v.id)}">Apply →</button>
          </div>
        </div>`
      ).join("") : `<div class="empty-state span-2">Add open vacancies in the Vacancies tab to see matched applications here.</div>`;

      $("plPendingAppCount").textContent = String(plan.highPriorityApps.length);
      $("plPendingAppList").innerHTML = plan.highPriorityApps.length ? plan.highPriorityApps.map((ap) =>
        `<button class="surface-subtle list-card planner-open" data-kind="application" data-id="${U.esc(ap.id)}" style="text-align:left; cursor:pointer;">
          <div class="row-between"><strong class="text-xs">${U.esc(ap.title)}</strong><span class="badge badge-warning">${U.esc(ap.status)}</span></div>
          <div class="text-xs muted">${U.esc(ap.companyName)}${ap.followUpDate ? ` · Follow-up ${U.esc(U.fmtShortDate(ap.followUpDate))}` : ""}</div>
        </button>`
      ).join("") : `<div class="empty-state">No pending Saved/Screening/Assignment applications.</div>`;

      $("plVerifyCount").textContent = String(plan.contactsToVerify.length);
      $("plVerifyList").innerHTML = plan.contactsToVerify.length ? plan.contactsToVerify.map((it) =>
        `<button class="surface-subtle list-card planner-open" data-kind="${it.kind}" data-id="${U.esc(it.id)}" style="text-align:left; cursor:pointer;">
          <div class="row-between"><strong class="text-xs">${U.esc(it.name)}</strong><span class="badge badge-warning">${U.esc(it.status)}</span></div>
          <div class="text-xs muted">${U.esc(it.sub)} · ${it.kind === "contact" ? "HR Contact" : "Company"}</div>
        </button>`
      ).join("") : `<div class="empty-state">All active contacts are verified.</div>`;

      $("plRecCount").textContent = String(plan.newCompanies.length);
      $("plRecList").innerHTML = plan.newCompanies.length ? plan.newCompanies.map((r) => {
        const oppBadge = r.opportunityType === "Verified Vacancy" ? "badge-success" : (r.opportunityType === "Unverified Vacancy" ? "badge-warning" : "badge");
        return `<div class="surface-subtle list-card">
          <div class="row-between" style="align-items:flex-start;">
            <div>
              <strong class="text-xs">${U.esc(r.company.name)}</strong>
              <div class="text-xs muted">${U.esc([r.company.city, r.company.state].filter(Boolean).join(", "))} · ${U.esc(r.company.sector || r.company.industry || "")}</div>
            </div>
            <span class="badge badge-primary tabular">Score ${r.score}</span>
          </div>
          <div class="row-wrap text-xs">
            <span class="badge ${oppBadge}">${U.esc(r.opportunityType)}</span>
            <span class="badge">${U.esc(r.company.priority || "Medium")}</span>
            ${r.contactCount ? `<span class="badge">${r.contactCount} HR contact(s)</span>` : ""}
          </div>
          <div class="text-xs muted">${U.esc(r.reasons.slice(0, 3).join(" "))}</div>
          <div class="row-between"><span class="text-xs muted">${r.daysSinceContact === null ? "Never contacted" : `Last contacted ${r.daysSinceContact}d ago`}</span><button class="btn btn-sm open-detail" data-id="${U.esc(r.company.id)}">Open →</button></div>
        </div>`;
      }).join("") : `<div class="empty-state span-2">No additional uncontacted recommendations right now.</div>`;
    }

    /* ---------------- Candidate Profile & Match Weights Modal ---------------- */
    function renderWeightSliders() {
      const list = $("matchWeightsList");
      const total = Object.values(draftWeights).reduce((s, v) => s + Number(v || 0), 0);
      $("matchWeightsTotal").textContent = `Total weight: ${total}`;
      list.innerHTML = Object.keys(M.DEFAULT_MATCH_WEIGHTS).map((k) => {
        const val = Number(draftWeights[k] || 0);
        const pct = total > 0 ? Math.round((val / total) * 100) : 0;
        return `<div class="weight-row text-xs">
          <label for="mw-${k}" class="fw-600">${U.esc(WEIGHT_LABELS[k] || k)}</label>
          <input id="mw-${k}" class="mw-slider" data-wkey="${k}" type="range" min="0" max="50" step="1" value="${val}" />
          <span class="tabular muted" style="text-align:right;">${val} (${pct}%)</span>
        </div>`;
      }).join("");
    }

    function openCandidateModal() {
      const cand = getCandidate();
      draftWeights = Object.assign({}, getWeights());
      $("candEducation").value = cand.education || "";
      $("candExpYears").value = cand.experienceYears != null ? cand.experienceYears : 0;
      $("candQualifications").value = M.parseList(cand.qualifications).join(", ");
      $("candSkills").value = M.parseList(cand.skills).join(", ");
      $("candRoles").value = M.parseList(cand.preferredRoles).join(", ");
      $("candIndustries").value = M.parseList(cand.preferredIndustries).join(", ");
      $("candResumes").value = M.parseList(cand.resumeVersions).join(", ");
      $("candMinSalary").value = cand.minSalaryLpa != null ? cand.minSalaryLpa : "";
      $("candWeeklyGoal").value = Number(getStore().settings.weeklyGoal) || 30;

      const stdLocs = M.DEFAULT_LOCATIONS;
      const prefSet = new Set(M.parseList(cand.preferredLocations));
      $("candLocationsWrap").innerHTML = stdLocs.map((loc) =>
        `<label class="row"><input type="checkbox" class="cand-loc-cb" value="${U.esc(loc)}" ${prefSet.has(loc) ? "checked" : ""} /> ${U.esc(loc)}</label>`
      ).join("");
      const extras = M.parseList(cand.preferredLocations).filter((l) => !stdLocs.includes(l));
      $("candCustomLocs").value = extras.join(", ");

      const modes = new Set(M.parseList(cand.workModes));
      $("candModeOnsite").checked = modes.has("On-site");
      $("candModeHybrid").checked = modes.has("Hybrid");
      $("candModeRemote").checked = modes.has("Remote");

      renderWeightSliders();
      $("cmTabProfile").classList.add("active");
      $("cmTabWeights").classList.remove("active");
      $("cmPaneProfile").classList.remove("hidden");
      $("cmPaneWeights").classList.add("hidden");
      $("candidateModal").classList.remove("hidden");
    }

    async function saveCandidateModal() {
      const checkedLocs = [...document.querySelectorAll(".cand-loc-cb:checked")].map((cb) => cb.value);
      const customLocs = M.parseList($("candCustomLocs").value);
      const allLocs = [...new Set([...checkedLocs, ...customLocs])];
      const modes = [];
      if ($("candModeOnsite").checked) modes.push("On-site");
      if ($("candModeHybrid").checked) modes.push("Hybrid");
      if ($("candModeRemote").checked) modes.push("Remote");

      const minSalRaw = $("candMinSalary").value.trim();
      const before = Object.assign({}, getStore().settings);
      const next = Object.assign({}, before, {
        candidate: {
          education: U.safeStr($("candEducation").value.trim(), 200),
          experienceYears: Math.max(0, Number($("candExpYears").value) || 0),
          qualifications: M.parseList($("candQualifications").value).slice(0, 40),
          skills: M.parseList($("candSkills").value).slice(0, 80),
          preferredRoles: M.parseList($("candRoles").value).slice(0, 30),
          preferredIndustries: M.parseList($("candIndustries").value).slice(0, 30),
          preferredLocations: allLocs.slice(0, 40),
          workModes: modes.length ? modes : ["On-site", "Hybrid", "Remote"],
          resumeVersions: M.parseList($("candResumes").value).slice(0, 20),
          minSalaryLpa: minSalRaw ? Math.max(0, Number(minSalRaw)) : null
        },
        matchWeights: M.normalizeWeights(draftWeights),
        weeklyGoal: Math.max(1, Number($("candWeeklyGoal").value) || 30),
        locations: [...new Set([...M.DEFAULT_LOCATIONS, ...customLocs])].slice(0, 50)
      });
      await saveRecord("settings", next, before);
      $("candidateModal").classList.add("hidden");
      populateIntelOptions();
      renderAll();
      showToast("Candidate profile & match weights saved");
    }

    /* ---------------- Advanced Analytics Rendering ---------------- */
    function renderMiniBars(containerId, items, colorVar) {
      const maxVal = Math.max(1, ...items.map((x) => x.count));
      $(containerId).innerHTML = items.map((x) => {
        const h = x.count ? Math.max(8, Math.round((x.count / maxVal) * 100)) : 2;
        const lbl = x.key.length === 10 ? x.key.slice(5) : x.key.slice(2);
        return `<div class="mini-bar-col" title="${U.esc(x.key)}: ${x.count}">
          <span class="text-xs muted tabular" style="font-size:10px;">${x.count}</span>
          <div class="mini-bar-stick" style="height:${h}%; background:${x.count ? colorVar : "color-mix(in srgb, var(--foreground) 12%, transparent)"};"></div>
          <span class="text-xs muted tabular" style="font-size:10px;">${U.esc(lbl)}</span>
        </div>`;
      }).join("");
    }

    function renderAdvancedAnalytics() {
      const store = getStore();
      const ui = getUI();
      const adv = A.computeAdvancedAnalytics(
        { companies: store.companies, applications: store.applications, vacancies: store.vacancies, goals: { dailyGoal: store.settings.dailyGoal || 10, weeklyGoal: store.settings.weeklyGoal || 30 } },
        { dateFrom: ui.anDateFrom, dateTo: ui.anDateTo, location: ui.anLocation, sector: ui.anSector, jobRole: ui.anRole, channel: ui.anChannel, status: ui.anStatus }
      );

      const card = (label, value, sub, def, formula) =>
        `<div class="surface p-3 stack-sm" title="${U.esc(def + " | " + formula)}">
          <div class="text-xs muted">${U.esc(label)}</div>
          <div class="kpi-val tabular">${U.esc(String(value))}</div>
          <div class="metric-def">${U.esc(sub)}</div>
          <div class="metric-def">${U.esc(formula)}</div>
        </div>`;

      $("analyticsKpiGrid").innerHTML = [
        card("Total Applications", adv.totalApplications, "Filtered active apps", "Total non-archived job applications matching current filters.", "COUNT(applications)"),
        card("Response Rate", adv.responseRate.display, `${adv.responseRate.numerator} / ${adv.responseRate.denominator} contacted`, adv.responseRate.definition, adv.responseRate.formula),
        card("Interview Rate", adv.interviewConversionRate.display, `${adv.interviewConversionRate.numerator} / ${adv.interviewConversionRate.denominator} apps`, adv.interviewConversionRate.definition, adv.interviewConversionRate.formula),
        card("Offer Rate", adv.offerConversionRate.display, `${adv.offerConversionRate.numerator} / ${adv.offerConversionRate.denominator} apps`, adv.offerConversionRate.definition, adv.offerConversionRate.formula),
        card("Avg Response Time", adv.avgResponseTimeDays === null ? "N/A" : `${adv.avgResponseTimeDays}d`, `n=${adv.avgResponseTimeSample} with timestamps`, "Mean days between sentAt and repliedAt.", "AVG(repliedAt − sentAt)"),
        card("Follow-Up Effect.", adv.followUpEffectiveness.display, `${adv.followUpEffectiveness.numerator} / ${adv.followUpEffectiveness.denominator} followed up`, adv.followUpEffectiveness.definition, adv.followUpEffectiveness.formula)
      ].join("");

      const gp = adv.goalProgress;
      $("analyticsGoals").innerHTML = `
        <div class="stack-sm text-xs mb-2">
          <div class="row-between"><strong>Daily Outreach Goal</strong><span class="tabular">${gp.daily.actual} / ${gp.daily.target} (${gp.daily.pct}%)</span></div>
          <div class="progress-track"><div class="progress-fill" style="width:${gp.daily.pct}%; background:var(--success);"></div></div>
        </div>
        <div class="stack-sm text-xs">
          <div class="row-between"><strong>Weekly Goal (Outreach + Apps)</strong><span class="tabular">${gp.weekly.actual} / ${gp.weekly.target} (${gp.weekly.pct}%)</span></div>
          <div class="progress-track"><div class="progress-fill" style="width:${gp.weekly.pct}%; background:var(--primary);"></div></div>
          <div class="muted">This week: ${gp.weekly.outreach} outreach · ${gp.weekly.applications} applications</div>
        </div>`;

      $("analyticsChannelTable").innerHTML = adv.channelEffectiveness.map((ch) =>
        `<div class="stack-sm text-xs">
          <div class="row-between"><strong>${U.esc(ch.channel)}</strong><span class="tabular">${ch.replied} / ${ch.sent} (${U.esc(ch.rate.display)})</span></div>
          <div class="progress-track" style="height:7px;"><div class="progress-fill" style="width:${ch.rate.value || 0}%; background:${ch.channel === "WhatsApp" ? "var(--success)" : (ch.channel === "Email" ? "var(--primary)" : "var(--accent-2)")};"></div></div>
        </div>`
      ).join("");

      renderMiniBars("appsWeeklyChart", adv.applicationsByWeek, "var(--primary)");
      renderMiniBars("appsMonthlyChart", adv.applicationsByMonth, "var(--accent-2)");

      $("analyticsRoleChart").innerHTML = adv.applicationsByRole.length ? adv.applicationsByRole.map((g) =>
        `<div class="row-between text-xs" style="padding:4px 0; border-bottom:1px solid var(--card-border);">
          <span class="truncate">${U.esc(g.key)}</span>
          <span class="muted tabular">${g.total} app · ${g.interviews} int (${U.esc(g.interviewRate.display)})</span>
        </div>`
      ).join("") : `<div class="empty-state">No applications match current filters.</div>`;

      $("analyticsResumeChart").innerHTML = adv.resumePerformance.length ? adv.resumePerformance.map((g) =>
        `<div class="row-between text-xs" style="padding:4px 0; border-bottom:1px solid var(--card-border);">
          <span class="truncate">${U.esc(g.key)}</span>
          <span class="muted tabular">${g.total} app · ${g.interviews} int · ${g.offers} offer (${U.esc(g.interviewRate.display)})</span>
        </div>`
      ).join("") : `<div class="empty-state">No applications with resume version data yet.</div>`;

      const dq = adv.dataQuality;
      $("analyticsDataQuality").innerHTML = `<strong>Data Completeness:</strong> ${dq.missingReplyTimestamps} replied company record(s) missing sent/reply timestamps (excluded from avg response time) · ${dq.appsMissingResume} app(s) missing resume version · ${dq.appsMissingSalary} app(s) missing salary · ${dq.unverifiedVacancies} unverified vacancy record(s).`;
    }

    function bindIntelEvents() {
      const ui = getUI();
      $("btnCandidateProfile").addEventListener("click", openCandidateModal);
      $("btnPlannerOpenProfile").addEventListener("click", openCandidateModal);
      $("btnPlannerAddVac").addEventListener("click", () => openVacancyModal(null));
      $("btnVacAdd").addEventListener("click", () => openVacancyModal(null));
      $("btnVacImportCsv").addEventListener("click", () => $("vacCsvModal").classList.remove("hidden"));
      $("btnExportVacanciesCsv").addEventListener("click", exportVacanciesCsv);

      $("btnSaveCompanyView").addEventListener("click", () => saveCurrentView("companies"));
      $("btnSaveVacView").addEventListener("click", () => saveCurrentView("vacancies"));

      document.body.addEventListener("click", (e) => {
        const av = e.target.closest(".apply-saved-view");
        if (av) { applySavedView(av.dataset.viewId); return; }
        const dv = e.target.closest(".saved-view-del");
        if (dv) { deleteSavedView(dv.dataset.delView); return; }
        const ve = e.target.closest(".vac-edit");
        if (ve) { openVacancyModal(ve.dataset.vid); return; }
        const vc = e.target.closest(".vac-convert");
        if (vc) { convertVacancyToApp(vc.dataset.vid); return; }
        const po = e.target.closest(".planner-open");
        if (po) {
          if (po.dataset.kind === "company") openDetail(po.dataset.id);
          if (po.dataset.kind === "application") openAppModal(po.dataset.id);
          if (po.dataset.kind === "contact") openContactModal(po.dataset.id);
        }
      });

      // Vacancy filters
      let vacSearchTimer = null;
      $("vacSearchInput").addEventListener("input", (e) => {
        clearTimeout(vacSearchTimer);
        const val = e.target.value;
        vacSearchTimer = setTimeout(() => { ui.vacSearch = val; renderVacancies(); }, 120);
      });
      [["vacStatusFilter", "vacStatus"], ["vacModeFilter", "vacMode"], ["vacLocationFilter", "vacLocation"], ["vacSortBy", "vacSort"]].forEach(([id, key]) => {
        $(id).addEventListener("change", (e) => { ui[key] = e.target.value; renderVacancies(); });
      });
      $("btnVacArchived").addEventListener("click", () => { ui.vacArchived = !ui.vacArchived; renderVacancies(); });
      document.querySelectorAll("[data-vac-quick]").forEach((b) => b.addEventListener("click", () => {
        ui.vacQuick = ui.vacQuick === b.dataset.vacQuick ? "" : b.dataset.vacQuick;
        renderVacancies();
      }));
      $("btnVacResetFilters").addEventListener("click", () => {
        ui.vacSearch = ""; ui.vacStatus = "all"; ui.vacMode = "all"; ui.vacLocation = "all"; ui.vacQuick = ""; ui.vacSort = "match";
        $("vacSearchInput").value = ""; $("vacStatusFilter").value = "all"; $("vacModeFilter").value = "all"; $("vacLocationFilter").value = "all"; $("vacSortBy").value = "match";
        renderVacancies();
      });

      // Vacancy Modal live updates
      $("vmCompanySelect").addEventListener("change", (e) => {
        const comp = (getStore().companies || []).find((c) => c.id === e.target.value);
        if (comp) {
          if (!$("vmCompanyName").value.trim()) $("vmCompanyName").value = comp.name;
          if (!$("vmSector").value.trim()) $("vmSector").value = comp.sector || comp.industry || "";
          if (!$("vmLocation").value.trim()) $("vmLocation").value = comp.city || comp.district || "";
          if (!$("vmState").value.trim()) $("vmState").value = comp.state || "";
        }
        updateVacancyModalPreview();
      });
      ["vmJobTitle", "vmCompanyName", "vmStatus", "vmWorkMode", "vmLocation", "vmState", "vmQualification", "vmExperienceReq", "vmSalaryRange", "vmPublishedDate", "vmDeadline", "vmApplicationUrl", "vmRequiredSkills", "vmJobDescription"].forEach((id) => {
        $(id).addEventListener("input", updateVacancyModalPreview);
        $(id).addEventListener("change", updateVacancyModalPreview);
      });
      $("vmSaveBtn").addEventListener("click", saveVacancyModal);
      $("vmConvertBtn").addEventListener("click", () => editingVacancyId && convertVacancyToApp(editingVacancyId));
      $("vmArchiveBtn").addEventListener("click", async () => {
        const v = findVacancy(editingVacancyId); if (!v) return;
        const b = Object.assign({}, v); v.archived = !v.archived;
        await saveRecord("vacancies", v, b);
        $("vacancyModal").classList.add("hidden"); renderAll();
        showToast(v.archived ? "Vacancy archived" : "Vacancy restored");
      });
      $("vmDeleteBtn").addEventListener("click", () => {
        const v = findVacancy(editingVacancyId); if (!v) return;
        openConfirm("Remove vacancy?", `Remove "${v.jobTitle}" from your Vacancy Tracker?`, "Remove", async () => {
          const b = Object.assign({}, v); v.deletedAt = new Date().toISOString();
          await saveRecord("vacancies", v, b);
          $("vacancyModal").classList.add("hidden"); renderAll();
          showToast("Vacancy removed");
        });
      });

      // Vacancy CSV import
      $("btnDownloadVacCsvSample").addEventListener("click", () => {
        downloadFile(
          "jobTitle,companyName,requiredSkills,qualification,experienceReq,employmentType,workMode,location,state,sector,salaryRange,source,applicationUrl,publishedDate,deadline,status,jobDescription\n" +
          "Junior Data Analyst,Example Corp,\"SQL, Excel, Power BI\",Any Graduate,0-2 years,Full-time,Hybrid,Bengaluru,Karnataka,IT,4-6 LPA,Company Careers,https://example.com/jobs/1,2026-12-28,2027-01-15,Open,\"Reporting and analytics role\"",
          "vacancies_import_sample.csv",
          "text/csv;charset=utf-8;"
        );
      });
      $("vacCsvFileInput").addEventListener("change", (e) => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 3 * 1024 * 1024) { showToast("CSV exceeds 3 MB limit"); return; }
        const r = new FileReader();
        r.onload = () => { $("vacCsvPasteBox").value = String(r.result || ""); buildVacCsvPreview($("vacCsvPasteBox").value); };
        r.readAsText(f);
      });
      $("btnParseVacCsvPreview").addEventListener("click", () => buildVacCsvPreview($("vacCsvPasteBox").value));
      $("btnConfirmVacCsvImport").addEventListener("click", commitVacCsvImport);

      // Candidate modal
      $("cmTabProfile").addEventListener("click", () => {
        $("cmTabProfile").classList.add("active"); $("cmTabWeights").classList.remove("active");
        $("cmPaneProfile").classList.remove("hidden"); $("cmPaneWeights").classList.add("hidden");
      });
      $("cmTabWeights").addEventListener("click", () => {
        $("cmTabWeights").classList.add("active"); $("cmTabProfile").classList.remove("active");
        $("cmPaneWeights").classList.remove("hidden"); $("cmPaneProfile").classList.add("hidden");
      });
      $("matchWeightsList").addEventListener("input", (e) => {
        if (!e.target.classList.contains("mw-slider")) return;
        draftWeights[e.target.dataset.wkey] = Number(e.target.value) || 0;
        renderWeightSliders();
      });
      $("btnResetMatchWeights").addEventListener("click", () => {
        draftWeights = Object.assign({}, M.DEFAULT_MATCH_WEIGHTS);
        renderWeightSliders();
      });
      $("btnSaveCandidate").addEventListener("click", saveCandidateModal);

      // Analytics filters
      [["anDateFrom", "anDateFrom"], ["anDateTo", "anDateTo"], ["anLocation", "anLocation"], ["anSector", "anSector"], ["anChannel", "anChannel"], ["anStatus", "anStatus"]].forEach(([id, key]) => {
        $(id).addEventListener("change", (e) => { ui[key] = e.target.value; renderAdvancedAnalytics(); });
      });
      let roleTimer = null;
      $("anRole").addEventListener("input", (e) => {
        clearTimeout(roleTimer);
        const val = e.target.value;
        roleTimer = setTimeout(() => { ui.anRole = val; renderAdvancedAnalytics(); }, 150);
      });
      $("btnAnalyticsReset").addEventListener("click", () => {
        ui.anDateFrom = ""; ui.anDateTo = ""; ui.anLocation = "all"; ui.anSector = "all"; ui.anRole = ""; ui.anChannel = "all"; ui.anStatus = "all";
        $("anDateFrom").value = ""; $("anDateTo").value = ""; $("anLocation").value = "all"; $("anSector").value = "all"; $("anRole").value = ""; $("anChannel").value = "all"; $("anStatus").value = "all";
        renderAdvancedAnalytics();
      });
    }

    return {
      activeVacancies,
      findVacancy,
      getCandidate,
      getWeights,
      populateIntelOptions,
      renderSavedViews,
      renderVacancies,
      renderPlanner,
      renderAdvancedAnalytics,
      openVacancyModal,
      openCandidateModal,
      bindIntelEvents
    };
  }

  global.CRMIntelUI = { createController };
})(window);
