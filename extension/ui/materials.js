import { h, mount, spinner, errorBox, statusBox, store, save, pageHeader, panel, emptyState, badge, btn, segmented, icon } from './dom.js';
import { fileKind } from './icons.js';
import { getCourseContents, resolveResource, folderFiles } from '../lib/moodle.js';
import { safeName, pool } from '../lib/util.js';

const FILE_TYPES = ['resource', 'folder'];
// Types the browser shows in a tab (PDFs open in Brave's PDF viewer).
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|svg|txt|html?|mp4|webm|mp3)$/i;

// Cache lookups so opening then downloading doesn't hit Moodle twice.
const resolved = new Map();
const folders = new Map();
const resolveCached = (cmid) => { if (!resolved.has(cmid)) resolved.set(cmid, resolveResource(cmid).catch((e) => { resolved.delete(cmid); throw e; })); return resolved.get(cmid); };
const folderCached = (cmid) => { if (!folders.has(cmid)) folders.set(cmid, folderFiles(cmid).catch((e) => { folders.delete(cmid); throw e; })); return folders.get(cmid); };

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

  const body = h('div', {});
  let active = await store('materialsCourse', courses[0].id);
  if (!courses.some((c) => c.id === active)) active = courses[0].id;

  mount(root,
    h('div', { class: 'segmented-bar' }, segmented(courses.map((c) => [c.id, c.code]), active, (id) => { active = id; save('materialsCourse', id); load(); }, 'Subject')),
    body);

  async function load() {
    const course = courses.find((c) => c.id === active);
    body.replaceChildren(panel({}, spinner(`Reading ${course.code}…`)));
    let sections;
    try {
      sections = await getCourseContents(course.id);
    } catch (e) {
      body.replaceChildren(errorBox(e, load));
      return;
    }
    if (course.id !== active) return; // switched subject while loading
    const downloaded = await store('downloaded', {});
    const rows = [];
    const selected = new Set();
    const counter = h('span', { class: 'count-label' });
    const progress = h('span', { class: 'small muted num' });
    const dlBtn = btn('Download selected', { variant: 'primary', icon: 'download', disabled: true });
    const sync = () => {
      counter.textContent = selected.size ? `${selected.size} selected` : 'None selected';
      dlBtn.disabled = !selected.size;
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
          const isNew = !downloaded[item.cmid];
          const state = h('span', { class: 'state' });
          let badgeEl = isNew ? badge('New', 'danger') : badge('Saved', 'success', 'check');
          const markSaved = () => { const b = badge('Saved', 'success', 'check'); badgeEl.replaceWith(b); badgeEl = b; setState(state, ''); };
          const fail = (e) => {
            setState(state, e.name === 'NeedsLogin' ? 'Signed out' : 'Failed', 'bad');
            if (e.name === 'NeedsLogin') body.prepend(errorBox(e, load));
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
                try { downloaded[item.cmid] = await downloadItem(course, s.title, item); await save('downloaded', downloaded); markSaved(); } catch (e) { fail(e); }
              } }));
            rows.push({ item, box, row, state, markSaved, section: s.title, isNew });
            return row;
          }

          // Folder: click to expand and see what's inside.
          const inner = h('div', { class: 'folder-files', hidden: true });
          let loaded = false;
          const opener = h('button', { class: 'linkish grow', title: 'Show files in this folder', 'aria-expanded': 'false' }, h('span', { class: 'truncate' }, item.name), icon('chevronRight'));
          opener.querySelector('.svg-icon').classList.add('chev');
          const toggle = async () => {
            inner.hidden = !inner.hidden;
            opener.setAttribute('aria-expanded', String(!inner.hidden));
            if (loaded || inner.hidden) return;
            inner.replaceChildren(spinner('Opening folder…', true));
            try {
              const list = await folderCached(item.cmid);
              loaded = true;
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
            } catch (e) {
              inner.replaceChildren(errorBox(e, () => { inner.hidden = true; toggle(); }));
            }
          };
          opener.addEventListener('click', toggle);
          const row = h('div', { class: 'file-row' }, box, fileIcon(item.name, true), opener, state, badgeEl);
          rows.push({ item, box, row, state, markSaved, section: s.title, isNew });
          return h('div', {}, row, inner);
        }),
        ...others.map((o) => h('div', { class: 'file-row' },
          h('span', { class: 'file-icon' }, icon('link')),
          h('span', { class: 'grow truncate' }, h('span', { class: 'muted' }, `${o.type === 'url' ? 'Link' : 'Page'} · `), o.name),
          btn('Open', { variant: 'ghost', size: 'sm', iconAfter: 'external', href: o.url })))));
    }).filter(Boolean);

    dlBtn.onclick = async () => {
      dlBtn.disabled = true;
      const todo = rows.filter((r) => selected.has(r.item.cmid));
      let done = 0, failed = 0;
      progress.textContent = `0 / ${todo.length}`;
      const results = await pool(todo, 3, async (r) => {
        setState(r.state, 'Saving…');
        try {
          const rev = await downloadItem(course, r.section, r.item);
          downloaded[r.item.cmid] = rev;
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
      await save('downloaded', downloaded);
      const loginErr = results.find((x) => !x.ok && x.error?.name === 'NeedsLogin');
      if (loginErr) body.prepend(errorBox(loginErr.error, load));
      selected.clear();
      sync();
    };

    body.replaceChildren(
      panel({ cls: 'sticky-bar row spread' },
        h('div', { class: 'row tight' },
          btn('Select new', { variant: 'ghost', size: 'sm', onclick: () => { rows.filter((r) => r.isNew).forEach((r) => selected.add(r.item.cmid)); sync(); } }),
          btn('Select all', { variant: 'ghost', size: 'sm', onclick: () => { rows.forEach((r) => selected.add(r.item.cmid)); sync(); } }),
          btn('Clear', { variant: 'ghost', size: 'sm', onclick: () => { selected.clear(); sync(); } })),
        h('div', { class: 'row' }, counter, progress, dlBtn)),
      sectionCards.length ? h('div', { class: 'stack' }, ...sectionCards) : panel({}, emptyState({ icon: 'folder', title: 'No downloadable files', hint: `${course.code} has no files or folders on its Moodle page.` })),
    );
    sync();
  }

  load();
}
