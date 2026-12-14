# MY|UOWD — my.uowdubai.ac.ae

Mapped 2026-11-24. Login with UOW email (Microsoft).

## Timetable viewer: `GET /timetable/viewer`
Plain HTML GET form, no API. Query params:
- `semester=<id>`: **radio buttons on the page**. Seen today: `106` Autumn 2026 (checked = current), `108` Winter 2027 (Subjects on Offer), `109` Spring 2027 (Subjects on Offer), `110` Autumn 2027 (Subjects on Offer).
  → **Always read the semester list from the page.** IDs aren't sequential (107 missing), and names and the "(Subjects on Offer)" suffix change. The checked radio = current semester.
- `course`, `level`, `school` (single select), `subject_code[]`, `lecturer[]`, `location[]` (multi-select; 406 subjects, 270 lecturers, 72 locations).
- Result: one `div.div-table` per subject. Header `Subject Code: XXXX`, then name / level+school / courses / note ("Tutorials start in Week 2"), then rows of
  `type | day | start | end | location | lecturer`, separated by **AND** (must take one of each group) / **OR** (alternatives).
- Some rows have "(Odd Weeks)/(Even Weeks)" or group letters in the type; some have no room (Saturday PhD lectures).
- The `location[]` list is a full list of teaching rooms. Useful to cross-check against Resource Booker.

## Wi-Fi password: `/profile`
- Page says: "UOWD ACCOUNT (MY|UOWD) … use this account to access the WiFi, Computer Labs and Printers."
- **Change Password** button opens an inline form: New Password + Confirm Password, Submit/Cancel.
- Stated rules: ≥ 8 chars; at least one letter, one number, one special char (#,~,!,$…); no spaces.
- The submit endpoint is JS-driven and wasn't captured, because that would mean actually changing the password. Capture it the next time you change it for real (open DevTools → Network, or ask Claude to watch).
- Our app: link to `/profile`, check the rules locally before sending, and remind at semester start.

## Other useful bits
- `/services/academic-calendar`: semester dates (good source for "semester started" reminders).
- `/documents/view/timetables/<n>`: PDF timetables.
