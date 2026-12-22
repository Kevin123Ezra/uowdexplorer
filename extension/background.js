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
import { MOODLE, MOODLE_LOGIN_URL, materialsKey, folderKey } from './lib/moodle.js';
import { MYUOWD } from './lib/myuowd.js';
import { RB_WEB, tokenUsable } from './lib/rb.js';

const POLL = 'poll';
const SITES = ['moodle', 'sols', 'myuowd'];
const SITE_NAME = { moodle: 'Moodle', sols: 'SOLS', myuowd: 'MY|UOWD', rb: 'Resource Booker' };

// Chrome stops an idle worker after ~30 s, but a hidden sign-in can take longer.
// Calling any extension API resets that timer.
async function keepAlive(promise) {
  const t = setInterval(() => chrome.runtime.getPlatformInfo(), 20e3);
  try { return await promise; } finally { clearInterval(t); }
}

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
chrome.alarms.onAlarm.addListener((a) => { if (a.name === POLL) refresh({ reason: 'alarm' }).catch(() => {}); });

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
  try { await creating; } finally { creating = null; }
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
const SIGNED_IN = { fails: 0, next: 0, notified: false };

// Read-modify-write, one at a time, so sites signing in together don't
// overwrite each other's state.
let loginStateQueue = Promise.resolve();
function updateLoginState(change) {
  const job = loginStateQueue.then(async () => {
    const { loginState = {} } = await chrome.storage.local.get('loginState');
    change(loginState);
    await chrome.storage.local.set({ loginState });
  });
  loginStateQueue = job.catch(() => {});
  return job;
}

async function markSignedIn(sites) {
  await updateLoginState((all) => { for (const s of sites) all[s] = { ...SIGNED_IN }; });
  for (const s of sites) chrome.notifications.clear(`signin:${s}`);
}

async function autoLogin(site, { force = false } = {}) {
  if (loginLocks[site]) return loginLocks[site];
  loginLocks[site] = keepAlive((async () => {
    const { loginState = {} } = await chrome.storage.local.get('loginState');
    const st = loginState[site] || SIGNED_IN;
    if (!force && Date.now() < st.next) return false;
    const settings = await getSettings();
    await ensureFrameRules();
    let ok = false;
    try {
      ok = !!(await toOffscreen({ cmd: 'login', site, ctx: { solsEntryUrl: settings.solsEntryUrl } }))?.ok;
    } catch { ok = false; }
    if (ok) {
      await markSignedIn([site]);
    } else {
      const fails = st.fails + 1;
      await updateLoginState((all) => {
        all[site] = { fails, next: Date.now() + Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** (fails - 1)), notified: st.notified || !force };
      });
      // A forced attempt comes from the dashboard, which opens the tab itself.
      if (!st.notified && !force) {
        chrome.notifications.create(`signin:${site}`, {
          type: 'basic', iconUrl: 'icons/icon128.png', priority: 1, requireInteraction: false,
          title: `Sign in to ${SITE_NAME[site]}`,
          message: 'Microsoft needs you to sign in again. Click here; the tab closes by itself when you\'re done.',
        });
      }
    }
    return ok;
  })()).finally(() => { delete loginLocks[site]; });
  return loginLocks[site];
}

