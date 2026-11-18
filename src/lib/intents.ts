import { findClock } from "./clock";
import { cleanLabel } from "./labels";
import { findDuration, formatDuration, formatRelative, parseWholeDuration, UNIT_MS } from "./duration";
import type { ParseContext, QueryResult } from "./types";
import { calendarDayDiff, dayWord, formatDateLong, formatTime, wallClock, zonedToUtc } from "./zones";

export const MAX_TIMER_MS = 366 * 86_400_000;

export interface ParsedTimer {
  durationMs: number;
  label: string;
}

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------

const PRESETS: Array<{ regex: RegExp; durationMs: number; label: string }> = [
  { regex: /^(?:pomodoro|pomo|focus)(?:\s+(?:timer|session))?$/i, durationMs: 25 * UNIT_MS.min, label: "Pomodoro" },
  { regex: /^(?:short\s+break|break)(?:\s+timer)?$/i, durationMs: 5 * UNIT_MS.min, label: "Break" },
  { regex: /^long\s+break(?:\s+timer)?$/i, durationMs: 15 * UNIT_MS.min, label: "Long break" },
];

/** Parses the text after the word "timer", for example "5 min tea" or "for 1h30m". */
export function parseTimerBody(body: string, ctx: ParseContext): ParsedTimer[] {
  const text = body.trim();
  if (!text) return [];

  for (const preset of PRESETS) {
    if (preset.regex.test(text)) return [{ durationMs: preset.durationMs, label: preset.label }];
  }

  // "until 5pm" runs the timer to the next occurrence of that clock time.
  const until = /^(?:until|till|til|to)\s+(.+)$/i.exec(text);
  if (until) {
    const clock = findClock(until[1]);
    if (clock) {
      const today = wallClock(ctx.homeZone, ctx.now);
      let target = zonedToUtc(ctx.homeZone, today.year, today.month, today.day, clock.hour, clock.minute, clock.second);
      if (target <= ctx.now) target += 86_400_000;
      return [{ durationMs: target - ctx.now, label: cleanLabel(clock.rest) }];
    }
  }

  const found = findDuration(text, { defaultUnit: "min", colon: "ms" });
  if (!found || found.ms <= 0) return [];
  const label = cleanLabel(found.rest);
  const results: ParsedTimer[] = [{ durationMs: found.ms, label }];

  if (found.kind === "bare") {
    // "timer 90" most likely means minutes, but offer seconds too.
    const value = found.ms / UNIT_MS.min;
    results.push({ durationMs: Math.round(value * UNIT_MS.s), label });
  } else if (found.kind === "colon" && /^\d{1,3}:\d{2}$/.test(found.matched)) {
    const [a, b] = found.matched.split(":").map(Number);
    results.push({ durationMs: a * UNIT_MS.h + b * UNIT_MS.min, label });
  }
  return results.filter((r) => r.durationMs > 0 && r.durationMs <= MAX_TIMER_MS);
}

function timerResult(timer: ParsedTimer, index: number, ctx: ParseContext, score: number): QueryResult {
  const endsAt = ctx.now + timer.durationMs;
  const wall = wallClock(ctx.homeZone, endsAt);
  const today = wallClock(ctx.homeZone, ctx.now);
  const dayDelta = calendarDayDiff(today, wall);
  const duration = formatDuration(timer.durationMs, "long", { maxParts: 3 });
  const ends = `ends ${dayDelta === 0 ? "at" : dayWord(dayDelta).toLowerCase() + " at"} ${formatTime(wall, ctx.hour12)}`;
  return {
    id: `timer:${timer.durationMs}:${timer.label}:${index}`,
    kind: "timer",
    title: timer.label ? `${timer.label} · ${duration}` : duration,
    subtitle: `Start timer · ${ends}`,
    copy: duration,
    score: score - index * 2,
    primary: { type: "startTimer", durationMs: timer.durationMs, label: timer.label },
    secondary: [{ type: "setReminder", dueAt: endsAt, label: timer.label || `Timer · ${duration}` }],
  };
}

const TIMER_PREFIX =
  /^(?:please\s+)?(?:(?:set|start|create|make|begin|run)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+)?)?(?:timer|countdown|count\s*down|time\s+me)\b[\s:,-]*(.*)$/i;
const TIMER_SUFFIX = /^(.+?)\s+(?:timer|countdown)\b(.*)$/i;

export function parseTimerQuery(input: string, ctx: ParseContext): QueryResult[] {
  const text = input.trim();
  let timers: ParsedTimer[] = [];
  let score = 100;

  const prefix = TIMER_PREFIX.exec(text);
  if (prefix) {
    timers = parseTimerBody(prefix[1], ctx);
  } else {
    const suffix = TIMER_SUFFIX.exec(text);
    if (suffix && parseWholeDuration(suffix[1], { defaultUnit: "min" }) !== null) {
      timers = parseTimerBody(`${suffix[1]} ${suffix[2]}`, ctx);
    } else {
      for (const preset of PRESETS) {
        if (preset.regex.test(text)) {
          timers = [{ durationMs: preset.durationMs, label: preset.label }];
        }
      }
      if (timers.length === 0) {
        // A bare duration such as "25m", "1h30m" or "90 seconds" is a timer by default.
        const whole = parseWholeDuration(text, { defaultUnit: "min", colon: "ms" });
        if (whole !== null && whole > 0 && whole <= MAX_TIMER_MS) {
          timers = parseTimerBody(text, ctx);
          score = /^\d+(?:[.,]\d+)?$/.test(text) ? 55 : 72;
        }
      }
    }
  }
  return timers.map((timer, index) => timerResult(timer, index, ctx, score));
}

// ---------------------------------------------------------------------------
// Stopwatch
// ---------------------------------------------------------------------------

const STOPWATCH =
  /^(?:start\s+(?:a\s+|the\s+)?|new\s+|open\s+)?(?:stop\s?watch|sw)(?:\s+(?:for\s+|called\s+|named\s+)?(.+))?$/i;

export function parseStopwatchQuery(input: string): QueryResult[] {
  const match = STOPWATCH.exec(input.trim());
  if (!match) return [];
  const label = cleanLabel(match[1] ?? "");
  return [
    {
      id: `stopwatch:${label}`,
      kind: "stopwatch",
      title: label ? `Start stopwatch · ${label}` : "Start stopwatch",
      subtitle: "Counts up with laps. Keeps running when Raycast is closed.",
      copy: "stopwatch",
      score: 100,
      primary: { type: "startStopwatch", label },
    },
  ];
}
