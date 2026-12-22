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
- Git: one commit (`a21e740 Initial commit`, 2026-12-14) on `main`.
- **Uncommitted work in progress — SOLS marks year selector:**
  - `extension/lib/sols.js`: new `parseResultsForm()` saves the `p_select_year` dropdown's years, form action and hidden fields; `parseAssignmentResults()` now returns `{ year, years, form, subjects }` and skips SOLS's "Not Available" placeholder rows; new exported `getResultsForYear(form, year)` loads another year by sending the form fields as a **GET** (SOLS's form POSTs, but a cross-site POST from the extension page may not carry the session cookie; the GET form was reported as checked live).
  - `extension/ui/grades.js`: "Assessment marks" section gets a year `<select>` when SOLS lists more than one year. The refreshed year renders from storage; other years are fetched from the dashboard page and cached per tab (`yearCache`); `chosenYear` survives background re-renders. Subjects with no items show "No assessment results posted yet."
  - Both files pass `node --check`, and `spinner`/`errorBox`/`absUrl` exist. **Not yet verified in the browser**: reload the extension, open Grades, switch years, confirm marks load and that an expired SOLS session shows the sign-in error rather than a blank.
  - Then commit (the user decides when).

## Open items (from `site-map/README.md`)
1. Resource Booker create-booking endpoint is uncaptured, so **Book** only opens the room's calendar. Needs one real booking, with the user's OK.
2. MY|UOWD change-password endpoint uncaptured (capture next time the user changes it for real).
3. Turnitin assignment page layout on Moodle not mapped.
4. SOLS exam timetable (`sols_er_exam_timetable.call_main`) not yet inspected.

## Known limits
Alerts run only while Brave is open. Resource Booker token lasts ~1 h; opening the site refreshes it.
