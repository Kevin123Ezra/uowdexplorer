// Moodle (moodle.uowplatform.edu.au). The mobile web-service API is disabled on
// this site, so we use the same AJAX endpoint the Moodle web UI uses, with the
// browser's session cookie and the page's sesskey.
import { NeedsLogin, fetchText, parseHTML, clean, textLines, absUrl } from './util.js';

export const MOODLE = 'https://moodle.uowplatform.edu.au';
export const MOODLE_LOGIN_URL = `${MOODLE}/auth/saml2/login.php?wants&idp=7d92f990834b758f5f69b3791c0350af&passive=off`;

// Signed out = sent to Moodle's login page, or off to Microsoft.
const loggedOut = (url) => !url.startsWith(`${MOODLE}/`) || /\/login\//.test(url);

let session = null; // { sesskey: Promise, at }, shared by calls made together

async function loadSesskey() {
  const r = await fetchText(`${MOODLE}/my/`);
  const m = r.text.match(/"sesskey":"([^"]+)"/);
  if (loggedOut(r.url) || !m) throw new NeedsLogin('Moodle');
  return m[1];
}

function getSession() {
  if (!session || Date.now() - session.at > 10 * 60e3) {
    const s = { sesskey: loadSesskey(), at: Date.now() };
    s.sesskey.catch(() => { if (session === s) session = null; });
    session = s;
  }
  return session;
}

