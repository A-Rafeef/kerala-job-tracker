/* Offline workspace helpers. No external AI or network calls. */
(function (global) {
  "use strict";
  function intent(input) {
    const q = String(input || "").trim().toLowerCase();
    if (!q) return "";
    if (/^(today|waiting|followups|vacancies|interviews|summary)$/.test(q)) return q;
    if (/interview|അഭിമുഖ/.test(q)) return "interviews";
    if (/overdue|follow.?up|ഫോളോ/.test(q)) return "followups";
    if (/reply|replie|response|waiting|മറുപടി|marupadi/.test(q)) return "waiting";
    if (/match|vacanc|suitable|opening|job[s]?|ജോലി|ozhivu/.test(q) && !/today|innu|ഇന്ന്/.test(q)) return "vacancies";
    if (/progress|analytics|performance|report|summary|stats|പ്രകടന/.test(q)) return "summary";
    if (/today|plan|contact|innu|ഇന്ന്|company|companies|കമ്പനി/.test(q)) return "today";
    return "";
  }
  function escapeIcs(value) {
    return String(value || "").replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
  }
  function dateOnly(value) {
    const s = String(value || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
    const d = new Date(s + "T00:00:00Z");
    return Number.isFinite(+d) && d.toISOString().slice(0, 10) === s ? s : "";
  }
  function nextDate(s) {
    const d = new Date(s + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10).replace(/-/g, "");
  }
  function fold(line) {
    const enc = new TextEncoder();
    let out = "", count = 0;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      if (count + n > 75) { out += "\r\n "; count = 1; }
      out += ch; count += n;
    }
    return out;
  }
  function calendarExport(companies, applications, today, now = new Date()) {
    const active = rows => (rows || []).filter(r => r && !r.deletedAt && !r.archived);
    const byId = new Map(active(companies).map(c => [c.id, c]));
    const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Job CRM//Calendar export//EN","CALSCALE:GREGORIAN","METHOD:PUBLISH"];
    const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    let count = 0;
    const seen = new Set();
    function event(id, type, title, date, timed) {
      const s = String(date || "");
      const day = dateOnly(s.slice(0, 10));
      if (!day || day < today) return;
      let start, end;
      if (timed) {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s) || +s.slice(11,13)>23 || +s.slice(14,16)>59 || (s.length===19 && +s.slice(17,19)>59)) return;
        // Floating local times mirror the datetime-local input; calendar app supplies its timezone.
        start = "DTSTART:" + s.replace(/[-:]/g,"") + (s.length===16 ? "00" : "");
        end = "DURATION:PT30M";
      } else {
        if (!dateOnly(s)) return;
        start = "DTSTART;VALUE=DATE:" + day.replace(/-/g,"");
        end = "DTEND;VALUE=DATE:" + nextDate(day);
      }
      const uid = encodeURIComponent(String(id)) + "-" + type + "@job-crm.local";
      if (seen.has(uid)) return;
      seen.add(uid);
      lines.push("BEGIN:VEVENT","UID:"+uid,"DTSTAMP:"+stamp,start,end,"SUMMARY:"+escapeIcs(title),"END:VEVENT");
      count++;
    }
    for (const c of byId.values()) {
      if (!["Offer","Rejected / Closed"].includes(c.stage)) event(c.id,"company-followup","Follow up: "+c.name,c.followUpDate,false);
    }
    for (const ap of active(applications)) {
      if (["Offer","Rejected","Withdrawn"].includes(ap.status)) continue;
      const comp = byId.get(ap.companyId);
      if (!comp) continue;
      const title = ap.jobTitle + " — " + comp.name;
      event(ap.id,"application-followup","Follow up: "+title,ap.followUpDate,false);
      event(ap.id,"interview","Interview: "+title,ap.interviewDate,true);
    }
    lines.push("END:VCALENDAR");
    return { count, text: lines.map(fold).join("\r\n") + "\r\n" };
  }
  global.CRMWorkspace = { intent, calendarExport };
})(typeof window !== "undefined" ? window : globalThis);
