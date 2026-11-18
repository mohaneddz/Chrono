import * as chrono from "chrono-node";
import { findClock } from "./clock";
import { findDuration, formatDuration, formatRelative, parseWholeDuration, UNIT_MS } from "./duration";
import type { ParseContext, QueryResult } from "./types";
import { calendarDayDiff, dayWord, formatDateLong, formatTime, wallClock, zonedToUtc } from "./zones";

export const MAX_TIMER_MS = 366 * 86_400_000;

export interface ParsedTimer {
  durationMs: number;
  label: string;
}

export interface ParsedReminder {
  dueAt: number;
  label: string;
  /** True when the time came from a default rather than the text. */
  defaulted: boolean;
}

const LABEL_NOISE_LEADING = /^(?:for|called|named|labell?ed|titled|to|that|about|of|with|me)(?:\s+|$)/i;
const LABEL_NOISE_TRAILING = /(?:^|\s+)(?:for|called|named|in|at|on|by|to|that|of|and|then)$/i;

function cleanLabel(text: string): string {
  let label = text.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 4; i++) {
    const next = label
      .replace(LABEL_NOISE_LEADING, "")
      .replace(LABEL_NOISE_TRAILING, "")
      .replace(/^[\s,;:.\-–]+|[\s,;:.\-–]+$/g, "");
    if (next === label) break;
    label = next;
  }
  label = label.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : "";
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
// Reminders
// ---------------------------------------------------------------------------

const REMINDER_PREFIX =
  /^(?:please\s+)?(?:(?:set|create|add|make|schedule)\s+(?:me\s+)?(?:a\s+|an\s+)?)?(?:remind(?:er)?(?:\s+me)?|alert\s+me|notify\s+me|ping\s+me|wake\s+me(?:\s+up)?|alarm)\b[\s:,-]*(.*)$/i;
const IN_PREFIX = /^(?:in|after|within)\s+(.+)$/i;

const MORNING_DEFAULT_HOUR = 9;

function instantFromChrono(result: chrono.ParsedResult, ctx: ParseContext): { instant: number; defaulted: boolean } {
  const start = result.start;
  const year = start.get("year") ?? 1970;
  const month = start.get("month") ?? 1;
  const day = start.get("day") ?? 1;
  const zone = ctx.homeZone;

  if (start.isCertain("hour")) {
    const hour = start.get("hour") ?? 0;
    const minute = start.get("minute") ?? 0;
    const second = start.get("second") ?? 0;
    let instant = zonedToUtc(zone, year, month, day, hour, minute, second);
    // "at 5" or "at 5:30" with no am or pm should mean the next time that happens.
    const hasMeridiem = start.isCertain("meridiem");
    if (!hasMeridiem && hour >= 1 && hour <= 12 && !/\b\d{1,2}:\d{2}\b.*\b(?:1[3-9]|2[0-3])\b/.test(result.text)) {
      const candidates: number[] = [];
      for (const dayShift of [-1, 0]) {
        const shifted = new Date(Date.UTC(year, month - 1, day + dayShift));
        for (const h of [hour % 12, (hour % 12) + 12]) {
          candidates.push(
            zonedToUtc(
              zone,
              shifted.getUTCFullYear(),
              shifted.getUTCMonth() + 1,
              shifted.getUTCDate(),
              h,
              minute,
              second,
            ),
          );
        }
      }
      const future = candidates.filter((c) => c > ctx.now).sort((a, b) => a - b);
      if (future.length > 0) instant = future[0];
    }
    return { instant, defaulted: false };
  }
  if (start.isCertain("meridiem")) {
    return {
      instant: zonedToUtc(zone, year, month, day, start.get("hour") ?? MORNING_DEFAULT_HOUR, 0, 0),
      defaulted: false,
    };
  }
  return { instant: zonedToUtc(zone, year, month, day, MORNING_DEFAULT_HOUR, 0, 0), defaulted: true };
}

/**
 * Splits reminder text into a due time and a label. Understands "in 2 hours to call mom",
 * "tomorrow at 9am standup", "call mom at 5pm" and "10 min stretch".
 */
