# Service verification

Use the approved release candidate and its matching database and clients. These checks do not authorize writes or release a hold.

- [ ] Match the served `/version` and `/release-manifest` to the approved source. Confirm database migration identities, service dependencies and Scheduler publication before relying on client results.
- [ ] With a named manager session, confirm `/dashboard-api/canary` reports valid restroom, exhibit and summary results. Check `/dashboard-api/operations` for the expected visibility and freshness of each feed.
- [ ] Check `/schedule-api/health`. Compare the same dated publication across manager, employee and viewer surfaces where applicable. Check assignments, active absences, relief, lunch times, exceptions, uncovered intervals and revision.
- [ ] In isolated tests, protected writes must reject unauthenticated calls before validating business data. Check manager read-only access and employee isolation. Verify a lost response resolves to the original outcome without a repeat write.
- [ ] Verify that the current user sees only authorized messages, events and locations. Missing or stale data must be explicit. Check original notifications for duplication after reconnect.
- [ ] Stop rollout on any discrepancy. Preserve evidence and queued work. Use the approved recovery procedure for the affected revision. Reopen the dated result and verify the affected workflow again.
