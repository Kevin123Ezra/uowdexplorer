// Tiny DOM helpers and the dashboard's shared components. Text from the
// university sites is always inserted as text (never innerHTML).
import { icon } from './icons.js';

export { icon };

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (typeof v !== 'string' && k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return mount(el, ...kids);
}

// Append children, skipping null/false (Element.append would print "null").
export function mount(el, ...kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

// ---- Components ------------------------------------------------------------

// Button or link styled as a button. variant: '' | 'primary' | 'ghost'; size: '' | 'sm'.
export function btn(label, { icon: ic, iconAfter, variant = '', size = '', href, title, onclick, disabled, cls = '', ...rest } = {}) {
  const className = ['btn', variant, size, !label && 'icon', cls].filter(Boolean).join(' ');
  const kids = [ic && icon(ic), label && h('span', { class: 'label' }, label), iconAfter && icon(iconAfter)];
  if (href) return h('a', { class: className, href, target: '_blank', rel: 'noopener', title, ...rest }, kids);
  return h('button', { type: 'button', class: className, title, onclick, disabled, 'aria-label': !label ? title : null, ...rest }, kids);
}

export function badge(text, tone = '', ic) {
  return h('span', { class: `badge ${tone}`.trim() }, ic && icon(ic), text);
}

export function pageHeader(title, desc, actions = []) {
  const acts = [actions].flat(Infinity).filter(Boolean);
  return h('header', { class: 'page-head' },
    h('div', { class: 'titles' }, h('h1', {}, title), desc && h('p', { class: 'desc' }, desc)),
    acts.length ? h('div', { class: 'actions' }, acts) : null);
}

// A titled group of content between panels.
export function section(title, { meta, actions } = {}, ...body) {
  return h('section', { class: 'section' },
    h('div', { class: 'section-head' },
      h('h2', {}, title, meta != null && meta !== '' ? h('span', { class: 'meta' }, meta) : null),
      actions ? h('div', { class: 'row' }, actions) : null),
    body);
}

// Surface with an optional header. Body children go in as-is, so callers pick
// `.list`, `.panel-body`, `.table-wrap` etc.
export function panel({ title, sub, actions, tone, cls = '', ...rest } = {}, ...body) {
  return h('div', { class: ['panel', tone && `tone-${tone}`, cls].filter(Boolean).join(' '), ...rest },
    title != null ? h('div', { class: 'panel-head' },
      h('div', { class: 'titles' }, h('h2', {}, title), sub && h('div', { class: 'sub-title' }, sub)),
      actions ? h('div', { class: 'actions' }, actions) : null) : null,
    body);
}

export function emptyState({ icon: ic = 'inbox', title, hint, action, compact } = {}) {
  return h('div', { class: `empty${compact ? ' compact' : ''}` },
    h('div', { class: 'empty-icon' }, icon(ic)),
    title && h('div', { class: 'empty-title' }, title),
    hint && h('div', { class: 'empty-hint' }, hint),
    action);
}

export const spinner = (label = 'Loading…', inline = false) => h('div', { class: `loading${inline ? ' inline' : ''}`, role: 'status' }, h('span', { class: 'spin' }), label);

const NOTICE_ICON = { warn: 'alert', err: 'error', info: 'info' };
export function notice(tone, body, actions) {
  const acts = [actions].flat(Infinity).filter(Boolean);
  return h('div', { class: `notice ${tone}`, role: tone === 'err' ? 'alert' : null },
    icon(NOTICE_ICON[tone] || 'info'),
    h('div', { class: 'notice-body' }, h('div', {}, body), acts.length ? h('div', { class: 'notice-actions' }, acts) : null));
}

// Segmented control. options: [[value, label]]; onChange(value).
export function segmented(options, value, onChange, label) {
  const bar = h('div', { class: 'segmented', role: 'group', 'aria-label': label });
  const draw = (v) => bar.replaceChildren(...options.map(([k, text]) => h('button', {
    type: 'button', 'aria-pressed': String(k === v),
    onclick: () => { if (k !== v) { draw(k); onChange(k); } },
  }, text)));
  draw(value);
  return bar;
}

export function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint && h('span', { class: 'field-hint' }, hint));
}

export const tableWrap = (table) => h('div', { class: 'table-wrap' }, table);

// ---- Formatting --------------------------------------------------------------

