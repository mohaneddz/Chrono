import { calendarDayDiff, formatTime, localZone, monthName, wallClock, weekdayName, zonedToUtc } from "./zones";
import { daysInMonth } from "./calendar";
import { findClock } from "./clock";
import { resolveUnit, UNIT_MS } from "./duration";
import type { UnitKey } from "./duration";
import type { ParseContext } from "./types";

/**
 * Recurring schedules. Calendar based ones use the system time zone, because that is what Windows
 * Task Scheduler uses to fire them while Raycast is closed.
 */
export type RepeatSpec =
  | { type: "every"; everyMs: number; anchorMs: number }
  | { type: "daily"; everyDays: number; hour: number; minute: number; anchorMs: number }
  | { type: "weekly"; everyWeeks: number; days: number[]; hour: number; minute: number; anchorMs: number }
  | { type: "monthly"; day: number | "last"; hour: number; minute: number; anchorMs: number }
  | { type: "yearly"; month: number; day: number; hour: number; minute: number; anchorMs: number };

export const MIN_REPEAT_MS = 60_000;

function dayIndex(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function addDays(
  year: number,
  month: number,
  day: number,
  delta: number,
): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** First run strictly after `now`. Used for display and to pick the first occurrence. */
export function nextRun(spec: RepeatSpec, now: number, zone: string = localZone()): number {
  switch (spec.type) {
    case "every": {
      if (now < spec.anchorMs) return spec.anchorMs;
      const steps = Math.floor((now - spec.anchorMs) / spec.everyMs) + 1;
      return spec.anchorMs + steps * spec.everyMs;
    }
    case "daily": {
      const anchor = wallClock(zone, spec.anchorMs);
      const today = wallClock(zone, now);
      const anchorIndex = dayIndex(anchor.year, anchor.month, anchor.day);
      const todayIndex = dayIndex(today.year, today.month, today.day);
      let k = Math.max(0, Math.floor((todayIndex - anchorIndex) / spec.everyDays) - 1);
      for (let guard = 0; guard < 800; guard++, k++) {
        const date = addDays(anchor.year, anchor.month, anchor.day, k * spec.everyDays);
        const instant = zonedToUtc(zone, date.year, date.month, date.day, spec.hour, spec.minute, 0);
        if (instant > now) return instant;
      }
      return spec.anchorMs;
    }
    case "weekly": {
      const anchor = wallClock(zone, spec.anchorMs);
      const today = wallClock(zone, now);
      const anchorIndex = dayIndex(anchor.year, anchor.month, anchor.day);
      const anchorWeekStart = anchorIndex - anchor.weekday;
      for (let offset = -1; offset <= 7 * spec.everyWeeks + 7; offset++) {
        const date = addDays(today.year, today.month, today.day, offset);
        const index = dayIndex(date.year, date.month, date.day);
        const weekday = (((index + 4) % 7) + 7) % 7;
        if (!spec.days.includes(weekday)) continue;
        const weeksSince = Math.floor((index - anchorWeekStart) / 7);
        if (weeksSince < 0 || weeksSince % spec.everyWeeks !== 0) continue;
        const instant = zonedToUtc(zone, date.year, date.month, date.day, spec.hour, spec.minute, 0);
        if (instant > now) return instant;
      }
      return spec.anchorMs;
    }
    case "monthly": {
      const today = wallClock(zone, now);
      for (let offset = 0; offset < 30; offset++) {
        const total = today.year * 12 + (today.month - 1) + offset;
        const year = Math.floor(total / 12);
        const month = (total % 12) + 1;
        const last = daysInMonth(year, month);
        const day = spec.day === "last" ? last : spec.day;
        if (day > last) continue;
        const instant = zonedToUtc(zone, year, month, day, spec.hour, spec.minute, 0);
        if (instant > now) return instant;
      }
      return spec.anchorMs;
    }
    case "yearly": {
      const today = wallClock(zone, now);
      for (let offset = 0; offset < 10; offset++) {
        const year = today.year + offset;
        if (spec.day > daysInMonth(year, spec.month)) continue;
        const instant = zonedToUtc(zone, year, spec.month, spec.day, spec.hour, spec.minute, 0);
        if (instant > now) return instant;
      }
      return spec.anchorMs;
    }
  }
}

function ordinal(n: number): string {
  const tail = n % 100;
  if (tail >= 11 && tail <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10 > 3 ? 0 : n % 10]}`;
}

function describeInterval(ms: number): string {
  const units: Array<[number, string, string]> = [
    [UNIT_MS.d, "day", "days"],
    [UNIT_MS.h, "hour", "hours"],
    [UNIT_MS.min, "minute", "minutes"],
  ];
  const parts: string[] = [];
  let rest = ms;
  for (const [size, one, many] of units) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      parts.push(count === 1 && parts.length === 0 && rest === size ? one : `${count} ${count === 1 ? one : many}`);
      rest -= count * size;
    }
  }
  return parts.join(" ");
}

function dayList(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.join() === "1,2,3,4,5") return "weekdays";
  if (sorted.join() === "0,6") return "weekends";
  if (sorted.length === 7) return "day";
  return sorted.map((d) => weekdayName(d, sorted.length > 1)).join(", ");
}

export function describeRepeat(spec: RepeatSpec, hour12: boolean): string {
  const at = (hour: number, minute: number) => formatTime({ hour, minute, second: 0 }, hour12);
  switch (spec.type) {
    case "every":
      return `Every ${describeInterval(spec.everyMs)}`;
    case "daily":
      return spec.everyDays === 1
        ? `Every day at ${at(spec.hour, spec.minute)}`
        : `Every ${spec.everyDays} days at ${at(spec.hour, spec.minute)}`;
    case "weekly": {
      const list = dayList(spec.days);
      const time = at(spec.hour, spec.minute);
      if (spec.everyWeeks > 1) return `Every ${spec.everyWeeks} weeks on ${list} at ${time}`;
      if (list === "weekdays" || list === "weekends")
        return `${list.charAt(0).toUpperCase()}${list.slice(1)} at ${time}`;
      return list === "day" ? `Every day at ${time}` : `Every ${list} at ${time}`;
    }
    case "monthly":
      return `Monthly on the ${spec.day === "last" ? "last day" : ordinal(spec.day)} at ${at(spec.hour, spec.minute)}`;
    case "yearly":
      return `Every ${monthName(spec.month, true)} ${spec.day} at ${at(spec.hour, spec.minute)}`;
  }
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const WEEKDAY_TOKEN =
  "sunday|sun|monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat";
const WEEKDAY_NUMBERS: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};
const WEEKDAY_LIST = `(?:${WEEKDAY_TOKEN})(?:\\s*(?:,|and|&|/|\\+)\\s*(?:${WEEKDAY_TOKEN})|\\s+(?:${WEEKDAY_TOKEN}))*`;
const MONTH_TOKEN =
  "january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec";
const MONTH_NUMBERS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const WORD_NUMBERS: Record<string, number> = {
  an: 1,
  a: 1,
  one: 1,
  other: 2,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
};

function weekdaysFrom(list: string): number[] {
  const found = new Set<number>();
  for (const token of list.toLowerCase().match(new RegExp(WEEKDAY_TOKEN, "g")) ?? []) {
    found.add(WEEKDAY_NUMBERS[token.slice(0, 3)]);
  }
  return [...found].sort((a, b) => a - b);
}

const UNIT_WORDS =
  "milliseconds?|msecs?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|[smhdwy]";

interface Cut {
  rest: string;
}

function cut(text: string, match: RegExpExecArray): Cut {
  return {
    rest: `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`.replace(/\s{2,}/g, " ").trim(),
  };
}

export interface RepeatParse {
  spec: RepeatSpec;
  /** Text left after the schedule and time were removed, which is the label. */
  rest: string;
  /** True when no time of day was given and 9:00 was assumed. */
  defaultedTime: boolean;
}

export interface RepeatError {
  error: string;
}

interface TimeOfDay {
  hour: number;
  minute: number;
  rest: string;
  found: boolean;
}

/** Bare hours like "at 6" lean towards business hours: 7 to 11 is morning, 1 to 6 is afternoon. */
export function leanHour(hour: number): number {
  if (hour >= 13 || hour === 0) return hour;
  if (hour === 12) return 12;
  return hour >= 7 ? hour : hour + 12;
}

function extractTime(text: string, fallback: { hour: number; minute: number }): TimeOfDay {
  const clock = findClock(text);
  if (clock) {
    const rest = clock.rest
      .replace(/\b(?:at|starting at|starting|starts at|from|@)\s*$/i, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    return { hour: clock.hour, minute: clock.minute, rest, found: true };
  }
  const bare = /\b(?:at|@)\s*(\d{1,2})\b(?![\d:]|\s*[ap]\.?m\b)/i.exec(text);
  if (bare) {
    const hour = Number(bare[1]);
    if (hour >= 0 && hour <= 23) return { hour: leanHour(hour), minute: 0, rest: cut(text, bare).rest, found: true };
  }
  const part = /\b(?:in the |every |each |at |this )?(morning|noon|afternoon|evening|night|midnight)\b/i.exec(text);
  if (part) {
    const table: Record<string, [number, number]> = {
      morning: [8, 0],
      noon: [12, 0],
      afternoon: [15, 0],
      evening: [18, 0],
      night: [21, 0],
      midnight: [0, 0],
    };
    const [hour, minute] = table[part[1].toLowerCase()];
    return { hour, minute, rest: cut(text, part).rest, found: true };
  }
  return { ...fallback, rest: text, found: false };
}

function parseInterval(text: string): { everyMs: number; unit: UnitKey; count: number; match: RegExpExecArray } | null {
  // "every 2 hours", "every 1h30m", "every 90 minutes"
  const numeric = new RegExp(
    `\\bevery\\s+((?:\\d+(?:\\.\\d+)?\\s*(?:${UNIT_WORDS})\\s*(?:and\\s+|,\\s*)?)+)`,
    "i",
  ).exec(text);
  if (numeric) {
    let ms = 0;
    let lastUnit: UnitKey = "min";
    let lastCount = 1;
    let units = 0;
    for (const part of numeric[1].matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT_WORDS})`, "gi"))) {
      const unit = resolveUnit(part[2]);
      if (!unit) continue;
      ms += Number(part[1]) * UNIT_MS[unit];
      lastUnit = unit;
      lastCount = Number(part[1]);
      units++;
    }
    if (units > 0) {
      const match = numeric;
      match[0] = match[0].replace(/\s+$/, "");
      return {
        everyMs: Math.round(ms),
        unit: units === 1 ? lastUnit : "min",
        count: units === 1 ? lastCount : 0,
        match,
      };
    }
  }
  // "every hour", "every other day", "every few minutes" is not supported, "every a minute" is silly
  const worded = new RegExp(
    `\\bevery\\s+(?:(an?|one|other|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty)\\s+)?(?:(\\d+)\\s+)?(${UNIT_WORDS})\\b`,
    "i",
  ).exec(text);
  if (worded) {
    const unit = resolveUnit(worded[3]);
    if (!unit) return null;
    const count = worded[2] ? Number(worded[2]) : worded[1] ? (WORD_NUMBERS[worded[1].toLowerCase()] ?? 1) : 1;
    return { everyMs: count * UNIT_MS[unit], unit, count, match: worded };
  }
  return null;
}