export async function ajax(methodname, args, retry = true) {
  const used = getSession();
  const sesskey = await used.sesskey;
  const r = await fetch(`${MOODLE}/lib/ajax/service.php?sesskey=${sesskey}&info=${methodname}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ index: 0, methodname, args }]),
  });
  const j = await r.json();
  const res = Array.isArray(j) ? j[0] : j;
  const code = res.errorcode || res.exception?.errorcode || '';
  if (res.error) {
    if (/sesskey|requirelogin|servicerequireslogin/i.test(code)) {
      if (session === used) session = null;
      // The saved key may just be from an older session: try once with a new one.
      if (retry) return ajax(methodname, args, false);
      throw new NeedsLogin('Moodle');
    }
    throw new Error(`Moodle ${methodname}: ${res.exception?.message || res.error}`);
  }
  return res.data;
}

export async function getCourses() {
  const data = await ajax('core_course_get_enrolled_courses_by_timeline_classification', {
    classification: 'inprogress', limit: 0, offset: 0, sort: 'fullname',
  });
  return data.courses.map((c) => ({
    id: c.id,
    shortname: c.shortname,
    code: (c.shortname.match(/[A-Z]{3,4}\s?\d{3}/) || [c.shortname])[0].replace(/\s/, ''),
    name: clean(c.fullname),
    url: c.viewurl,
  }));
}

// Lecturer/subject evaluation surveys pop up late in semester. The user asked
// for them to be left out.
export function isEvaluation(e) {
  if (['feedback', 'questionnaire', 'survey'].includes(e.module)) return true;
  return /\b(subject|teaching|lecturer|course|unit|student)\s+(evaluation|survey|feedback)\b|\bevaluation survey\b/i.test(e.name);
}

export async function getDueEvents({ pastDays = 14, aheadDays = 90 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const limitnum = 50; // server maximum
  const events = [];
  for (let page = 0; page < 5; page++) {
    const data = await ajax('core_calendar_get_action_events_by_timesort', {
      timesortfrom: now - pastDays * 86400,
      timesortto: now + aheadDays * 86400,
      limitnum,
      ...(events.length ? { aftereventid: events[events.length - 1].id } : {}),
    });
    events.push(...data.events);
    if (data.events.length < limitnum) break;
  }
  return events
    .map((e) => ({
      id: e.id,
      name: clean(e.name),
      activity: clean(e.activityname || e.name),
      module: e.modulename,
      course: e.course?.shortname || '',
      courseId: e.course?.id,
      due: e.timesort * 1000,
      overdue: !!e.overdue,
      action: e.action?.name || '',
      actionable: !!e.action?.actionable,
      url: e.action?.url || e.url,
      viewUrl: e.url,
    }))
    .filter((e) => !isEvaluation(e))
    .sort((a, b) => a.due - b.due);
}

// "What do I need to do" for one assignment-like activity.
export async function getActivityDetails(url) {
  const r = await fetchText(url);
  if (loggedOut(r.url)) throw new NeedsLogin('Moodle');
  const d = parseHTML(r.text);
  const desc = d.querySelector('.activity-description, #intro, .box.generalbox');
  const files = [...(desc?.querySelectorAll('a[href*="pluginfile.php"]') || [])].map((a) => ({
    name: clean(a.textContent) || decodeURIComponent((a.getAttribute('href') || '').split('?')[0].split('/').pop()),
    url: absUrl(a, 'href', MOODLE),
  }));
  const status = {};
  d.querySelectorAll('.submissionstatustable tr, .generaltable tr').forEach((tr) => {
    const k = clean(tr.querySelector('th')?.textContent);
    const v = clean(tr.querySelector('td')?.textContent);
    if (k && v && k.length < 40 && !/comments/i.test(k)) status[k] = v.slice(0, 200);
  });
  return {
    dates: clean(d.querySelector('[data-region="activity-dates"]')?.textContent),
    instructions: textLines(desc).slice(0, 4000),
    files,
    status,
  };
}

// Storage keys for the saved Materials lists (names and links only, never files).
// One key per course/folder, so the dashboard and the background refresh can
// both write without overwriting each other. Value: { at, sections | files }.
export const materialsKey = (courseId) => `materials:${courseId}`;
export const folderKey = (cmid) => `folder:${cmid}`;

// Sections and activities of one course, from the course page.
export async function getCourseContents(courseId) {
  const r = await fetchText(`${MOODLE}/course/view.php?id=${courseId}`);
  if (loggedOut(r.url)) throw new NeedsLogin('Moodle');
  const d = parseHTML(r.text);
  return [...d.querySelectorAll('li.section')].map((sec) => ({
    id: sec.dataset.id,
    number: Number(sec.dataset.number),
    title: clean(sec.querySelector('.sectionname, h3')?.textContent) || `Section ${sec.dataset.number}`,
    items: [...sec.querySelectorAll('li.activity')].map((li) => {
      const nameEl = li.querySelector('.instancename')?.cloneNode(true);
      nameEl?.querySelectorAll('.accesshide').forEach((x) => x.remove());
      const link = li.querySelector('a.aalink') || li.querySelector('a[href*="/mod/"]');
      return {
        cmid: li.dataset.id || (li.id.match(/module-(\d+)/) || [])[1],
        type: (li.className.match(/modtype_(\w+)/) || [])[1] || 'unknown',
        name: clean(nameEl?.textContent) || clean(li.querySelector('.activityname')?.textContent),
        url: absUrl(link, 'href', MOODLE),
        restricted: !link,
      };
    }).filter((x) => x.cmid),
  }));
}

// Work out the real file behind a "File" activity without downloading it.
export async function resolveResource(cmid) {
  const ac = new AbortController();
  const r = await fetch(`${MOODLE}/mod/resource/view.php?id=${cmid}&redirect=1`, {
    credentials: 'include', signal: ac.signal,
  });
  let url = r.url;
  ac.abort();
  if (loggedOut(url)) throw new NeedsLogin('Moodle');
  if (!/pluginfile\.php/.test(url)) {
    // Display set to "embed"/"open": the file link is inside the page.
    const p = await fetchText(`${MOODLE}/mod/resource/view.php?id=${cmid}`);
    const d = parseHTML(p.text);
    const el = d.querySelector('.resourceworkaround a, a[href*="pluginfile.php"]');
    const obj = d.querySelector('object[data*="pluginfile.php"], iframe[src*="pluginfile.php"]');
    url = el ? absUrl(el, 'href', MOODLE) : obj ? absUrl(obj, obj.tagName === 'OBJECT' ? 'data' : 'src', MOODLE) : null;
    if (!url) throw new Error('No file found for this item');
  }
  const path = url.split('?')[0];
  return {
    url: path,
    filename: decodeURIComponent(path.split('/').pop()),
    rev: (path.match(/\/content\/(\d+)\//) || [])[1] || '0',
  };
}

// All files inside a Folder activity (keeps sub-folder paths).
export async function folderFiles(cmid) {
  const r = await fetchText(`${MOODLE}/mod/folder/view.php?id=${cmid}`);
  if (loggedOut(r.url)) throw new NeedsLogin('Moodle');
  const d = parseHTML(r.text);
  const seen = new Set();
  return [...d.querySelectorAll('a[href*="pluginfile.php"]')]
    .map((a) => absUrl(a, 'href', MOODLE).split('?')[0])
    .filter((u) => !seen.has(u) && seen.add(u))
    .map((u) => {
      const after = u.split(/\/mod_folder\/content\/\d+\//)[1] || u.split('/').pop();
      return { url: u, path: after.split('/').map(decodeURIComponent) };
    });
}
