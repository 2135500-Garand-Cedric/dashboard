# Work hours tracking

*Proposal*

Add a **Work Hours** page to the dashboard for logging time worked for Pompco
and DGP. It replaces the current routine of writing a date, company, and number
of hours in Notepad. Record hours manually or start a timer, then use the same
history and totals for both kinds of entries.

## Log hours manually

Select **Add hours**, choose Pompco or DGP, pick the work date, and enter hours
and minutes. For example, an existing Notepad entry for 2.5 hours at Pompco can
be entered as **2 h 30 min** on the original date. An optional note can capture
what the time was for. A duration-only entry needs no start or end time.

## Start and stop a timer

1. Choose a company and select **Start timer**. Show the company, start time,
   and elapsed time.
2. Select **Stop timer** when the work ends. Save the start and end times and
   calculate the duration automatically.
3. Open **Edit entry** to correct the end time if the timer was stopped late.
   Show the revised duration before saving. For example, a timer started at
   9:00 a.m. and stopped at 12:15 p.m. counts as **3 h** if the end is corrected
   to noon.

Allow one running timer per account. Save its start on the server so it keeps
running after a refresh and can be stopped from another signed-in device. Repeated
clicks or retries should leave one completed entry. Reject an end time at or
before the start time.

## Totals and history

Show a combined total and individual totals for Pompco and DGP. Default to the
current month and allow filtering by company and date range. Use the same
filters for the totals and the history.

Show entries newest first, with the date, company, duration, and start and end
times where available. Let users correct the date, company, or duration of
manual entries. Saving a correction updates both the entry and its totals.
Include completed entries in the totals and show the running timer above the
history.

Use the dashboard account's time zone for dates and filtering. Calculate timed
durations from the stored start and end instants. For shifts that span midnight,
credit the elapsed time on each local date when calculating date-range totals.

## Dashboard integration

Make the page available from the Work navigation. Keep entries private to the
signed-in account. Work Hours records actual time worked. The existing
[Calendar work sessions](../implemented/work-management/CONTEXT.md#9-dates-and-calendar-one-source-of-truth-per-date)
reserve time on the schedule and do not contribute to worked-hour totals.

## Acceptance checks

- Log 2 h 30 min for Pompco and 1 h 15 min for DGP in the same period. Confirm
  that the company totals match and the combined total is 3 h 45 min.
- Start a timer, reload the page, and stop it. Confirm that the history contains
  a single entry with the calculated duration.
- Correct the end time on a saved entry. Confirm that the duration and totals
  update and that an end time before the start is rejected.
- Filter by date and company. Confirm that the history and totals agree,
  including a shift that crosses midnight.
