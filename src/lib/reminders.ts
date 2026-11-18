import * as chrono from "chrono-node";
import { addParts } from "./calendar";
import { findClock } from "./clock";
import { findDuration, formatRelative, parseWholeDuration, splitDurationParts, UNIT_MS } from "./duration";
import { cleanLabel } from "./labels";
import { normalizeWhen } from "./phrases";
import { describeRepeat, isRepeatError, leanHour, nextRun, parseRepeat } from "./repeat";
import type { RepeatSpec } from "./repeat";
import type { ParseContext, QueryResult } from "./types";
import {
  calendarDayDiff,
  formatDateLong,
  formatDateShort,
  formatTime,
  localZone,
  wallClock,
  zonedToUtc,
} from "./zones";

export interface ParsedReminder {
  dueAt: number;
  label: string;
  /** True when the time came from a default rather than the text. */
  defaulted: boolean;
  /** Set for recurring reminders. `dueAt` is then the first run. */
  repeat?: RepeatSpec;
  /** Alarms ring until dismissed. */
  alarm?: boolean;
  /** Set when the text asked for something that cannot be scheduled. */
  error?: string;
}

const MORNING_DEFAULT_HOUR = 9;

const KEYWORDS = String.raw`(?:remind(?:ers?)?(?:\s+me)?|remember(?:\s+to)?|don['’]?t\s+(?:let\s+me\s+)?forget(?:\s+to)?|make\s+sure\s+(?:i|to)|tell\s+me(?:\s+to)?|nudge\s+me|alert\s+me|notify\s+me|ping\s+me|wake\s+me(?:\s+up)?|wake[- ]?up\s+call|alarm)`;

const LEADING_KEYWORD = new RegExp(
  String.raw`^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:(?:set|create|add|make|schedule|new)\s+(?:me\s+)?(?:a\s+|an\s+|my\s+)?)?(${KEYWORDS})\b(?:\s+(?:for|to|about|of|that)\b)?[\s:,-]*(.*)$`,
  "i",
);
const MIDDLE_KEYWORD = new RegExp(
  String.raw`(?:^|[\s,;:.-]+)(?:and\s+|then\s+)?(${KEYWORDS})(?:\s+(?:to|about|of|that)\b)?(?=[\s,;:.-]|$)`,
  "i",
);
const IN_PREFIX = /^(?:in|after|within)\s+(.+)$/i;

export interface KeywordSplit {
  found: boolean;
  alarm: boolean;
  body: string;
}

/**
 * Finds the "remind me" part of a sentence wherever it sits and returns what is left:
 * "remind me to call mom in 2 hours", "in 2 hours remind me to call mom" and
 * "call mom in 2 hours, remind me" all leave the same time and label to parse.
 */
export function extractKeyword(input: string): KeywordSplit {
  const text = input.trim();
  const leading = LEADING_KEYWORD.exec(text);
  if (leading) {
    return { found: true, alarm: /alarm|wake/i.test(leading[1]), body: leading[2].trim() };
  }
  const middle = MIDDLE_KEYWORD.exec(text);
  if (middle && middle.index + middle[0].length < text.length + 1) {
    const body = `${text.slice(0, middle.index)} ${text.slice(middle.index + middle[0].length)}`
      .replace(/\s{2,}/g, " ")
      .trim();
    return { found: true, alarm: /alarm|wake/i.test(middle[1]), body };
  }
  return { found: false, alarm: false, body: text };
}

interface ChronoOptions {
  preferAm: boolean;
}

