# Memphis Zoo Custodial • Database

## Schedule

The [accepted seven-person week](release/static-schedules/README.md) supplies regular assignments. Dated work and approved changes belong to the manager's weekly schedule. Preserve the published revision, the actual employee IDs, shifts, lunches and relief.

A vacancy is never coverage. Managers can publish a valid partial schedule. Show each UNCOVERED area, date and start and end time in America/Chicago before confirmation and after reopening. Missing data means coverage is unknown. After an interrupted save, resolve the original outcome before attempting a new change.

## What to check

- Start with [the release checklist](POST_DEPLOY_REGRESSION_CHECKLIST.md). Verify the actual deployed versions and the dated result separately.
- Use [Outlook and shared Events](docs/OUTLOOK_SHARED_EVENTS.md) for event ownership, updates, visibility and cancellation. The manager opens Events on the Map. Staff use Upcoming Events.
- Use [Gemini operations](GEMINI_HANDOFF.md) for the current console and [Messenger checks](MEMPHIS_MESSENGER_REGRESSION_FIXTURES.md) for conversational behavior.
- Run `node scripts/accepted-week-standalone-tests.mjs` with the repository's dependencies to check the regular week and its reference data in isolation.

Historical snapshots, migration records and release evidence support verification and recovery. They cannot select a schedule or authorize a deployment. Keep real sessions, queued work and employee history intact.
