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

// The interactive ones still need a fresh start when their site's data first
// arrives or its sign-in is fixed; otherwise they'd stay on "no data yet".
const VIEW_SITE = { materials: 'moodle', timetable: 'sols' };
const siteReady = (site) => state.status[site]?.state === 'ok' && !!state.data[site];

const root = document.getElementById('view');
let current = null;
let state = {};
let refreshError = '';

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
  const lastEl = document.getElementById('last');
  lastEl.title = refreshError;
  lastEl.textContent = refreshError ? 'Refresh failed. Try again.' : !last ? 'Not refreshed yet' : now - last < 60e3 ? 'Updated just now' : `Updated ${relTime(last)}`;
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
  // Each render gets its own container, so a view that is still loading when you
  // switch tabs can't add its content to the next one.
  const page = h('div', { class: 'page' });
  root.replaceChildren(page);
  const ctx = { ...state, refresh, go: (v) => { location.hash = v; } };
  Promise.resolve(VIEWS[name](page, ctx)).catch((e) => page.append(notice('err', h('pre', {}, String(e?.stack || e)))));
}

async function refresh(sites) {
  const btn = document.getElementById('refresh');
  const label = btn.querySelector('.label');
  btn.disabled = true;
  btn.classList.add('is-busy');
  label.textContent = 'Refreshing…';
  try {
    const res = await chrome.runtime.sendMessage({ cmd: 'refresh', sites });
    refreshError = res?.error || '';
  } catch (e) {
    refreshError = String(e?.message || e);
  } finally {
    btn.disabled = false;
    btn.classList.remove('is-busy');
    label.textContent = 'Refresh';
    updateChrome();
  }
}

// Nav and refresh icons come from the shared icon set.
document.querySelectorAll('#nav a[data-icon]').forEach((a) => a.prepend(icon(a.dataset.icon)));
document.getElementById('refresh').prepend(icon('refresh'));
document.getElementById('refresh').addEventListener('click', () => refresh());
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(location.hash.slice(1), true); });

chrome.storage.onChanged.addListener(async (changes) => {
  if (!changes.data && !changes.status && !changes.settings && !changes.lastRefresh) return;
  if (changes.lastRefresh) refreshError = ''; // a refresh got through
  const site = VIEW_SITE[current];
  const wasReady = site && siteReady(site);
  await loadState();
  if (LIVE.has(current) || (site && VIEW_SITE[current] === site && !wasReady && siteReady(site))) render(current);
});

setInterval(updateChrome, 60e3);

await loadState();
render(location.hash.slice(1) || 'overview', true);
// First open (or stale data): refresh in the background.
if (!state.lastRefresh || Date.now() - state.lastRefresh.at > 10 * 60e3) refresh();