function resolveFirst(spec: RepeatSpec, ctx: ParseContext, zone: string): RepeatSpec {
  if (spec.type === "every") return spec;
  // The first run is the next matching day, then every N days or weeks count from there.
  const probe: RepeatSpec =
    spec.type === "daily" ? { ...spec, everyDays: 1 } : spec.type === "weekly" ? { ...spec, everyWeeks: 1 } : spec;
  const first = nextRun({ ...probe, anchorMs: ctx.now }, ctx.now, zone);
  return { ...spec, anchorMs: first };
}

/**
 * Reads a recurring schedule such as "every 2 hours", "every weekday at 8am", "daily at 9",
 * "every monday and friday 10am", "monthly on the 15th" or "every dec 25". Returns null when
 * the text has no schedule in it, or an error when the schedule cannot be honoured.
 */
export function parseRepeat(input: string, ctx: ParseContext): RepeatParse | RepeatError | null {
  const zone = ctx.systemZone ?? localZone();
  const text = input.trim();
  if (
    !/\b(?:every|each|daily|nightly|weekly|monthly|yearly|annually|weekdays?|weekends?|everyday)\b|\b(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)days\b/i.test(
      text,
    )
  ) {
    return null;
  }
  const defaultTime = { hour: 9, minute: 0 };

  // Intervals: every 2 hours, every other day, every 3 weeks
  const interval = parseInterval(text);
  if (interval) {
    const { everyMs, unit, count, match } = interval;
    const without = cut(text, match).rest;
    if (unit === "s" || unit === "ms" || everyMs < MIN_REPEAT_MS) {
      return { error: "Repeats can be as frequent as once a minute" };
    }
    if (unit === "min" || unit === "h" || (everyMs < UNIT_MS.d && count === 0)) {
      const time = extractTime(without, defaultTime);
      let anchor = ctx.now + everyMs;
      if (time.found) {
        const today = wallClock(zone, ctx.now);
        anchor = zonedToUtc(zone, today.year, today.month, today.day, time.hour, time.minute, 0);
        if (anchor <= ctx.now) anchor += Math.ceil((ctx.now - anchor + 1) / everyMs) * everyMs;
      }
      return { spec: { type: "every", everyMs, anchorMs: anchor }, rest: time.rest, defaultedTime: false };
    }
    if (unit === "d" && everyMs % UNIT_MS.d === 0) {
      const time = extractTime(without, defaultTime);
      const spec = resolveFirst(
        { type: "daily", everyDays: everyMs / UNIT_MS.d, hour: time.hour, minute: time.minute, anchorMs: ctx.now },
        ctx,
        zone,
      );
      return { spec, rest: time.rest, defaultedTime: !time.found };
    }
    if (unit === "w" && everyMs % UNIT_MS.w === 0) {
      const days = weekdaysFrom(without);
      const time = extractTime(without, defaultTime);
      const today = wallClock(zone, ctx.now);
      const spec = resolveFirst(
        {
          type: "weekly",
          everyWeeks: everyMs / UNIT_MS.w,
          days: days.length > 0 ? days : [today.weekday],
          hour: time.hour,
          minute: time.minute,
          anchorMs: ctx.now,
        },
        ctx,
        zone,
      );
      return { spec, rest: stripWeekdays(time.rest), defaultedTime: !time.found };
    }
    if (unit === "mo" && everyMs === UNIT_MS.mo) return monthlyFrom(without, ctx, zone, defaultTime);
    if (unit === "y" && everyMs === UNIT_MS.y) return yearlyFrom(without, ctx, zone, defaultTime);
    return { error: "That repeat interval is not supported. Try minutes, hours, days or weeks" };
  }

  // Monthly: "monthly on the 15th", "every month on the 1st", "last day of every month", "every 15th"
  const monthly =
    /\b(?:monthly|(?:every|each)\s+month)\b|\b(?:last\s+day\s+of\s+(?:the\s+|every\s+|each\s+)?month)\b|\b(?:every|each)\s+\d{1,2}(?:st|nd|rd|th)\b|\b(?:on\s+)?the\s+\d{1,2}(?:st|nd|rd|th)\s+of\s+(?:every|each)\s+month\b/i.exec(
      text,
    );
  if (monthly) return monthlyFrom(cut(text, monthly).rest, ctx, zone, defaultTime, monthly[0]);

  // Yearly: "every dec 25", "annually on march 3", "every year on 25 december"
  const yearly = new RegExp(
    `\\b(?:(?:every\\s+year|yearly|annually)\\s*(?:on\\s+)?|(?:every|each)\\s+)(?:(${MONTH_TOKEN})\\s+(\\d{1,2})(?:st|nd|rd|th)?|(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_TOKEN}))\\b`,
    "i",
  ).exec(text);
  if (yearly) {
    const month = MONTH_NUMBERS[(yearly[1] ?? yearly[4]).slice(0, 3).toLowerCase()];
    const day = Number(yearly[2] ?? yearly[3]);
    const time = extractTime(cut(text, yearly).rest, defaultTime);
    const spec = resolveFirst(
      { type: "yearly", month, day, hour: time.hour, minute: time.minute, anchorMs: ctx.now },
      ctx,
      zone,
    );
    return { spec, rest: time.rest, defaultedTime: !time.found };
  }
  const yearlyBare = /\b(?:every\s+year|yearly|annually)\b/i.exec(text);
  if (yearlyBare) return yearlyFrom(cut(text, yearlyBare).rest, ctx, zone, defaultTime);

  // Weekdays and weekends
  const group = /\b(?:(?:every|each|on)\s+)?(weekdays?|week\s+days?|weekends?)\b/i.exec(text);
  if (group && (/every|each|on/i.test(group[0]) || /s\b/i.test(group[1]))) {
    const weekend = /weekend/i.test(group[1]);
    const time = extractTime(cut(text, group).rest, defaultTime);
    const spec = resolveFirst(
      {
        type: "weekly",
        everyWeeks: 1,
        days: weekend ? [0, 6] : [1, 2, 3, 4, 5],
        hour: time.hour,
        minute: time.minute,
        anchorMs: ctx.now,
      },
      ctx,
      zone,
    );
    return { spec, rest: time.rest, defaultedTime: !time.found };
  }

  // Named days: "every monday", "every mon and fri", "on tuesdays"
  const named =
    new RegExp(`\\b(?:every|each)\\s+(${WEEKDAY_LIST})\\b`, "i").exec(text) ??
    new RegExp(`\\b(?:on\\s+)?((?:${WEEKDAY_TOKEN})s(?:\\s*(?:,|and|&)\\s*(?:${WEEKDAY_TOKEN})s?)*)\\b`, "i").exec(
      text,
    );
  if (named) {
    const days = weekdaysFrom(named[1]);
    if (days.length > 0) {
      const time = extractTime(cut(text, named).rest, defaultTime);
      const spec = resolveFirst(
        { type: "weekly", everyWeeks: 1, days, hour: time.hour, minute: time.minute, anchorMs: ctx.now },
        ctx,
        zone,
      );
      return { spec, rest: time.rest, defaultedTime: !time.found };
    }
  }

  // Every day, daily, every morning
  const daily =
    /\b(?:every\s*day|each\s+day|daily|nightly|every\s+(?:morning|afternoon|evening|night)|each\s+(?:morning|evening|night))\b/i.exec(
      text,
    );
  if (daily) {
    const wordHint = /morning|afternoon|evening|night/i.exec(daily[0]);
    const withoutCadence =
      wordHint && !/every\s*day|daily/i.test(daily[0])
        ? `${cut(text, daily).rest} ${wordHint[0]}`
        : cut(text, daily).rest;
    const hintDefault = /nightly/i.test(daily[0]) ? { hour: 21, minute: 0 } : defaultTime;
    const time = extractTime(withoutCadence, hintDefault);
    const spec = resolveFirst(
      { type: "daily", everyDays: 1, hour: time.hour, minute: time.minute, anchorMs: ctx.now },
      ctx,
      zone,
    );
    return { spec, rest: time.rest, defaultedTime: !time.found };
  }

  const weekly = /\b(?:weekly|every\s+week)\b/i.exec(text);
  if (weekly) {
    const without = cut(text, weekly).rest;
    const days = weekdaysFrom(without);
    const time = extractTime(without, defaultTime);
    const today = wallClock(zone, ctx.now);
    const spec = resolveFirst(
      {
        type: "weekly",
        everyWeeks: 1,
        days: days.length > 0 ? days : [today.weekday],
        hour: time.hour,
        minute: time.minute,
        anchorMs: ctx.now,
      },
      ctx,
      zone,
    );
    return { spec, rest: stripWeekdays(time.rest), defaultedTime: !time.found };
  }
  return null;
}

