![Chrono](screenshots/cover.avif)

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

## Screenshots

| | | |
| --- | --- | --- |
| ![Everything at a glance](screenshots/overview.webp)<br>**Everything at a glance**<br>Running timers and upcoming reminders the moment you open it. | ![Plain English input](screenshots/query.webp)<br>**Plain English input**<br>Type `tomorrow at 9 call the dentist` and press Enter. | ![Active Timers](screenshots/timers.webp)<br>**Active Timers**<br>Pause, resume, extend, rename or restart. |
| ![Stopwatch](screenshots/stopwatch.webp)<br>**Stopwatch**<br>Laps with the fastest and slowest marked. | ![World Clocks](screenshots/worldClocks.webp)<br>**World Clocks**<br>Live clocks with offsets from home. | ![Countdowns](screenshots/countdowns.webp)<br>**Countdowns**<br>Days left until the dates you care about. |

## What it does

| Command | What you get |
| --- | --- |
| **Chrono** | One search box that understands timers, reminders, stopwatches, time zones, date math, countdowns and conversions. Empty box shows your running timers, upcoming reminders and examples. |
| **Active Timers** | Every running, paused and finished timer. Pause, resume, add time, rename, restart, cancel. |
| **Upcoming Reminders** | One off, recurring and alarm reminders. Snooze, reschedule, rename and cancel. |
| **Stopwatch** | Several stopwatches with laps, fastest and slowest lap highlighted, copy laps. |
| **World Clocks** | Live clocks with offsets from your home zone. Type a city to add one. |
| **Countdowns** | Saved countdowns to dates and events, with an optional alert when they arrive. |
| **Start Timer** | Instant no-view command: argument `30 min`, optional label. |
| **Remind Me** | Instant no-view command: argument `in 2 hours to call mom`. |
| **Sync Chrono Alerts** | Background safety net that runs every 5 minutes (see below). |

### Things you can type

- **Timers:** `timer 30 min`, `25m`, `1h30m`, `timer 90s`, `timer 5 min tea`, `set a timer for half an hour`, `timer 1:30:00`, `timer until 5pm`, `pomodoro`
- **Reminders, any way you say it:** the "remind me" part can go anywhere, or be left out.
  - Delay first: `in 2 hours remind me to call mom`, `in 2h call mom`, `in 30 seconds check the oven`, `in a couple of hours`, `in half an hour`
  - Label first: `call mom in 2 hours`, `dentist friday 3pm`, `meeting tomorrow at 10`
  - Other wording: `remember to`, `don't forget to`, `make sure I`, `tell me to`, `ping me`, `nudge me`, `alert me`, `notify me`, `set a reminder for 5pm`
  - Clock times: `at 5pm`, `at 5` (next 5), `tomorrow at 9`, `at 17h30`, `at half past 5`, `at quarter to 5`, `at 20 past 3`, `at noon`
  - Days and parts of the day: `tomorrow`, `tmrw`, `friday`, `next tuesday 8am`, `tomorrow morning`, `this evening`, `tonight`, `at lunch`, `the day after tomorrow`, `on the 25th`, `dec 25 at 9am`, `eod`, `end of week`, `this weekend`, `next week`
  - Day-sized delays (`in 3 days`, `in 2 weeks`) land at 9:00. A bare day also defaults to 9:00. With no time at all you get quick choices (in 15 minutes, in an hour, this evening, tomorrow morning).
- **Alarms:** `alarm 7am`, `alarm tomorrow 6:30`, `wake me up at 7`, `alarm in 20 minutes`. Alarms ring (looping sound, stays on screen) until dismissed, and a bare hour leans towards the morning.
- **Recurring:** `every 2 hours drink water`, `every 30 minutes`, `every day at 9am take vitamins`, `every morning`, `every other day at 7pm`, `every weekday at 8am stand up`, `every monday and friday 9am gym`, `tuesdays at 7pm`, `every 2 weeks on monday`, `monthly on the 15th pay rent`, `on the last day of every month`, `every dec 25 call grandma`, `alarm every weekday at 7`
  - Recurring reminders are real repeating Task Scheduler tasks, so they keep firing with Raycast closed. The shortest repeat is one minute. Calendar based repeats use your Windows time zone.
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

The **Sync Chrono Alerts** background command (every 5 minutes) and the **Chrono** command on open reconcile saved timers with Task Scheduler: they re-create any missing task, remove orphans and prune finished items after a day.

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
npm run checkRepeat    # real repeating alerts, about 75 seconds, shows two toasts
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
```

## Windows limits worth knowing

- Raycast on Windows has no menu bar commands, so there is no menu bar timer. Active Timers and the root Chrono command are the quick views.
- Toasts and Task Scheduler are per user and need you to be signed in. Alerts missed while signed out fire at the next sign in.
- Months and years in unit conversions use 30.44 and 365.25 days.
- Time zone names resolve through built in tables plus the IANA database, so a few obscure places may need their IANA id (for example `America/Argentina/Ushuaia`).
