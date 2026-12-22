import { h, mount, spinner, errorBox, fmtDate, fmtTime, pageHeader, panel, emptyState, badge, btn, notice, field, icon } from './dom.js';
import * as rb from '../lib/rb.js';
import { todayDubai, hmDubai, addDays, toMin, fromMin, pool } from '../lib/util.js';

const OPEN = '07:00', CLOSE = '23:00'; // range offered by Resource Booker's own booking form

function timeOptions(from, to, step = 15) {
  const out = [];
  for (let t = toMin(from); t <= toMin(to); t += step) out.push(fromMin(t));
  return out;
}

const dayLabel = (d) => fmtDate(Date.parse(`${d}T12:00:00+04:00`));

export default async function rooms(root) {
  mount(root, pageHeader('Rooms', 'Searches open-area meeting rooms and library rooms together, using the right times (the official site searches 4 hours off). Every result is checked against the booking rules and your existing bookings first.'));
  const wrap = h('div', {}, panel({}, spinner('Connecting to Resource Booker…')));
  root.append(wrap);

  let rules, types, mine;
  async function init() {
    wrap.replaceChildren(panel({}, spinner('Connecting to Resource Booker…')));
    try {
      [rules, types] = await Promise.all([rb.getRules(), rb.getRoomTypes()]);
      const today = todayDubai();
      mine = await rb.myBookings(addDays(today, -(rules.periodDays || 7)), addDays(today, (rules.maxDaysAhead || 14) + (rules.periodDays || 7)));
    } catch (e) {
      const box = errorBox(e, init);
      if (e.name === 'NeedsLogin') box.querySelector('.notice-body').append(h('span', { class: 'small muted' }, 'Tip: opening Resource Booker once in this browser signs the app in.'));
      wrap.replaceChildren(box);
      return;
    }
    draw();
  }

  function draw() {
    const today = todayDubai();
    const days = Array.from({ length: (rules.maxDaysAhead ?? 13) + 1 }, (_, i) => addDays(today, i));
    const maxDur = rules.maxMinutes || 240;
    const dateSel = h('select', {}, ...days.map((d, i) => h('option', { value: d }, i === 0 ? `Today · ${dayLabel(d)}` : i === 1 ? `Tomorrow · ${dayLabel(d)}` : dayLabel(d))));
    const nowNext = fromMin(Math.min(toMin(CLOSE) - 15, Math.ceil(toMin(hmDubai(new Date())) / 15) * 15));
    const fromSel = h('select', {}, ...timeOptions(OPEN, fromMin(toMin(CLOSE) - 15)).map((t) => h('option', { value: t, selected: t === (toMin(nowNext) >= toMin(OPEN) ? nowNext : '09:00') }, t)));
    const durSel = h('select', {}, ...timeOptions('00:15', fromMin(maxDur), 15).map((t) => { const m = toMin(t); return h('option', { value: m, selected: m === Math.min(60, maxDur) }, m < 60 ? `${m} min` : `${m / 60} h`.replace('.5 h', ' h 30').replace('.25 h', ' h 15').replace('.75 h', ' h 45')); }));
    const results = h('div', {});
    const freeArea = h('div', {});

    // Only the latest click may draw its results; an earlier, slower one is dropped.
    let searchId = 0, freeId = 0, allRooms = null;

    const search = async () => {
      const id = ++searchId;
      const date = dateSel.value, from = fromSel.value;
      const to = fromMin(Math.min(toMin(CLOSE), toMin(from) + Number(durSel.value)));
      const reasons = rb.checkRules(rules, mine, { date, from, to });
      results.replaceChildren(panel({}, spinner(`Checking ${from}–${to}…`)));
      let found;
      try {
        found = (await Promise.all(types.map((t) => rb.searchFree(t, date, from, to)))).flat();
      } catch (e) {
        if (id === searchId) results.replaceChildren(errorBox(e, search));
        return;
      }
      if (id !== searchId) return;
      results.replaceChildren(panel({
        title: `${dayLabel(date)} · ${from}–${to}`,
        sub: 'Rooms free for the whole time',
        actions: badge(`${found.length} free`, found.length ? 'success' : ''),
      },
      reasons.length ? notice('warn', h('div', {}, h('b', {}, 'Resource Booker would refuse this booking:'), h('ul', {}, ...reasons.map((r) => h('li', {}, r))))) : null,
      found.length ? h('div', { class: 'list' }, types.map((t) => {
        const list = found.filter((r) => r.typeId === t.id);
        return list.length ? [h('div', { class: 'list-group overline' }, t.name), ...list.map((r) => h('div', { class: 'list-item compact' },
          h('span', { class: 'file-icon' }, icon('door')),
          h('div', { class: 'grow title' }, r.name),
          reasons.length ? btn('Not bookable', { size: 'sm', disabled: true, title: reasons.join('\n') })
            : btn(`Book ${from}–${to}`, { size: 'sm', variant: 'primary', iconAfter: 'external', href: rb.roomLink(t.id, r.id, date), title: `Opens ${r.name} on ${date}; pick ${from}–${to} in its calendar.` })))] : null;
      })) : emptyState({ compact: true, icon: 'search', title: 'No room is free for that whole time', hint: 'Try “Free times” to see what is open that day.' }),
      ));
    };

    const showFree = async () => {
      const id = ++freeId;
      const date = dateSel.value;
      freeArea.replaceChildren(panel({}, spinner('Reading every room\'s calendar…')));
      try {
        const all = allRooms ||= (await Promise.all(types.map((t) => rb.listRooms(t)))).flat();
        const busy = await pool(all, 4, (r) => rb.busyTimes(r.typeId, r.id, date));
        if (id !== freeId) return;
        const signedOut = busy.find((b) => b.error?.name === 'NeedsLogin');
        if (signedOut) throw signedOut.error;
        const notBefore = date === todayDubai() ? hmDubai(new Date()) : null;
        freeArea.replaceChildren(panel({
          title: `Free times · ${dayLabel(date)}`,
          sub: 'Click a gap to check it. Times come from each room\'s calendar and are re-checked with the server when you click.',
        }, h('div', { class: 'list' }, ...types.map((t) => [h('div', { class: 'list-group overline' }, t.name), ...all.map((r, i) => ({ r, b: busy[i] })).filter((x) => x.r.typeId === t.id).map(({ r, b }) => {
          const gaps = b.ok ? rb.freeGaps(b.value, { open: OPEN, close: CLOSE, notBefore }) : [];
          return h('div', { class: 'free-row' },
            h('div', { class: 'title' }, r.name),
            !b.ok ? h('span', { class: 'small muted' }, 'Couldn\'t read calendar')
              : gaps.length ? h('div', { class: 'slots' }, ...gaps.map((g) => h('button', {
                type: 'button',
                class: 'slot',
                title: `Check ${r.name} ${g.start}–${g.end}`,
                onclick: () => {
                  fromSel.value = g.start;
                  const len = Math.min(toMin(g.end) - toMin(g.start), maxDur, 120);
                  durSel.value = String([...durSel.options].map((o) => Number(o.value)).filter((m) => m <= len).pop() || 15);
                  search();
                  results.scrollIntoView({ behavior: 'smooth', block: 'start' });
                },
              }, `${g.start}–${g.end}`)))
                : h('span', { class: 'small muted' }, 'Fully booked'));
        })]))));
      } catch (e) {
        if (id === freeId) freeArea.replaceChildren(errorBox(e, showFree));
      }
    };

    const upcoming = mine.filter((b) => b.active && b.end > new Date()).sort((a, b) => a.start - b.start);
    const ruleItems = [
      rules.maxMinutes && ['timer', `Max ${rules.maxMinutes / 60} h per booking`],
      rules.maxDaysAhead != null && ['calendar', `Up to ${rules.maxDaysAhead} days ahead`],
      rules.maxSessions && ['users', `${rules.maxSessions} bookings per ${rules.periodDays} days`],
      rules.holdMinutes && ['hourglass', `Held for ${rules.holdMinutes} min`],
    ].filter(Boolean);

    wrap.replaceChildren(h('div', { class: 'rooms-layout' },
      h('div', { class: 'main-col' },
        panel({ cls: 'panel-body' },
          h('div', { class: 'toolbar' },
            field('Day', dateSel),
            field('From', fromSel),
            field('For', durSel),
            h('div', { class: 'toolbar-actions' },
              btn('Find rooms', { variant: 'primary', icon: 'search', onclick: search }),
              btn('Free times', { icon: 'clock', onclick: showFree })))),
        results,
        freeArea),
      h('div', { class: 'side-col' },
        panel({ title: 'Your bookings', actions: btn('Manage', { variant: 'ghost', size: 'sm', iconAfter: 'external', href: rb.myBookingsLink(), title: 'Manage or cancel on Resource Booker' }) },
          upcoming.length ? h('div', { class: 'list' }, upcoming.map((b) => h('div', { class: 'list-item compact' },
            h('div', { class: 'grow' }, h('div', { class: 'title' }, b.rooms.join(', ') || b.name), h('div', { class: 'meta' }, `${b.name} · ${b.status}`)),
            h('div', { class: 'when' }, h('strong', {}, fmtDate(b.start.getTime())), h('span', {}, `${fmtTime(b.start.getTime())}–${fmtTime(b.end.getTime())}`)))))
            : emptyState({ compact: true, icon: 'calendar', title: 'No upcoming bookings' })),
        panel({ title: 'Booking rules', sub: 'Read from Resource Booker' },
          h('div', { class: 'panel-body' }, ruleItems.length
            ? h('ul', { class: 'rule-list' }, ruleItems.map(([ic, text]) => h('li', {}, icon(ic), text)))
            : h('p', { class: 'small muted' }, 'Could not read the booking rules from Resource Booker; results are not rule-checked.')))),
    ));
  }

  init();
}
