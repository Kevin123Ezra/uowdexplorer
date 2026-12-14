# UOWD Explorer — site map

Mapped 2026-11-24 in a logged-in browser. One file per site:

| Site | File | How the app reads it |
|---|---|---|
| Moodle | [moodle.md](moodle.md) | Session cookie + Moodle's internal AJAX (`/lib/ajax/service.php`) + page scraping. Mobile API is off. |
| SOLS | [sols.md](sols.md) | Session cookie + HTML scraping. Follow links from the home page (they carry `p_cs` checksums). |
| MY\|UOWD | [my-uowdubai.md](my-uowdubai.md) | Session cookie + HTML GET form (timetable), profile page (Wi-Fi password). |
| Resource Booker | [resource-booker.md](resource-booker.md) | Bearer token + JSON API on `cyon-syd-v4-api-d3-01.azurewebsites.net`. |

All four sign in through UOW's Microsoft account. One Microsoft session gets into all of them.

## Feature → source
| Feature | Source |
|---|---|
| Assignment due alerts (what, when, what to do) | Moodle `core_calendar_get_action_events_by_timesort` + assignment page scrape |
| Download learning materials | Moodle course page → `mod/resource` redirects → `pluginfile.php`; folders via `download_folder.php` |
| Assignment marks | SOLS Assignment Results |
| Final grades | SOLS Enrolment Record |
| Current timetable | SOLS My Timetable |
| SOLSMail alerts | SOLS home page table (alert before the 7-day lockout) |
| Timetable viewer, current + future semesters | MY\|UOWD `/timetable/viewer`. Semester list read from page, never hard-coded |
| Room search, student + library | Resource Booker search on both booking types, merged |
| Reliable time-slot search | Resource Booker API with correct local times (official UI shifts by −4 h) + BusyTimes |
| Block impossible bookings | BusyTimes + my bookings/limits + server's own error responses |
| Wi-Fi password reset | MY\|UOWD `/profile` → Change Password (+ semester-start reminder) |

## Ignore
- Lecturer/subject evaluation pop-ups (late semester).

## Open items
1. Resource Booker create-booking endpoint + how it rejects bad bookings (needs one real booking, with your OK).
2. MY|UOWD change-password endpoint (capture next time you change it for real).
3. Turnitin assignment page layout (Moodle).
