import { h, mount, relTime, spinner, errorBox, statusBox, store, save, pageHeader, panel, emptyState, badge, btn, segmented, icon } from './dom.js';
import { fileKind } from './icons.js';
import { getCourseContents, resolveResource, folderFiles, materialsKey, folderKey } from '../lib/moodle.js';
import { safeName, pool } from '../lib/util.js';

const FILE_TYPES = ['resource', 'folder'];
// Types the browser shows in a tab (PDFs open in Brave's PDF viewer).
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|svg|txt|html?|mp4|webm|mp3)$/i;

// A saved list younger than this is shown without asking Moodle again.
const FRESH = 5 * 60e3;

// Remember lookups briefly so opening then downloading doesn't hit Moodle twice.
function remember(fn) {
  const seen = new Map(); // key -> { at, value: Promise }
  return (key) => {
    const hit = seen.get(key);
    if (hit && Date.now() - hit.at < FRESH) return hit.value;
    const entry = { at: Date.now(), value: fn(key) };
    entry.value.catch(() => { if (seen.get(key) === entry) seen.delete(key); });
    seen.set(key, entry);
    return entry.value;
  };
}
const resolveCached = remember(resolveResource);
const folderCached = remember(async (cmid) => {
  const files = await folderFiles(cmid);
  await save(folderKey(cmid), { at: Date.now(), files });
  return files;
});

// Record downloads one at a time against what's stored now, so downloads from
// two subjects at once don't overwrite each other's records.
let recordQueue = Promise.resolve();
function recordDownload(cmid, rev) {
  recordQueue = recordQueue.catch(() => {}).then(async () => save('downloaded', { ...(await store('downloaded', {})), [cmid]: rev }));
  return recordQueue;
}

const basePath = (course, section) => `UOWD/${safeName(course.code)}/${safeName(section)}`;

function saveFile(url, filename) {
  return chrome.downloads.download({ url, filename, conflictAction: 'overwrite', saveAs: false });
}

// Open in a tab if the browser can show it; otherwise download it into the subject folder.
async function openOrSave(url, name, savePath) {
  if (VIEWABLE.test(name)) await chrome.tabs.create({ url });
  else await saveFile(url, savePath);
}

async function downloadItem(course, section, item) {
  const base = basePath(course, section);
  if (item.type === 'resource') {
    const f = await resolveCached(item.cmid);
    await saveFile(f.url, `${base}/${safeName(f.filename, 120)}`);
    return f.rev;
  }
  const files = await folderCached(item.cmid);
  for (const f of files) {
    const path = f.path.map((p) => safeName(p, 100)).join('/');
    await saveFile(f.url, `${base}/${safeName(item.name)}/${path}`);
  }
  return String(files.length);
}

function fileIcon(name, folder) {
  const [ic, tone] = folder ? ['folder', 'folder'] : fileKind(name);
  return h('span', { class: `file-icon ${tone}` }, icon(ic));
}

// Small status text next to a row: '' | 'busy' | 'ok' | 'bad'.
function setState(el, text, kind = '') {
  el.textContent = text;
  el.className = `state${kind ? ` ${kind}` : ''}`;
}

