import { h, mount, store, SITE_NAME, signIn, relTime, pageHeader, panel, field, btn, icon } from './dom.js';
import { PROFILE_URL, checkWifiPassword } from '../lib/myuowd.js';
import { DEFAULT_SETTINGS } from '../lib/alerts.js';

export default function account(root, { data, status, settings }) {
  const s = { ...DEFAULT_SETTINGS, ...settings };

  // --- Wi-Fi password -----------------------------------------------------
  const pw = h('input', { type: 'password', placeholder: 'Try a new password here', autocomplete: 'new-password' });
  const verdict = h('div', { class: 'verdict', 'aria-live': 'polite' });
  pw.addEventListener('input', () => {
    verdict.className = 'verdict';
    if (!pw.value) { verdict.replaceChildren(); return; }
    const p = checkWifiPassword(pw.value);
    verdict.classList.add(p.length ? 'bad' : 'ok');
    verdict.replaceChildren(icon(p.length ? 'error' : 'checkCircle'), p.length ? `Needs ${p.join(', ')}.` : 'Meets the MY|UOWD rules');
  });
  const sem = data.myuowd?.semesters?.find((x) => x.id === data.myuowd.current);

  // --- Settings -----------------------------------------------------------
  const entry = h('input', { value: s.solsEntryUrl, placeholder: 'https://solss.uow.edu.au/sid/sols_app_entry.call_main?...' });
  const poll = h('input', { type: 'number', min: 10, max: 240, value: String(s.pollMinutes) });
  const hours = h('input', { value: s.dueAlertHours.join(', ') });
  const warn = h('input', { type: 'number', min: 1, max: 6, value: String(s.solsMailWarnDays) });
  const silent = h('input', { type: 'checkbox', checked: s.silentLogin });
  const saved = h('span', { class: 'save-status', 'aria-live': 'polite' });
  const saveSettings = async () => {
    // The SOLS link may have been learned since this page was drawn: only
    // replace it if it was edited here.
    const latest = { ...DEFAULT_SETTINGS, ...(await store('settings', {})) };
    if (entry.value.trim() === s.solsEntryUrl) entry.value = latest.solsEntryUrl;
    const next = {
      ...latest,
      solsEntryUrl: entry.value.trim(),
      pollMinutes: Math.min(240, Math.max(10, Number(poll.value) || 30)),
      dueAlertHours: hours.value.split(/[,\s]+/).map(Number).filter((n) => n > 0),
      solsMailWarnDays: Math.min(6, Math.max(1, Number(warn.value) || 5)),
      silentLogin: silent.checked,
    };
    await chrome.storage.local.set({ settings: next });
    Object.assign(s, next);
    await chrome.runtime.sendMessage({ cmd: 'settingsChanged' });
    saved.replaceChildren(icon('check'), 'Saved');
  };

  mount(root,
    pageHeader('Wi-Fi & settings', 'Your MY|UOWD account password is also your Wi-Fi, computer-lab and printer password.'),
    h('div', { class: 'stack' },
    h('div', { class: 'grid cols-2 align-start' },
      panel({ title: 'Reset Wi-Fi password', sub: sem ? `Current semester: ${sem.name}. You get a reminder when the next one starts.` : 'You get a reminder when a new semester starts.' },
        h('div', { class: 'panel-body stack' },
          h('ol', { class: 'steps' },
            h('li', {}, 'Open your MY|UOWD profile.'),
            h('li', {}, 'Press Change Password, enter the new one twice, and press Submit.'),
            h('li', {}, 'Forget the UOWD Wi-Fi network on your phone/laptop and reconnect with the new password.')),
          h('div', {}, btn('Open MY|UOWD profile', { variant: 'primary', iconAfter: 'external', href: PROFILE_URL })),
          h('div', { class: 'stack tight' },
            field('Password checker', pw, 'Nothing is sent anywhere. Rules from the MY|UOWD form: at least 8 characters, a letter, a number and a special character, no spaces.'),
            verdict))),
      panel({ title: 'Connections', sub: 'The app uses your existing Brave sign-ins. It never sees or stores your password.' },
        h('div', { class: 'list' }, ['moodle', 'sols', 'myuowd', 'rb'].map((site) => {
          const st = site === 'rb' ? null : status[site];
          return h('div', { class: 'list-item compact' },
            h('span', { class: `dot ${st?.state || ''}` }),
            h('div', { class: 'grow' },
              h('div', { class: 'title' }, SITE_NAME[site]),
              h('div', { class: 'meta' }, st?.at ? `Checked ${relTime(st.at)}${st.state !== 'ok' && st.message ? ` · ${st.message}` : ''}` : site === 'rb' ? 'Signed in when you open Resource Booker' : 'Not checked yet')),
            btn('Sign in again', { size: 'sm', onclick: () => signIn(site) }));
        })))),
      panel({ title: 'Settings', sub: 'Alerts and background sign-in.' },
        h('div', { class: 'panel-body' },
          h('div', { class: 'form-grid' },
            h('div', { class: 'span-all' }, field('SOLS entry link', entry, 'Filled in automatically when you open SOLS.')),
            field('Check every (minutes)', poll, '10–240'),
            field('Due alerts (hours before)', hours, 'Comma-separated, e.g. 72, 24, 3'),
            field('SOLSMail warning (days)', warn, '1–6, before the 7-day lockout'),
            h('label', { class: 'check span-all' }, silent,
              h('span', {}, h('span', { class: 'check-title' }, 'Sign back in automatically'), h('span', { class: 'field-hint' }, 'Invisible, no tabs, when a session expires.'))))),
        h('div', { class: 'panel-foot row' }, btn('Save settings', { variant: 'primary', onclick: saveSettings }), saved))),
  );
}
