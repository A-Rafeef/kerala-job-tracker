/**
 * Pure Analytics & Outreach State-Consistency Module
 * Shared by UI, bulk actions, Kanban, and automated tests.
 */
(function (global) {
  "use strict";

  const ACTION_LABELS = {
    waSent: ["WhatsApp message sent", "WhatsApp sent unmarked", "wa"],
    waReplied: ["Reply received", "Reply unmarked", "reply"],
    emailSent: ["Email sent", "Email sent unmarked", "mail"],
    called: ["Phone call logged", "Call unmarked", "call"],
    cvSent: ["CV sent", "CV unmarked", "info"],
    interviewSet: ["Interview scheduled", "Interview unmarked", "app"]
  };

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

  function primaryLocationLabel(c) {
    if (c.state && c.state !== "Kerala") return c.state;
    return (c.district || c.city || c.country || "Other").split("/")[0].trim();
  }

  function isFollowUpDue(c, today = todayISO()) {
    if (!c.followUpDate || c.archived || c.stage === "Rejected / Closed" || c.stage === "Offer") return false;
    return c.followUpDate <= today;
  }

  function isContacted(c) {
    return !!(c.waSent || c.emailSent || c.called || (c.stage && c.stage !== "Not Contacted"));
  }

  function isAwaiting(c) {
    return !!(c.waSent || c.emailSent) && !c.waReplied && !["Replied", "Interview / Call", "Offer", "Rejected / Closed"].includes(c.stage);
  }

  function isStale(c) {
    if (!isAwaiting(c)) return false;
    const sentAt = c.waSentAt || c.emailSentAt;
    return !!(sentAt && daysSince(sentAt) >= 3);
  }

  function needsVerify(c) {
    return c.verificationStatus === "Needs Review" || (c.verifyFlag && !c.verified);
  }

  /**
   * Single source of truth for toggling an outreach action flag on a company.
   * Ensures flags, timestamps, stage transitions, and default follow-ups stay consistent.
   */
  function applyActionToggle(company, act, forceValue = null, nowISO = new Date().toISOString()) {
    if (!ACTION_LABELS[act]) return { changed: false };
    const nextVal = forceValue === null ? !company[act] : !!forceValue;
    if (company[act] === nextVal && forceValue !== null) return { changed: false };
    const [onMsg, offMsg, type] = ACTION_LABELS[act];
    const baseDate = dateKey(nowISO) || todayISO();
    const addDays = (days) => {
      const d = new Date(baseDate + "T00:00:00");
      d.setDate(d.getDate() + days);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    };

    company[act] = nextVal;
    company[act + "At"] = nextVal ? nowISO : "";

    if (nextVal) {
      if (act === "waSent" && company.stage === "Not Contacted") {
        company.stage = "Message Sent";
        if (!company.followUpDate) company.followUpDate = addDays(3);
      } else if (act === "emailSent" && company.stage === "Not Contacted") {
        company.stage = "Email Sent";
        if (!company.followUpDate) company.followUpDate = addDays(4);
      } else if (act === "waReplied" && ["Not Contacted", "Message Sent", "Email Sent", "No Reply"].includes(company.stage)) {
        company.stage = "Replied";
      } else if (act === "interviewSet" && !["Offer", "Rejected / Closed"].includes(company.stage)) {
        company.stage = "Interview / Call";
      }
    } else {
      // Keep stage consistent when unchecking the defining action
      if (act === "waSent" && company.stage === "Message Sent") {
        company.stage = company.emailSent ? "Email Sent" : "Not Contacted";
      } else if (act === "emailSent" && company.stage === "Email Sent") {
        company.stage = company.waSent ? "Message Sent" : "Not Contacted";
      } else if (act === "waReplied" && company.stage === "Replied") {
        company.stage = company.waSent ? "Message Sent" : (company.emailSent ? "Email Sent" : "Not Contacted");
      } else if (act === "interviewSet" && company.stage === "Interview / Call") {
        company.stage = company.waReplied ? "Replied" : (company.waSent ? "Message Sent" : (company.emailSent ? "Email Sent" : "Not Contacted"));
      }
    }

    return {
      changed: true,
      nextVal,
      logText: nextVal ? onMsg : offMsg,
      logType: nextVal ? type : "info"
    };
  }

  /**
   * Single source of truth for stage changes across row dropdowns, drawer, Kanban, and bulk updates.
   */
  function applyStageTransition(company, newStage, nowISO = new Date().toISOString()) {
    if (!company || company.stage === newStage) return { changed: false };
    const oldStage = company.stage;
    const baseDate = dateKey(nowISO) || todayISO();
    const addDays = (days) => {
      const d = new Date(baseDate + "T00:00:00");
      d.setDate(d.getDate() + days);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    };

    company.stage = newStage;
    if (newStage === "Not Contacted") {
      company.waSent = false; company.waSentAt = "";
      company.emailSent = false; company.emailSentAt = "";
      company.waReplied = false; company.waRepliedAt = "";
      company.interviewSet = false; company.interviewSetAt = "";
      company.followUpDate = "";
    } else if (newStage === "Message Sent") {
      if (!company.waSent) { company.waSent = true; company.waSentAt = nowISO; }
      if (!company.followUpDate) company.followUpDate = addDays(3);
    } else if (newStage === "Email Sent") {
      if (!company.emailSent) { company.emailSent = true; company.emailSentAt = nowISO; }
      if (!company.followUpDate) company.followUpDate = addDays(4);
    } else if (newStage === "Replied") {
      if (!company.waReplied) { company.waReplied = true; company.waRepliedAt = nowISO; }
    } else if (newStage === "Interview / Call") {
      if (!company.interviewSet) { company.interviewSet = true; company.interviewSetAt = nowISO; }
      if (!company.waReplied) { company.waReplied = true; company.waRepliedAt = nowISO; }
    } else if (newStage === "Offer") {
      if (!company.waReplied) { company.waReplied = true; company.waRepliedAt = nowISO; }
      company.followUpDate = "";
    } else if (newStage === "Rejected / Closed") {
      company.followUpDate = "";
    }

    return {
      changed: true,
      oldStage,
      newStage,
      logText: `Stage: ${oldStage} → ${newStage}`,
      logType: newStage === "Replied" ? "reply" : (newStage === "Interview / Call" || newStage === "Offer" ? "app" : "info")
    };
  }

  function getBatchIds(companies, goal = 10) {
    return companies
      .filter((c) => !c.deletedAt && !c.archived && !isContacted(c) && !needsVerify(c))
      .sort((a, b) => {
        const sc = (x) => (x.waStatus === "Official WhatsApp" ? 10 : 0) + (x.isHrEmail ? 6 : 0) + (x.group === "wa" ? 3 : 0);
        return sc(b) - sc(a) || (a.sl || 9999) - (b.sl || 9999);
      })
      .slice(0, goal)
      .map((c) => c.id);
  }

  function computeKPIs(activeCompanies, activeApps, today = todayISO()) {
    const total = activeCompanies.length;
    const waTotal = activeCompanies.filter((c) => c.group === "wa").length;
    const stageCounts = {};
    let contacted = 0, awaiting = 0, stale = 0, replied = 0, followupsDue = 0, verifyCount = 0, todayCount = 0;
    const sentDays = new Set();

    activeCompanies.forEach((c) => {
      stageCounts[c.stage] = (stageCounts[c.stage] || 0) + 1;
      if (isContacted(c)) contacted++;
      if (isAwaiting(c)) awaiting++;
      if (isStale(c)) stale++;
      if (c.waReplied || ["Replied", "Interview / Call", "Offer"].includes(c.stage)) replied++;
      if (isFollowUpDue(c, today)) followupsDue++;
      if (needsVerify(c)) verifyCount++;

      const dates = [dateKey(c.waSentAt), dateKey(c.emailSentAt), dateKey(c.calledAt)].filter(Boolean);
      if (dates.includes(today)) todayCount++;
      dates.forEach((d) => sentDays.add(d));
    });

    const appInterviews = activeApps.filter((a) => a.status === "Interview" || a.status === "Offer").length;
    activeApps.forEach((a) => {
      if (a.followUpDate && a.followUpDate <= today && !["Offer", "Rejected", "Withdrawn"].includes(a.status)) followupsDue++;
    });

    let streak = 0;
    for (let i = 0; i < 60; i++) {
      const d = new Date(today + "T00:00:00");
      d.setDate(d.getDate() - i);
      const dk = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      if (sentDays.has(dk)) streak++;
      else if (i === 0) continue;
      else break;
    }

    return {
      total,
      waTotal,
      nowaTotal: total - waTotal,
      contacted,
      contactedPct: total ? Math.round((contacted / total) * 100) : 0,
      awaiting,
      stale,
      replied,
      replyRate: contacted ? Math.round((replied / contacted) * 100) : 0,
      appCount: activeApps.length,
      appInterviews,
      followupsDue,
      verifyCount,
      todayCount,
      streak,
      stageCounts
    };
  }

  function computeWeeklySeries(activeCompanies, today = todayISO()) {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(today + "T00:00:00");
      dt.setDate(dt.getDate() - i);
      const dk = dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
      days.push({ key: dk, label: dt.toLocaleDateString("en-IN", { weekday: "short" }), sent: 0, replied: 0 });
    }
    const dayMap = Object.fromEntries(days.map((d) => [d.key, d]));
    activeCompanies.forEach((c) => {
      const sk = dateKey(c.waSentAt || c.emailSentAt);
      if (sk && dayMap[sk]) dayMap[sk].sent++;
      const rk = dateKey(c.waRepliedAt);
      if (rk && dayMap[rk]) dayMap[rk].replied++;
    });
    return days;
  }

  function computeGroupedStats(activeCompanies, keyFn) {
    const map = {};
    activeCompanies.forEach((c) => {
      const k = keyFn(c) || "Other";
      if (!map[k]) map[k] = { key: k, total: 0, done: 0 };
      map[k].total++;
      if (isContacted(c)) map[k].done++;
    });
    return Object.values(map).sort((a, b) => b.total - a.total);
  }

  function rateMetric(numerator, denominator, definition, formula) {
    const num = Number(numerator) || 0;
    const den = Number(denominator) || 0;
    const value = den > 0 ? Math.round((num / den) * 1000) / 10 : null;
    return {
      numerator: num,
      denominator: den,
      value,
      display: value === null ? "N/A" : `${value}%`,
      definition,
      formula
    };
  }

  function isoWeekKey(dateStr) {
    const dk = dateKey(dateStr);
    if (!dk) return "";
    const d = new Date(dk + "T00:00:00");
    if (isNaN(d)) return "";
    const day = (d.getDay() + 6) % 7; // Monday = 0
    d.setDate(d.getDate() - day);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function monthKey(dateStr) {
    const dk = dateKey(dateStr);
    return dk ? dk.slice(0, 7) : "";
  }

  /**
   * Advanced analytics computed strictly from actual application, company, and vacancy records.
   * Every rate clearly exposes numerator, denominator, definition, and formula.
   * Zero denominators return value: null / display: "N/A".
   */
  function computeAdvancedAnalytics(data, filters = {}, today = todayISO()) {
    const f = filters || {};
    const dateFrom = f.dateFrom || "";
    const dateTo = f.dateTo || "";
    const locFilter = f.location && f.location !== "all" ? String(f.location).toLowerCase() : "";
    const secFilter = f.sector && f.sector !== "all" ? String(f.sector).toLowerCase() : "";
    const roleFilter = f.jobRole && f.jobRole !== "all" ? String(f.jobRole).toLowerCase().trim() : "";
    const chFilter = f.channel && f.channel !== "all" ? String(f.channel).toLowerCase() : "";
    const statusFilter = f.status && f.status !== "all" ? String(f.status).toLowerCase() : "";

    const rawCos = (data && Array.isArray(data.companies) ? data.companies : []).filter((c) => c && !c.deletedAt && !c.archived);
    const rawApps = (data && Array.isArray(data.applications) ? data.applications : []).filter((a) => a && !a.deletedAt && !a.archived);
    const rawVacs = (data && Array.isArray(data.vacancies) ? data.vacancies : []).filter((v) => v && !v.deletedAt && !v.archived);
    const goals = (data && data.goals) || {};
    const dailyGoal = Number(goals.dailyGoal) || 10;
    const weeklyGoal = Number(goals.weeklyGoal) || 30;

    const compById = Object.fromEntries(rawCos.map((c) => [c.id, c]));

    const inDateRange = (iso) => {
      if (!dateFrom && !dateTo) return true;
      const dk = dateKey(iso);
      if (!dk) return false;
      if (dateFrom && dk < dateFrom) return false;
      if (dateTo && dk > dateTo) return false;
      return true;
    };

    const matchesCoFilter = (c) => {
      if (locFilter) {
        const locStr = `${c.state || ""} ${c.district || ""} ${c.city || ""}`.toLowerCase();
        if (!locStr.includes(locFilter)) return false;
      }
      if (secFilter && String(c.sector || c.industry || "").toLowerCase() !== secFilter) return false;
      if (chFilter) {
        if (chFilter === "whatsapp" && !c.waSent) return false;
        if (chFilter === "email" && !c.emailSent) return false;
        if (chFilter === "call" && !c.called) return false;
        if (!["whatsapp", "email", "call"].includes(chFilter)) return false;
      }
      if ((dateFrom || dateTo) && !inDateRange(c.waSentAt || c.emailSentAt || c.calledAt || c.updatedAt)) return false;
      return true;
    };

    const companies = rawCos.filter(matchesCoFilter);

    const applications = rawApps.filter((a) => {
      const comp = compById[a.companyId] || {};
      const appDate = a.appliedDate || a.updatedAt || "";
      if ((dateFrom || dateTo) && !inDateRange(appDate)) return false;
      if (locFilter) {
        const locStr = `${a.location || ""} ${comp.state || ""} ${comp.district || ""} ${comp.city || ""}`.toLowerCase();
        if (!locStr.includes(locFilter)) return false;
      }
      if (secFilter) {
        const sec = String(a.sector || comp.sector || comp.industry || "").toLowerCase();
        if (sec !== secFilter) return false;
      }
      if (roleFilter && !String(a.jobTitle || "").toLowerCase().includes(roleFilter)) return false;
      if (chFilter && !String(a.channel || "").toLowerCase().includes(chFilter)) return false;
      if (statusFilter && String(a.status || "").toLowerCase() !== statusFilter) return false;
      return true;
    });

    // Outreach response & channel metrics
    const contactedCos = companies.filter(isContacted);
    const repliedCos = contactedCos.filter((c) => c.waReplied || ["Replied", "Interview / Call", "Offer"].includes(c.stage));
    const responseRate = rateMetric(
      repliedCos.length,
      contactedCos.length,
      "Share of contacted companies that replied or progressed to Interview/Offer.",
      "Replied Companies ÷ Contacted Companies"
    );

    // Application conversion rates
    const totalApplications = applications.length;
    const interviewApps = applications.filter((a) => ["Interview", "Offer"].includes(a.status));
    const offerApps = applications.filter((a) => a.status === "Offer");
    const interviewConversionRate = rateMetric(
      interviewApps.length,
      totalApplications,
      "Share of filtered applications that reached Interview or Offer.",
      "(Interview + Offer Applications) ÷ Total Applications"
    );
    const offerConversionRate = rateMetric(
      offerApps.length,
      totalApplications,
      "Share of filtered applications that resulted in an Offer.",
      "Offer Applications ÷ Total Applications"
    );

    // Average response time (strictly from records with both sentAt & repliedAt timestamps)
    const responseDeltas = [];
    companies.forEach((c) => {
      const sent = c.waSentAt || c.emailSentAt;
      const rep = c.waRepliedAt;
      if (!sent || !rep) return;
      const sd = new Date(sent);
      const rd = new Date(rep);
      if (isNaN(sd) || isNaN(rd) || rd < sd) return;
      responseDeltas.push((rd.getTime() - sd.getTime()) / 86400000);
    });
    const avgResponseTimeDays = responseDeltas.length
      ? Math.round((responseDeltas.reduce((s, v) => s + v, 0) / responseDeltas.length) * 10) / 10
      : null;

    // WhatsApp vs Email effectiveness (strictly from explicit sent/reply flags)
    const waSentCos = companies.filter((c) => c.waSent);
    const waRepliedCos = waSentCos.filter((c) => c.waReplied);
    const emailSentCos = companies.filter((c) => c.emailSent);
    const emailRepliedCos = emailSentCos.filter((c) => c.waReplied || ["Replied", "Interview / Call", "Offer"].includes(c.stage));
    const callCos = companies.filter((c) => c.called);
    const callRepliedCos = callCos.filter((c) => c.waReplied || ["Interview / Call", "Offer"].includes(c.stage));

    const channelEffectiveness = [
      { channel: "WhatsApp", sent: waSentCos.length, replied: waRepliedCos.length, rate: rateMetric(waRepliedCos.length, waSentCos.length, "WhatsApp reply rate.", "WA Replied ÷ WA Sent") },
      { channel: "Email", sent: emailSentCos.length, replied: emailRepliedCos.length, rate: rateMetric(emailRepliedCos.length, emailSentCos.length, "Email reply/progression rate.", "Progressed Email Companies ÷ Email Sent") },
      { channel: "Phone Call", sent: callCos.length, replied: callRepliedCos.length, rate: rateMetric(callRepliedCos.length, callCos.length, "Call response/progression rate.", "Progressed Called Companies ÷ Called") }
    ];

    // Follow-up effectiveness
    const followUpSetCos = contactedCos.filter((c) => Boolean(c.followUpDate) || c.stage === "Follow-Up Needed");
    const followUpRepliedCos = followUpSetCos.filter((c) => c.waReplied || ["Replied", "Interview / Call", "Offer"].includes(c.stage));
    const followUpEffectiveness = rateMetric(
      followUpRepliedCos.length,
      followUpSetCos.length,
      "Share of contacted companies with a follow-up scheduled/flagged that replied or progressed.",
      "Progressed Follow-Up Companies ÷ Follow-Up Companies"
    );

    // Applications by week (last 8 weeks) & by month (last 6 months)
    const weekMap = {};
    for (let i = 7; i >= 0; i--) {
      const d = new Date(today + "T00:00:00");
      d.setDate(d.getDate() - i * 7);
      const wk = isoWeekKey(d.toISOString());
      if (wk) weekMap[wk] = 0;
    }
    applications.forEach((a) => {
      const wk = isoWeekKey(a.appliedDate || a.updatedAt);
      if (wk) weekMap[wk] = (weekMap[wk] || 0) + 1;
    });
    const applicationsByWeek = Object.keys(weekMap).sort().slice(-8).map((k) => ({ key: k, count: weekMap[k] }));

    const monthMap = {};
    for (let i = 5; i >= 0; i--) {
      const d = new Date(today + "T00:00:00");
      d.setMonth(d.getMonth() - i);
      const mk = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      monthMap[mk] = 0;
    }
    applications.forEach((a) => {
      const mk = monthKey(a.appliedDate || a.updatedAt);
      if (mk) monthMap[mk] = (monthMap[mk] || 0) + 1;
    });
    const applicationsByMonth = Object.keys(monthMap).sort().slice(-6).map((k) => ({ key: k, count: monthMap[k] }));

    // Breakdown helper for applications
    const groupApps = (keyFn) => {
      const m = {};
      applications.forEach((a) => {
        const k = String(keyFn(a) || "Unspecified").trim() || "Unspecified";
        if (!m[k]) m[k] = { key: k, total: 0, interviews: 0, offers: 0 };
        m[k].total++;
        if (["Interview", "Offer"].includes(a.status)) m[k].interviews++;
        if (a.status === "Offer") m[k].offers++;
      });
      return Object.values(m).map((g) => Object.assign(g, {
        interviewRate: rateMetric(g.interviews, g.total, "Interview conversion", "Interviews ÷ Total")
      })).sort((a, b) => b.total - a.total);
    };

    const applicationsByRole = groupApps((a) => a.jobTitle || "Unspecified");
    const applicationsByLocation = groupApps((a) => {
      const comp = compById[a.companyId];
      return a.location || (comp ? primaryLocationLabel(comp) : "Unspecified");
    });

    // Sector-wise performance (combines outreach + applications)
    const secMap = {};
    companies.forEach((c) => {
      const k = c.sector || c.industry || "Other";
      if (!secMap[k]) secMap[k] = { key: k, companies: 0, contacted: 0, replied: 0, applications: 0, interviews: 0 };
      secMap[k].companies++;
      if (isContacted(c)) secMap[k].contacted++;
      if (c.waReplied || ["Replied", "Interview / Call", "Offer"].includes(c.stage)) secMap[k].replied++;
    });
    applications.forEach((a) => {
      const comp = compById[a.companyId];
      const k = a.sector || (comp ? (comp.sector || comp.industry) : "") || "Other";
      if (!secMap[k]) secMap[k] = { key: k, companies: 0, contacted: 0, replied: 0, applications: 0, interviews: 0 };
      secMap[k].applications++;
      if (["Interview", "Offer"].includes(a.status)) secMap[k].interviews++;
    });
    const sectorPerformance = Object.values(secMap).map((s) => Object.assign(s, {
      replyRate: rateMetric(s.replied, s.contacted, "Sector reply rate", "Replied ÷ Contacted")
    })).sort((a, b) => (b.applications + b.contacted) - (a.applications + a.contacted) || b.companies - a.companies);

    const resumePerformance = groupApps((a) => a.resumeVersion || "Not specified");

    // Daily & weekly goal progress (unfiltered active outreach + applications)
    const currentWeekKey = isoWeekKey(today);
    let dailyActions = 0;
    let weeklyActions = 0;
    rawCos.forEach((c) => {
      const dates = [dateKey(c.waSentAt), dateKey(c.emailSentAt), dateKey(c.calledAt)].filter(Boolean);
      if (dates.includes(today)) dailyActions++;
      if (dates.some((dk) => isoWeekKey(dk) === currentWeekKey)) weeklyActions++;
    });
    const weeklyAppsCount = rawApps.filter((a) => isoWeekKey(a.appliedDate || a.updatedAt) === currentWeekKey).length;

    const goalProgress = {
      daily: { actual: dailyActions, target: dailyGoal, pct: dailyGoal > 0 ? Math.min(100, Math.round((dailyActions / dailyGoal) * 100)) : 0 },
      weekly: { actual: weeklyActions + weeklyAppsCount, outreach: weeklyActions, applications: weeklyAppsCount, target: weeklyGoal, pct: weeklyGoal > 0 ? Math.min(100, Math.round(((weeklyActions + weeklyAppsCount) / weeklyGoal) * 100)) : 0 }
    };

    // Data quality transparency
    const dataQuality = {
      missingReplyTimestamps: repliedCos.filter((c) => !(c.waSentAt || c.emailSentAt) || !c.waRepliedAt).length,
      appsMissingResume: applications.filter((a) => !a.resumeVersion).length,
      appsMissingSalary: applications.filter((a) => !a.salaryInfo).length,
      unverifiedVacancies: rawVacs.filter((v) => v.status === "Unverified").length
    };

    return {
      totalApplications,
      contactedCount: contactedCos.length,
      repliedCount: repliedCos.length,
      responseRate,
      interviewConversionRate,
      offerConversionRate,
      avgResponseTimeDays,
      avgResponseTimeSample: responseDeltas.length,
      channelEffectiveness,
      followUpEffectiveness,
      applicationsByWeek,
      applicationsByMonth,
      applicationsByRole,
      applicationsByLocation,
      sectorPerformance,
      resumePerformance,
      goalProgress,
      dataQuality
    };
  }

  global.CRMAnalytics = {
    ACTION_LABELS,
    todayISO,
    dateKey,
    daysSince,
    primaryLocationLabel,
    isFollowUpDue,
    isContacted,
    isAwaiting,
    isStale,
    needsVerify,
    applyActionToggle,
    applyStageTransition,
    getBatchIds,
    computeKPIs,
    computeWeeklySeries,
    computeGroupedStats,
    rateMetric,
    computeAdvancedAnalytics
  };
})(window);
