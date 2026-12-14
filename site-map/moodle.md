# Moodle — moodle.uowplatform.edu.au

Mapped 2026-11-24. Theme `space`, site name "UOW Learning Platform".

## Login
- SSO only (`auth/saml2` → Microsoft). No username/password form (`showloginform: 0`).
- Mobile web service **disabled** (`enablemobilewebservice: 0`), so no token login, `/webservice/rest/server.php` is out.
- What works: the browser **session cookie** (`MoodleSession`) + `M.cfg.sesskey` read from any logged-in page.

## Data calls (POST `/lib/ajax/service.php?sesskey=<sesskey>&info=<method>`)
Body: `[{"index":0,"methodname":"<method>","args":{...}}]`

| Method | Works? | Use |
|---|---|---|
| `core_course_get_enrolled_courses_by_timeline_classification` `{classification:"inprogress",limit:0,offset:0,sort:"fullname"}` | ✅ | Current courses (id, shortname, fullname, start/end). Note: some courses have `enddate` 0. |
| `core_calendar_get_action_events_by_timesort` `{timesortfrom,timesortto,limitnum}` | ✅ | **Due-date alerts.** Per event: `name`, `activityname`, `modulename` (assign, quiz, turnitintooltwo…), `timesort` (due, epoch s), `overdue`, `course.shortname`, `action.name` (e.g. "Add submission"), `action.actionable`, `url`, `description` (HTML). |
| `core_calendar_get_calendar_upcoming_view` `{courseid:1,categoryid:0}` | ✅ | Upcoming view (backup). |
| `message_popup_get_popup_notifications` `{useridto,limit,offset}` | ✅ | Notifications + `unreadcount`. |
| `core_course_get_contents` | ❌ servicenotavailable | → scrape course page instead |
| `mod_assign_get_assignments` | ❌ | → scrape assignment page instead |
| `gradereport_user_get_grade_items` | ❌ | (grades come from SOLS instead) |

## "What to do" for an assignment: scrape `mod/assign/view.php?id=<cmid>`
- `[data-region="activity-dates"]` → "Opened: … Due: …"
- `.activity-description` / `#intro` → instructions (+ any attached `pluginfile.php` links)
- `.submissionstatustable` → submission status, grading status, time remaining
- Turnitin items (`mod/turnitintooltwo`) are a different page layout; map them separately when one is open.

## Learning materials: scrape `course/view.php?id=<courseid>`
- Activities are links `a[href*="/mod/<type>/view.php?id=<cmid>"]`. In ECTE233: resource ×104, assign 16, quiz 12, attendance 6, page 4, forum 4, choice 4, folder 2, url 2, lti 2, turnitintooltwo 2. 21 sections.
- **File:** `mod/resource/view.php?id=<cmid>&redirect=1` → 303 to `pluginfile.php/<ctx>/mod_resource/content/<rev>/<filename>` (real filename + content-type). Use `<rev>` to detect updated files.
- **Folder:** `mod/folder/view.php?id=<cmid>` lists its files; whole-folder zip is POST `mod/folder/download_folder.php` (form on that page).
- Moodle's built-in "Download course content" is **not enabled** here, so bulk download = walk sections + fetch each resource.

## Ignore
- Lecturer/subject evaluation pop-ups that appear late in semester. Don't surface them, and don't let them block scraping.
