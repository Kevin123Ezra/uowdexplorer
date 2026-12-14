// Service worker: schedules refreshes, keeps data in chrome.storage, raises
// notifications, and signs back in invisibly when a session expires.
//
// Sign-in rules (after an earlier version opened a pile of tabs):
//  * Automatic sign-in never opens a tab or window. It runs in the hidden
//    offscreen document (see lib/autologin.js).
//  * Failed automatic attempts back off: 15 min, 30 min, 1 h … up to 6 h.
//  * When the user really has to sign in (password/MFA), they get ONE
//    notification per site. A tab opens only when they click it or press
//    "Sign in" in the dashboard; there is never more than one such tab per site,
//    and it closes itself once they're signed in.
import { computeAlerts, badgeCount, DEFAULT_SETTINGS } from './lib/alerts.js';
import { MOODLE, MOODLE_LOGIN_URL } from './lib/moodle.js';
import { MYUOWD } from './lib/myuowd.js';
import { RB_WEB } from './lib/rb.js';

const POLL = 'poll';
const SITES = ['moodle', 'sols', 'myuowd'];
const SITE_NAME = { moodle: 'Moodle', sols: 'SOLS', myuowd: 'MY|UOWD', rb: 'Resource Booker' };

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

// Let the hidden sign-in frame load these sites (they normally refuse to be
// framed). Only applies to frames outside any tab, i.e. our offscreen document.
async function ensureFrameRules() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        responseHeaders: [
          { header: 'x-frame-options', operation: 'remove' },
          { header: 'content-security-policy', operation: 'remove' },
        ],
      },
      condition: {
        resourceTypes: ['sub_frame'],
        tabIds: [chrome.tabs.TAB_ID_NONE],
        requestDomains: ['solss.uow.edu.au', 'login.microsoftonline.com', 'resourcebooker.uowdubai.ac.ae'],
      },
    }],
  });
}

async function setup() {
  const settings = await getSettings();
  await chrome.storage.local.set({ settings });
  await chrome.alarms.clear(POLL);
  chrome.alarms.create(POLL, { periodInMinutes: settings.pollMinutes, delayInMinutes: 1 });
  await ensureFrameRules();
}

chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);
chrome.alarms.onAlarm.addListener((a) => { if (a.name === POLL) refresh({ reason: 'alarm' }); });

// ---- Dashboard -----------------------------------------------------------
async function openDashboard(hash = '') {
  const url = chrome.runtime.getURL('dashboard.html');
  const [tab] = await chrome.tabs.query({ url: `${url}*` });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true, ...(hash ? { url: `${url}${hash}` } : {}) });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: `${url}${hash}` });
  }
}
chrome.action.onClicked.addListener(() => openDashboard());

// ---- Offscreen document (DOMParser + hidden sign-in frame) ----------------
let creating = null;
async function ensureOffscreen() {
  if (chrome.offscreen.hasDocument && await chrome.offscreen.hasDocument()) return;
  creating ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['DOM_PARSER', 'IFRAME_SCRIPTING'],
    justification: 'Read Moodle, SOLS and MY|UOWD pages, and sign back in without opening tabs.',
  }).catch((e) => { if (!/single offscreen/i.test(String(e))) throw e; });
  await creating;
  creating = null;
}

async function toOffscreen(msg) {
  await ensureOffscreen();
  const send = () => chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
  let res = await send().catch(() => undefined);
  if (!res) { await new Promise((r) => setTimeout(r, 700)); res = await send(); }
  if (res?.error) throw new Error(res.error);
  return res;
}

// ---- Invisible sign-in with backoff ---------------------------------------
const BACKOFF_MIN = 15 * 60e3;
const BACKOFF_MAX = 6 * 3600e3;
const loginLocks = {};

async function autoLogin(site, { force = false } = {}) {
  if (loginLocks[site]) return loginLocks[site];
  loginLocks[site] = (async () => {
    const { loginState = {} } = await chrome.storage.local.get('loginState');
    const st = loginState[site] || { fails: 0, next: 0, notified: false };
    if (!force && Date.now() < st.next) return false;
    const settings = await getSettings();
    await ensureFrameRules();
    let ok = false;
    try {
      ok = !!(await toOffscreen({ cmd: 'login', site, ctx: { solsEntryUrl: settings.solsEntryUrl } }))?.ok;
    } catch { ok = false; }
    if (ok) {
      loginState[site] = { fails: 0, next: 0, notified: false };
      chrome.notifications.clear(`signin:${site}`);
    } else {
      const fails = st.fails + 1;
      loginState[site] = { ...st, fails, next: Date.now() + Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** (fails - 1)) };
      if (!st.notified) {
        loginState[site].notified = true;
        chrome.notifications.create(`signin:${site}`, {
          type: 'basic', iconUrl: 'icons/icon128.png', priority: 1, requireInteraction: false,
          title: `Sign in to ${SITE_NAME[site]}`,
          message: 'Microsoft needs you to sign in again. Click here; the tab closes by itself when you\'re done.',
        });
      }
    }
    await chrome.storage.local.set({ loginState });
    return ok;
  })().finally(() => { delete loginLocks[site]; });
  return loginLocks[site];
}

