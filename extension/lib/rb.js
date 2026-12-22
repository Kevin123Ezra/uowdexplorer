// Resource Booker (Scientia). JSON API with a bearer token that the content
// script copies from resourcebooker.uowdubai.ac.ae's storage.
//
// Two things the official web app gets wrong, and that this module fixes:
//  1. Its search shifts the chosen time back 4 h (Dubai -> UTC) while the API
//     reads RangeStartTime/RangeEndTime as Dubai time, so it searches the wrong
//     hours and finds nothing. We send the times as typed.
//  2. Its search ignores the booking rules (e.g. it lists rooms 10 days ahead
//     when bookings are only allowed 7 days ahead). We read the rules from the
//     site's own WebsiteConfig text and check every slot against them and your
//     existing bookings before offering it.
import { NeedsLogin, todayDubai, dubaiDate, toMin, fromMin, addDays } from './util.js';

export const RB_WEB = 'https://resourcebooker.uowdubai.ac.ae';
export const RB_API = 'https://cyon-syd-v4-api-d3-01.azurewebsites.net/api';

export function tokenUsable(t, now = Date.now()) {
  if (!t?.token || t.rejected) return false;
  return !t.expiresIn || (now - t.savedAt) / 1000 <= Number(t.expiresIn) - 60;
}

async function token() {
  const { rbToken } = await chrome.storage.local.get('rbToken');
  if (!tokenUsable(rbToken)) throw new NeedsLogin('Resource Booker');
  return rbToken.token;
}

