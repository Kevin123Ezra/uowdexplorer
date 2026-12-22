// Shared helpers. Everything here runs in a page context (dashboard or offscreen
// document), so DOMParser and fetch-with-cookies are available.

export const TZ = '+04:00'; // Asia/Dubai, no daylight saving
const TZ_MS = 4 * 3600e3;

export class NeedsLogin extends Error {
  constructor(site) {
    super(`Sign in to ${site} needed`);
    this.name = 'NeedsLogin';
    this.site = site;
  }
}

export class NeedsSetup extends Error {
  constructor(message) {
    super(message);
    this.name = 'NeedsSetup';
  }
}

export async function fetchText(url, opts = {}) {
  const r = await fetch(url, { credentials: 'include', ...opts });
  return { url: r.url, status: r.status, text: await r.text() };
}

export const parseHTML = (text) => new DOMParser().parseFromString(text, 'text/html');

export const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

// Text of an element with <br>/block boundaries kept as newlines.
export function textLines(el) {
  if (!el) return '';
  const c = el.cloneNode(true);
  c.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  c.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6').forEach((b) => b.append('\n'));
  return c.textContent.split('\n').map(clean).filter(Boolean).join('\n');
}

// Parsed documents resolve relative links against the extension's own URL, so
// always rebuild absolute URLs from the raw attribute and the real site base.
export function absUrl(el, attr, base) {
  const raw = el && el.getAttribute(attr);
  if (!raw) return null;
  try { return new URL(raw, base).href; } catch { return null; }
}

// ---- Dubai time helpers -------------------------------------------------
export const todayDubai = (d = new Date()) => new Date(d.getTime() + TZ_MS).toISOString().slice(0, 10);
export const hmDubai = (d) => new Date(d.getTime() + TZ_MS).toISOString().slice(11, 16);
export const dubaiDate = (dateStr, time = '00:00') => new Date(`${dateStr}T${time}:00${TZ}`);
export const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const fromMin = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Pull a JSON array literal that follows `marker` out of a script blob,
// respecting strings so brackets inside text don't break it.
export function extractJsonArray(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0) return null;
  const start = text.indexOf('[', i);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < text.length; j++) {
    const ch = text[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(start, j + 1));
    }
  }
  return null;
}

// File/folder names safe for chrome.downloads (Windows rules). Long names are
// cut before the extension, so "….pdf" stays a PDF.
export function safeName(s, max = 80) {
  const trimEnd = (x) => x.replace(/[. ]+$/, '');
  const out = trimEnd(clean(s).replace(/\p{Cf}/gu, '').replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').replace(/^\.+/, '_'));
  if (out.length <= max) return out || 'untitled';
  const ext = (out.match(/\.[A-Za-z0-9]{1,8}$/) || [''])[0];
  return trimEnd(out.slice(0, max - ext.length)) + ext;
}

// Run async jobs with limited concurrency.
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      try { results[i] = { ok: true, value: await fn(items[i], i) }; }
      catch (e) { results[i] = { ok: false, error: e }; }
    }
  });
  await Promise.all(workers);
  return results;
}
