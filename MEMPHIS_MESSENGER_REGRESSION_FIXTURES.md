# Memphis Messenger Regression Fixtures

Use approved test data and an authorized test thread. Replace bracketed values with actual fixture values. Compare replies against the publication and absence records for that date. Check follow-up questions in the same conversation.

## Daily staffing context

1. `Who works Thursday?`
   - Intent: `daily_staff_schedule`
   - Must answer staffing for Thursday.

2. `What about Wednesday?`
   - Must rewrite as `who is working Wednesday` using prior staffing context.
   - Intent: `daily_staff_schedule`

3. `Only custodians?`
   - Must preserve prior date and filter audience to custodians.

4. `What about ops managers?`
   - Must preserve prior date and switch audience to ops.

## Area ownership

5. `Who has Teton today?`
   - Intent: `area_schedule` or `current_owner`
   - Name the actual assigned owner when covered. For an uncovered interval give the area and exact local times. Keep unavailable data explicit.

6. `Who has East End Restrooms?`
   - Identify the actual assigned employee or the applicable coverage gap.
   - Must not rebalance static ownership in the answer.

7. `What about North West Passage?`
   - Must preserve area schedule/current owner context.

## Employee schedule/status

8. `Where is [employee] assigned today?`
   - Intent: `employee_work_status` or `employee_schedule`
   - Must say assigned areas for the shift, not timed station duty.

9. `What is my schedule?`
   - Must resolve device user first.

10. `What about tomorrow?`
    - Must preserve `my_schedule` context if previous message was self-schedule.

## PTO and absences

11. `Who is PTO on [service date]?`
    - Intent: `absence_coverage`
    - Must read all absence sources and dedupe employees.
    - Sources should include `daily_absence_overrides`, `employee_planned_time_off`, `employee_pto`.

12. `Is [employee with approved leave] out today?`
    - Must resolve [employee with approved leave] and answer based on active PTO/absence rows.

13. `Who is covering them?`
    - Must use prior employee context when available.

## Coverage and open segments

14. `Who can cover Aquarium?`
    - Intent: `coverage_candidates`
    - Sources should include `sch_get_coverage_candidates`.

15. `What is open today?`
    - Intent: `open_segments`
    - Sources should include `v_memphis_open_segments`.

## Events, tickets, dashboard

16. `What events are coming up?`
    - Intent: `events`
    - Sources should include `events_app_events`.

17. `Any open tickets at Teton?`
    - Intent: `tickets`
    - Sources should include `v_open_maintenance_tickets`.

18. `How many guests today?`
    - Intent: `dashboard` or `attendance`
    - Sources should include `current_attendance_state`.

## Routing diagnostics

For a single prompt, a named manager can send `{"body":"Who works Thursday?"}` to `POST /messaging-api/memphis/diagnose`. Check the returned intent and service date in the data for that request. The endpoint takes the message text. To verify identity, thread history and context across turns, exercise the actual conversation separately.