async function api(path, { method = 'GET', body } = {}) {
  const bearer = await token();
  const r = await fetch(RB_API + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 || r.status === 403) {
    // 401: remember it as rejected, since the site may keep offering us the same
    // one. 403 may only be a permission problem, so that token can come back.
    const { rbToken } = await chrome.storage.local.get('rbToken');
    if (rbToken?.token === bearer) {
      if (r.status === 401) await chrome.storage.local.set({ rbToken: { ...rbToken, rejected: true } });
      else await chrome.storage.local.remove('rbToken');
    }
    throw new NeedsLogin('Resource Booker');
  }
  if (!r.ok) throw new Error(`Resource Booker ${path}: HTTP ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// ---- Rules, read from the site's own text -----------------------------
export async function getRules() {
  const r = await fetch(`${RB_API}/WebsiteConfig`);
  const cfg = await r.json();
  const html = `${cfg.LogOnMessage || ''} ${cfg.WelcomeMessage || ''}`;
  const text = new DOMParser().parseFromString(html, 'text/html').body.textContent.replace(/\s+/g, ' ');
  const num = (re) => { const m = text.match(re); return m ? Number(m[1]) : null; };
  const hours = num(/maximum of (\d+(?:\.\d+)?) hours?/i);
  const sessions = text.match(/maximum of (\d+) sessions? in an? (\d+) days?/i);
  return {
    maxMinutes: hours != null ? hours * 60 : null,
    maxDaysAhead: num(/up to (\d+) days? in advance/i),
    maxSessions: sessions ? Number(sessions[1]) : null,
    periodDays: sessions ? Number(sessions[2]) : null,
    holdMinutes: num(/held for the first (\d+) minutes/i),
    source: text.slice(0, 1500),
  };
}

// ---- Booking types (looked up by name, not hard-coded ids) -------------
export async function getBookingTypes() {
  const all = await api('/BookingTypes/ReadOnly');
  return all.map((t) => ({ id: t.Identity, name: t.Name }));
}

export async function getRoomTypes() {
  const types = await getBookingTypes();
  const rooms = types.filter((t) => /meeting room|library room|study room/i.test(t.name));
  return rooms.length ? rooms : types.filter((t) => !/sport|game/i.test(t.name));
}

function searchBody({ date, from, to, check = true }) {
  return {
    CheckAvailability: check,
    RangeStartDate: date, RangeStartTime: from,
    RangeEndDate: date, RangeEndTime: to,
    Duration: Math.max(15, toMin(to) - toMin(from)),
    Query: '', ItemsPerPage: 100, Properties: [], ResourceGroupIdentities: [], LoadedIdentities: [],
  };
}

export async function listRooms(type) {
  const res = await api(`/BookingTypes/${type.id}/BookableResourceGroupsAndResources`, {
    method: 'POST', body: searchBody({ date: todayDubai(), from: '07:00', to: '23:00', check: false }),
  });
  return (res?.Resources || []).map((x) => ({ id: x.Identity, name: x.Name, typeId: type.id, typeName: type.name }));
}

// Rooms free for the whole window, according to the server.
export async function searchFree(type, date, from, to) {
  const res = await api(`/BookingTypes/${type.id}/BookableResourceGroupsAndResources`, {
    method: 'POST', body: searchBody({ date, from, to }),
  });
  return (res?.Resources || []).map((x) => ({ id: x.Identity, name: x.Name, typeId: type.id, typeName: type.name }));
}

export async function busyTimes(typeId, roomId, date) {
  const day0 = dubaiDate(date);
  const start = day0.toISOString();
  const end = dubaiDate(date, '23:59').toISOString();
  const list = await api(`/BookingTypes/${typeId}/Resources/${roomId}/BusyTimes?StartDate=${encodeURIComponent(start)}&EndDate=${encodeURIComponent(end)}&ExcludeExamEvents=false`);
  // Minutes from this day's midnight, clipped to the day, so a block that runs
  // past midnight (or started yesterday) still counts. "24:00" = end of day.
  return (list || []).map((b) => {
    const s = (Date.parse(b.StartDateTime) - day0) / 60e3;
    return { s, e: s + Number(b.Duration), name: b.Name };
  }).filter((b) => b.e > 0 && b.s < 1440)
    .map((b) => ({ start: fromMin(Math.floor(Math.max(0, b.s))), end: fromMin(Math.ceil(Math.min(1440, b.e))), name: b.name }));
}

// Free gaps in a day, trimmed to the 15-minute steps bookings use.
export function freeGaps(busy, { open = '07:00', close = '23:00', notBefore = null } = {}) {
  const blocks = busy.map((b) => [toMin(b.start), toMin(b.end)]).sort((a, b) => a[0] - b[0]);
  let cursor = toMin(open);
  if (notBefore) cursor = Math.max(cursor, toMin(notBefore));
  const end = toMin(close);
  const gaps = [];
  for (const [s, e] of blocks) {
    if (s > cursor) gaps.push([cursor, Math.min(s, end)]);
    cursor = Math.max(cursor, e);
    if (cursor >= end) break;
  }
  if (cursor < end) gaps.push([cursor, end]);
  return gaps.map(([s, e]) => [Math.ceil(s / 15) * 15, Math.floor(e / 15) * 15])
    .filter(([s, e]) => e - s >= 15).map(([s, e]) => ({ start: fromMin(s), end: fromMin(e) }));
}

// ---- Your bookings -----------------------------------------------------
const ACTIVE = /accepted|pending|approved|confirmed|requested/i;

export async function myBookings(fromDate, toDate) {
  const fmt = (d) => d.toISOString().slice(0, 16).replace('T', ' ');
  const list = await api(`/BookingRequests?clearCache=false&startRange=${encodeURIComponent(fmt(dubaiDate(fromDate)))}&endRange=${encodeURIComponent(fmt(dubaiDate(toDate, '23:59')))}`);
  return (list || []).map((b) => ({
    id: b.Identity,
    name: b.Name,
    start: new Date(b.StartDateTime),
    end: new Date(b.EndDateTime),
    status: b.Status,
    active: ACTIVE.test(b.Status || ''),
    typeId: b.BookingTypeIdentity,
    rooms: (b.Resources || []).map((r) => r.Name).filter(Boolean),
    reference: b.Reference,
  }));
}

// Would the site accept this booking? Returns a list of reasons it wouldn't.
export function checkRules(rules, bookings, { date, from, to }, now = new Date()) {
  const reasons = [];
  const start = dubaiDate(date, from);
  const end = dubaiDate(date, to);
  const minutes = (end - start) / 60e3;
  if (minutes <= 0) reasons.push('End time must be after start time.');
  if (start < now) reasons.push('That time has already started.');
  if (rules.maxMinutes && minutes > rules.maxMinutes) reasons.push(`Bookings can be at most ${rules.maxMinutes / 60} h.`);
  if (rules.maxDaysAhead != null) {
    const last = dubaiDate(addDays(todayDubai(now), rules.maxDaysAhead), '23:59');
    if (start > last) reasons.push(`Bookings can only be made ${rules.maxDaysAhead} days in advance.`);
  }
  if (rules.maxSessions && rules.periodDays) {
    const period = rules.periodDays * 86400e3;
    const times = bookings.filter((b) => b.active).map((b) => b.start.getTime());
    const p = start.getTime();
    // Any window of `period` length containing the new booking already full?
    for (const t of [...times, p]) {
      for (const ws of [t, t - period + 1]) {
        if (p < ws || p >= ws + period) continue;
        const inWin = times.filter((x) => x >= ws && x < ws + period).length;
        if (inWin + 1 > rules.maxSessions) {
          reasons.push(`You already have ${inWin} booking${inWin === 1 ? '' : 's'} in a ${rules.periodDays}-day period (limit ${rules.maxSessions}).`);
          return reasons;
        }
      }
    }
  }
  return reasons;
}

export const roomLink = (typeId, roomId, date) => `${RB_WEB}/app/booking-types/${typeId}/resources/${roomId}?date=${date}`;
export const myBookingsLink = () => `${RB_WEB}/app/booking-requests`;
