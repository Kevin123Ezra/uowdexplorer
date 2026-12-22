// SOLS (solss.uow.edu.au/sid). Server-rendered pages. Every link carries
// p_student_number / p_session_id / p_cs, so we never build URLs ourselves:
// we load the home page from the saved entry link and follow its links.
import { NeedsLogin, NeedsSetup, fetchText, parseHTML, clean, textLines, absUrl, fromMin, toMin } from './util.js';

export const SOLS_BASE = 'https://solss.uow.edu.au/sid/';

function isLoggedOut(r) {
  return /sols_login|login\.microsoftonline/.test(r.url) || !/Student Online Services|My SOLS/.test(r.text);
}

async function getDoc(url) {
  const r = await fetchText(url);
  if (isLoggedOut(r)) throw new NeedsLogin('SOLS');
  return parseHTML(r.text);
}

function findLink(doc, procRe) {
  const a = [...doc.querySelectorAll('a[href]')].find((x) => procRe.test(x.getAttribute('href') || ''));
  return a ? absUrl(a, 'href', SOLS_BASE) : null;
}

// "19-11-2026 09:58:22 PM" (Dubai time) -> epoch ms
function parseSolsDate(s) {
  const m = s.match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return null;
  let h = Number(m[4]);
  if (m[7]) h = (h % 12) + (/PM/i.test(m[7]) ? 12 : 0);
  return Date.parse(`${m[3]}-${m[2]}-${m[1]}T${String(h).padStart(2, '0')}:${m[5]}:${m[6]}+04:00`);
}

function parseMail(home) {
  const table = [...home.querySelectorAll('table')].find((t) => /Category/.test(t.textContent) && /Message/.test(t.textContent));
  if (!table) return [];
  return [...table.querySelectorAll('tbody tr, tr')]
    .filter((tr) => tr.querySelector('td.read_more'))
    .map((tr) => {
      const tds = tr.querySelectorAll('td');
      const body = tr.querySelector('td.read_more').cloneNode(true);
      body.querySelectorAll('a.read-more').forEach((a) => a.remove());
      const text = clean(body.textContent);
      const title = clean((text.match(/TITLE:\s*(.*?)\s*MESSAGE:/) || [])[1] || text.slice(0, 80));
      const preview = clean((text.split(/MESSAGE:/)[1] || '').replace(/\.\.\.\s*$/, '…'));
      const when = clean(tds[1]?.textContent);
      return {
        id: tr.id || `${when}|${title}`,
        category: clean(tds[0]?.textContent),
        when,
        time: parseSolsDate(when),
        title,
        preview,
      };
    });
}

// The year dropdown is a small POST form (p_select_year + hidden ids). Keep its
// action and hidden fields so the dashboard can ask for another year.
function parseResultsForm(doc) {
  const sel = doc.querySelector('select[name="p_select_year"]');
  const form = sel?.closest('form');
  if (!sel || !form) return { year: '', years: [], form: null };
  const yearOf = (o) => clean(o?.value || o?.textContent);
  return {
    year: yearOf(sel.selectedOptions?.[0] || sel.options[0]),
    years: [...sel.options].map(yearOf).filter(Boolean),
    form: {
      action: absUrl(form, 'action', SOLS_BASE),
      fields: Object.fromEntries([...form.querySelectorAll('input[type="hidden"][name]')].map((i) => [i.name, i.value])),
    },
  };
}

function parseAssignmentResults(doc) {
  const out = [];
  let current = null;
  const { year, years, form } = parseResultsForm(doc);
  const first = doc.querySelector('table');
  if (!first) return { year, years, form, subjects: out };
  for (const el of first.parentElement.children) {
    const txt = clean(el.textContent);
    if (el.tagName !== 'TABLE' && /^[A-Z]{4}\d{3}\b/.test(txt) && txt.length < 200) {
      const m = txt.match(/^([A-Z]{4}\d{3})\s*(?:\(([^)]*)\))?\s*(.*)$/);
      current = { code: m[1], session: m[2] || '', name: m[3] || '', items: [] };
      out.push(current);
    } else if (el.tagName === 'TABLE' && current) {
      for (const tr of el.querySelectorAll('tbody tr')) {
        const c = [...tr.querySelectorAll('td')].map((td) => clean(td.textContent));
        // SOLS puts a "Not Available" placeholder row in subjects with no marks.
        if (!c[0] || (/^Not Available$/i.test(c[0]) && !c[1])) continue;
        const [got, outOf] = (c[1] || '').split('/').map((x) => parseFloat(x));
        current.items.push({
          name: c[0], mark: c[1] || '', weight: c[2] || '', comments: c[3] || '',
          percent: Number.isFinite(got) && outOf ? Math.round((got / outOf) * 1000) / 10 : null,
        });
      }
    }
  }
  return { year, years, form, subjects: out };
}