function stripWeekdays(text: string): string {
  return text
    .replace(new RegExp(`\\b(?:on\\s+)?${WEEKDAY_LIST}\\b`, "i"), " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function monthlyFrom(
  text: string,
  ctx: ParseContext,
  zone: string,
  defaultTime: { hour: number; minute: number },
  cadenceText = "",
): RepeatParse {
  const source = `${cadenceText} ${text}`;
  let day: number | "last" = wallClock(zone, ctx.now).day;
  let rest = text;
  if (/last\s+day/i.test(source)) {
    day = "last";
  } else {
    const ord = /\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/i.exec(source);
    if (ord) {
      day = Math.min(31, Math.max(1, Number(ord[1])));
      const inRest = /\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/i.exec(text);
      if (inRest) rest = cut(text, inRest).rest;
    }
  }
  rest = rest
    .replace(/\b(?:of\s+(?:the|every|each)\s+month|of\s+the)\b/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  const time = extractTime(rest, defaultTime);
  const spec = resolveFirst(
    { type: "monthly", day, hour: time.hour, minute: time.minute, anchorMs: ctx.now },
    ctx,
    zone,
  );
  return { spec, rest: time.rest, defaultedTime: !time.found };
}

function yearlyFrom(
  text: string,
  ctx: ParseContext,
  zone: string,
  defaultTime: { hour: number; minute: number },
): RepeatParse | RepeatError {
  const dated = new RegExp(
    `\\b(?:on\\s+)?(?:(${MONTH_TOKEN})\\s+(\\d{1,2})(?:st|nd|rd|th)?|(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_TOKEN}))\\b`,
    "i",
  ).exec(text);
  const today = wallClock(zone, ctx.now);
  let month = today.month;
  let day = today.day;
  let rest = text;
  if (dated) {
    month = MONTH_NUMBERS[(dated[1] ?? dated[4]).slice(0, 3).toLowerCase()];
    day = Number(dated[2] ?? dated[3]);
    rest = cut(text, dated).rest;
  }
  const time = extractTime(rest, defaultTime);
  const spec = resolveFirst(
    { type: "yearly", month, day, hour: time.hour, minute: time.minute, anchorMs: ctx.now },
    ctx,
    zone,
  );
  return { spec, rest: time.rest, defaultedTime: !time.found };
}

export function isRepeatError(value: RepeatParse | RepeatError | null): value is RepeatError {
  return value !== null && "error" in value;
}

/** Name of the calendar day a recurring item next falls on, used for "next" labels. */
export function nextRunDay(spec: RepeatSpec, now: number, zone: string = localZone()): number {
  return calendarDayDiff(wallClock(zone, now), wallClock(zone, nextRun(spec, now, zone)));
}
