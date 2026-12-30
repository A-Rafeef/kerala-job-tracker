/**
 * Explainable Rule-Based Job Matching, Company Recommendations & Daily Planner
 * Zero paid AI APIs. All scores reflect rule-based compatibility against the
 * configured candidate profile — NOT the probability of being hired.
 */
(function (global) {
  "use strict";

  const DEFAULT_LOCATIONS = [
    "Kerala",
    "Karnataka",
    "Tamil Nadu",
    "Telangana",
    "Andhra Pradesh",
    "Maharashtra",
    "Delhi NCR",
    "Other India",
    "Remote"
  ];

  const DEFAULT_CANDIDATE = {
    education: "",
    qualifications: [],
    skills: [],
    experienceYears: 0,
    preferredRoles: [],
    preferredIndustries: [],
    preferredLocations: ["Kerala", "Karnataka", "Tamil Nadu", "Telangana", "Remote"],
    workModes: ["On-site", "Hybrid", "Remote"],
    resumeVersions: [],
    minSalaryLpa: null
  };

  const DEFAULT_MATCH_WEIGHTS = {
    skills: 30,
    role: 20,
    qualification: 12,
    experience: 12,
    location: 10,
    workMode: 6,
    freshness: 5,
    eligibility: 5
  };

  const DISCLAIMER = "Compatibility score reflects rule-based profile fit from available vacancy data — not the probability of securing a job.";

  function todayISO(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function daysBetween(fromIso, toIso) {
    if (!fromIso) return null;
    const f = new Date(String(fromIso).length === 10 ? fromIso + "T00:00:00" : fromIso);
    const t = new Date(String(toIso).length === 10 ? toIso + "T00:00:00" : toIso);
    if (isNaN(f) || isNaN(t)) return null;
    return Math.floor((t.getTime() - f.getTime()) / 86400000);
  }

  function parseList(val) {
    if (Array.isArray(val)) return val.map((x) => String(x || "").trim()).filter(Boolean);
    return String(val || "")
      .split(/[,;\n|]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  function normToken(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9+#./\s-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeWeights(custom) {
    const out = {};
    let total = 0;
    Object.keys(DEFAULT_MATCH_WEIGHTS).forEach((k) => {
      const raw = custom && custom[k] != null ? Number(custom[k]) : DEFAULT_MATCH_WEIGHTS[k];
      const v = isFinite(raw) && raw >= 0 ? raw : DEFAULT_MATCH_WEIGHTS[k];
      out[k] = v;
      total += v;
    });
    if (total <= 0) return Object.assign({}, DEFAULT_MATCH_WEIGHTS);
    return out;
  }

  function parseSalaryMaxLpa(text) {
    const s = String(text || "").toLowerCase().replace(/,/g, "");
    if (!s) return null;
    const nums = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => isFinite(n));
    if (!nums.length) return null;
    const maxVal = Math.max(...nums);
    if (s.includes("lpa") || s.includes("lakh") || s.includes("lac")) return maxVal;
    if (s.includes("month") || s.includes("/mo") || s.includes("pm")) return Math.round(((maxVal * 12) / 100000) * 100) / 100;
    if (maxVal >= 100000) return Math.round((maxVal / 100000) * 100) / 100;
    if (maxVal >= 10000) return Math.round(((maxVal * 12) / 100000) * 100) / 100;
    return maxVal;
  }

  function parseExperienceRange(text) {
    const s = String(text || "").toLowerCase();
    if (!s) return null;
    if (/\b(fresher|freshers|entry\s*level|0\s*years|no\s*experience|intern)\b/.test(s)) {
      const range = s.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/);
      if (range) return { min: Number(range[1]), max: Number(range[2]) };
      return { min: 0, max: 1 };
    }
    const range = s.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/);
    if (range) return { min: Number(range[1]), max: Number(range[2]) };
    const plus = s.match(/(\d+(?:\.\d+)?)\s*\+/);
    if (plus) return { min: Number(plus[1]), max: null };
    const single = s.match(/(\d+(?:\.\d+)?)\s*(?:yr|yrs|year|years)/);
    if (single) return { min: Number(single[1]), max: Number(single[1]) + 2 };
    return null;
  }

  function skillMatches(reqSkill, candSkillsNorm) {
    const req = normToken(reqSkill);
    if (!req) return false;
    return candSkillsNorm.some((cs) => {
      if (cs === req) return true;
      if (cs.length >= 3 && req.length >= 3 && (cs.includes(req) || req.includes(cs))) return true;
      return false;
    });
  }

  function evaluateVacancyMatch(vacancy, candidateInput, customWeights, today = todayISO()) {
    const cand = Object.assign({}, DEFAULT_CANDIDATE, candidateInput || {});
    const weights = normalizeWeights(customWeights);
    const v = vacancy || {};

    const reqSkills = parseList(v.requiredSkills);
    const candSkills = parseList(cand.skills);
    const candSkillsNorm = candSkills.map(normToken).filter(Boolean);

    const hasTitle = Boolean(String(v.jobTitle || "").trim());
    const hasSkills = reqSkills.length > 0;
    const hasQual = Boolean(String(v.qualification || "").trim());
    const hasExp = Boolean(String(v.experienceReq || "").trim());
    const hasDesc = String(v.jobDescription || "").trim().length >= 20;
    const hasLoc = Boolean(String(v.location || v.state || v.workMode || "").trim());

    const signals = [hasSkills, hasQual, hasExp, hasDesc].filter(Boolean).length;
    const completenessPct = Math.round(([hasTitle, hasSkills, hasQual, hasExp, hasDesc, hasLoc].filter(Boolean).length / 6) * 100);

    const warnings = [];
    const reasons = [];
    const matchedSkills = [];
    const missingSkills = [];

    const status = String(v.status || "Unverified");
    const deadlineDiff = v.deadline ? daysBetween(today, v.deadline) : null;
    const isExpired = status === "Expired" || status === "Closed" || (deadlineDiff !== null && deadlineDiff < 0);
    const isExpiringSoon = !isExpired && deadlineDiff !== null && deadlineDiff >= 0 && deadlineDiff <= 5;
    const pubAge = v.publishedDate ? daysBetween(v.publishedDate, today) : null;
    const isRecent = pubAge !== null && pubAge >= 0 && pubAge <= 7;

    if (status === "Expired" || status === "Closed") warnings.push(`Vacancy status is ${status}.`);
    else if (deadlineDiff !== null && deadlineDiff < 0) warnings.push(`Application deadline passed (${v.deadline}).`);
    else if (isExpiringSoon) warnings.push(`Deadline in ${deadlineDiff === 0 ? "today" : deadlineDiff + " day(s)"} (${v.deadline}).`);
    if (status === "Unverified") warnings.push("Vacancy is unverified — confirm directly before applying.");

    // Insufficient-data guard: never assign unsupported scores when vacancy lacks core info
    if (!hasTitle || signals < 2) {
      warnings.push("Insufficient vacancy details (add at least two of: required skills, qualification, experience, or job description).");
      return {
        scorable: false,
        score: null,
        label: "Insufficient Data",
        tone: "muted",
        dataCompleteness: completenessPct,
        matchedSkills,
        missingSkills,
        warnings,
        reasons: ["Add required skills, qualification, experience, or job description to enable rule-based matching."],
        breakdown: {},
        isExpired,
        isExpiringSoon,
        isRecent,
        disclaimer: DISCLAIMER
      };
    }

    const candHasProfile =
      candSkillsNorm.length > 0 ||
      parseList(cand.preferredRoles).length > 0 ||
      parseList(cand.qualifications).length > 0 ||
      String(cand.education || "").trim().length > 0 ||
      (candidateInput && Array.isArray(candidateInput.preferredLocations) && candidateInput.preferredLocations.length > 0);

    if (!candHasProfile) {
      warnings.push("Candidate profile is empty — configure your skills, roles, and preferences for accurate scoring.");
      return {
        scorable: false,
        score: null,
        label: "Profile Incomplete",
        tone: "warning",
        dataCompleteness: completenessPct,
        matchedSkills,
        missingSkills,
        warnings,
        reasons: ["Configure your Candidate Profile (skills, roles, qualifications, locations) to calculate compatibility scores."],
        breakdown: {},
        isExpired,
        isExpiringSoon,
        isRecent,
        disclaimer: DISCLAIMER
      };
    }

    const breakdown = {};
    let weightedSum = 0;
    let totalWeightUsed = 0;

    const addFactor = (key, ratio, detail) => {
      if (ratio === null || ratio === undefined || !isFinite(ratio)) return;
      const clamped = Math.max(0, Math.min(1, ratio));
      const w = weights[key] || 0;
      if (w <= 0) return;
      breakdown[key] = { ratio: Math.round(clamped * 100), weight: w, detail };
      weightedSum += clamped * w;
      totalWeightUsed += w;
    };

    // 1. Required Skills
    if (hasSkills) {
      reqSkills.forEach((sk) => {
        if (candSkillsNorm.length && skillMatches(sk, candSkillsNorm)) matchedSkills.push(sk);
        else missingSkills.push(sk);
      });
      if (candSkillsNorm.length) {
        const ratio = matchedSkills.length / reqSkills.length;
        addFactor("skills", ratio, `${matchedSkills.length}/${reqSkills.length} required skills matched`);
        if (matchedSkills.length) reasons.push(`Matches ${matchedSkills.length}/${reqSkills.length} skills: ${matchedSkills.slice(0, 5).join(", ")}.`);
        if (missingSkills.length) warnings.push(`Missing skills: ${missingSkills.slice(0, 5).join(", ")}.`);
      } else {
        warnings.push("Add technical skills in Candidate Profile to score required skills.");
      }
    }

    // 2. Preferred Role
    const prefRoles = parseList(cand.preferredRoles).map(normToken).filter(Boolean);
    if (prefRoles.length) {
      const titleNorm = normToken(v.jobTitle);
      let best = 0;
      let matchedRole = "";
      prefRoles.forEach((role) => {
        if (titleNorm.includes(role) || role.includes(titleNorm)) {
          if (1 > best) { best = 1; matchedRole = role; }
        } else {
          const rWords = role.split(" ").filter((w) => w.length >= 3);
          const hits = rWords.filter((w) => titleNorm.includes(w));
          const part = rWords.length ? (hits.length / rWords.length) * 0.85 : 0;
          if (part > best) { best = part; matchedRole = role; }
        }
      });
      addFactor("role", best, best >= 0.9 ? `Strong role match (${matchedRole})` : (best > 0 ? "Partial role title overlap" : "Role differs from preferred roles"));
      if (best >= 0.8) reasons.push(`Title aligns with preferred role (${matchedRole}).`);
      else if (best === 0) warnings.push("Job title does not match your preferred roles.");
    }

    // 3. Qualification compatibility
    const candQualText = [cand.education || "", ...parseList(cand.qualifications)].join(" ");
    const candQualNorm = normToken(candQualText);
    if (hasQual && candQualNorm) {
      const reqParts = parseList(v.qualification).map(normToken).filter(Boolean);
      const anyReq = /\b(any graduate|any degree|open|graduate)\b/.test(normToken(v.qualification));
      let qRatio = 0.5;
      if (anyReq) qRatio = 1;
      else if (reqParts.some((q) => candQualNorm.includes(q) || q.split(" ").some((w) => w.length >= 3 && candQualNorm.includes(w)))) qRatio = 1;
      else qRatio = 0.2;
      addFactor("qualification", qRatio, qRatio >= 1 ? "Qualification compatible" : `Requires: ${v.qualification}`);
      if (qRatio >= 1) reasons.push(`Qualification compatible (${v.qualification}).`);
      else warnings.push(`Check qualification requirement: ${v.qualification}.`);
    }

    // 4. Experience requirements
    const expRange = parseExperienceRange(v.experienceReq);
    if (expRange) {
      const cExp = Number(cand.experienceYears);
      const userExp = isFinite(cExp) && cExp >= 0 ? cExp : 0;
      let eRatio = 1;
      if (userExp < expRange.min) {
        const gap = expRange.min - userExp;
        eRatio = gap <= 1 ? 0.55 : (gap <= 2 ? 0.25 : 0.05);
        warnings.push(`Experience gap: requires ${v.experienceReq}, profile shows ${userExp} yr(s).`);
      } else if (expRange.max !== null && userExp > expRange.max + 2) {
        eRatio = 0.7;
        warnings.push(`Profile may be over-experienced for ${v.experienceReq}.`);
      } else {
        reasons.push(`Experience fits requirement (${v.experienceReq}).`);
      }
      addFactor("experience", eRatio, `Candidate: ${userExp}y vs Req: ${v.experienceReq}`);
    }

    // 5. Location preference
    const prefLocs = parseList(cand.preferredLocations).map(normToken).filter(Boolean);
    const vLocNorm = normToken(`${v.location || ""} ${v.state || ""}`);
    const isRemoteVac = normToken(v.workMode) === "remote" || vLocNorm.includes("remote");
    if (prefLocs.length && (vLocNorm || isRemoteVac)) {
      const wantsRemote = prefLocs.includes("remote");
      const matchesLoc = prefLocs.some((pl) => pl !== "remote" && vLocNorm.includes(pl));
      const locRatio = (isRemoteVac && wantsRemote) || matchesLoc ? 1 : (isRemoteVac ? 0.75 : (prefLocs.includes("other india") ? 0.7 : 0.2));
      addFactor("location", locRatio, locRatio >= 1 ? "Matches preferred location" : "Outside preferred locations");
      if (locRatio >= 1) reasons.push(`Location matches preference (${v.location || v.state || "Remote"}).`);
      else warnings.push(`Location (${v.location || v.state || "Unspecified"}) is outside preferred locations.`);
    }

    // 6. Work Mode preference
    const prefModes = parseList(cand.workModes).map(normToken).filter(Boolean);
    const vModeNorm = normToken(v.workMode);
    if (prefModes.length && vModeNorm) {
      const modeRatio = prefModes.includes(vModeNorm) ? 1 : 0.25;
      addFactor("workMode", modeRatio, modeRatio >= 1 ? `Matches ${v.workMode} preference` : `Mode is ${v.workMode}`);
      if (modeRatio >= 1) reasons.push(`Work mode matches preference (${v.workMode}).`);
    }

    // 7. Vacancy Freshness
    if (pubAge !== null) {
      let fRatio = 0.2;
      if (pubAge <= 7) fRatio = 1;
      else if (pubAge <= 14) fRatio = 0.8;
      else if (pubAge <= 30) fRatio = 0.55;
      else if (pubAge <= 60) fRatio = 0.3;
      addFactor("freshness", fRatio, pubAge >= 0 ? `Published ${pubAge}d ago` : "Upcoming publish date");
      if (pubAge >= 0 && pubAge <= 7) reasons.push(`Recently published (${pubAge === 0 ? "today" : pubAge + "d ago"}).`);
    }

    // 8. Eligibility (salary floor + verification/active status)
    let eligScore = 1;
    const minSal = cand.minSalaryLpa != null && cand.minSalaryLpa !== "" ? Number(cand.minSalaryLpa) : null;
    const vacMaxLpa = parseSalaryMaxLpa(v.salaryRange);
    if (minSal !== null && isFinite(minSal) && minSal > 0 && vacMaxLpa !== null) {
      if (vacMaxLpa < minSal) {
        eligScore -= 0.5;
        warnings.push(`Salary (${v.salaryRange}) appears below minimum preference (₹${minSal} LPA).`);
      } else {
        reasons.push(`Salary meets preference (${v.salaryRange}).`);
      }
    }
    if (isExpired) eligScore = 0;
    else if (status === "Unverified") eligScore -= 0.25;
    addFactor("eligibility", Math.max(0, eligScore), isExpired ? "Expired / Closed" : (status === "Open" ? "Open & eligible" : "Verify status"));

    const score = totalWeightUsed > 0 ? Math.round((weightedSum / totalWeightUsed) * 100) : null;
    let label = "Low Match";
    let tone = "error";
    if (score === null) { label = "Insufficient Data"; tone = "muted"; }
    else if (isExpired) { label = "Expired / Closed"; tone = "error"; }
    else if (score >= 75) { label = "High Match"; tone = "success"; }
    else if (score >= 55) { label = "Good Match"; tone = "primary"; }
    else if (score >= 35) { label = "Partial Match"; tone = "warning"; }

    return {
      scorable: score !== null,
      score,
      label,
      tone,
      dataCompleteness: completenessPct,
      matchedSkills,
      missingSkills,
      warnings,
      reasons,
      breakdown,
      isExpired,
      isExpiringSoon,
      isRecent,
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Smart Company Recommendations for direct HR outreach.
   * Explicitly distinguishes Verified Vacancy vs Unverified Vacancy vs Potential Employer.
   */
  function recommendCompanies(companies, contacts, vacancies, applications, candidateInput, today = todayISO()) {
    const cand = Object.assign({}, DEFAULT_CANDIDATE, candidateInput || {});
    const prefInds = parseList(cand.preferredIndustries).map(normToken).filter(Boolean);
    const prefLocs = parseList(cand.preferredLocations).map(normToken).filter(Boolean);

    const contactsByCo = {};
    (contacts || []).forEach((ct) => {
      if (!ct || ct.deletedAt || ct.archived || !ct.companyId) return;
      (contactsByCo[ct.companyId] = contactsByCo[ct.companyId] || []).push(ct);
    });

    const vacsByCo = {};
    (vacancies || []).forEach((vac) => {
      if (!vac || vac.deletedAt || vac.archived || !vac.companyId) return;
      if (vac.status === "Closed" || vac.status === "Expired") return;
      const dd = vac.deadline ? daysBetween(today, vac.deadline) : null;
      if (dd !== null && dd < 0) return;
      (vacsByCo[vac.companyId] = vacsByCo[vac.companyId] || []).push(vac);
    });

    const appsByCo = {};
    (applications || []).forEach((ap) => {
      if (!ap || ap.deletedAt || ap.archived || !ap.companyId) return;
      (appsByCo[ap.companyId] = appsByCo[ap.companyId] || []).push(ap);
    });

    return (companies || [])
      .filter((c) => c && !c.deletedAt && !c.archived && c.stage !== "Offer" && c.stage !== "Rejected / Closed")
      .map((c) => {
        let score = 0;
        const reasons = [];
        const coContacts = contactsByCo[c.id] || [];
        const coVacs = vacsByCo[c.id] || [];
        const coApps = appsByCo[c.id] || [];

        const hasOpenVerifiedVac = coVacs.some((v) => v.status === "Open");
        const opportunityType = hasOpenVerifiedVac
          ? "Verified Vacancy"
          : (coVacs.length > 0 ? "Unverified Vacancy" : "Potential Employer");

        if (hasOpenVerifiedVac) {
          score += 30;
          reasons.push(`${coVacs.filter((v) => v.status === "Open").length} open verified vacancy record(s).`);
        } else if (coVacs.length > 0) {
          score += 14;
          reasons.push(`${coVacs.length} unverified vacancy record(s) linked.`);
        }

        // Industry / Sector relevance
        const secNorm = normToken(`${c.industry || ""} ${c.sector || ""}`);
        if (prefInds.length && prefInds.some((ind) => secNorm.includes(ind))) {
          score += 15;
          reasons.push(`Matches preferred industry/sector (${c.sector || c.industry}).`);
        }

        // Available & verified HR contacts
        if (coContacts.length > 0) {
          score += 15;
          reasons.push(`${coContacts.length} HR contact(s) saved.`);
          if (coContacts.some((ct) => ct.verificationStatus === "Verified")) {
            score += 10;
            reasons.push("Has verified HR contact.");
          }
        } else if (c.isHrEmail) {
          score += 12;
          reasons.push("Direct HR email available.");
        }

        // Company contact verification
        if (c.verificationStatus === "Verified" || c.verified) {
          score += 10;
          reasons.push("Company details verified.");
        }
        if (c.waStatus === "Official WhatsApp") {
          score += 8;
          reasons.push("Official WhatsApp channel available.");
        }

        // Preferred location
        const locNorm = normToken(`${c.state || ""} ${c.district || ""} ${c.city || ""}`);
        if (prefLocs.length && prefLocs.some((pl) => pl !== "remote" && locNorm.includes(pl))) {
          score += 10;
          reasons.push(`In preferred location (${c.state || c.city}).`);
        }

        // Priority
        if (c.priority === "High") { score += 10; reasons.push("Marked High Priority."); }
        else if (c.priority === "Medium") score += 4;
        if (c.starred) { score += 6; reasons.push("Starred shortlist."); }

        // Communication history & cooldown (prevent repeated spam outreach)
        const lastContactIso = c.waSentAt || c.emailSentAt || c.calledAt || "";
        const sinceDays = lastContactIso ? daysBetween(lastContactIso, today) : null;
        const isDue = Boolean(c.followUpDate && c.followUpDate <= today);
        if (sinceDays === null && c.stage === "Not Contacted") {
          score += 10;
          reasons.push("Not contacted yet.");
        } else if (isDue) {
          score += 16;
          reasons.push(`Follow-up due (${c.followUpDate}).`);
        } else if (sinceDays !== null && sinceDays >= 14 && !c.waReplied && coApps.length === 0) {
          score += 8;
          reasons.push(`Last contacted ${sinceDays} days ago.`);
        } else if (sinceDays !== null && sinceDays < 7 && !isDue && !hasOpenVerifiedVac) {
          score -= 25;
          reasons.push(`Recently contacted (${sinceDays}d ago) — cooldown active.`);
        }

        if (c.verificationStatus === "Needs Review") {
          score -= 12;
          reasons.push("Contact details need verification first.");
        }

        return {
          company: c,
          score: Math.max(0, Math.round(score)),
          opportunityType,
          openVacancyCount: coVacs.length,
          contactCount: coContacts.length,
          daysSinceContact: sinceDays,
          reasons
        };
      })
      .sort((a, b) => b.score - a.score || (a.company.sl || 9999) - (b.company.sl || 9999));
  }

  /**
   * Personalized, deduplicated Daily Job Search Planner.
   */
  function buildDailyPlan(companies, contacts, vacancies, applications, candidateInput, weights, goals, today = todayISO()) {
    const dailyGoal = Number((goals && goals.dailyGoal) || 10);
    const usedCompanyIds = new Set();
    const usedVacancyIds = new Set();

    const activeCos = (companies || []).filter((c) => c && !c.deletedAt && !c.archived);
    const activeVacs = (vacancies || []).filter((v) => v && !v.deletedAt && !v.archived);
    const activeApps = (applications || []).filter((a) => a && !a.deletedAt && !a.archived);
    const activeCts = (contacts || []).filter((ct) => ct && !ct.deletedAt && !ct.archived);

    const appliedVacIds = new Set(activeApps.map((a) => a.vacancyId).filter(Boolean));
    const compById = Object.fromEntries(activeCos.map((c) => [c.id, c]));

    // 1. Overdue / Due-Today Follow-Ups
    const overdueFollowUps = [];
    activeCos.forEach((c) => {
      if (c.followUpDate && c.followUpDate <= today && c.stage !== "Offer" && c.stage !== "Rejected / Closed") {
        overdueFollowUps.push({ kind: "company", id: c.id, title: c.name, sub: c.stage, dueDate: c.followUpDate, companyId: c.id });
        usedCompanyIds.add(c.id);
      }
    });
    activeApps.forEach((a) => {
      if (a.followUpDate && a.followUpDate <= today && !["Offer", "Rejected", "Withdrawn"].includes(a.status)) {
        const comp = compById[a.companyId];
        overdueFollowUps.push({ kind: "application", id: a.id, title: a.jobTitle, sub: (comp ? comp.name + " · " : "") + a.status, dueDate: a.followUpDate, companyId: a.companyId });
        if (a.companyId) usedCompanyIds.add(a.companyId);
        if (a.vacancyId) usedVacancyIds.add(a.vacancyId);
      }
    });
    overdueFollowUps.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));

    // 2. Upcoming Interviews (next 7 days)
    const upcomingInterviews = activeApps
      .filter((a) => {
        if (!a.interviewDate || ["Rejected", "Withdrawn"].includes(a.status)) return false;
        const diff = daysBetween(today, String(a.interviewDate).slice(0, 10));
        return diff !== null && diff >= 0 && diff <= 7;
      })
      .sort((a, b) => String(a.interviewDate).localeCompare(String(b.interviewDate)))
      .map((a) => {
        const comp = compById[a.companyId];
        if (a.companyId) usedCompanyIds.add(a.companyId);
        return { id: a.id, title: a.jobTitle, companyName: comp ? comp.name : "", interviewDate: a.interviewDate, status: a.status, companyId: a.companyId };
      });

    // 3. Suitable Open Vacancies (not already applied, not expired/closed)
    const suitableVacancies = activeVacs
      .filter((v) => !appliedVacIds.has(v.id) && v.status !== "Closed" && v.status !== "Expired")
      .map((v) => ({ vacancy: v, match: evaluateVacancyMatch(v, candidateInput, weights, today) }))
      .filter((item) => !item.match.isExpired && (!item.match.scorable || item.match.score >= 45))
      .sort((a, b) => {
        const sa = a.match.scorable ? a.match.score : -1;
        const sb = b.match.scorable ? b.match.score : -1;
        return sb - sa || (b.match.isExpiringSoon ? 1 : 0) - (a.match.isExpiringSoon ? 1 : 0);
      })
      .slice(0, 6);
    suitableVacancies.forEach((s) => {
      usedVacancyIds.add(s.vacancy.id);
      if (s.vacancy.companyId) usedCompanyIds.add(s.vacancy.companyId);
    });

    // 4. High-Priority Pending Applications
    const highPriorityApps = activeApps
      .filter((a) => ["Saved", "Screening", "Assignment"].includes(a.status) && !overdueFollowUps.some((f) => f.kind === "application" && f.id === a.id))
      .slice(0, 6)
      .map((a) => {
        const comp = compById[a.companyId];
        return { id: a.id, title: a.jobTitle, companyName: comp ? comp.name : "", status: a.status, followUpDate: a.followUpDate || "", companyId: a.companyId };
      });

    // 5. Contacts Requiring Verification
    const contactsToVerify = [];
    activeCts.forEach((ct) => {
      if (ct.verificationStatus === "Needs Review" || ct.verificationStatus === "Unverified") {
        const comp = compById[ct.companyId];
        contactsToVerify.push({ kind: "contact", id: ct.id, name: ct.fullName, sub: comp ? comp.name : "", status: ct.verificationStatus });
      }
    });
    activeCos.forEach((c) => {
      if (c.verificationStatus === "Needs Review" && !usedCompanyIds.has(c.id)) {
        contactsToVerify.push({ kind: "company", id: c.id, name: c.name, sub: c.city || c.district || c.state || "", status: c.verificationStatus });
      }
    });

    // 6. New Companies to Contact (deduplicated against overdue, interviews, and vacancies above!)
    const recs = recommendCompanies(activeCos, activeCts, activeVacs, activeApps, candidateInput, today);
    const newCompanies = recs
      .filter((r) => {
        if (usedCompanyIds.has(r.company.id)) return false;
        if (r.company.verificationStatus === "Needs Review") return false;
        if (r.company.stage !== "Not Contacted" && (r.daysSinceContact === null || r.daysSinceContact < 14)) return false;
        return true;
      })
      .slice(0, dailyGoal);

    return {
      today,
      overdueFollowUps,
      upcomingInterviews,
      suitableVacancies,
      newCompanies,
      highPriorityApps,
      contactsToVerify: contactsToVerify.slice(0, 8),
      recommendations: recs.slice(0, 12)
    };
  }

  global.CRMMatching = {
    DEFAULT_LOCATIONS,
    DEFAULT_CANDIDATE,
    DEFAULT_MATCH_WEIGHTS,
    DISCLAIMER,
    parseList,
    parseSalaryMaxLpa,
    parseExperienceRange,
    normalizeWeights,
    evaluateVacancyMatch,
    recommendCompanies,
    buildDailyPlan
  };
})(window);
