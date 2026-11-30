## What I changed

`ReminderJob` now checks whether the reminder mail was already sent before it sends.
It sends only for notes that have a `REMINDER_AT` time, as you answered.

- Skips notes that have no reminder time.
- Sends at most once per note (QA found a double send when the retry queue ran after the nightly job).

## Tests

- `ReminderJobTest`: sends once, skips already sent, skips without reminder time.
