import { h, mount, spinner, errorBox, statusBox, weekGrid, markClashes, store, save, pageHeader, panel, emptyState, badge, btn, segmented, notice, field } from './dom.js';
import { getTimetable, groupSubject } from '../lib/myuowd.js';

const cache = new Map(); // semesterId -> timetable

function myWeek(root, data, status) {
  mount(root, statusBox('sols', status.sols));
  const t = data.sols?.timetable || [];
  if (!t.length) {
    mount(root, panel({}, emptyState(data.sols
      ? { icon: 'calendar', title: 'No classes in your SOLS timetable' }
      : { icon: 'calendar', title: 'No SOLS data yet', hint: 'Press Refresh to load your timetable.' })));
    return;
  }
  const items = markClashes(t.map((c) => ({ day: c.day, start: c.start, end: c.end, title: `${c.code} ${c.type}`, lines: [c.location, c.weeks && `Weeks ${c.weeks}`].filter(Boolean) })));
  const clashes = items.filter((i) => i.clash).length;
  mount(root, panel({
    title: t[0].session || 'This week',
    sub: 'From SOLS "My Timetable"',
    actions: clashes ? badge(`${clashes} classes clash`, 'danger') : badge(`${t.length} classes`),
  }, h('div', { class: 'panel-body' }, weekGrid(items))));
}