export function parseReminderBody(body: string, ctx: ParseContext, requireExplicitIn = false): ParsedReminder | null {
  const text = body.trim();
  if (!text) return null;

  const inMatch = IN_PREFIX.exec(text);
  const durationSource = inMatch ? inMatch[1] : requireExplicitIn ? null : text;
  if (durationSource) {
    const found = findDuration(durationSource, { defaultUnit: inMatch ? "min" : undefined, colon: "ms" });
    const looksLikeClock = findClock(durationSource)?.matched && found?.kind === "colon";
    if (found && found.ms > 0 && !looksLikeClock) {
      // A date word elsewhere, like "tomorrow 10 min", should not be read as a plain delay.
      const chronoHits = chrono.parse(found.rest, { instant: new Date(ctx.now) }, { forwardDate: true });
      if (chronoHits.length === 0) {
        return { dueAt: ctx.now + found.ms, label: cleanLabel(found.rest), defaulted: false };
      }
    }
  }

  const offsetMinutes = wallClock(ctx.homeZone, ctx.now).offsetMs / 60_000;
  const results = chrono.parse(text, { instant: new Date(ctx.now), timezone: offsetMinutes }, { forwardDate: true });
  if (results.length > 0) {
    const hit = results[0];
    const { instant, defaulted } = instantFromChrono(hit, ctx);
    const label = cleanLabel(text.slice(0, hit.index) + " " + text.slice(hit.index + hit.text.length));
    return { dueAt: instant, label, defaulted };
  }
  return null;
}

function reminderResult(parsed: ParsedReminder, ctx: ParseContext, score: number, tag = ""): QueryResult {
  const wall = wallClock(ctx.homeZone, parsed.dueAt);
  const today = wallClock(ctx.homeZone, ctx.now);
  const dayDelta = calendarDayDiff(today, wall);
  const label = parsed.label || "Reminder";
  const when = `${dayDelta === 0 ? "Today" : dayWord(dayDelta)} ${formatTime(wall, ctx.hour12)}`;
  const passed = parsed.dueAt <= ctx.now;
  return {
    id: `reminder:${parsed.dueAt}:${label}:${tag}`,
    kind: "reminder",
    title: label,
    subtitle: passed
      ? `That time has already passed · ${formatDateLong(wall)}`
      : `Remind ${tag ? tag + " · " : ""}${when} · ${formatRelative(parsed.dueAt - ctx.now)}`,
    copy: `${label} · ${formatDateLong(wall)} ${formatTime(wall, ctx.hour12)}`,
    score,
    live: !passed,
    primary: passed ? { type: "copy" } : { type: "setReminder", dueAt: parsed.dueAt, label },
    secondary: passed ? undefined : [{ type: "startTimer", durationMs: parsed.dueAt - ctx.now, label }],
  };
}

function suggestionTimes(label: string, ctx: ParseContext): QueryResult[] {
  const today = wallClock(ctx.homeZone, ctx.now);
  const options: Array<{ dueAt: number; tag: string }> = [
    { dueAt: ctx.now + 15 * UNIT_MS.min, tag: "in 15 minutes" },
    { dueAt: ctx.now + UNIT_MS.h, tag: "in 1 hour" },
  ];
  const evening = zonedToUtc(ctx.homeZone, today.year, today.month, today.day, 18, 0, 0);
  if (evening > ctx.now + 2 * UNIT_MS.h) options.push({ dueAt: evening, tag: "this evening" });
  const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  options.push({
    dueAt: zonedToUtc(
      ctx.homeZone,
      tomorrow.getUTCFullYear(),
      tomorrow.getUTCMonth() + 1,
      tomorrow.getUTCDate(),
      MORNING_DEFAULT_HOUR,
      0,
      0,
    ),
    tag: "tomorrow morning",
  });
  return options.map((option, index) =>
    reminderResult({ dueAt: option.dueAt, label, defaulted: true }, ctx, 100 - index * 3, option.tag),
  );
}

export function parseReminderQuery(input: string, ctx: ParseContext): QueryResult[] {
  const text = input.trim();
  const prefix = REMINDER_PREFIX.exec(text);
  if (prefix) {
    const body = prefix[1].trim();
    if (!body) return [];
    const parsed = parseReminderBody(body, ctx);
    if (parsed) return [reminderResult(parsed, ctx, 100)];
    const label = cleanLabel(body);
    return label ? suggestionTimes(label, ctx) : [];
  }

  // "in 2 hours call mom" is a reminder even without the word remind.
  const inMatch = IN_PREFIX.exec(text);
  if (inMatch) {
    const found = findDuration(inMatch[1], { defaultUnit: "min", colon: "ms" });
    if (
      found &&
      found.ms > 0 &&
      cleanLabel(found.rest) &&
      found.rest.trim().length > 0 &&
      !/^(?:from now|ago|later)$/i.test(found.rest.trim())
    ) {
      return [reminderResult({ dueAt: ctx.now + found.ms, label: cleanLabel(found.rest), defaulted: false }, ctx, 90)];
    }
  }
  return [];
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