const DUBAI = { timeZone: 'Asia/Dubai' };
export const fmtDateTime = (ms) => new Date(ms).toLocaleString('en-GB', { ...DUBAI, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-GB', { ...DUBAI, weekday: 'short', day: 'numeric', month: 'short' });
export const fmtTime = (ms) => new Date(ms).toLocaleTimeString('en-GB', { ...DUBAI, hour: '2-digit', minute: '2-digit' });

export function relTime(ms, now = Date.now()) {
  const d = ms - now;
  const a = Math.abs(d);
  const m = Math.round(a / 60e3), hr = Math.round(a / 3600e3), dy = Math.round(a / 86400e3);
  const s = m < 60 ? `${m} min` : hr < 48 ? `${hr} h` : `${dy} days`;
  return d >= 0 ? `in ${s}` : `${s} ago`;
}

// ---- Sites, sign-in, status ---------------------------------------------------

export const SITE_KEY = { Moodle: 'moodle', SOLS: 'sols', 'MY|UOWD': 'myuowd', 'Resource Booker': 'rb' };
export const SITE_NAME = { moodle: 'Moodle', sols: 'SOLS', myuowd: 'MY|UOWD', rb: 'Resource Booker' };

let settingsRef = {};
export const setSettings = (s) => { settingsRef = s || {}; };
export const getSettingsRef = () => settingsRef;

export function siteHome(site) {
  return {
    moodle: 'https://moodle.uowplatform.edu.au/my/',
    sols: settingsRef.solsEntryUrl || 'https://solss.uow.edu.au/sid/sols_app_entry.call_main',
    myuowd: 'https://my.uowdubai.ac.ae/',
    rb: 'https://resourcebooker.uowdubai.ac.ae/',
  }[site];
}

// Try the invisible sign-in; if Microsoft needs the user, the service worker
// opens (or focuses) a single sign-in tab that closes itself when done.
export async function signIn(site) {
  const r = await chrome.runtime.sendMessage({ cmd: 'login', site }).catch(() => null);
  return !!r?.ok;
}

export function errorBox(e, retry) {
  const retryBtn = retry && btn('Retry', { size: 'sm', icon: 'refresh', onclick: retry });
  if (e?.name === 'NeedsLogin') {
    const key = SITE_KEY[e.site] || 'moodle';
    const hint = h('span', { class: 'small muted' });
    const signBtn = btn(`Sign in to ${e.site}`, { size: 'sm', variant: 'primary', onclick: async () => {
      signBtn.disabled = true;
      signBtn.querySelector('.label').textContent = 'Signing in…';
      const ok = await signIn(key);
      if (ok) { retry?.(); return; }
      signBtn.disabled = false;
      signBtn.querySelector('.label').textContent = `Sign in to ${e.site}`;
      hint.textContent = 'Finish signing in in the tab that opened (it closes itself), then Retry.';
    } });
    return notice('warn', `You're signed out of ${e.site}.`, [signBtn, retryBtn, hint]);
  }
  if (e?.name === 'NeedsSetup') return notice('warn', e.message);
  return notice('err', String(e?.message || e), retryBtn);
}

// Status from the background refresh (stored as {state, message}).
export function statusBox(site, st) {
  if (!st || st.state === 'ok') return null;
  if (st.state === 'login') return errorBox(Object.assign(new Error(st.message), { name: 'NeedsLogin', site: SITE_NAME[site] }), () => chrome.runtime.sendMessage({ cmd: 'refresh', sites: [site] }));
  if (st.state === 'setup') return notice('warn', st.message);
  return notice('err', `${SITE_NAME[site]}: ${st.message}`);
}

export async function store(key, fallback) {
  const r = await chrome.storage.local.get(key);
  return r[key] ?? fallback;
}
export const save = (key, value) => chrome.storage.local.set({ [key]: value });

// ---- Week grid -------------------------------------------------------------------

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const todayName = () => WEEKDAYS[new Date(Date.now() + 4 * 3600e3).getUTCDay()];

// Generic week grid. items: {day:'Monday', start:'08:30', end:'10:30', title, lines:[], clash}
export function weekGrid(items, { from = '07:30', to = '21:00' } = {}) {
  const ALL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const used = new Set(items.map((i) => i.day));
  const days = ALL.filter((d, i) => i < 5 || used.has(d));
  const toMin = (t) => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
  let start = toMin(from), end = toMin(to);
  for (const it of items) {
    if (!it.start || !it.end) continue;
    start = Math.min(start, Math.floor(toMin(it.start) / 30) * 30);
    end = Math.max(end, Math.ceil(toMin(it.end) / 30) * 30);
  }
  const slots = (end - start) / 30;
  const today = todayName();
  const grid = h('div', { class: 'week' });
  grid.style.setProperty('--days', days.length);
  days.forEach((d, i) => grid.append(h('div', { class: `hd${d === today ? ' today' : ''}`, style: { gridColumn: i + 2 } }, d.slice(0, 3))));
  for (let s = 0; s < slots; s++) {
    const t = start + s * 30;
    if (s % 2 === 0) grid.append(h('div', { class: 'tm', style: { gridRow: s + 2 } }, `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`));
    grid.append(h('div', { class: `ln${s % 2 ? ' half' : ''}`, style: { gridRow: s + 2 } }));
  }
  // Overlapping classes sit side by side in lanes instead of on top of each other.
  const shown = items.filter((it) => days.includes(it.day) && it.start && it.end)
    .sort((x, y) => toMin(x.start) - toMin(y.start) || toMin(y.end) - toMin(x.end));
  const overlaps = (x, y) => x !== y && x.day === y.day && toMin(x.start) < toMin(y.end) && toMin(y.start) < toMin(x.end);
  const lane = new Map();
  for (const it of shown) {
    const taken = new Set(shown.filter((o) => lane.has(o) && overlaps(o, it)).map((o) => lane.get(o)));
    let l = 0;
    while (taken.has(l)) l++;
    lane.set(it, l);
  }
  for (const it of shown) {
    const col = days.indexOf(it.day);
    const lanes = 1 + Math.max(lane.get(it), ...shown.filter((o) => overlaps(o, it)).map((o) => lane.get(o)));
    const r0 = Math.round((toMin(it.start) - start) / 30) + 2;
    const span = Math.max(1, Math.round((toMin(it.end) - toMin(it.start)) / 30));
    const el = h('div', { class: `blk${it.clash ? ' clash' : ''}`, style: { gridColumn: col + 2, gridRow: `${r0} / span ${span}` }, title: [it.title, `${it.start}–${it.end}`, ...(it.lines || [])].join('\n') },
      h('b', {}, it.title), h('div', {}, `${it.start}–${it.end}`), ...(it.lines || []).map((l) => h('div', {}, l)));
    el.style.setProperty('--lane', lane.get(it));
    el.style.setProperty('--lanes', lanes);
    grid.append(el);
  }
  return h('div', { class: 'week-scroll' }, grid);
}

export function markClashes(items) {
  const toMin = (t) => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
  for (const a of items) a.clash = false;
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i], b = items[j];
    if (a.day && a.day === b.day && a.start && b.start && toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end)) a.clash = b.clash = true;
  }
  return items;
}
