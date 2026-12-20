# Gemini operations

The manager console uses `/gemini-api` through [the console router](src/gemini-console-api.js). The [Messenger router](src/messaging-api.js) serves `/messaging-api`. The [schedule router](src/schedule-api.js) serves `/schedule-api`. Keep their access controls separate. Outlook supplies Events.

## Service ownership

Use the approved server secret store. Record the service owner, rotation process and quota monitoring responsibility. Keep credentials out of source, browser clients, logs and tickets. Check the actual configuration through [the shared resolver](src/utils/gemini-config.js) and the deployed service settings. Messenger prefers `MEMPHIS_GEMINI_API_KEY` and the schedule helpers prefer `SCHEDULE_GEMINI_API_KEY`. Verify the configured model, available quota and provider status before transferring ownership.

## Checks

With the pinned dependencies in a disposable test environment, use the repository's console, schedule, messaging and authorization suites.

```sh
npm run test:gemini-console
npm run test:schedule-ai
npm run test:messaging
npm run test:auth
```

Verify the authorized manager console, a Messenger response and a schedule question independently with approved test data. Confirm a cancelled or interrupted interaction cannot create a second action. Compare answers to the actual authorized dated source. Keep provider failures distinct from an empty business result.
