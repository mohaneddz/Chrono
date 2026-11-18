<p align="center"><img src="assets/icon.png" width="128" alt="Chrono icon" /></p>

# Chrono

An all-in-one time utility for **Raycast on Windows**. Type what you mean, press Enter, done.
Everything runs locally: no accounts, no network calls, no AI APIs.

```
timer 30 min                      remind me in 2 hours to call mom
5pm in Tokyo                      90 min to hours
3 days from now                   days until christmas
stopwatch                         1h30m + 45m
```

> Private extension, built for personal use. It is not published to the Raycast Store.

## What it does

| Command | What you get |
| --- | --- |
| **Chrono** | One search box that understands timers, reminders, stopwatches, time zones, date math, countdowns and conversions. Empty box shows your running timers, upcoming reminders and examples. |
| **Active Timers** | Every running, paused and finished timer. Pause, resume, add time, rename, restart, cancel. |
| **Upcoming Reminders** | Scheduled reminders with snooze, reschedule, rename and cancel. |
| **Stopwatch** | Several stopwatches with laps, fastest and slowest lap highlighted, copy laps. |
| **World Clocks** | Live clocks with offsets from your home zone. Type a city to add one. |
| **Countdowns** | Saved countdowns to dates and events, with an optional alert when they arrive. |
| **Start Timer** | Instant no-view command: argument `30 min`, optional label. |
| **Remind Me** | Instant no-view command: argument `in 2 hours to call mom`. |
| **Sync Chrono Alerts** | Background safety net that runs every minute (see below). |

### Things you can type

- **Timers:** `timer 30 min`, `25m`, `1h30m`, `timer 90s`, `timer 5 min tea`, `set a timer for half an hour`, `timer 1:30:00`, `timer until 5pm`, `pomodoro`
- **Reminders:** `remind me in 2 hours to call mom`, `remind me tomorrow at 9am to send the invoice`, `remind me friday to pay rent`, `remind me at 5 to leave`, `in 20 minutes check the oven`
  - A bare day with no time defaults to 9:00. A bare hour like `at 5` means the next time that happens. With no time at all you get quick choices (in 15 minutes, in an hour, this evening, tomorrow morning).
- **Time zones:** `5pm in Tokyo`, `5pm London to Tokyo`, `9am PST to Cairo`, `tomorrow 17:30 Tokyo to London`, `time in Dubai`, `Tokyo`, `London to Tokyo` (difference), `UTC+5:30`
- **Conversions:** `90 min to hours`, `2.5 hours in minutes`, `5000 s to hms`, `200 minutes to hours and minutes`, `how many minutes in 3 hours`
- **Dates:** `3 days from now`, `2 weeks ago`, `in 3 weeks`, `march 3 2027 + 2 months`, `days until dec 25`, `days since 2026-11-01`, `days between 2026-01-01 and 2026-03-01`, `what day is 2027-01-01`, `week number`, `is 2028 a leap year`, `unix 1700000000`
- **Time math:** `1h30m + 45m`, `2 hours - 45 min`, `3pm + 2h`, `10:00 + 90 min`, `now + 90 min`, `5pm - 9am`
- **Stopwatch:** `stopwatch`, `stopwatch gym set`

Every result has secondary actions: start a timer for a converted duration, set a reminder for a converted time, save a date as a countdown, add a city to World Clocks, copy as ISO date or Unix timestamp.

## How timers keep working when Raycast is closed

Raycast extensions only run while a command is open (or on a background refresh), so a plain `setTimeout` would die with the window. Chrono hands every timer and reminder to **Windows Task Scheduler** instead:

1. Starting a timer writes it to local state and registers a one-shot task under `\Chrono\` (about 100 ms, via `schtasks`).
2. At the due time Windows runs a small PowerShell script (hidden, no flashing window) that shows a toast notification.
3. The task is configured with *start when available*, so if the PC was asleep or off at the due time the alert fires as soon as you are back, labelled "Missed at ...".
4. Pause and cancel delete the task, resume registers a new one with the remaining time.

Toasts are branded **Chrono** with the app icon, stay on screen until dismissed by default, and include Snooze and Dismiss.

The **Sync Chrono Alerts** background command (every minute) and the **Chrono** command on open reconcile saved timers with Task Scheduler: they re-create any missing task, remove orphans and prune finished items after a day.

State lives in `%LOCALAPPDATA%\Raycast\extensions\chrono\` (`state\*.json`, `jobs\`, `logs\fire.log`). Writes are atomic and guarded by a cross-process lock.

## Preferences

- **Alert Style:** stay on screen until dismissed (default), looping alarm sound, standard notification, or silent
- **Time Format:** match system, 12 hour, 24 hour
- **Home Time Zone:** optional IANA id such as `Africa/Algiers`, defaults to the system zone
- **Close Raycast after starting a timer or reminder:** on by default

## Install

Requires Raycast for Windows and Node 22.

```bash
npm install
npm run dev
```

`npm run dev` builds the extension and imports it into your local Raycast. Once imported it stays available. To rebuild after pulling changes, run it again.

## Develop

```bash
npm test               # parser, zones, scheduler bridge and storage (vitest)
npm run lint           # Raycast lint (ESLint + Prettier)
npm run build          # production build check
npm run checkScheduler # real Task Scheduler smoke test, shows a toast
npm run icons          # regenerate icon.png and toast.png from scripts/makeIcons.mjs
```

```
src/
  chrono.tsx               main command
  manageTimers.tsx ...     the other views
  startTimer.ts, remindMe.ts, syncChrono.ts
  components/              shared list item and forms
  lib/
    parser.ts              combines the parsers below and ranks results
    intents.ts             timers, reminders, stopwatch
    dateQuery.ts           dates, countdowns, time math
    convert.ts             unit conversion
    zoneQuery.ts, zones.ts time zones, DST safe via Intl
    duration.ts, clock.ts  low level parsing and formatting
    alerts.ts ...          persisted timers, stopwatches, countdowns, clocks
    scheduler.ts           Task Scheduler bridge
assets/
  fire.ps1                 toast script run by Task Scheduler
  chronoctl.ps1            bulk sync helper
```

## Windows limits worth knowing

- Raycast on Windows has no menu bar commands, so there is no menu bar timer. Active Timers and the root Chrono command are the quick views.
- Toasts and Task Scheduler are per user and need you to be signed in. Alerts missed while signed out fire at the next sign in.
- Months and years in unit conversions use 30.44 and 365.25 days.
- Time zone names resolve through built in tables plus the IANA database, so a few obscure places may need their IANA id (for example `America/Argentina/Ushuaia`).
