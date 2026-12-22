// MY|UOWD (my.uowdubai.ac.ae). The timetable viewer embeds its data as
// `var timetableData = [...]` inside the page, and the semester list is a set
// of radio buttons. Neither is hard-coded here: both are read live, so new
// semesters (and their changing names) appear on their own.
import { NeedsLogin, fetchText, parseHTML, clean, extractJsonArray } from './util.js';

export const MYUOWD = 'https://my.uowdubai.ac.ae';

function checkLogin(r) {
  // Signed out, the site shows a "restricted" page or sends us to Microsoft;
  // either way the timetable data is missing.
  if (/restricted to students/i.test(r.text) || !/timetableData/.test(r.text)) {
    throw new NeedsLogin('MY|UOWD');
  }
}

function slim(x) {
  const [group, option] = (x.type_full || '').split('/');
  return {
    code: x.subject_code,
    name: clean(x.subject_name),
    day: x.week_day || '',
    dayNum: parseInt(x.week_day_full, 10) || null,
    start: x.start_time || '',
    end: x.end_time || '',
    location: x.location || '',
    locationDesc: x.location_description || '',
    type: clean(x.type_with_section || x.type || ''),
    group: group || x.subject_code,
    option: option || '1',
    lecturer: x.lecturer || '',
    note: clean(x.subject_details?.description || ''),
    school: x.subject_details?.faculty_name?.title || '',
    level: x.subject_details?.type?.name || '',
    courses: [...new Set((x.subject_details?.courses || []).map((c) => c.name))],
    stage: x.timetable_import_file?.stage || '',
    sessionStart: x.session_start_date || '',
    sessionEnd: x.session_end_date || '',
  };
}

async function loadViewer(semesterId) {
  const r = await fetchText(`${MYUOWD}/timetable/viewer${semesterId ? `?semester=${encodeURIComponent(semesterId)}` : ''}`);
  checkLogin(r);
  const doc = parseHTML(r.text);
  const semesters = [...doc.querySelectorAll('input[name="semester"]')].map((i) => {
    const label = clean((i.closest('label') || i.parentElement).textContent);
    return { id: i.value, name: label, checked: i.checked, onOffer: /subjects on offer/i.test(label) };
  });
  return { text: r.text, semesters, selected: semesters.find((s) => s.checked)?.id || semesterId || null };
}

// semesterId omitted -> the site's default (= current) semester.
export async function getTimetable(semesterId) {
  const { text, semesters, selected } = await loadViewer(semesterId);
  const rows = extractJsonArray(text, 'var timetableData') || [];
  return { semesters, selected, classes: rows.map(slim) };
}

// For the background check: just the semester list, without the class data.
export async function getSemesters() {
  const { semesters, selected } = await loadViewer();
  return { semesters, current: selected };
}

// Group a subject's rows into "pick one option from each activity group".
export function groupSubject(classes) {
  const groups = new Map();
  for (const c of classes) {
    if (!groups.has(c.group)) groups.set(c.group, { group: c.group, type: c.type || c.group.split('-').pop(), options: [] });
    groups.get(c.group).options.push(c);
  }
  return [...groups.values()];
}

// Wi-Fi / labs / printers password lives on the MY|UOWD profile page.
export const PROFILE_URL = `${MYUOWD}/profile`;

// Rules shown on that page's Change Password form.
export function checkWifiPassword(pw) {
  const problems = [];
  if (pw.length < 8) problems.push('at least 8 characters');
  if (!/[A-Za-z]/.test(pw)) problems.push('at least one letter');
  if (!/\d/.test(pw)) problems.push('at least one number');
  if (!/[^A-Za-z0-9\s]/.test(pw)) problems.push('at least one special character (#, ~, !, $ …)');
  if (/\s/.test(pw)) problems.push('no spaces');
  return problems;
}
