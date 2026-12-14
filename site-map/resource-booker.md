# Resource Booker — resourcebooker.uowdubai.ac.ae

Mapped 2026-11-24. Product: **Scientia Resource Booker** (web v4.3.0-13, API 4.3.0.19), Ember SPA.

## Login / auth
- "LOG IN" → Microsoft SSO → back to `/app/...`.
- Token stored in browser storage key `scientia-session-authorization` = `{access_token, token_type, expires_in}`.
- API base: `https://cyon-syd-v4-api-d3-01.azurewebsites.net/api` with `Authorization: Bearer <access_token>`.
- UI time zone: Asia/Dubai (+04:00).

## Booking types (`GET /BookingTypes/ReadOnly`)
| Name | Identity | Rooms |
|---|---|---|
| Book Open area meeting rooms | `dfda0203-0668-419e-9dac-fb5460435649` | Meeting Room 3.39, 3.40, 3.51 |
| Library Rooms - STUDENT ONLY | `0d8a16a6-1baf-4ad9-a3b0-7a6dad00de1b` | 2.39, 2.40, 2.41, 2.42, 2.43, 2.56, 2.57 (Library Room); 2.44 Opal, 2.45 Golden Wattle, 2.46 Ilawara (meeting rooms) |
| Sports/Games | `0bbfd169-b34a-43d1-a60e-1b447938844c` | not needed |

"Search both student rooms and library rooms" = run the search below against **both** booking-type IDs and merge the results.

## Search: `POST /BookingTypes/{typeId}/BookableResourceGroupsAndResources`
```json
{"CheckAvailability":true,"RangeStartDate":"2026-11-25","RangeStartTime":"11:30",
 "RangeEndDate":"2026-11-25","RangeEndTime":"12:30","Duration":60,
 "Query":"","ItemsPerPage":50,"Properties":[],"ResourceGroupIdentities":[],"LoadedIdentities":[]}
```
→ `{ResourceGroups:[], Resources:[{Identity, Name, Description}]}`. Times here are **Dubai local**.

### 🐞 Why the official search "won't find" free slots
Tomorrow 11:30–12:30, library rooms:
- Official UI → **0 results** ("No items match your filters").
- Same request sent directly with `11:30`–`12:30` → **2.43 is free**.
- The UI's own requests sent `RangeStartTime:"07:30"` / `"03:00"` with `RangeEndTime:"19:00"`. That's the chosen time **shifted back 4 h** (Dubai → UTC), but the API reads these fields as local time, so the UI searches the wrong window. Asking for `07:30`–`08:30` directly also returns 0, which matches.
- Our app sends local times correctly, then double-checks with BusyTimes.

## Per-room busy times: `GET /BookingTypes/{typeId}/Resources/{resourceId}/BusyTimes?StartDate=<UTC ISO>&EndDate=<UTC ISO>&ExcludeExamEvents=false`
→ array of `{StartDateTime (UTC, +00:00), Duration (min), Name, AvailabilityType, Repeats, EventIdentity, …}`.
Free slots = the open hours minus busy blocks. (Also `GET /Resources/{id}/BookingRequests?StartDate&EndDate&CheckSplitPermissions=true`.)

## Booking form (opened on 2.43, Fri 27 Nov 11:00–12:00, **not submitted**)
- Fields: Booking title (≤255), From date + time, To time (end date locked to start date), Student number *, Full name, Purpose * (≤2000 each).
- Time pickers: 15-min steps, start 07:00–22:45, end up to 23:00.
- **The form does not enforce the 2 h limit or busy times.** The end list allows up to 23:00, so bad bookings are only rejected by the server after you press BOOK.

## Rules (published on landing page, not hard-coded)
2 h max per booking · up to 7 days ahead · 3 bookings per 7 days · held 15 min (library 10 min).
Plan: before offering a slot, (1) check BusyTimes, (2) check `GET /UserProfile/BookingClashes` + my existing bookings for the 3-per-week limit, (3) test the real create-booking endpoint's error responses **once, with permission**, so we show the server's own reasons instead of guessing.

## Still unknown
- The create-booking endpoint + body (only seen when BOOK is pressed). Capture it the next time you make a real booking.
