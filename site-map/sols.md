# SOLS — solss.uow.edu.au/sid/

Mapped 2026-11-24. Server-rendered Oracle PL/SQL pages (`<package>.<procedure>`).

## Login
- `sols_app_entry.call_main` → `sols_login_ctl.login_app` → Microsoft (MSAL, tenant `aab4897d-5f99-4439-b442-c204c65875b5`) → `sols_login_auth.do_login_app#id_token=…` → back to `sols_app_entry.call_main`.
- With an existing Microsoft session it completes by itself (~10 s of redirects).
- Calling `sols_app_entry.call_main` with **no params returns HTTP 500**. Start from the full entry link.
- Every page link carries `p_student_number`, `p_session_id`, `p_cs` (checksum). **Never hard-code these.** Read the links off the SOLS home page after login and follow them.

## Pages we need
| Want | Procedure | Shape |
|---|---|---|
| **Assignment marks** | `sols_assignment_result.call_main` | `p_select_year` dropdown (2026 / 2025…). One table per subject: `Assignment \| Mark/Out of \| Weight \| Comments`. |
| **Final grades** | `sols_enrolment_record_student.CALL_MAIN` (Enrolment Record) | One table: `Year \| Session \| Campus/Delivery \| Subject Code \| NomCP \| Mark \| Grade \| Mark/Grade \| Status`. Has final mark + grade per subject (confirmed by user). |
| **Current timetable** | `sols_tutorial_enrolment.my_timetable` (My Timetable) | Grid table `Time/Day \| Monday … Friday`; cells headed "Enrolled - <SUBJECT>". |
| **SOLSMail (new)** | SOLS home (`sols_app_entry.call_main`) | Table `Category \| Date / Time \| Message \| Action`; counter "N SOLSMail". Full text opens via `readFullMessage('<id>')`, which probably **marks it read**, so don't call it automatically. |
| SOLSMail history | `SOLS_STUDENT_HISTORY.CALL_MAIN_STUDENT` | Filter form `sols_student_history.Show_History_Student` with category list. |
| Exam timetable (bonus) | `sols_er_exam_timetable.call_main` | not yet inspected |
| Subject timetable | `sols_timetable_student.CALL_MAIN` | empty right now |

## Gotchas
- SOLS rule: a SOLSMail unread > 7 days pops up on login and **blocks access until read**. An alert at ~5 days unread avoids getting locked out.
- Other menu items exist (fees, enrolment, graduation, personal details). Not needed, so not mapped.