async function planner(root, data) {
  const wrap = h('div', { class: 'stack' }, panel({}, spinner('Loading semesters…')));
  root.append(wrap);
  let semesters, current;
  try {
    const first = await getTimetable();
    cache.set(first.selected, first);
    semesters = first.semesters;
    current = first.selected;
  } catch (e) {
    wrap.replaceChildren(errorBox(e, () => { wrap.remove(); planner(root, data); }));
    return;
  }

  const plans = await store('plans', {});
  let semId = (await store('plannerSemester', current)) || current;
  if (!semesters.some((s) => s.id === semId)) semId = current;

  const mine = [...new Set([...(data.sols?.timetable || []).map((c) => c.code), ...(data.moodle?.courses || []).map((c) => c.code)].filter(Boolean))];

  const semSel = h('select', { onchange: () => { semId = semSel.value; save('plannerSemester', semId); load(); } },
    ...semesters.map((s) => h('option', { value: s.id, selected: s.id === semId }, `${s.name}${s.id === current ? '  (current)' : ''}`)));
  const subjInput = h('input', { list: 'subjlist', placeholder: 'Add a subject, e.g. CSCI235' });
  const datalist = h('datalist', { id: 'subjlist' });
  const area = h('div', { class: 'stack' });
  wrap.replaceChildren(
    panel({ cls: 'panel-body' },
      h('div', { class: 'toolbar' },
        field('Semester', semSel),
        h('div', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Subject'), subjInput, datalist),
        h('div', { class: 'toolbar-actions' },
          btn('Add', { icon: 'plus', onclick: () => addSubject(subjInput.value) }),
          mine.length > 0 && btn(`Add my subjects (${mine.join(', ').length <= 32 ? mine.join(', ') : mine.length})`, { variant: 'ghost', title: mine.join(', '), onclick: () => mine.forEach((c) => addSubject(c, true)) })))),
    area);
  subjInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addSubject(subjInput.value); });

  let tt = null;
  const plan = () => (plans[semId] ||= { subjects: [], picks: {} });

  function addSubject(raw, quiet) {
    const code = (raw.match(/[A-Z]{3,4}\s?\d{3}/i) || [raw])[0].toUpperCase().replace(/\s/, '');
    if (!code) return;
    if (tt && !tt.classes.some((c) => c.code.replace(/\s/, '') === code)) { if (!quiet) alertBox(`${code} isn't offered in this semester.`); return; }
    if (!plan().subjects.includes(code)) plan().subjects.push(code);
    subjInput.value = '';
    save('plans', plans);
    draw();
  }
  function alertBox(msg) { area.prepend(notice('warn', msg)); }

  async function load() {
    const id = semId;
    tt = null; // until this semester is in, nothing may draw with the old one
    area.replaceChildren(panel({}, spinner('Loading timetable…')));
    try {
      if (!cache.has(id)) cache.set(id, await getTimetable(id));
    } catch (e) {
      if (id === semId) area.replaceChildren(errorBox(e, load));
      return;
    }
    if (id !== semId) return; // switched semester while loading
    tt = cache.get(id);
    const subjects = new Map();
    tt.classes.forEach((c) => subjects.set(c.code, c.name));
    datalist.replaceChildren(...[...subjects].sort().map(([c, n]) => h('option', { value: `${c} ${n}` })));
    draw();
  }

  function draw() {
    if (!tt) return; // still loading; load() draws when it's done
    const p = plan();
    const sem = semesters.find((s) => s.id === semId);
    const timed = tt.classes.some((c) => c.start);
    const chosen = [];
    const cards = p.subjects.map((code) => {
      const rows = tt.classes.filter((c) => c.code.replace(/\s/, '') === code);
      if (!rows.length) return panel({ title: code, sub: 'Not offered this semester', actions: removeBtn(code) });
      const groups = groupSubject(rows);
      return panel({
        title: code,
        sub: [rows[0].name, rows[0].school, rows[0].note].filter(Boolean).join(' · '),
        actions: removeBtn(code),
      }, h('div', { class: 'panel-body' }, ...groups.map((g) => {
        const key = `${code}|${g.group}`;
        const timedOpts = g.options.filter((o) => o.start);
        if (!timedOpts.length) return h('div', { class: 'choice-group small muted' }, `${g.type || 'Class'}: times not published yet${g.options[0].locationDesc ? ` (${g.options[0].locationDesc})` : ''}`);
        if (!p.picks[key] && timedOpts.length === 1) p.picks[key] = timedOpts[0].option;
        // One option can meet more than once a week: add all its times.
        for (const pick of timedOpts.filter((o) => o.option === p.picks[key])) chosen.push({ day: pick.day, start: pick.start, end: pick.end, title: `${code} ${g.type}`, lines: [pick.location] });
        return h('div', { class: 'choice-group' },
          h('div', { class: 'overline' }, h('span', {}, `${g.type || 'Class'} — pick one`), timedOpts.length > 1 ? h('span', {}, `${timedOpts.length} options`) : null),
          h('div', { class: 'choices', role: 'radiogroup' }, ...timedOpts.sort((a, b) => (a.dayNum - b.dayNum) || a.start.localeCompare(b.start)).map((o) => {
            const on = o.option === p.picks[key];
            const choose = () => { p.picks[key] = p.picks[key] === o.option ? undefined : o.option; save('plans', plans); draw(); };
            return h('div', {
              class: `choice${on ? ' picked' : ''}`, role: 'radio', 'aria-checked': String(on), tabindex: 0,
              onclick: choose,
              onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); choose(); } },
            }, h('input', { type: 'radio', checked: on, tabindex: -1 }),
            h('div', { class: 'grow' },
              h('div', {}, h('span', { class: 'when-line' }, `${o.day} ${o.start}–${o.end}`), h('span', { class: 'where' }, `  ·  ${o.location || 'room TBA'}`)),
              o.lecturer ? h('div', { class: 'small muted' }, o.lecturer) : null));
          })));
      })));
    });
    markClashes(chosen);
    const clashes = chosen.filter((c) => c.clash).length;
    area.replaceChildren();
    mount(area,
      sem?.onOffer && !timed && notice('info', `${sem.name}: only the list of subjects on offer is out. Class times appear here automatically once the timetable is published.`),
      p.subjects.length ? null : panel({}, emptyState({ icon: 'search', title: 'Start planning', hint: 'Add subjects above to see their classes and build a clash-free timetable.' })),
      chosen.length ? panel({
        title: 'Your plan',
        sub: sem?.name,
        actions: clashes ? badge(`${clashes} classes clash`, 'danger', 'alert') : badge('No clashes', 'success', 'check'),
      }, h('div', { class: 'panel-body' }, weekGrid(chosen))) : null,
      cards.length ? h('div', { class: 'grid cols-2 align-start' }, ...cards) : null,
    );
  }

  function removeBtn(code) {
    return btn('Remove', { variant: 'ghost', size: 'sm', icon: 'x', onclick: () => { const p = plan(); p.subjects = p.subjects.filter((x) => x !== code); Object.keys(p.picks).filter((k) => k.startsWith(`${code}|`)).forEach((k) => delete p.picks[k]); save('plans', plans); draw(); } });
  }

  load();
}

export default async function timetable(root, { data, status }) {
  const body = h('div', {});
  let tab = await store('ttTab', 'week');
  const draw = () => {
    body.replaceChildren();
    if (tab === 'week') myWeek(body, data, status);
    else planner(body, data);
  };
  mount(root,
    pageHeader('Timetable', 'Your enrolled classes, plus a planner for this and future semesters. Semesters are read live from MY|UOWD, so new ones show up by themselves.'),
    h('div', { class: 'segmented-bar' }, segmented([['week', 'My week'], ['plan', 'Browse & plan']], tab, (k) => { tab = k; save('ttTab', k); draw(); }, 'Timetable view')),
    body);
  draw();
}