export default async function materials(root, { data, status }) {
  const courses = data.moodle?.courses || [];
  mount(root,
    pageHeader('Materials', h('span', {}, 'Click a file to open it (PDFs open in the browser\'s PDF viewer) or a folder to see what\'s inside. Tick items to download in bulk; they land in ', h('code', {}, 'Downloads/UOWD/<subject>/<section>/'), '.')),
    statusBox('moodle', status.moodle),
  );
  if (!courses.length) { mount(root, panel({}, emptyState({ icon: 'book', title: 'No Moodle subjects yet', hint: 'Press Refresh to load your subjects.' }))); return; }

  const checked = h('div', { class: 'small muted materials-checked', role: 'status' });
  const alerts = h('div', {});
  const body = h('div', {});
  let active = await store('materialsCourse', courses[0].id);
  if (!courses.some((c) => c.id === active)) active = courses[0].id;

  mount(root,
    h('div', { class: 'segmented-bar' }, segmented(courses.map((c) => [c.id, c.code]), active, (id) => { active = id; save('materialsCourse', id); load(); }, 'Subject')),
    checked, alerts, body);

  let loadId = 0;
  let view = null; // what's on screen: { id, at, json, downloading, pending, selected, open }

  async function load() {
    const course = courses.find((c) => c.id === active);
    const id = ++loadId;
    const key = materialsKey(course.id);
    alerts.replaceChildren();
    checked.textContent = '';
    const saved = await store(key, null);
    if (id !== loadId) return; // switched subject meanwhile
    if (saved) {
      await show(course, saved);
      if (Date.now() - saved.at < FRESH || id !== loadId) return;
      checked.textContent = 'Checking Moodle for changes…';
    } else {
      view = null;
      body.replaceChildren(panel({}, spinner(`Reading ${course.code}…`)));
    }
    let sections;
    try {
      sections = await getCourseContents(course.id);
      if (!sections.length && saved) throw new Error('Moodle sent an empty subject page.');
    } catch (e) {
      if (id !== loadId) return;
      if (!view) { body.replaceChildren(errorBox(e, load)); return; }
      // Keep the saved list usable; just say it couldn't be checked.
      showChecked(view.at);
      alerts.replaceChildren(errorBox(e, load));
      return;
    }
    const entry = { at: Date.now(), sections };
    await save(key, entry);
    if (id === loadId) await show(course, entry);
  }

  function showChecked(at) {
    checked.textContent = `Checked ${Date.now() - at < 60e3 ? 'just now' : relTime(at)}`;
  }

  // Draw a list, or leave the page alone if it's the same as what's showing.
  async function show(course, entry) {
    const json = JSON.stringify(entry.sections);
    const same = () => view?.id === course.id;
    if (same() && view.at > entry.at) return;
    if (same() && view.json === json) { view.at = entry.at; showChecked(entry.at); return; }
    // Don't redraw rows under a running download; do it when that finishes.
    if (same() && view.downloading) { view.pending = entry; return; }
    const downloaded = await store('downloaded', {});
    if (course.id !== active || (same() && (view.at > entry.at || view.json === json))) return;
    if (same() && view.downloading) { view.pending = entry; return; }
    // Keep ticks and open folders for items that are still there.
    const ids = new Set(entry.sections.flatMap((s) => s.items.map((i) => i.cmid)));
    const keep = (set) => new Set([...(same() ? set : [])].filter((x) => ids.has(x)));
    view = { id: course.id, at: entry.at, json, downloading: false, pending: null, selected: keep(view?.selected), open: keep(view?.open) };
    showChecked(entry.at);
    draw(course, entry.sections, downloaded, view);
  }

  // The background refresh saves new lists too: pick them up while open.
  const onSaved = (changes) => {
    if (!body.isConnected) { chrome.storage.onChanged.removeListener(onSaved); return; }
    const entry = changes[materialsKey(active)]?.newValue;
    if (!entry) return;
    alerts.replaceChildren();
    show(courses.find((c) => c.id === active), entry);
  };
  chrome.storage.onChanged.addListener(onSaved);

  function draw(course, sections, downloaded, me) {
    const { selected } = me;
    const rows = [];
    const counter = h('span', { class: 'count-label' });
    const progress = h('span', { class: 'small muted num' });
    const dlBtn = btn('Download selected', { variant: 'primary', icon: 'download', disabled: true });
    const sync = () => {
      counter.textContent = selected.size ? `${selected.size} selected` : 'None selected';
      dlBtn.disabled = me.downloading || !selected.size;
      rows.forEach((r) => {
        r.box.checked = selected.has(r.item.cmid);
        r.row.classList.toggle('is-selected', r.box.checked);
      });
    };

    const sectionCards = sections.map((s) => {
      const files = s.items.filter((i) => FILE_TYPES.includes(i.type) && !i.restricted);
      const others = s.items.filter((i) => !FILE_TYPES.includes(i.type) && i.url && ['page', 'url'].includes(i.type));
      if (!files.length && !others.length) return null;
      const newCount = files.filter((f) => !downloaded[f.cmid]).length;
      return panel({
        title: s.title,
        sub: [`${files.length} ${files.length === 1 ? 'item' : 'items'}`, newCount ? `${newCount} new` : null].filter(Boolean).join(' · '),
        actions: files.length ? btn('Toggle all', { variant: 'ghost', size: 'sm', onclick: () => { const all = files.every((f) => selected.has(f.cmid)); files.forEach((f) => (all ? selected.delete(f.cmid) : selected.add(f.cmid))); sync(); } }) : null,
      },
      h('div', { class: 'list' },
        ...files.map((item) => {
          const box = h('input', { type: 'checkbox', title: 'Select for download', 'aria-label': `Select ${item.name}`, onchange: () => { box.checked ? selected.add(item.cmid) : selected.delete(item.cmid); sync(); } });
          let isNew = !downloaded[item.cmid];
          const state = h('span', { class: 'state' });
          let badgeEl = isNew ? badge('New', 'danger') : badge('Saved', 'success', 'check');
          const markSaved = () => { isNew = false; const b = badge('Saved', 'success', 'check'); badgeEl.replaceWith(b); badgeEl = b; setState(state, ''); };
          const fail = (e) => {
            setState(state, e.name === 'NeedsLogin' ? 'Signed out' : 'Failed', 'bad');
            if (e.name === 'NeedsLogin') alerts.replaceChildren(errorBox(e, load));
          };

          if (item.type === 'resource') {
            const open = async () => {
              setState(state, 'Opening…');
              try {
                const f = await resolveCached(item.cmid);
                await openOrSave(f.url, f.filename, `${basePath(course, s.title)}/${safeName(f.filename, 120)}`);
                setState(state, VIEWABLE.test(f.filename) ? '' : 'Saved to Downloads', 'ok');
              } catch (e) { fail(e); }
            };
            const row = h('div', { class: 'file-row' }, box, fileIcon(item.name),
              h('button', { class: 'linkish grow', onclick: open, title: 'Open (PDFs open in the browser viewer)' }, h('span', { class: 'truncate' }, item.name)),
              state, badgeEl,
              btn('', { variant: 'ghost', size: 'sm', icon: 'download', title: 'Download', onclick: async () => {
                setState(state, 'Saving…');
                try { await recordDownload(item.cmid, await downloadItem(course, s.title, item)); markSaved(); } catch (e) { fail(e); }
              } }));
            rows.push({ item, box, row, state, markSaved, section: s.title, isNew: () => isNew });
            return row;
          }

          // Folder: click to expand and see what's inside.
          const inner = h('div', { class: 'folder-files', hidden: true });
          let loaded = false;
          const showFiles = (list) => {
            const folderBase = `${basePath(course, s.title)}/${safeName(item.name)}`;
            inner.replaceChildren(...(list.length ? list.map((f) => {
              const name = f.path[f.path.length - 1];
              const st = h('span', { class: 'state' });
              const savePath = `${folderBase}/${f.path.map((p) => safeName(p, 100)).join('/')}`;
              return h('div', { class: 'file-row' },
                h('span', { class: 'sub-icon' }, icon(fileKind(name)[0])),
                h('button', { class: 'linkish grow', title: 'Open', onclick: async () => { try { await openOrSave(f.url, name, savePath); if (!VIEWABLE.test(name)) setState(st, 'Saved to Downloads', 'ok'); } catch (e) { setState(st, 'Failed', 'bad'); } } },
                  h('span', { class: 'truncate' }, f.path.join(' / '))),
                st,
                btn('', { variant: 'ghost', size: 'sm', icon: 'download', title: 'Download', onclick: async () => { try { await saveFile(f.url, savePath); setState(st, 'Saved', 'ok'); } catch { setState(st, 'Failed', 'bad'); } } }));
            }) : [h('div', { class: 'empty-note small muted' }, 'This folder is empty.')]));
          };
          const opener = h('button', { class: 'linkish grow', title: 'Show files in this folder', 'aria-expanded': 'false' }, h('span', { class: 'truncate' }, item.name), icon('chevronRight'));
          opener.querySelector('.svg-icon').classList.add('chev');
          const toggle = async () => {
            inner.hidden = !inner.hidden;
            opener.setAttribute('aria-expanded', String(!inner.hidden));
            if (inner.hidden) me.open.delete(item.cmid); else me.open.add(item.cmid);
            if (loaded || inner.hidden) return;
            // Show the saved list at once, then check it against Moodle.
            const before = (await store(folderKey(item.cmid), null))?.files;
            if (before) showFiles(before); else inner.replaceChildren(spinner('Opening folder…', true));
            try {
              const list = await folderCached(item.cmid);
              loaded = true;
              if (JSON.stringify(list) !== JSON.stringify(before)) showFiles(list);
            } catch (e) {
              const box = errorBox(e, () => { inner.hidden = true; toggle(); });
              if (before) inner.prepend(box); else inner.replaceChildren(box);
            }
          };
          opener.addEventListener('click', toggle);
          if (me.open.has(item.cmid)) toggle();
          const row = h('div', { class: 'file-row' }, box, fileIcon(item.name, true), opener, state, badgeEl);
          rows.push({ item, box, row, state, markSaved, section: s.title, isNew: () => isNew });
          return h('div', {}, row, inner);
        }),
        ...others.map((o) => h('div', { class: 'file-row' },
          h('span', { class: 'file-icon' }, icon('link')),
          h('span', { class: 'grow truncate' }, h('span', { class: 'muted' }, `${o.type === 'url' ? 'Link' : 'Page'} · `), o.name),
          btn('Open', { variant: 'ghost', size: 'sm', iconAfter: 'external', href: o.url })))));
    }).filter(Boolean);

    dlBtn.onclick = async () => {
      me.downloading = true;
      dlBtn.disabled = true;
      const todo = rows.filter((r) => selected.has(r.item.cmid));
      let done = 0, failed = 0;
      progress.textContent = `0 / ${todo.length}`;
      const results = await pool(todo, 3, async (r) => {
        setState(r.state, 'Saving…');
        try {
          await recordDownload(r.item.cmid, await downloadItem(course, r.section, r.item));
          r.markSaved();
        } catch (e) {
          failed++;
          setState(r.state, e.name === 'NeedsLogin' ? 'Signed out' : 'Failed', 'bad');
          throw e;
        } finally {
          done++;
          progress.textContent = `${done} / ${todo.length}${failed ? ` · ${failed} failed` : ''}`;
        }
      });
      me.downloading = false;
      const loginErr = results.find((x) => !x.ok && x.error?.name === 'NeedsLogin');
      if (loginErr) alerts.replaceChildren(errorBox(loginErr.error, load));
      // Anything that failed stays ticked, ready to try again.
      todo.forEach((r, i) => { if (results[i].ok) selected.delete(r.item.cmid); });
      sync();
      if (view === me && me.pending) show(course, me.pending);
    };

    body.replaceChildren(
      panel({ cls: 'sticky-bar row spread' },
        h('div', { class: 'row tight' },
          btn('Select new', { variant: 'ghost', size: 'sm', onclick: () => { rows.filter((r) => r.isNew()).forEach((r) => selected.add(r.item.cmid)); sync(); } }),
          btn('Select all', { variant: 'ghost', size: 'sm', onclick: () => { rows.forEach((r) => selected.add(r.item.cmid)); sync(); } }),
          btn('Clear', { variant: 'ghost', size: 'sm', onclick: () => { selected.clear(); sync(); } })),
        h('div', { class: 'row' }, counter, progress, dlBtn)),
      sectionCards.length ? h('div', { class: 'stack' }, ...sectionCards) : panel({}, emptyState({ icon: 'folder', title: 'No downloadable files', hint: `${course.code} has no files or folders on its Moodle page.` })),
    );
    sync();
  }

  load();
}