// Assignment results for another year, using the form saved by the last refresh.
export async function getResultsForYear(form, year) {
  if (!form?.action) throw new Error('SOLS year selector not found. Press Refresh and try again.');
  // SOLS's own form POSTs, but a cross-site POST from the extension page may
  // not carry the SOLS session cookie. The same procedure accepts the fields as
  // a GET (checked live), which is how every other SOLS page is loaded here.
  const q = new URLSearchParams({ ...form.fields, p_select_year: year });
  const r = await fetchText(`${form.action}?${q}`);
  if (isLoggedOut(r)) throw new NeedsLogin('SOLS');
  const res = parseAssignmentResults(parseHTML(r.text));
  return { ...res, year: res.year || year };
}

function parseEnrolmentRecord(doc) {
  const table = [...doc.querySelectorAll('table')].find((t) => /Subject Code/.test(t.textContent) && /Grade/.test(t.textContent));
  if (!table) return [];
  const heads = [...table.querySelectorAll('th')].map((th) => clean(th.textContent).toLowerCase());
  const col = (re) => heads.findIndex((h) => re.test(h));
  const idx = {
    year: col(/^year/), session: col(/^session/), campus: col(/campus/), code: col(/subject code/),
    cp: col(/cp/), mark: col(/^mark$/), grade: col(/^grade$/), status: col(/status/),
  };
  return [...table.querySelectorAll('tr')]
    .map((tr) => [...tr.querySelectorAll('td')].map((td) => clean(td.textContent)))
    .filter((c) => c.length >= 5)
    .map((c) => ({
      year: c[idx.year], session: c[idx.session], campus: c[idx.campus], code: c[idx.code],
      creditPoints: c[idx.cp], mark: c[idx.mark] || '', grade: c[idx.grade] || '', status: c[idx.status] || '',
    }));
}

// Timetable grid: first column = start time (30 min rows), class cells use rowspan.
function parseMyTimetable(doc) {
  const table = [...doc.querySelectorAll('table')].find((t) => /Time\/Day/.test(t.textContent));
  if (!table) return [];
  const days = [...table.querySelectorAll('tr')[0].querySelectorAll('th')].slice(1).map((th) => clean(th.textContent));
  const busyUntil = new Array(days.length).fill(-1); // row index each day column is blocked until
  const classes = [];
  [...table.querySelectorAll('tr')].slice(1).forEach((tr, rowIdx) => {
    const cells = [...tr.children];
    const time = clean(cells[0]?.textContent);
    let ci = 1;
    for (let day = 0; day < days.length; day++) {
      if (busyUntil[day] >= rowIdx) continue; // covered by a rowspan above
      const td = cells[ci++];
      if (!td) break;
      const span = td.rowSpan || 1;
      if (span > 1) busyUntil[day] = rowIdx + span - 1;
      const text = textLines(td);
      if (!/Enrolled|[A-Z]{4}\d{3}/.test(text) || !/^\d{2}:\d{2}$/.test(time)) continue;
      const flat = clean(text);
      const code = (flat.match(/-\s*([A-Z]{4}\d{3})/) || flat.match(/([A-Z]{4}\d{3})/) || [])[1];
      classes.push({
        day: days[day],
        start: time,
        end: fromMin(toMin(time) + span * 30),
        code,
        session: clean((flat.match(/Enrolled\s+(.*?)\s*-\s*[A-Z]{4}\d{3}/) || [])[1]),
        type: clean((flat.match(/[A-Z]{4}\d{3}\s*([A-Za-z ]+?):/) || [])[1]),
        location: clean((flat.match(/Location:\s*(.*?)(?:Weeks:|$)/) || [])[1]),
        weeks: clean((flat.match(/Weeks:\s*(.*)$/) || [])[1]),
        status: /Enrolled/.test(flat) ? 'Enrolled' : '',
      });
    }
  });
  return classes;
}

export async function getAll(entryUrl) {
  if (!entryUrl) throw new NeedsSetup('Open SOLS once in this browser (or paste your SOLS link in Settings) so the app knows your entry link.');
  const home = await getDoc(entryUrl);
  const links = {
    results: findLink(home, /sols_assignment_result\.call_main/i),
    record: findLink(home, /sols_enrolment_record_student\.call_main/i),
    timetable: findLink(home, /sols_tutorial_enrolment\.my_timetable/i),
  };
  const [results, record, timetable] = await Promise.all([
    links.results ? getDoc(links.results).then(parseAssignmentResults) : null,
    links.record ? getDoc(links.record).then(parseEnrolmentRecord) : [],
    links.timetable ? getDoc(links.timetable).then(parseMyTimetable) : [],
  ]);
  return {
    mail: parseMail(home),
    results: results || { year: '', years: [], form: null, subjects: [] },
    record,
    timetable,
  };
}

// Exposed for tests in a live page.
export const _parsers = { parseMail, parseAssignmentResults, parseEnrolmentRecord, parseMyTimetable };
