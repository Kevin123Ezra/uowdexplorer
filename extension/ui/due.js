import { h, mount, fmtDateTime, relTime, statusBox, errorBox, spinner, pageHeader, panel, emptyState, badge, btn } from './dom.js';
import { getActivityDetails } from '../lib/moodle.js';

const DAY = 86400e3;

// Details of the items currently expanded, so a background refresh (which
// re-renders this view) doesn't close them.
const expanded = new Map(); // event id -> details

function card(e, now) {
  const tone = e.due < now ? 'is-overdue' : e.due - now < DAY ? 'is-soon' : '';
  const box = h('div', { class: 'inset', hidden: true });
  let loaded = null, loading = false;
  const whatBtn = btn('What to do', { variant: 'ghost', size: 'sm', iconAfter: 'chevronDown', 'aria-expanded': 'false' });
  whatBtn.querySelector('.svg-icon').classList.add('chev');
  const toggle = async () => {
    box.hidden = !box.hidden;
    whatBtn.setAttribute('aria-expanded', String(!box.hidden));
    if (box.hidden) { expanded.delete(e.id); return; }
    if (loaded) { expanded.set(e.id, loaded); return; }
    if (loading) return;
    loading = true;
    box.replaceChildren(spinner('Reading the activity page…', true));
    try {
      const d = await getActivityDetails(e.viewUrl || e.url);
      showDetails(d);
      if (!box.hidden) expanded.set(e.id, d);
    } catch (err) {
      box.replaceChildren(errorBox(err, () => { box.hidden = true; toggle(); }));
    } finally {
      loading = false;
    }
  };
  function showDetails(d) {
    loaded = d;
    const facts = Object.entries(d.status);
    box.replaceChildren();
    mount(box,
      d.dates && h('div', { class: 'dates small muted' }, d.dates),
      facts.length > 0 && h('dl', { class: 'kv' }, ...facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      d.instructions ? h('div', { class: 'prose' }, d.instructions) : h('div', { class: 'muted' }, 'No written instructions on the activity page.'),
      d.files.length > 0 && h('div', { class: 'files row' }, ...d.files.map((f) =>
        btn(f.name, { size: 'sm', icon: 'download', onclick: () => chrome.downloads.download({ url: f.url }) }))),
    );
  }
  whatBtn.addEventListener('click', toggle);
  if (expanded.has(e.id)) {
    showDetails(expanded.get(e.id));
    box.hidden = false;
    whatBtn.setAttribute('aria-expanded', 'true');
  }

  const countdown = e.due < now ? `Overdue ${relTime(e.due, now).replace(' ago', '')}` : relTime(e.due, now);
  return h('div', { class: `list-item due-item stack-sm ${tone}` },
    h('div', { class: 'grow' },
      h('div', { class: 'head' }, badge(e.course, 'outline'), h('span', { class: 'title' }, e.activity)),
      h('div', { class: 'meta' }, `${e.action || 'Open'} · ${e.module}`),
      h('div', { class: 'actions' },
        whatBtn,
        btn('Open in Moodle', { variant: 'ghost', size: 'sm', iconAfter: 'external', href: e.url })),
      box),
    h('div', { class: 'when' }, h('strong', {}, countdown), h('span', {}, fmtDateTime(e.due))));
}

export default function due(root, { data, status }) {
  const now = Date.now();
  const events = data.moodle?.events || [];
  const todo = events.filter((e) => e.actionable);
  const groups = [
    ['Overdue', todo.filter((e) => e.due < now), 'danger'],
    ['Next 48 hours', todo.filter((e) => e.due >= now && e.due < now + 2 * DAY), 'warning'],
    ['This week', todo.filter((e) => e.due >= now + 2 * DAY && e.due < now + 7 * DAY)],
    ['Later', todo.filter((e) => e.due >= now + 7 * DAY)],
    ['Done / nothing to submit', events.filter((e) => !e.actionable), '', 'due-done quiet'],
  ];

  mount(root,
    pageHeader('Due', 'Every deadline from your Moodle timeline. You get alerts 3 days, 1 day and 3 hours before each one. Lecturer-evaluation surveys are hidden.'),
    statusBox('moodle', status.moodle),
    events.length
      ? h('div', { class: 'stack' }, groups.filter(([, list]) => list.length).map(([name, list, tone, cls]) =>
        panel({ title: [name, badge(String(list.length), tone || '')], tone: tone === 'danger' ? 'danger' : '', cls },
          h('div', { class: 'list' }, list.map((e) => card(e, now))))))
      : panel({}, emptyState(data.moodle
        ? { icon: 'checkCircle', title: 'Nothing coming up', hint: 'No deadlines on your Moodle timeline.' }
        : { icon: 'clock', title: 'No Moodle data yet', hint: 'Press Refresh to load your deadlines.' })),
  );
}
