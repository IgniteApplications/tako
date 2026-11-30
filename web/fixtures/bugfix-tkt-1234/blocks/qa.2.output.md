**clean**

Round 1 found a double send when the retry queue ran after the nightly job. Fixed: the job
now records `reminderSentAt` and returns early. `ReminderSentOnceIT` passes.
