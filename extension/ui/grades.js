import { h, mount, statusBox, pageHeader, section, panel, emptyState, badge, tableWrap } from './dom.js';

function weightNum(w) { const n = parseFloat(w); return Number.isFinite(n) ? n : null; }

function subjectCard(sub) {
  const graded = sub.items.filter((i) => i.percent != null && weightNum(i.weight) != null);
  const earned = graded.reduce((s, i) => s + (i.percent * weightNum(i.weight)) / 100, 0);
  const weightDone = graded.reduce((s, i) => s + weightNum(i.weight), 0);
  const avg = weightDone ? (earned / weightDone) * 100 : null;
  return panel({
    title: sub.code,
    sub: `${sub.name}${sub.session ? ` · ${sub.session}` : ''}`,
    actions: weightDone ? h('div', { class: 'when' },
      h('strong', {}, `${earned.toFixed(1)} / ${weightDone.toFixed(0)}%`),
      h('span', {}, `≈ ${avg.toFixed(0)}% so far`)) : badge('No marks yet'),
  },
  tableWrap(h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Assessment'), h('th', { class: 'num' }, 'Mark'), h('th', { class: 'num' }, 'Weight'), h('th', { class: 'col-meter', 'aria-label': 'Progress' }))),
    h('tbody', {}, ...sub.items.map((i) => h('tr', {},
      h('td', {}, i.name, i.comments ? h('div', { class: 'cell-sub' }, i.comments) : null),
      h('td', { class: 'num' }, i.mark || h('span', { class: 'muted' }, '—')),
      h('td', { class: 'num muted' }, i.weight || ''),
      h('td', { class: 'col-meter' }, i.percent != null
        ? h('div', { class: `meter${i.percent < 50 ? ' danger' : ''}`, title: `${i.percent}%` }, h('i', { style: { width: `${Math.min(100, i.percent)}%` } }))
        : null)))))));
}

const GRADE_TONE = { HD: 'success', D: 'success', C: 'brand', P: '', PS: '', F: 'danger', FW: 'danger', TF: 'danger' };

export default function grades(root, { data, status }) {
  const s = data.sols;
  mount(root,
    pageHeader('Grades', 'Assessment marks and final grades from SOLS. You get an alert when a new mark appears.'),
    statusBox('sols', status.sols));
  if (!s) { mount(root, panel({}, emptyState({ icon: 'grad', title: 'No SOLS data yet', hint: 'Press Refresh to load your marks.' }))); return; }

  const record = [...s.record].reverse();
  mount(root,
    section('Assessment marks', { meta: s.results.year || '' },
      // SOLS lists the earliest session first; show the current one first.
      s.results.subjects.length
        ? h('div', { class: 'grid cols-2 align-start' }, ...[...s.results.subjects].reverse().map(subjectCard))
        : panel({}, emptyState({ compact: true, icon: 'grad', title: 'No marks released yet' }))),
    section('Final grades', { meta: record.length ? `${record.length} subjects` : '' },
      panel({}, record.length ? tableWrap(h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, ...['Year', 'Session', 'Subject', 'CP', 'Mark', 'Grade', 'Status'].map((t, i) => h('th', { class: i === 3 || i === 4 ? 'num' : '' }, t)))),
        h('tbody', {}, ...record.map((r) => h('tr', {},
          h('td', {}, r.year), h('td', {}, r.session), h('td', {}, h('b', {}, r.code)), h('td', { class: 'num' }, r.creditPoints),
          h('td', { class: 'num' }, r.mark || h('span', { class: 'muted' }, '—')),
          h('td', {}, r.grade ? badge(r.grade, GRADE_TONE[r.grade] ?? '') : h('span', { class: 'muted' }, '—')),
          h('td', { class: 'muted' }, r.status))))))
        : emptyState({ compact: true, icon: 'grad', title: 'No enrolment record found' }))),
  );
}
