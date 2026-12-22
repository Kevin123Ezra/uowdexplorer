// Decide which notifications to show. Pure function: takes the fresh data and
// what we've already told the user, returns new notifications + updated memory.

const HOUR = 3600e3;

export const DEFAULT_SETTINGS = {
  pollMinutes: 30,
  dueAlertHours: [72, 24, 3],
  solsMailWarnDays: 5, // SOLS locks you out once a SOLSMail is unread for 7 days
  silentLogin: true,
  solsEntryUrl: '',
};

function fmtDue(ms) {
  return new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function left(ms) {
  const h = Math.round(ms / HOUR);
  return h >= 48 ? `${Math.round(h / 24)} days` : h >= 1 ? `${h} h` : `${Math.max(1, Math.round(ms / 60e3))} min`;
}

// What we've already seen only grows: if a page comes back empty once, its items
// must not all look new the next time.
const union = (a, b) => [...new Set([...(a || []), ...b])];

export function computeAlerts(data, memory, settings, now = Date.now()) {
  const mem = {
    sent: { ...(memory.sent || {}) },
    marks: memory.marks || null,
    finals: memory.finals || null,
    mailIds: memory.mailIds || null,
    semester: memory.semester || null,
    materials: memory.materials || null,
  };
  const out = [];
  const once = (key, n) => { if (!mem.sent[key]) { mem.sent[key] = now; out.push({ id: key, ...n }); } };

  // --- Moodle due dates -------------------------------------------------
  const events = data.moodle?.events || [];
  for (const e of events) {
    if (!e.actionable) continue; // already submitted / nothing to do
    const until = e.due - now;
    if (until < 0) {
      if (until > -3 * 24 * HOUR) once(`overdue:${e.id}:${e.due}`, { title: `Overdue: ${e.activity}`, message: `${e.course} — was due ${fmtDue(e.due)}. ${e.action}`, url: e.url });
      continue;
    }
    // The due time is part of the key, so a moved deadline alerts again.
    // Only the tightest threshold we're inside, so a new item doesn't fire 3 alerts at once.
    const th = [...settings.dueAlertHours].sort((a, b) => a - b).find((h) => until <= h * HOUR);
    if (th != null) once(`due:${e.id}:${th}:${e.due}`, { title: `Due in ${left(until)}: ${e.activity}`, message: `${e.course} — ${fmtDue(e.due)}. ${e.action}`, url: e.url });
  }

  // --- New Moodle materials --------------------------------------------
  const mats = data.moodle?.materials;
  if (mats) {
    const prev = mem.materials;
    const next = {};
    const courses = Object.fromEntries((data.moodle.courses || []).map((c) => [c.id, c]));
    for (const [cid, items] of Object.entries(mats)) {
      next[cid] = union(prev?.[cid], items.map((x) => x.cmid));
      if (prev && prev[cid]) {
        const fresh = items.filter((x) => !prev[cid].includes(x.cmid));
        if (fresh.length) once(`mat:${cid}:${fresh.map((x) => x.cmid).join(',')}`, {
          title: `${fresh.length} new file${fresh.length > 1 ? 's' : ''} in ${courses[cid]?.code || 'a course'}`,
          message: fresh.slice(0, 3).map((x) => x.name).join(', '),
          url: 'dashboard.html#materials',
        });
      }
    }
    mem.materials = { ...(prev || {}), ...next };
  }

  // --- SOLS ---------------------------------------------------------------
  const s = data.sols;
  if (s) {
    const ids = s.mail.map((m) => m.id);
    if (mem.mailIds) {
      for (const m of s.mail.filter((x) => !mem.mailIds.includes(x.id))) {
        once(`mail:${m.id}`, { title: `SOLSMail: ${m.title}`, message: m.preview.slice(0, 140), url: 'dashboard.html#mail' });
      }
    }
    mem.mailIds = union(mem.mailIds, ids).slice(-500);
    for (const m of s.mail) {
      if (m.time && now - m.time > settings.solsMailWarnDays * 24 * HOUR) {
        const daysLeft = Math.max(0, 7 - Math.floor((now - m.time) / (24 * HOUR)));
        once(`mailold:${m.id}:${new Date(now).toISOString().slice(0, 10)}`, {
          title: 'Read your SOLSMail',
          message: `"${m.title}" is unread. SOLS blocks access after 7 days unread (${daysLeft} day${daysLeft === 1 ? '' : 's'} left).`,
          url: 'dashboard.html#mail',
        });
      }
    }

    const marks = s.results.subjects.flatMap((sub) => sub.items.filter((i) => i.mark)
      .map((i) => ({ key: `${sub.code}|${i.name}|${i.mark}`, code: sub.code, name: i.name, mark: i.mark })));
    if (mem.marks) {
      for (const m of marks.filter((x) => !mem.marks.includes(x.key))) {
        once(`mark:${m.key}`, { title: `New mark in ${m.code}`, message: `${m.name}: ${m.mark}`, url: 'dashboard.html#grades' });
      }
    }
    // No subjects at all means the page didn't load properly, not "no marks yet".
    if (s.results.subjects.length) mem.marks = union(mem.marks, marks.map((m) => m.key));

    const finalKeys = s.record.filter((r) => r.grade).map((r) => `${r.year}|${r.session}|${r.code}|${r.mark}|${r.grade}`);
    if (mem.finals) {
      for (const k of finalKeys.filter((x) => !mem.finals.includes(x))) {
        const [, , code, mark, grade] = k.split('|');
        once(`final:${k}`, { title: `Final grade: ${code}`, message: `${mark} ${grade}`, url: 'dashboard.html#grades' });
      }
    }
    if (s.record.length) mem.finals = union(mem.finals, finalKeys);
  }

  // --- New semester -> Wi-Fi password + timetable --------------------------
  const cur = data.myuowd?.current;
  if (cur) {
    if (mem.semester && mem.semester !== cur) {
      const name = data.myuowd.semesters.find((x) => x.id === cur)?.name || 'A new semester';
      once(`sem:${cur}`, { title: `${name} has started`, message: 'Time to reset your Wi-Fi password (MY|UOWD profile). Your new timetable is in the dashboard.', url: 'dashboard.html#account' });
    }
    mem.semester = cur;
  }

  // Forget sent-keys older than 60 days.
  for (const [k, t] of Object.entries(mem.sent)) if (now - t > 60 * 24 * HOUR) delete mem.sent[k];
  return { notifications: out, memory: mem };
}

export function badgeCount(data, now = Date.now()) {
  const due = (data.moodle?.events || []).filter((e) => e.actionable && e.due > now && e.due - now < 72 * HOUR).length;
  const mail = data.sols?.mail?.length || 0;
  return due + mail;
}