// ---- Interactive sign-in: at most one tab per site, closes itself ---------
function signInTarget(site, settings) {
  switch (site) {
    case 'moodle': return { url: MOODLE_LOGIN_URL, done: (u) => u.startsWith(`${MOODLE}/`) && !/\/login\/|\/auth\//.test(u) };
    case 'myuowd': return { url: `${MYUOWD}/saml2/uowdintranet/login`, done: (u) => u.startsWith(`${MYUOWD}/`) && !/\/saml2\//.test(u) };
    case 'sols': return { url: settings.solsEntryUrl || 'https://solss.uow.edu.au/sid/sols_login_ctl.login_app', done: (u, t) => /sols_app_entry/.test(u) && /My SOLS/.test(t || '') };
    case 'rb': return { url: `${RB_WEB}/app/booking-types`, done: (u) => u.startsWith(`${RB_WEB}/app/`) };
    default: return null;
  }
}

async function openSignInTab(site) {
  const { signInTabs = {} } = await chrome.storage.session.get('signInTabs');
  const existing = signInTabs[site] && await chrome.tabs.get(signInTabs[site]).catch(() => null);
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  const target = signInTarget(site, await getSettings());
  if (!target) return;
  const tab = await chrome.tabs.create({ url: target.url, active: true });
  signInTabs[site] = tab.id;
  await chrome.storage.session.set({ signInTabs });
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  const { signInTabs = {} } = await chrome.storage.session.get('signInTabs');
  const site = Object.keys(signInTabs).find((s) => signInTabs[s] === tabId);
  if (!site) return;
  const target = signInTarget(site, await getSettings());
  if (!target?.done(tab.url || '', tab.title)) return;
  delete signInTabs[site];
  await chrome.storage.session.set({ signInTabs });
  const { loginState = {} } = await chrome.storage.local.get('loginState');
  loginState[site] = { fails: 0, next: 0, notified: false };
  await chrome.storage.local.set({ loginState });
  chrome.notifications.clear(`signin:${site}`);
  setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 2000);
  if (site !== 'rb') refresh({ sites: [site], reason: 'signed-in' });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { signInTabs = {} } = await chrome.storage.session.get('signInTabs');
  const site = Object.keys(signInTabs).find((s) => signInTabs[s] === tabId);
  if (site) { delete signInTabs[site]; await chrome.storage.session.set({ signInTabs }); }
});

// ---- Refresh --------------------------------------------------------------
let running = null;

async function doRefresh({ sites = SITES, reason = 'manual' } = {}) {
  const settings = await getSettings();
  const ctx = { solsEntryUrl: settings.solsEntryUrl };
  const results = await toOffscreen({ cmd: 'refresh', sites, ctx });

  // Signed out somewhere: try the invisible sign-in once, then re-read.
  if (settings.silentLogin) {
    const retry = [];
    for (const s of sites.filter((x) => results[x]?.state === 'login')) {
      if (await autoLogin(s)) retry.push(s);
    }
    if (retry.length) Object.assign(results, await toOffscreen({ cmd: 'refresh', sites: retry, ctx }));
  }

  const stored = await chrome.storage.local.get(['data', 'status', 'memory']);
  const data = { ...(stored.data || {}) };
  const status = { ...(stored.status || {}) };
  for (const s of sites) {
    const r = results[s];
    status[s] = { state: r.state, message: r.message || '', at: r.at };
    if (r.state === 'ok') data[s] = { ...r.data, at: r.at };
  }

  const { notifications, memory } = computeAlerts(
    Object.fromEntries(sites.filter((s) => results[s].state === 'ok').map((s) => [s, data[s]])),
    stored.memory || {}, settings,
  );
  await chrome.storage.local.set({ data, status, memory, lastRefresh: { at: Date.now(), reason } });

  const links = (await chrome.storage.local.get('notifLinks')).notifLinks || {};
  for (const n of notifications) {
    const id = `uowd:${n.id}`.slice(0, 500);
    links[id] = n.url;
    chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/icon128.png', title: n.title, message: n.message, priority: 1 });
  }
  await chrome.storage.local.set({ notifLinks: Object.fromEntries(Object.entries(links).slice(-200)) });

  const count = badgeCount(data);
  chrome.action.setBadgeText({ text: count ? String(count) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#c8102e' });
  return { status };
}

function refresh(opts) {
  running ??= doRefresh(opts).finally(() => { running = null; });
  return running;
}

chrome.notifications.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  if (id.startsWith('signin:')) return openSignInTab(id.slice('signin:'.length));
  const { notifLinks } = await chrome.storage.local.get('notifLinks');
  const url = notifLinks?.[id];
  if (!url) return openDashboard();
  if (url.startsWith('dashboard.html')) return openDashboard(url.slice('dashboard.html'.length));
  return chrome.tabs.create({ url });
});

// ---- Messages from dashboard / offscreen / content scripts ----------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target === 'offscreen') return false;
  switch (msg.cmd) {
    case 'refresh':
      refresh({ sites: msg.sites, reason: 'manual' }).then(sendResponse, (e) => sendResponse({ error: String(e) }));
      return true;
    case 'login': // dashboard "Sign in" button: try invisibly first, then one tab
      autoLogin(msg.site, { force: true }).then(async (ok) => {
        if (!ok) await openSignInTab(msg.site);
        if (ok && msg.site !== 'rb') refresh({ sites: [msg.site], reason: 'signed-in' });
        sendResponse({ ok });
      });
      return true;
    case 'rbToken':
      if (msg.token) chrome.storage.local.set({ rbToken: { token: msg.token, expiresIn: msg.expiresIn, savedAt: Date.now() } });
      return false;
    case 'rbTokenSince':
      chrome.storage.local.get('rbToken').then(({ rbToken }) => sendResponse({ ok: !!rbToken && rbToken.savedAt >= msg.since }));
      return true;
    case 'solsEntry':
      getSettings().then((s) => {
        if (s.solsEntryUrl !== msg.url) chrome.storage.local.set({ settings: { ...s, solsEntryUrl: msg.url } });
      });
      return false;
    case 'settingsChanged':
      setup().then(() => sendResponse({ ok: true }));
      return true;
    default:
      return false;
  }
});