// ---- Interactive sign-in: at most one tab per site, closes itself ---------
function signInTarget(site, settings) {
  switch (site) {
    case 'moodle': return { url: MOODLE_LOGIN_URL, done: (u) => u.startsWith(`${MOODLE}/`) && !/\/login\/|\/auth\//.test(u) };
    case 'myuowd': return { url: `${MYUOWD}/saml2/uowdintranet/login`, done: (u) => u.startsWith(`${MYUOWD}/`) && !/\/saml2\//.test(u) };
    case 'sols': return { url: settings.solsEntryUrl || 'https://solss.uow.edu.au/sid/sols_login_ctl.login_app', done: (u, t) => /sols_app_entry/.test(u) && /My SOLS/.test(t || '') };
    // The start page is also where sign-in ends, so the URL says nothing here:
    // the tab is done when it hands us a working token (see 'rbToken' below).
    case 'rb': return { url: `${RB_WEB}/app/booking-types`, done: () => false };
    default: return null;
  }
}

// Everything that touches signInTabs runs one at a time, so a double click (or
// two sites at once) can't open a second tab or lose track of one.
let signInTabQueue = Promise.resolve();
function withSignInTabs(fn) {
  const job = signInTabQueue.then(async () => fn((await chrome.storage.session.get('signInTabs')).signInTabs || {}));
  signInTabQueue = job.catch(() => {});
  return job;
}

const openSignInTab = (site) => withSignInTabs(async (signInTabs) => {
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
});

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  const { signInTabs = {} } = await chrome.storage.session.get('signInTabs');
  const site = Object.keys(signInTabs).find((s) => signInTabs[s] === tabId);
  if (!site) return;
  const target = signInTarget(site, await getSettings());
  if (target?.done(tab.url || '', tab.title)) await finishSignIn(site, tabId);
});

async function finishSignIn(site, tabId) {
  const ours = await withSignInTabs(async (signInTabs) => {
    if (signInTabs[site] !== tabId) return false;
    delete signInTabs[site];
    await chrome.storage.session.set({ signInTabs });
    return true;
  });
  if (!ours) return;
  await markSignedIn([site]);
  setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 2000);
  if (site !== 'rb') refresh({ sites: [site], reason: 'signed-in' }).catch(() => {});
}

chrome.tabs.onRemoved.addListener((tabId) => withSignInTabs(async (signInTabs) => {
  const site = Object.keys(signInTabs).find((s) => signInTabs[s] === tabId);
  if (site) { delete signInTabs[site]; await chrome.storage.session.set({ signInTabs }); }
}));

// ---- Refresh --------------------------------------------------------------
async function doRefresh({ sites, reason }) {
  const settings = await getSettings();
  const ctx = { solsEntryUrl: settings.solsEntryUrl };
  const results = await toOffscreen({ cmd: 'refresh', sites, ctx });

  // Save what we have straight away, then deal with sites that are signed out:
  // try the invisible sign-in once and re-read. One slow sign-in must not hold
  // up (or lose) everyone else's data.
  const signedOut = settings.silentLogin ? sites.filter((s) => results[s]?.state === 'login') : [];
  const ready = sites.filter((s) => !signedOut.includes(s));
  if (ready.length) await commit(ready, results, settings, reason);
  for (const s of signedOut) {
    if (await autoLogin(s)) {
      const again = await toOffscreen({ cmd: 'refresh', sites: [s], ctx }).catch(() => null);
      if (again?.[s]) results[s] = again[s];
    }
    await commit([s], results, settings, reason);
  }
  return { ok: true };
}

// Keep the Materials tab's saved lists current, and drop those of courses that
// are no longer on the list (with the folders inside them).
async function saveMaterials({ courses, contents = {} }, oldCourses = [], at) {
  await chrome.storage.local.set(Object.fromEntries(Object.entries(contents).map(([id, sections]) => [materialsKey(id), { at, sections }])));
  const gone = oldCourses.filter((o) => !courses.some((c) => c.id === o.id)).map((o) => materialsKey(o.id));
  if (!gone.length) return;
  const old = Object.values(await chrome.storage.local.get(gone));
  const folders = old.flatMap((m) => m.sections.flatMap((s) => s.items.filter((i) => i.type === 'folder').map((i) => folderKey(i.cmid))));
  await chrome.storage.local.remove([...gone, ...folders]);
}

