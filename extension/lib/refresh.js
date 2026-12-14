// Background data refresh. Runs in the offscreen document (it needs
// DOMParser), returns plain JSON to the service worker.
import * as moodle from './moodle.js';
import * as sols from './sols.js';
import * as myuowd from './myuowd.js';
import { pool } from './util.js';

function wrap(e) {
  if (e?.name === 'NeedsLogin') return { state: 'login', message: e.message };
  if (e?.name === 'NeedsSetup') return { state: 'setup', message: e.message };
  return { state: 'error', message: String(e?.message || e) };
}

async function refreshMoodle() {
  const [courses, events] = await Promise.all([moodle.getCourses(), moodle.getDueEvents()]);
  // Count file-like items per course so we can say "3 new files in ECTE233".
  const contents = await pool(courses, 3, (c) => moodle.getCourseContents(c.id));
  const materials = {};
  courses.forEach((c, i) => {
    if (!contents[i].ok) return;
    materials[c.id] = contents[i].value
      .flatMap((s) => s.items.filter((x) => ['resource', 'folder'].includes(x.type)).map((x) => ({ cmid: x.cmid, name: x.name, section: s.title })));
  });
  return { courses, events, materials };
}

async function refreshSols(ctx) {
  return sols.getAll(ctx.solsEntryUrl);
}

async function refreshMyUowd() {
  return myuowd.getSemesters();
}

const JOBS = { moodle: refreshMoodle, sols: refreshSols, myuowd: refreshMyUowd };

export async function refreshAll(sites = Object.keys(JOBS), ctx = {}) {
  const out = {};
  await Promise.all(sites.map(async (site) => {
    try {
      out[site] = { state: 'ok', data: await JOBS[site](ctx), at: Date.now() };
    } catch (e) {
      out[site] = { ...wrap(e), at: Date.now() };
    }
  }));
  return out;
}