function instantFromChrono(
  result: chrono.ParsedResult,
  ctx: ParseContext,
  options: ChronoOptions,
): { instant: number; defaulted: boolean } {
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
    const hasMeridiem = start.isCertain("meridiem");
    const mentions24 = /\b(?:1[3-9]|2[0-3]):\d{2}\b/.test(result.text);
    if (!hasMeridiem && hour >= 1 && hour <= 12 && !mentions24) {
      const dayIsExplicit = start.isCertain("day") || start.isCertain("weekday");
      if (hour === 12) {
        instant = zonedToUtc(zone, year, month, day, 12, minute, second);
      } else if (dayIsExplicit) {
        // "tomorrow at 9" is nine in the morning, "friday at 5" is five in the afternoon.
        const chosen = options.preferAm ? hour : leanHour(hour);
        instant = zonedToUtc(zone, year, month, day, chosen, minute, second);
      } else {
        // "at 5" means the next time that happens.
        const candidates: number[] = [];
        for (const dayShift of [-1, 0]) {
          const shifted = new Date(Date.UTC(year, month - 1, day + dayShift));
          const hours = options.preferAm ? [hour] : [hour, hour + 12];
          for (const h of hours) {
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

const CALENDAR_UNITS = new Set(["d", "w", "mo", "y"]);

/**
 * Splits reminder text into a due time and a label. Understands "in 2 hours to call mom",
 * "tomorrow at 9am standup", "call mom at 5pm", "10 min stretch", "every weekday at 8am stand up",
 * "half past 5", "end of day" and many more.
 */
export function parseReminderBody(
  body: string,
  ctx: ParseContext,
  options: { alarm?: boolean } = {},
): ParsedReminder | null {
  const original = body.trim();
  if (!original) return null;
  const alarm = options.alarm ?? false;

  const repeat = parseRepeat(original, ctx);
  if (isRepeatError(repeat)) return { dueAt: 0, label: "", defaulted: false, error: repeat.error };
  if (repeat) {
    const zone = ctx.systemZone ?? localZone();
    const label = cleanLabel(repeat.rest);
    return {
      dueAt: nextRun(repeat.spec, ctx.now, zone),
      label,
      defaulted: repeat.defaultedTime,
      repeat: repeat.spec,
      alarm: alarm || undefined,
    };
  }

  const text = normalizeWhen(original, ctx);
  const zone = ctx.homeZone;

  const inMatch = IN_PREFIX.exec(text);
  const durationSource = inMatch ? inMatch[1] : text;
  const found = findDuration(durationSource, { defaultUnit: inMatch ? "min" : undefined, colon: "ms" });
  const looksLikeClock = found?.kind === "colon" && findClock(durationSource) !== null;
  if (found && found.ms > 0 && !looksLikeClock) {
    // A date word elsewhere, like "tomorrow 10 min", should not be read as a plain delay.
    const chronoHits = chrono.parse(found.rest, { instant: new Date(ctx.now) }, { forwardDate: true });
    if (chronoHits.length === 0) {
      const parts = splitDurationParts(found.matched);
      const onlyCalendar = parts !== null && parts.every((part) => CALENDAR_UNITS.has(part.unit));
      if (onlyCalendar && parts) {
        // "in 3 days" lands on that day at 9:00 rather than at this exact minute.
        const day = wallClock(zone, addParts(ctx.now, parts, 1, zone));
        const dueAt = zonedToUtc(zone, day.year, day.month, day.day, MORNING_DEFAULT_HOUR, 0, 0);
        return { dueAt, label: cleanLabel(found.rest), defaulted: true, alarm: alarm || undefined };
      }
      return { dueAt: ctx.now + found.ms, label: cleanLabel(found.rest), defaulted: false, alarm: alarm || undefined };
    }
  }

  const offsetMinutes = wallClock(zone, ctx.now).offsetMs / 60_000;
  const results = chrono.parse(text, { instant: new Date(ctx.now), timezone: offsetMinutes }, { forwardDate: true });
  if (results.length > 0) {
    const hit = results[0];
    const { instant, defaulted } = instantFromChrono(hit, ctx, { preferAm: alarm });
    const label = cleanLabel(text.slice(0, hit.index) + " " + text.slice(hit.index + hit.text.length));
    return { dueAt: instant, label, defaulted, alarm: alarm || undefined };
  }
  return null;
}

export interface ReminderText {
  parsed: ParsedReminder | null;
  keyword: boolean;
  alarm: boolean;
  /** The text with the "remind me" wording removed. */
  body: string;
}

/** Entry point for forms and quick commands: accepts text with or without "remind me". */
export function parseReminderText(input: string, ctx: ParseContext): ReminderText {
  const split = extractKeyword(input);
  const parsed = split.body ? parseReminderBody(split.body, ctx, { alarm: split.alarm }) : null;
  if (parsed && split.alarm && !parsed.error && !parsed.label) parsed.label = /wake/i.test(input) ? "Wake up" : "Alarm";
  return { parsed, keyword: split.found, alarm: split.alarm, body: split.body };
}

function reminderResult(parsed: ParsedReminder, ctx: ParseContext, score: number, tag = ""): QueryResult {
  if (parsed.error) {
    return {
      id: `reminder:error:${parsed.error}`,
      kind: "reminder",
      title: parsed.error,
      subtitle: "Try every minute, every 2 hours, every weekday at 8am",
      copy: parsed.error,
      score,
      primary: { type: "copy" },
    };
  }
  const label = parsed.label || (parsed.alarm ? "Alarm" : "Reminder");
  const wall = wallClock(parsed.repeat ? (ctx.systemZone ?? localZone()) : ctx.homeZone, parsed.dueAt);
  const today = wallClock(parsed.repeat ? (ctx.systemZone ?? localZone()) : ctx.homeZone, ctx.now);
  const dayDelta = calendarDayDiff(today, wall);
  const dayText = dayDelta === 0 ? "Today" : dayDelta === 1 ? "Tomorrow" : formatDateShort(wall);
  const when = `${dayText} ${formatTime(wall, ctx.hour12)}`;
  const passed = parsed.dueAt <= ctx.now;
  const verb = parsed.alarm ? "Alarm" : "Remind";
  let subtitle: string;
  if (passed) subtitle = `That time has already passed · ${formatDateLong(wall)}`;
  else if (parsed.repeat) subtitle = `${describeRepeat(parsed.repeat, ctx.hour12)} · first ${when}`;
  else subtitle = `${verb} ${tag ? tag + " · " : ""}${when} · ${formatRelative(parsed.dueAt - ctx.now)}`;
  if (parsed.defaulted && !passed && !tag) subtitle += parsed.repeat ? "" : " (9:00 by default)";
  return {
    id: `reminder:${parsed.dueAt}:${label}:${tag}:${parsed.repeat ? "r" : ""}${parsed.alarm ? "a" : ""}`,
    kind: "reminder",
    title: label,
    subtitle,
    copy: parsed.repeat
      ? `${label} · ${describeRepeat(parsed.repeat, ctx.hour12)}`
      : `${label} · ${formatDateLong(wall)} ${formatTime(wall, ctx.hour12)}`,
    score,
    live: !passed && !parsed.repeat,
    primary: passed
      ? { type: "copy" }
      : { type: "setReminder", dueAt: parsed.dueAt, label, repeat: parsed.repeat, alarm: parsed.alarm },
    secondary:
      passed || parsed.repeat ? undefined : [{ type: "startTimer", durationMs: parsed.dueAt - ctx.now, label }],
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

/** A real time or day in the text (not just a month word like "may"), so label plus time guesses stay trustworthy. */
function hasStrongTime(text: string, ctx: ParseContext): boolean {
  const normalized = normalizeWhen(text, ctx);
  const offset = wallClock(ctx.homeZone, ctx.now).offsetMs / 60_000;
  const hit = chrono.parse(normalized, { instant: new Date(ctx.now), timezone: offset }, { forwardDate: true })[0];
  if (hit) {
    const start = hit.start;
    if (start.isCertain("hour") || start.isCertain("weekday") || start.isCertain("day")) return true;
  }
  const found = findDuration(normalized, { colon: "ms" });
  return found !== null && found.ms > 0;
}

const REPEAT_START =
  /^(?:every|each|daily|nightly|weekly|monthly|yearly|annually|weekdays?|weekends?)\b|^(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)days\b/i;

/** Lowest score of a reminder guessed without any "remind me" wording. The combined parser drops these when anything else matched. */
export const GUESSED_REMINDER_SCORE = 60;

export function parseReminderQuery(input: string, ctx: ParseContext): QueryResult[] {
  const text = input.trim();
  const split = extractKeyword(text);

  if (split.found) {
    if (!split.body) return [];
    const parsed = parseReminderBody(split.body, ctx, { alarm: split.alarm });
    if (parsed) {
      if (split.alarm && !parsed.error && !parsed.label) parsed.label = /wake/i.test(text) ? "Wake up" : "Alarm";
      return [reminderResult(parsed, ctx, 100)];
    }
    if (split.alarm) return [];
    const label = cleanLabel(split.body);
    return label ? suggestionTimes(label, ctx) : [];
  }

  // "every weekday at 8am stand up", "daily at 9 take vitamins"
  if (REPEAT_START.test(text)) {
    const parsed = parseReminderBody(text, ctx);
    if (parsed?.repeat || parsed?.error) return [reminderResult(parsed, ctx, 92)];
  }

  // "in 2 hours call mom"
  const inMatch = IN_PREFIX.exec(text);
  if (inMatch) {
    const found = findDuration(normalizeWhen(inMatch[1], ctx), { defaultUnit: "min", colon: "ms" });
    if (found && found.ms > 0 && cleanLabel(found.rest) && !/^(?:from now|ago|later)$/i.test(found.rest.trim())) {
      const parsed = parseReminderBody(text, ctx);
      if (parsed && !parsed.error) return [reminderResult(parsed, ctx, 90)];
    }
  }

  // "call mom in 2 hours"
  const trailing = /^(.+?)\s+(?:in|after)\s+(.+)$/i.exec(text);
  if (trailing && /[a-z]{2}/i.test(trailing[1])) {
    const duration = parseWholeDuration(normalizeWhen(trailing[2], ctx), { defaultUnit: "min" });
    if (duration !== null && duration > 0 && parseWholeDuration(trailing[1]) === null && !findClock(trailing[1])) {
      const parsed = parseReminderBody(text, ctx);
      if (parsed && !parsed.error && parsed.label) return [reminderResult(parsed, ctx, 80)];
    }
  }

  // "call mom tomorrow at 5pm", "dentist friday 3pm", "at 6 take out the trash"
  if (!/\b(?:timer|stopwatch|countdown)\b/i.test(text) && hasStrongTime(text, ctx)) {
    const parsed = parseReminderBody(text, ctx);
    if (parsed && !parsed.error && !parsed.repeat && parsed.label && /[a-z]{3}/i.test(parsed.label)) {
      return [reminderResult(parsed, ctx, GUESSED_REMINDER_SCORE)];
    }
  }
  return [];
}