// Store results for these sites, raise alerts and update the badge.
async function commit(sites, results, settings, reason) {
  const stored = await chrome.storage.local.get(['data', 'status', 'memory']);
  const data = { ...(stored.data || {}) };
  const status = { ...(stored.status || {}) };
  for (const s of sites) {
    const r = results[s];
    status[s] = { state: r.state, message: r.message || '', at: r.at };
    if (r.state !== 'ok') continue;
    const { contents, ...rest } = r.data;
    if (s === 'moodle') await saveMaterials(r.data, data.moodle?.courses, r.at);
    data[s] = { ...rest, at: r.at };
  }
  // Reading a site proves we're signed in, however that happened. Without this
  // an old failure would silence the next "Sign in" notification.
  const { loginState = {} } = await chrome.storage.local.get('loginState');
  const recovered = sites.filter((s) => results[s].state === 'ok' && loginState[s]?.fails);
  if (recovered.length) await markSignedIn(recovered);

  const { notifications, memory } = computeAlerts(
    Object.fromEntries(sites.filter((s) => results[s].state === 'ok').map((s) => [s, data[s]])),
    stored.memory || {}, settings,
  );
  await chrome.storage.local.set({ data, status, memory, lastRefresh: { at: Date.now(), reason } });

  if (notifications.length) {
    const links = (await chrome.storage.local.get('notifLinks')).notifLinks || {};
    for (const n of notifications) {
      const id = `uowd:${n.id}`.slice(0, 500);
      links[id] = n.url;
      chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/icon128.png', title: n.title, message: n.message, priority: 1 });
    }
    await chrome.storage.local.set({ notifLinks: Object.fromEntries(Object.entries(links).slice(-200)) });
  }

  const count = badgeCount(data);
  chrome.action.setBadgeText({ text: count ? String(count) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#c8102e' });
}

// One refresh at a time. A request the running one already covers shares its
// result; anything else (other sites, or a site we only just signed in to)
// waits its turn, merged into a single follow-up.
let running = null; // { sites, promise }
let queued = null;

function startRefresh(sites, reason) {
  const promise = keepAlive(doRefresh({ sites, reason })).finally(() => { running = null; });
  running = { sites, promise };
  return promise;
}

function refresh({ sites = SITES, reason = 'manual' } = {}) {
  if (queued) {
    queued.sites = [...new Set([...queued.sites, ...sites])];
    return queued.promise;
  }
  if (!running) return startRefresh(sites, reason);
  if (reason !== 'signed-in' && sites.every((s) => running.sites.includes(s))) return running.promise;
  queued = { sites };
  queued.promise = running.promise.catch(() => {}).then(() => {
    const next = queued.sites;
    queued = null;
    return startRefresh(next, reason);
  });
  return queued.promise;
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

// Resource Booker keeps its token in the page's storage even after it expires,
// so the same one can be reported again. Keep its original age (and any
// rejection) rather than treating it as new. Returns whether we can use it.
async function saveRbToken({ token, expiresIn }) {
  let { rbToken } = await chrome.storage.local.get('rbToken');
  if (token && rbToken?.token !== token) {
    rbToken = { token, expiresIn, savedAt: Date.now() };
    await chrome.storage.local.set({ rbToken });
  }
  return tokenUsable(rbToken);
}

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
        if (ok && msg.site !== 'rb') refresh({ sites: [msg.site], reason: 'signed-in' }).catch(() => {});
        sendResponse({ ok });
      }).catch((e) => sendResponse({ ok: false, error: String(e) }));
      return true;
    case 'rbToken':
      saveRbToken(msg).then(async (ok) => {
        sendResponse({ ok });
        if (ok && sender.tab) await finishSignIn('rb', sender.tab.id);
      }).catch(() => sendResponse({ ok: false }));
      return true;
    case 'rbTokenOk':
      chrome.storage.local.get('rbToken').then(({ rbToken }) => sendResponse({ ok: tokenUsable(rbToken) }));
      return true;
    case 'solsEntry':
      getSettings().then(async (s) => {
        if (s.solsEntryUrl === msg.url) return;
        await chrome.storage.local.set({ settings: { ...s, solsEntryUrl: msg.url } });
        // First time we learn the link: load SOLS now instead of at the next poll.
        if (!s.solsEntryUrl) await refresh({ sites: ['sols'], reason: 'signed-in' });
      }).catch(() => {});
      return false;
    case 'settingsChanged':
      setup().then(() => sendResponse({ ok: true }));
      return true;
    default:
      return false;
  }
});
