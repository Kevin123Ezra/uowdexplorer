// Invisible sign-in, run inside the offscreen document. Never opens a tab.
//
//  - Moodle and MY|UOWD use Microsoft SAML. With a live Microsoft session the
//    whole thing is redirects plus one auto-submitted form, so we do it with
//    fetch: follow the redirect to Microsoft, read the SAMLResponse form, and
//    post it back to the site.
//  - SOLS and Resource Booker sign in with JavaScript on their own pages
//    (SOLS also has a security filter that blocks look-alike requests), so we
//    load their real login page in a hidden frame and let it run.
//
// If Microsoft wants a password, MFA or an account choice, all of these simply
// fail, and the service worker tells the user once instead.
import { MOODLE, MOODLE_LOGIN_URL } from './moodle.js';
import { MYUOWD } from './myuowd.js';
import { RB_WEB } from './rb.js';
import { parseHTML, absUrl } from './util.js';

export const MYUOWD_LOGIN_URL = `${MYUOWD}/saml2/uowdintranet/login`;
export const SOLS_LOGIN_URL = 'https://solss.uow.edu.au/sid/sols_login_ctl.login_app';
export const RB_LOGIN_URL = `${RB_WEB}/app/booking-types`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function samlLogin(startUrl) {
  const r1 = await fetch(startUrl, { credentials: 'include' });
  if (!/login\.microsoftonline\.com/.test(r1.url)) return true; // site sent us straight back: already fine
  const doc = parseHTML(await r1.text());
  const form = [...doc.querySelectorAll('form')].find((f) => f.querySelector('input[name="SAMLResponse"]'));
  if (!form) return false; // Microsoft needs the user
  const body = new URLSearchParams();
  form.querySelectorAll('input[name]').forEach((i) => body.append(i.name, i.value));
  await fetch(absUrl(form, 'action', r1.url), { method: 'POST', credentials: 'include', body });
  return true;
}

async function frameLogin(url, isDone, timeoutMs = 35e3) {
  const frame = document.createElement('iframe');
  frame.name = 'uowd-autologin'; // content scripts recognise this frame
  frame.src = url;
  document.body.append(frame);
  try {
    const until = Date.now() + timeoutMs;
    await sleep(3000);
    while (Date.now() < until) {
      if (await isDone().catch(() => false)) return true;
      await sleep(2500);
    }
    return false;
  } finally {
    frame.remove();
  }
}

// ---- "Am I signed in?" checks --------------------------------------------
export async function moodleOk() {
  const r = await fetch(`${MOODLE}/my/`, { credentials: 'include' });
  return !/\/login\//.test(r.url) && /"sesskey":"/.test(await r.text());
}
export async function myuowdOk() {
  const r = await fetch(`${MYUOWD}/timetable/viewer`, { credentials: 'include' });
  return /timetableData/.test(await r.text());
}
export async function solsOk(entryUrl) {
  if (!entryUrl) return false;
  const r = await fetch(entryUrl, { credentials: 'include' });
  return !/sols_login|login\.microsoftonline/.test(r.url) && /Student Online Services|My SOLS/.test(await r.text());
}
const rbOk = (since) => chrome.runtime.sendMessage({ cmd: 'rbTokenSince', since }).then((r) => !!r?.ok);

export async function login(site, ctx = {}) {
  switch (site) {
    case 'moodle':
      if (await moodleOk()) return true;
      await samlLogin(MOODLE_LOGIN_URL);
      return moodleOk();
    case 'myuowd':
      if (await myuowdOk()) return true;
      await samlLogin(MYUOWD_LOGIN_URL);
      return myuowdOk();
    case 'sols':
      if (!ctx.solsEntryUrl) return false;
      if (await solsOk(ctx.solsEntryUrl)) return true;
      return frameLogin(SOLS_LOGIN_URL, () => solsOk(ctx.solsEntryUrl));
    case 'rb': {
      const since = Date.now();
      return frameLogin(RB_LOGIN_URL, () => rbOk(since));
    }
    default:
      return false;
  }
}
