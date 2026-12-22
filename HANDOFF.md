# Handoff — UOWD Explorer

Written 2026-12-22 so a fresh Claude session (new model) can pick up without the old chat history.
Read this, then `README.md` and `site-map/`, before changing anything.

## What this is
A Manifest V3 Brave/Chrome extension (`extension/`) that merges four UOW Dubai sites into one dashboard:
Moodle, SOLS, MY|UOWD and Resource Booker. No server, no build step, no dependencies, no tests.
Plain ES modules. It reuses the browser's existing sign-ins and never handles passwords.

- Load: `brave://extensions` → Developer mode → Load unpacked → `extension/`. Press ↻ on the card after every code change.
- Verifying a change means reloading the extension and looking at the dashboard in a signed-in Brave. There is no automated check beyond `node --check <file>` for syntax.

## Layout
| Path | Role |
|---|---|
| `extension/background.js` | Service worker: alarm-driven polling, `chrome.storage.local` cache, notifications, invisible re-sign-in with backoff, DNR rule that strips frame headers for the offscreen sign-in frame only |
| `extension/offscreen.*` | Hidden document: DOMParser + hidden login iframe |
| `extension/lib/*.js` | One module per site (`moodle`, `sols`, `myuowd`, `rb`) + `alerts`, `autologin`, `refresh`, `util` (`fetchText`, `parseHTML`, `clean`, `absUrl`, `NeedsLogin`, `NeedsSetup`) |
| `extension/ui/*.js` | One module per dashboard tab; `dom.js` holds the `h()` element helper and shared widgets (`section`, `panel`, `spinner`, `errorBox`, …) |
| `extension/content/` | `rb-token.js` grabs the Resource Booker bearer token; `sols-entry.js` learns the user's SOLS entry link |
| `site-map/` | How each site works: endpoints, page shapes, gotchas. Update it when you learn something new about a site |

## Rules learned the hard way (keep them)
- **Never open tabs/windows automatically for sign-in.** An earlier version opened a pile of tabs. Auto sign-in runs only in the offscreen frame; a tab opens only when the user clicks the notification or "Sign in". One notification per site, backoff 15 min → 6 h.
- **SOLS:** never hard-code `p_student_number`, `p_session_id`, `p_cs`. Follow links from the SOLS home page. `sols_app_entry.call_main` with no params returns 500.
- **SOLSMail:** never call `readFullMessage` or anything that may mark mail read. Alert before the 7-day lockout.
- **Resource Booker:** send times as Dubai local time (the official UI wrongly shifts −4 h). Check the site's booking rules and the user's existing bookings before offering a room.
- **MY|UOWD semesters:** read the semester list from the page, never hard-code it.
- Hide lecturer/subject evaluation surveys.
- Real-world actions (making a booking, changing a password) need the user's explicit OK first.

## Current state
- The SOLS marks year selector is committed (`b0a777b`): `getResultsForYear()` in `lib/sols.js` loads another year by sending the form fields as a **GET** (a cross-site POST may not carry the session cookie).
- **Bug-fix pass and Materials caching, 2026-12-22:**
  - Materials lists are saved in `chrome.storage.local` as `materials:<courseId>` and `folder:<cmid>` (names and links only, no files). The tab shows the saved list at once, re-checks Moodle if it's over 5 minutes old, and redraws only if something changed (keeping ticks and open folders). The background refresh updates the same keys and removes those of courses no longer listed.
  - `background.js`: a slow sign-in on one site no longer delays the others (results are committed per site); refresh requests queue instead of being dropped; the sign-in backoff resets whenever a site reads fine; a failed offscreen start no longer sticks.
  - Resource Booker token: an old token re-reported by the site keeps its age, and a 401 marks it `rejected` instead of deleting it (a 403 still deletes it, so the same token can be accepted again). The sign-in tab closes only once a usable token arrives (`tokenUsable()` in `lib/rb.js`).
  - Alerts: "seen" lists only grow, so one empty page can't cause a flood; due alerts include the due time, so a moved deadline alerts again (expect one repeat of current due alerts after updating).
  - Rooms: bookings running to or past midnight count as busy; gaps are trimmed to 15-minute steps.
  - Moodle: one `/my/` load per refresh, one retry on a stale sesskey, and paging past 50 events with `aftereventid`.
  - Dashboard: each render gets its own `.page` container (async views must only mount into the `root` they were given); planner, materials and rooms ignore out-of-date responses.
- **Tested only with a stubbed `chrome` and made-up site data. Still to check in a signed-in Brave** (reload the extension first):
  1. Refresh loads all three sites, with no surprise notifications beyond the one repeat.
  2. Resource Booker: "Sign in" with an expired token, and that the tab stays open until you're in.
  3. SOLS sign-in after the session expires.
  4. Materials: the second visit shows the list instantly, then "Checked just now".
  5. Grades: switch years; an expired session shows the sign-in box, not a blank.

## Open items (from `site-map/README.md`)
1. Resource Booker create-booking endpoint is uncaptured, so **Book** only opens the room's calendar. Needs one real booking, with the user's OK.
2. MY|UOWD change-password endpoint uncaptured (capture next time the user changes it for real).
3. Turnitin assignment page layout on Moodle not mapped.
4. SOLS exam timetable (`sols_er_exam_timetable.call_main`) not yet inspected.

## Known limits
Alerts run only while Brave is open. Resource Booker token lasts ~1 h; opening the site refreshes it.
