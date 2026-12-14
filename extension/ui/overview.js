import { h, mount, fmtDateTime, relTime, statusBox, SITE_NAME, signIn, pageHeader, panel, emptyState, badge, btn, todayName } from './dom.js';

const DAY = 86400e3;
const toMin = (t) => { const [a, b] = String(t).split(':').map(Number); return a * 60 + b; };

const lockoutLabel = (ageDays) => { const n = Math.max(0, Math.ceil(7 - ageDays)); return `${n} day${n === 1 ? '' : 's'} to lockout`; };

function greeting(now) {
  const hr = new Date(now + 4 * 3600e3).getUTCHours();
  return hr < 5 ? 'Good evening' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
}

export default function overview(root, { data, status, settings, go }) {
  const now = Date.now();
  const today = todayName();
  const events = (data.moodle?.events || []).filter((e) => e.actionable && e.due > now - 3 * DAY && e.due < now + 7 * DAY);
  const classes = (data.sols?.timetable || []).filter((c) => c.day === today).sort((a, b) => a.start.localeCompare(b.start));
  const mail = data.sols?.mail || [];
  const warnDays = settings?.solsMailWarnDays ?? 5;
  const nowMin = toMin(new Date(now + 4 * 3600e3).toISOString().slice(11, 16));

  // Connection status strip
  const sites = ['moodle', 'sols', 'myuowd'];
  const strip = panel({ cls: 'status-strip' },
    h('div', { class: 'sites' }, sites.map((s) => {
      const st = status[s];
      return h('span', { class: 'site-pill', title: st?.message || (st?.state === 'ok' ? 'Connected' : '') },
        h('span', { class: `dot ${st?.state || ''}` }), SITE_NAME[s],
        st?.state === 'login' && btn('Sign in', { size: 'sm', onclick: () => signIn(s) }));
    })),
    h('span', { class: 'muted small' }, `Alerts check every ${settings?.pollMinutes ?? 30} min while Brave is open`));

  // Due this week
  const due = panel({
    title: ['Due this week', events.length ? badge(String(events.length), 'danger') : null],
    actions: h('a', { href: '#due', class: 'btn ghost sm' }, 'View all'),
  },
  events.length ? h('div', { class: 'list' }, events.slice(0, 6).map((e) => {
    const tone = e.due < now ? 'is-overdue' : e.due - now < DAY ? 'is-soon' : '';
    return h('div', { class: `list-item compact stack-sm ${tone}` },
      h('div', { class: 'grow' },
        h('div', { class: 'title' }, e.activity),
        h('div', { class: 'meta' }, `${e.course} · ${e.action}`)),
      h('div', { class: 'when' }, h('strong', {}, e.due < now ? 'Overdue' : relTime(e.due)), h('span', {}, fmtDateTime(e.due))));
  }), events.length > 6 ? h('a', { href: '#due', class: 'list-item compact small' }, `+ ${events.length - 6} more this week`) : null)
    : emptyState(data.moodle
      ? { icon: 'checkCircle', title: 'Nothing due this week', hint: 'Enjoy the breathing room.' }
      : { icon: 'clock', title: 'No Moodle data yet', hint: 'Press Refresh to load your deadlines.' }));

  // Today's classes (agenda)
  const agenda = panel({
    title: 'Today',
    sub: today,
    actions: h('a', { href: '#timetable', class: 'btn ghost sm' }, 'Week'),
    cls: 'agenda',
  },
  classes.length ? h('div', { class: 'list' }, classes.map((c) => {
    const past = toMin(c.end) <= nowMin;
    const live = !past && toMin(c.start) <= nowMin;
    return h('div', { class: `list-item compact${past ? ' is-past' : ''}${live ? ' is-now' : ''}` },
      h('div', { class: 'time' }, h('strong', {}, c.start), h('span', {}, c.end)),
      h('div', { class: 'rail' }),
      h('div', { class: 'grow' },
        h('div', { class: 'row tight' }, h('span', { class: 'title' }, `${c.code} ${c.type}`), live ? badge('Now', 'brand') : null),
        h('div', { class: 'meta' }, c.location)));
  }))
    : emptyState({ compact: true, icon: 'calendar', title: data.sols ? 'No classes today' : 'No SOLS data yet', hint: data.sols ? null : 'Press Refresh to load your timetable.' }));

  // SOLSMail
  const mailPanel = panel({
    title: ['SOLSMail', mail.length ? badge(`${mail.length} unread`, 'danger') : null],
    actions: h('a', { href: '#mail', class: 'btn ghost sm' }, 'Open'),
  },
  mail.length ? h('div', { class: 'list' }, mail.slice(0, 4).map((m) => {
    const ageDays = m.time ? (now - m.time) / DAY : 0;
    return h('div', { class: 'list-item compact' },
      h('div', { class: 'grow' },
        h('div', { class: 'title truncate' }, m.title),
        h('div', { class: 'meta row tight' }, m.time ? relTime(m.time) : m.when,
          ageDays >= warnDays ? badge(lockoutLabel(ageDays), 'danger', 'lock') : null)));
  }))
    : emptyState({ compact: true, icon: 'inbox', title: data.sols ? 'All caught up' : 'No SOLS data yet', hint: data.sols ? 'No unread SOLSMail.' : null }));

  mount(root,
    pageHeader(greeting(now), new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', weekday: 'long', day: 'numeric', month: 'long' }), [
      btn('Book a room', { icon: 'door', onclick: () => go('rooms') }),
      btn('Download materials', { icon: 'download', onclick: () => go('materials') }),
    ]),
    sites.map((s) => statusBox(s, status[s])),
    strip,
    h('div', { class: 'overview-grid' },
      due,
      h('div', { class: 'side-col' }, agenda, mailPanel)),
  );
}
