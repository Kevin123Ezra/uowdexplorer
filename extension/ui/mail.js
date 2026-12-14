import { h, mount, statusBox, siteHome, relTime, pageHeader, panel, emptyState, badge, btn, notice, icon } from './dom.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export default function mail(root, { data, status, settings }) {
  const list = data.sols?.mail || [];
  const warnDays = settings.solsMailWarnDays ?? 5;
  const now = Date.now();
  const aged = list.filter((m) => m.time && (now - m.time) / 86400e3 >= warnDays).length;

  mount(root,
    pageHeader('SOLSMail',
      `Unread SOLSMail (separate from Outlook). SOLS locks you out until you read any message left unread for 7 days, so you get a warning after ${warnDays} days.`,
      btn('Open SOLS to read', { variant: 'primary', iconAfter: 'external', href: siteHome('sols') })),
    statusBox('sols', status.sols),
    aged ? notice('warn', `${plural(aged, 'message')} ${aged === 1 ? 'is' : 'are'} close to the 7-day lockout. Read ${aged === 1 ? 'it' : 'them'} in SOLS soon.`) : null,
    panel({ title: list.length ? ['Unread', badge(String(list.length), 'danger')] : 'Unread' },
      list.length ? h('div', { class: 'list' }, list.map((m) => {
        const ageDays = m.time ? (now - m.time) / 86400e3 : 0;
        const left = Math.max(0, Math.ceil(7 - ageDays));
        return h('div', { class: 'list-item mail-item stack-sm' },
          h('div', { class: 'grow' },
            h('div', { class: 'row' }, badge(m.category, 'outline'), h('span', { class: 'title' }, m.title)),
            h('div', { class: 'preview' }, m.preview)),
          h('div', { class: 'when' },
            h('strong', {}, m.time ? relTime(m.time) : ''), h('span', {}, m.when),
            ageDays >= warnDays ? h('span', {}, badge(`${plural(left, 'day')} to lockout`, 'danger', 'lock')) : null));
      }))
        : emptyState(data.sols
          ? { icon: 'checkCircle', title: 'All read', hint: 'No unread SOLSMail.' }
          : { icon: 'inbox', title: 'No SOLS data yet', hint: 'Press Refresh to check SOLSMail.' })),
    h('p', { class: 'footnote' }, icon('shield'), 'The app only reads the list. It never opens a message, so it won\'t mark anything as read.'),
  );
}
