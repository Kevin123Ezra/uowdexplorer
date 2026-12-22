# UOWD Explorer

One dashboard for **Moodle**, **SOLS**, **MY|UOWD** and **Resource Booker**, built as a Brave/Chrome extension. It uses the sign-ins already in your browser, so it never sees or stores your password and needs no server.

## What it does
| Tab | Source | What you get |
|---|---|---|
| Overview | all | Due this week, today's classes, unread SOLSMail, sign-in status |
| Due | Moodle | Every deadline with countdown + "What to do" (instructions, status, attached files). Alerts 3 days / 1 day / 3 h before. Lecturer-evaluation surveys hidden. |
| Materials | Moodle | Tick files/folders → saved to `Downloads/UOWD/<subject>/<section>/`. New files are marked, and you get an alert when new ones are posted. File lists are saved, so they open instantly and then update from Moodle. |
| Grades | SOLS | Assessment marks (with weighted running total) + final grades. Alert on new marks. |
| Timetable | SOLS + MY\|UOWD | "My week" grid + a planner for current **and future** semesters (semester list read live, so new names just appear), with clash detection. |
| Rooms | Resource Booker | Searches meeting rooms **and** library rooms together, using the correct times, plus each room's free gaps. Checks the site's own rules and your existing bookings first. |
| SOLSMail | SOLS | Unread list. Warns before the 7-day lockout. Never marks anything read. |
| Wi-Fi & settings | MY\|UOWD | Wi-Fi password reset steps + checker, reminder each new semester, settings |

## Install (Brave)
1. Open `brave://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `extension` folder in this project.
4. Click the puzzle-piece icon → pin **UOWD Explorer**, then click it to open the dashboard.
5. If you haven't opened SOLS in Brave since installing, open it once so the app learns your SOLS link (or paste it under Wi-Fi & settings).
6. Open Resource Booker once so the app gets its sign-in token (it lasts about an hour; opening the site again refreshes it).

After changing any code, press the ↻ reload button on the extension's card in `brave://extensions`.

## How it reads each site
See [site-map/](site-map/README.md). In short:
- **Moodle**: Moodle's own AJAX service with your session (the mobile API is disabled), plus course/assignment pages.
- **SOLS**: server pages, following links from your SOLS home page.
- **MY|UOWD**: the timetable viewer's embedded `timetableData` JSON.
- **Resource Booker**: its JSON API with the token the site stores in your browser.

## Why the official room search fails
The Resource Booker web app converts your chosen time to UTC (−4 h) before searching, but its API expects Dubai time, so it searches the wrong hours. Its search also ignores the booking rules (it happily lists rooms 10 days ahead). This app sends the time as you typed it, reads the rules from the site's own text, and checks them, plus your existing bookings, before offering a room.

## Known limits
- Booking itself still happens on Resource Booker: **Book** opens that room's calendar on the right day. (The create-booking API call hasn't been captured yet.)
- Alerts only run while Brave is open.
- Signing back in is invisible: Moodle and MY|UOWD use background requests (Microsoft SAML), SOLS and Resource Booker use their own login page in a hidden frame. No tabs or windows are opened automatically. Failed attempts back off (15 min → 6 h).
- If Microsoft needs your password/MFA, you get **one** notification per site. Clicking it (or **Sign in** in the dashboard) opens a single tab that closes itself once you're signed in.
