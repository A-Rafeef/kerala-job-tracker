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
    computeGroupedStats
  };
})(window);
