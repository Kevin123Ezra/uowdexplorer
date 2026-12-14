import { h, setSettings, relTime, notice, icon } from './ui/dom.js';
import overview from './ui/overview.js';
import due from './ui/due.js';
import materials from './ui/materials.js';
import grades from './ui/grades.js';
import timetable from './ui/timetable.js';
import rooms from './ui/rooms.js';
import mail from './ui/mail.js';
import account from './ui/account.js';

const VIEWS = { overview, due, materials, grades, timetable, rooms, mail, account };
// Views that only show stored data get re-rendered when a refresh lands;
// the interactive ones (materials, timetable, rooms) keep their state.
const LIVE = new Set(['overview', 'due', 'grades', 'mail']);

const root = document.getElementById('view');
let current = null;
let state = {};

async function loadState() {
  state = await chrome.storage.local.get(['data', 'status', 'settings', 'lastRefresh']);
  state.data ||= {};
  state.status ||= {};
  state.settings ||= {};
  setSettings(state.settings);
  updateChrome();
}

function updateChrome() {
  const now = Date.now();
  const dueSoon = (state.data.moodle?.events || []).filter((e) => e.actionable && e.due > now - 3 * 86400e3 && e.due < now + 7 * 86400e3).length;
  document.querySelector('[data-count="due"]').textContent = dueSoon || '';
  document.querySelector('[data-count="mail"]').textContent = state.data.sols?.mail?.length || '';
  const last = state.lastRefresh?.at;
  document.getElementById('last').textContent = !last ? 'Not refreshed yet' : now - last < 60e3 ? 'Updated just now' : `Updated ${relTime(last)}`;
}

function render(name, enter = false) {
  if (!VIEWS[name]) name = 'overview';
  current = name;
  root.classList.toggle('enter', enter);
  document.querySelectorAll('#nav a').forEach((a) => {
    const on = a.dataset.view === name;
    a.classList.toggle('active', on);
    if (on) { a.setAttribute('aria-current', 'page'); a.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } else a.removeAttribute('aria-current');
  });
  root.replaceChildren();
  const ctx = { ...state, refresh, go: (v) => { location.hash = v; } };
  Promise.resolve(VIEWS[name](root, ctx)).catch((e) => root.append(notice('err', h('pre', {}, String(e?.stack || e)))));
}

async function refresh(sites) {
  const btn = document.getElementById('refresh');
  const label = btn.querySelector('.label');
  btn.disabled = true;
  btn.classList.add('is-busy');
  label.textContent = 'Refreshing…';
  try {
    await chrome.runtime.sendMessage({ cmd: 'refresh', sites });
  } finally {
    btn.disabled = false;
    btn.classList.remove('is-busy');
    label.textContent = 'Refresh';
  }
}

// Nav and refresh icons come from the shared icon set.
document.querySelectorAll('#nav a[data-icon]').forEach((a) => a.prepend(icon(a.dataset.icon)));
document.getElementById('refresh').prepend(icon('refresh'));
document.getElementById('refresh').addEventListener('click', () => refresh());
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(location.hash.slice(1), true); });

chrome.storage.onChanged.addListener(async (changes) => {
  if (!changes.data && !changes.status && !changes.settings && !changes.lastRefresh) return;
  await loadState();
  if (LIVE.has(current)) render(current);
});

setInterval(updateChrome, 60e3);

await loadState();
render(location.hash.slice(1) || 'overview', true);
// First open (or stale data): refresh in the background.
if (!state.lastRefresh || Date.now() - state.lastRefresh.at > 10 * 60e3) refresh();
