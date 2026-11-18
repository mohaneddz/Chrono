import * as chrono from "chrono-node";
import {
  addParts,
  calendarDiff,
  dayOfYear,
  daysInMonth,
  describeCalendarDiff,
  isLeapYear,
  isoWeek,
  startOfDay,
} from "./calendar";
import { findClock } from "./clock";
import {
  formatClock,
  formatDuration,
  formatNumber,
  formatRelative,
  parseWholeDuration,
  plainNumber,
  resolveUnit,
  splitDurationParts,
  UNIT_MS,
  unitLabel,
} from "./duration";
import type { DurationPart, UnitKey } from "./duration";
import type { ParseContext, QueryResult } from "./types";
import {
  calendarDayDiff,
  dayWord,
  formatDateLong,
  formatTime,
  isoDate,
  offsetLabel,
  wallClock,
  weekdayName,
  zonedToUtc,
} from "./zones";

export interface DateExpr {
  instant: number;
  hasTime: boolean;
  /** Friendly name for holidays, used as a countdown label. */
  name?: string;
}

interface Holiday {
  names: string[];
  month: number;
  day: number;
  label: string;
}

const HOLIDAYS: Holiday[] = [
  { names: ["christmas eve"], month: 12, day: 24, label: "Christmas Eve" },
  { names: ["christmas day", "christmas", "xmas"], month: 12, day: 25, label: "Christmas" },
  { names: ["new year's eve", "new years eve", "nye"], month: 12, day: 31, label: "New Year's Eve" },
  {
    names: ["new year's day", "new years day", "new year's", "new years", "new year"],
    month: 1,
    day: 1,
    label: "New Year",
  },
  {
    names: ["valentine's day", "valentines day", "valentine's", "valentines", "valentine"],
    month: 2,
    day: 14,
    label: "Valentine's Day",
  },
  { names: ["halloween"], month: 10, day: 31, label: "Halloween" },
];

const FILLER_WORDS = /\b(?:on|the|at|of|by|for|date|day)\b/gi;

function homeOffsetMinutes(ctx: ParseContext): number {
  return wallClock(ctx.homeZone, ctx.now).offsetMs / 60_000;
}

function holidayInstant(text: string, ctx: ParseContext): DateExpr | null {
  const match = /^(.*?)(?:\s+(\d{4}))?$/.exec(text.trim().toLowerCase().replace(/\s+/g, " "));
  if (!match) return null;
  const name = match[1].replace(/^(?:the|on)\s+/, "");
  const holiday = HOLIDAYS.find((h) => h.names.includes(name));
  if (!holiday) return null;
  const today = wallClock(ctx.homeZone, ctx.now);
  let year = match[2] ? Number(match[2]) : today.year;
  if (!match[2]) {
    const passed = today.month > holiday.month || (today.month === holiday.month && today.day > holiday.day);
    if (passed) year += 1;
  }
  return {
    instant: zonedToUtc(ctx.homeZone, year, holiday.month, holiday.day, 0, 0, 0),
    hasTime: false,
    name: holiday.label,
  };
}

/** Parses text that is entirely a date, such as "next friday", "dec 25", "2027-03-01" or "tomorrow 9am". */
export function parseDateExpr(text: string, ctx: ParseContext): DateExpr | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/^(?:now|right now)$/i.test(trimmed)) return { instant: ctx.now, hasTime: true };

  const holiday = holidayInstant(trimmed, ctx);
  if (holiday) return holiday;

  const results = chrono.parse(
    trimmed,
    { instant: new Date(ctx.now), timezone: homeOffsetMinutes(ctx) },
    { forwardDate: true },
  );
  if (results.length !== 1) return null;
  const hit = results[0];
  // "25m" is a duration, not a date, unless the user said when it is relative to.
  if (
    /^\d/.test(hit.text) &&
    parseWholeDuration(hit.text) !== null &&
    !/\b(?:in|from now|ago|later|hence|after|before)\b/i.test(hit.text)
  ) {
    return null;
  }
  const leftover = (trimmed.slice(0, hit.index) + " " + trimmed.slice(hit.index + hit.text.length))
    .replace(FILLER_WORDS, " ")
    .replace(/[\s,]+/g, "");
  if (leftover !== "") return null;

  const start = hit.start;
  const hasTime = start.isCertain("hour") || start.isCertain("meridiem");
  const year = start.get("year") ?? 1970;
  const month = start.get("month") ?? 1;
  const day = start.get("day") ?? 1;
  if (hasTime) {
    const instant = zonedToUtc(
      ctx.homeZone,
      year,
      month,
      day,
      start.get("hour") ?? 0,
      start.get("minute") ?? 0,
      start.get("second") ?? 0,
    );
    return { instant, hasTime: true };
  }
  return { instant: zonedToUtc(ctx.homeZone, year, month, day, 0, 0, 0), hasTime: false };
}

function describeInstant(instant: number, hasTime: boolean, ctx: ParseContext): { long: string; short: string } {
  const wall = wallClock(ctx.homeZone, instant);
  const date = formatDateLong(wall);
  const time = formatTime(wall, ctx.hour12);
  return hasTime
    ? { long: `${date} · ${time}`, short: `${weekdayName(wall.weekday, true)} ${wall.day}/${wall.month} ${time}` }
    : { long: date, short: date };
}

function dateResult(expr: DateExpr, subtitleLead: string, ctx: ParseContext, score = 80): QueryResult {
  const wall = wallClock(ctx.homeZone, expr.instant);
  const { long } = describeInstant(expr.instant, expr.hasTime, ctx);
  const today = wallClock(ctx.homeZone, ctx.now);
  const diffDays = calendarDayDiff(today, wall);
  const week = isoWeek(wall);
  const relative = expr.hasTime ? formatRelative(expr.instant - ctx.now) : dayWord(diffDays).toLowerCase();
  const extras = [`week ${week.week}`, `day ${dayOfYear(wall)}`];
  const subtitle = [subtitleLead, relative, ...extras].filter(Boolean).join(" · ");
  const future = expr.instant > ctx.now;
  const label = expr.name ?? long;
  return {
    id: `date:${expr.instant}:${subtitleLead}`,
    kind: "date",
    title: long,
    subtitle,
    copy: long,
    score,
    live: expr.hasTime,
    primary: { type: "copy" },
    secondary: future
      ? [
          {
            type: "setReminder",
            dueAt: expr.hasTime ? expr.instant : zonedToUtc(ctx.homeZone, wall.year, wall.month, wall.day, 9, 0, 0),
            label,
          },
          { type: "saveCountdown", targetAt: expr.instant, label },
        ]
      : undefined,
    alternates: [
      { label: "Copy ISO Date", text: expr.hasTime ? new Date(expr.instant).toISOString() : isoDate(wall) },
      { label: "Copy Unix Timestamp", text: String(Math.floor(expr.instant / 1000)) },
    ],
  };
}

function countdownResult(
  target: DateExpr,
  label: string,
  unit: UnitKey | null,
  ctx: ParseContext,
  lead = "Until",
): QueryResult {
  const delta = target.instant - ctx.now;
  const wall = wallClock(ctx.homeZone, target.instant);
  const { long } = describeInstant(target.instant, target.hasTime, ctx);
  const past = delta < 0;
  let title: string;
  if (unit && unit !== "s" && unit !== "ms" && unit !== "d") {
    const value = Math.abs(delta) / UNIT_MS[unit];
    title = `${formatNumber(value, 2)} ${unitLabel(unit, value)}`;
  } else if (unit === "d" || !target.hasTime || Math.abs(delta) >= 2 * 86_400_000) {
    const diff = calendarDiff(ctx.now, target.instant, ctx.homeZone);
    const daysOnly = startOfDay(ctx.homeZone, target.instant) - startOfDay(ctx.homeZone, ctx.now);
    const exact = Math.round(daysOnly / 86_400_000);
    title = `${Math.abs(exact)} ${Math.abs(exact) === 1 ? "day" : "days"}`;
    if (Math.abs(exact) > 31) title += ` · ${describeCalendarDiff(diff)}`;
  } else {
    title = formatDuration(Math.abs(delta), "long", { maxParts: 3 });
  }
  const direction = past ? "ago" : "left";
  const detail = `${lead} ${label || long} · ${long}`;
  const weeks = Math.abs(delta) / UNIT_MS.w;
  return {
    id: `countdown:${target.instant}:${unit ?? ""}`,
    kind: "countdown",
    title: `${title} ${direction}`,
    subtitle: detail,
    copy: `${title} ${direction} (${long})`,
    score: 92,
    live: true,
    primary: { type: "copy" },
    secondary: past
      ? undefined
      : [
          { type: "saveCountdown", targetAt: target.instant, label: label || long },
          {
            type: "setReminder",
            dueAt: target.hasTime ? target.instant : zonedToUtc(ctx.homeZone, wall.year, wall.month, wall.day, 9, 0, 0),
            label: label || long,
          },
        ],
    alternates: [
      { label: "Copy Days", text: plainNumber(Math.abs(delta) / UNIT_MS.d, 2) },
      { label: "Copy Weeks", text: plainNumber(weeks, 2) },
      { label: "Copy Hours", text: plainNumber(Math.abs(delta) / UNIT_MS.h, 2) },
    ],
  };
}

function diffResult(
  from: DateExpr,
  to: DateExpr,
  unit: UnitKey | null,
  heading: string,
  ctx: ParseContext,
): QueryResult {
  const delta = to.instant - from.instant;
  const diff = calendarDiff(from.instant, to.instant, ctx.homeZone);
  const fromText = describeInstant(from.instant, from.hasTime, ctx).long;
  const toText = describeInstant(to.instant, to.hasTime, ctx).long;
  let title: string;
  if (unit && unit !== "ms") {
    const value = Math.abs(delta) / UNIT_MS[unit];
    title = `${formatNumber(value, 2)} ${unitLabel(unit, value)}`;
  } else if (from.hasTime || to.hasTime) {
    title = formatDuration(Math.abs(delta), "long", { maxParts: 3 });
  } else {
    title = `${diff.totalDays} ${diff.totalDays === 1 ? "day" : "days"}`;
  }
  const breakdown = !from.hasTime && !to.hasTime && diff.totalDays > 31 ? ` · ${describeCalendarDiff(diff)}` : "";
  return {
    id: `date:diff:${from.instant}:${to.instant}:${unit ?? ""}`,
    kind: "date",
    title: `${title}${breakdown}`,
    subtitle: `${heading} ${fromText} → ${toText}`,
    copy: title,
    score: 92,
    primary: { type: "copy" },
    alternates: [
      { label: "Copy Days", text: String(diff.totalDays) },
      { label: "Copy Weeks", text: plainNumber(Math.abs(delta) / UNIT_MS.w, 2) },
    ],
  };
}

const UNIT_WORD = "days|weeks|hours|minutes|months|years|sleeps";

function unitFromWord(word: string | undefined): UnitKey | null {
  if (!word) return null;
  if (word.toLowerCase() === "sleeps") return "d";
  return resolveUnit(word);
}

function splitTargetAndLabel(text: string, ctx: ParseContext): { target: DateExpr; label: string } | null {
  const whole = parseDateExpr(text, ctx);
  if (whole) return { target: whole, label: whole.name ?? "" };

  // "2027-01-01 new year" or "dec 25 christmas dinner": peel a date off the front or the back.
  const results = chrono.parse(
    text,
    { instant: new Date(ctx.now), timezone: homeOffsetMinutes(ctx) },
    { forwardDate: true },
  );
  if (results.length === 1) {
    const hit = results[0];
    const label = (text.slice(0, hit.index) + " " + text.slice(hit.index + hit.text.length))
      .replace(/^(?:for|to|until|till|called|named|of|the)\s+/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const parsed = parseDateExpr(hit.text, ctx);
    if (parsed) return { target: parsed, label };
  }

  const words = text.trim().split(/\s+/);
  for (let take = Math.min(3, words.length - 1); take >= 1; take--) {
    const head = words.slice(0, take).join(" ");
    const holiday = holidayInstant(head, ctx);
    if (holiday) return { target: holiday, label: words.slice(take).join(" ") || holiday.name || "" };
  }
  return null;
}

function parseUntil(text: string, ctx: ParseContext): QueryResult[] {
  const patterns: Array<{ regex: RegExp; unitGroup: number; targetGroup: number }> = [
    {
      regex:
        /^how\s+(?:long|many\s+(days|weeks|hours|minutes|months|years|sleeps))\s+(?:is\s+it\s+|are\s+there\s+|is\s+there\s+)?(?:until|till|to|before)\s+(.+)$/i,
      unitGroup: 1,
      targetGroup: 2,
    },
    {
      regex:
        /^(?:(days|weeks|hours|minutes|months|years|time|sleeps)\s+)?(?:left\s+)?(?:until|till|to\s+go\s+until|before)\s+(.+)$/i,
      unitGroup: 1,
      targetGroup: 2,
    },
    { regex: /^(?:countdown|count\s*down)\s+(?:to|until|till|for)\s+(.+)$/i, unitGroup: 0, targetGroup: 1 },
    { regex: /^(.+?)\s+countdown$/i, unitGroup: 0, targetGroup: 1 },
  ];
  for (const { regex, unitGroup, targetGroup } of patterns) {
    const match = regex.exec(text);
    if (!match) continue;
    const parsed = splitTargetAndLabel(match[targetGroup], ctx);
    if (!parsed) continue;
    const word = unitGroup ? match[unitGroup] : undefined;
    const unit = word && new RegExp(`^(?:${UNIT_WORD})$`, "i").test(word) ? unitFromWord(word) : null;
    return [countdownResult(parsed.target, parsed.label, unit, ctx)];
  }
  return [];
}

function parseSince(text: string, ctx: ParseContext): QueryResult[] {
  const match =
    /^how\s+(?:long|many\s+(days|weeks|hours|minutes|months|years))\s+(?:has\s+it\s+been\s+|have\s+passed\s+)?since\s+(.+)$/i.exec(
      text,
    ) ?? /^(?:(days|weeks|hours|minutes|months|years|time)\s+)?since\s+(.+)$/i.exec(text);
  if (!match) return [];
  const target = parseDateExpr(match[2], ctx);
  if (!target) return [];
  const word = match[1];
  const unit = word && new RegExp(`^(?:${UNIT_WORD})$`, "i").test(word) ? unitFromWord(word) : null;
  return [countdownResult(target, "", unit, ctx, "Since")];
}

function parseBetween(text: string, ctx: ParseContext): QueryResult[] {
  const match =
    /^(?:(days|weeks|hours|minutes|months|years)\s+)?between\s+(.+?)\s+and\s+(.+)$/i.exec(text) ??
    /^(?:how\s+many\s+(days|weeks|hours|minutes|months|years)\s+)?(?:are\s+there\s+)?from\s+(.+?)\s+(?:to|until|till)\s+(.+)$/i.exec(
      text,
    );
  if (!match) return [];
  const a = parseDateExpr(match[2], ctx);
  const b = parseDateExpr(match[3], ctx);
  if (!a || !b) return [];
  const unit = match[1] ? unitFromWord(match[1]) : null;
  return [diffResult(a, b, unit, "Between", ctx)];
}

function parseDayQuestions(text: string, ctx: ParseContext): QueryResult[] {
  const today = wallClock(ctx.homeZone, ctx.now);

  const weekQuestion =
    /^(?:what\s+)?(?:iso\s+)?week(?:\s+(?:number|of\s+(?:the\s+)?year))?(?:\s+(?:is\s+)?(?:it|now|today))?(?:\s+(?:of|for|on)\s+(.+))?$/i.exec(
      text,
    );
  if (weekQuestion && /^(?:what\s+)?(?:iso\s+)?week/i.test(text)) {
    const target = weekQuestion[1] ? parseDateExpr(weekQuestion[1], ctx) : { instant: ctx.now, hasTime: false };
    if (target) {
      const wall = wallClock(ctx.homeZone, target.instant);
      const week = isoWeek(wall);
      return [
        {
          id: `date:week:${target.instant}`,
          kind: "date",
          title: `Week ${week.week}`,
          subtitle: `${formatDateLong(wall)} · ISO week ${week.week} of ${week.year}`,
          copy: String(week.week),
          score: 90,
          primary: { type: "copy" },
        },
      ];
    }
  }

  const dayOfYearQuestion =
    /^(?:what\s+)?(?:day\s+of\s+(?:the\s+)?year|day\s+number)(?:\s+(?:is\s+)?(?:it|today))?(?:\s+(?:of|for|on)\s+(.+))?$/i.exec(
      text,
    );
  if (dayOfYearQuestion) {
    const target = dayOfYearQuestion[1]
      ? parseDateExpr(dayOfYearQuestion[1], ctx)
      : { instant: ctx.now, hasTime: false };
    if (target) {
      const wall = wallClock(ctx.homeZone, target.instant);
      const total = isLeapYear(wall.year) ? 366 : 365;
      return [
        {
          id: `date:doy:${target.instant}`,
          kind: "date",
          title: `Day ${dayOfYear(wall)} of ${total}`,
          subtitle: formatDateLong(wall),
          copy: String(dayOfYear(wall)),
          score: 90,
          primary: { type: "copy" },
        },
      ];
    }
  }

  const weekday =
    /^what\s+(?:day|weekday)\s+(?:of\s+the\s+week\s+)?(?:is|was|will|falls)\s+(?:it\s+)?(?:on\s+)?(.+?)(?:\s+be|\s+fall\s+on)?$/i.exec(
      text,
    ) ?? /^(?:day\s+of\s+(?:the\s+)?week|weekday|day)\s+(?:of|for|on)\s+(.+)$/i.exec(text);
  if (weekday) {
    const target = parseDateExpr(weekday[1], ctx);
    if (target) {
      const wall = wallClock(ctx.homeZone, target.instant);
      const name = weekdayName(wall.weekday);
      return [
        {
          id: `date:weekday:${target.instant}`,
          kind: "date",
          title: name,
          subtitle: formatDateLong(wall),
          copy: name,
          score: 92,
          primary: { type: "copy" },
        },
      ];
    }
  }

  const monthLength = /^(?:how\s+many\s+)?days\s+in\s+([a-z]+)(?:\s+(\d{4}))?$/i.exec(text);
  if (monthLength) {
    const probe = parseDateExpr(`${monthLength[1]} 1 ${monthLength[2] ?? today.year}`, ctx);
    if (probe) {
      const wall = wallClock(ctx.homeZone, probe.instant);
      const count = daysInMonth(wall.year, wall.month);
      return [
        {
          id: `date:dim:${wall.year}:${wall.month}`,
          kind: "date",
          title: `${count} days`,
          subtitle: `${new Date(Date.UTC(wall.year, wall.month - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" })} ${wall.year}`,
          copy: String(count),
          score: 90,
          primary: { type: "copy" },
        },
      ];
    }
  }

  const leap = /^(?:is\s+)?(\d{4})\s+(?:a\s+)?leap\s+year\??$/i.exec(text) ?? /^leap\s+year\s+(\d{4})$/i.exec(text);
  if (leap) {
    const year = Number(leap[1]);
    return [
      {
        id: `date:leap:${year}`,
        kind: "date",
        title: isLeapYear(year) ? "Yes, a leap year" : "No, not a leap year",
        subtitle: `${year} has ${isLeapYear(year) ? 366 : 365} days`,
        copy: isLeapYear(year) ? "Yes" : "No",
        score: 90,
        primary: { type: "copy" },
      },
    ];
  }
  return [];
}

function parseUnix(text: string, ctx: ParseContext): QueryResult[] {
  const match =
    /^(?:unix|epoch|timestamp)(?:\s+(?:time|timestamp))?(?:\s+(?:of\s+|for\s+|to\s+date\s+)?(-?\d{9,13}))?$/i.exec(
      text,
    );
  if (match) {
    if (match[1]) {
      const raw = Number(match[1]);
      const ms = match[1].replace("-", "").length >= 13 ? raw : raw * 1000;
      const wall = wallClock(ctx.homeZone, ms);
      const title = `${formatDateLong(wall)} · ${formatTime(wall, ctx.hour12, true)}`;
      return [
        {
          id: `date:unix:${ms}`,
          kind: "date",
          title,
          subtitle: `${new Date(ms).toISOString()} · ${offsetLabel(wall.offsetMs)} · ${formatRelative(ms - ctx.now)}`,
          copy: title,
          score: 92,
          primary: { type: "copy" },
          alternates: [{ label: "Copy ISO Date", text: new Date(ms).toISOString() }],
        },
      ];
    }
    const seconds = Math.floor(ctx.now / 1000);
    return [
      {
        id: "date:unix:now",
        kind: "date",
        title: String(seconds),
        subtitle: `Unix timestamp now · ${ctx.now} milliseconds`,
        copy: String(seconds),
        score: 92,
        live: true,
        primary: { type: "copy" },
        alternates: [{ label: "Copy Milliseconds", text: String(ctx.now) }],
      },
    ];
  }
  const toUnix = /^(.+?)\s+(?:to|in|as)\s+(?:unix|epoch|timestamp)$/i.exec(text);
  if (toUnix) {
    const expr = parseDateExpr(toUnix[1], ctx);
    if (expr) {
      const seconds = Math.floor(expr.instant / 1000);
      return [
        {
          id: `date:tounix:${expr.instant}`,
          kind: "date",
          title: String(seconds),
          subtitle: `${describeInstant(expr.instant, expr.hasTime, ctx).long} as a Unix timestamp`,
          copy: String(seconds),
          score: 92,
          primary: { type: "copy" },
          alternates: [{ label: "Copy Milliseconds", text: String(expr.instant) }],
        },
      ];
    }
  }
  return [];
}

// ---------------------------------------------------------------------------
// "3 days from now", "2 weeks ago", "march 3 + 2 months", "1h30m + 45m", "3pm + 2h"
// ---------------------------------------------------------------------------

type Operand =
  | { type: "duration"; ms: number; parts: DurationPart[] | null; text: string }
  | { type: "moment"; instant: number; hasTime: boolean; text: string; isClock: boolean };

function todayAt(clock: { hour: number; minute: number; second: number }, ctx: ParseContext): number {
  const today = wallClock(ctx.homeZone, ctx.now);
  return zonedToUtc(ctx.homeZone, today.year, today.month, today.day, clock.hour, clock.minute, clock.second);
}

function parseOperand(raw: string, ctx: ParseContext): Operand | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^(?:now|right now)$/i.test(text))
    return { type: "moment", instant: ctx.now, hasTime: true, text: "now", isClock: true };

  const ms = parseWholeDuration(text, { defaultUnit: "min", colon: "hm" });
  if (ms !== null && !/\d\s*[ap]\.?m\b/i.test(text)) {
    return { type: "duration", ms, parts: splitDurationParts(text), text };
  }

  const clock = findClock(text);
  if (clock && clock.rest === "") {
    return { type: "moment", instant: todayAt(clock, ctx), hasTime: true, text, isClock: true };
  }

  const date = parseDateExpr(text, ctx);
  if (date) return { type: "moment", instant: date.instant, hasTime: date.hasTime, text, isClock: false };
  return null;
}

function momentResult(
  instant: number,
  hasTime: boolean,
  isClock: boolean,
  source: string,
  ctx: ParseContext,
  score = 94,
): QueryResult {
  const wall = wallClock(ctx.homeZone, instant);
  const today = wallClock(ctx.homeZone, ctx.now);
  const dayDelta = calendarDayDiff(today, wall);
  let title: string;
  if (isClock) {
    const time = formatTime(wall, ctx.hour12);
    title = dayDelta === 0 ? time : `${time} ${dayWord(dayDelta).toLowerCase()}`;
  } else {
    title = describeInstant(instant, hasTime, ctx).long;
  }
  const future = instant > ctx.now;
  return {
    id: `math:${instant}:${source}`,
    kind: "math",
    title,
    subtitle: `${source} · ${formatDateLong(wall)}${hasTime ? "" : ""}`,
    copy: isClock ? title : describeInstant(instant, hasTime, ctx).long,
    score,
    live: hasTime && isClock,
    primary: { type: "copy" },
    secondary: future
      ? [
          { type: "setReminder", dueAt: instant, label: title },
          { type: "startTimer", durationMs: instant - ctx.now, label: title },
        ]
      : undefined,
    alternates: [{ label: "Copy ISO Date", text: hasTime ? new Date(instant).toISOString() : isoDate(wall) }],
  };
}

function durationResult(ms: number, source: string, score = 94): QueryResult {
  const sign = ms < 0 ? -1 : 1;
  const abs = Math.abs(ms);
  const title = `${sign < 0 ? "-" : ""}${formatDuration(abs, "long", { maxParts: 4 })}`;
  return {
    id: `math:duration:${ms}:${source}`,
    kind: "math",
    title,
    subtitle: `${source} · ${plainNumber(abs / UNIT_MS.min, 2)} min · ${plainNumber(abs / UNIT_MS.h, 3)} h · ${formatClock(abs, "floor")}`,
    copy: `${sign < 0 ? "-" : ""}${formatDuration(abs, "short")}`,
    score,
    primary: { type: "copy" },
    secondary: sign > 0 && abs >= 1000 ? [{ type: "startTimer", durationMs: abs, label: "" }] : undefined,
    alternates: [
      { label: "Copy Minutes", text: plainNumber(ms / UNIT_MS.min, 3) },
      { label: "Copy Hours", text: plainNumber(ms / UNIT_MS.h, 3) },
      { label: "Copy Clock Format", text: formatClock(abs, "floor") },
    ],
  };
}

function splitOperators(text: string): Array<{ op: "+" | "-" | null; expr: string }> | null {
  const pieces: Array<{ op: "+" | "-" | null; expr: string }> = [];
  const regex = /\s+(minus|plus|-|−)\s+|\s*\+\s*/gi;
  let last = 0;
  let pending: "+" | "-" | null = null;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    pieces.push({ op: pending, expr: text.slice(last, match.index) });
    const word = match[1]?.toLowerCase();
    pending = word === "minus" || word === "-" || word === "−" ? "-" : "+";
    last = match.index + match[0].length;
  }
  if (pieces.length === 0) return null;
  pieces.push({ op: pending, expr: text.slice(last) });
  return pieces;
}

function parseMath(text: string, ctx: ParseContext): QueryResult[] {
  const pieces = splitOperators(text);
  if (!pieces || pieces.length < 2) return [];
  const operands = pieces.map((piece) => ({ op: piece.op, value: parseOperand(piece.expr, ctx) }));
  if (operands.some((o) => o.value === null)) return [];

  // "10:00 + 90 min" reads as a clock time plus a duration, while "2:30 + 1:45" adds two durations.
  const hasUnitDuration = operands.some((o) => o.value?.type === "duration" && /[a-z]/i.test(o.value.text));
  if (hasUnitDuration) {
    for (const operand of operands) {
      const value = operand.value;
      if (value?.type === "duration" && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(value.text)) {
        const clock = findClock(value.text);
        if (clock)
          operand.value = {
            type: "moment",
            instant: todayAt(clock, ctx),
            hasTime: true,
            text: value.text,
            isClock: true,
          };
      }
    }
  }

  let acc = operands[0].value as Operand;
  for (const { op, value } of operands.slice(1)) {
    const right = value as Operand;
    const sign: 1 | -1 = op === "-" ? -1 : 1;

    if (acc.type === "duration" && right.type === "duration") {
      acc = {
        type: "duration",
        ms: acc.ms + sign * right.ms,
        parts: null,
        text: `${acc.text} ${sign > 0 ? "+" : "-"} ${right.text}`,
      };
    } else if (acc.type === "moment" && right.type === "duration") {
      const parts = right.parts ?? [{ value: right.ms / UNIT_MS.min, unit: "min" as UnitKey }];
      const instant = addParts(acc.instant, parts, sign, ctx.homeZone);
      acc = {
        ...acc,
        instant,
        hasTime: acc.hasTime || parts.some((p) => ["h", "min", "s", "ms"].includes(p.unit)),
        text: `${acc.text} ${sign > 0 ? "+" : "-"} ${right.text}`,
      };
    } else if (acc.type === "duration" && right.type === "moment" && sign > 0) {
      const parts = acc.parts ?? [{ value: acc.ms / UNIT_MS.min, unit: "min" as UnitKey }];
      acc = { ...right, instant: addParts(right.instant, parts, 1, ctx.homeZone), text: `${acc.text} + ${right.text}` };
    } else if (acc.type === "moment" && right.type === "moment" && sign < 0) {
      let delta = acc.instant - right.instant;
      if (acc.isClock && right.isClock && delta < 0) delta += 86_400_000;
      acc = { type: "duration", ms: delta, parts: null, text: `${acc.text} - ${right.text}` };
    } else {
      return [];
    }
  }

  const source = acc.text;
  if (acc.type === "duration") return [durationResult(acc.ms, source)];
  return [momentResult(acc.instant, acc.hasTime, acc.isClock, source, ctx)];
}

function parseOffsets(text: string, ctx: ParseContext): QueryResult[] {
  const inFuture =
    /^in\s+(.+)$/i.exec(text) ?? /^(.+?)\s+from\s+now$/i.exec(text) ?? /^(.+?)\s+(?:hence|later)$/i.exec(text);
  if (inFuture) {
    const parts = splitDurationParts(inFuture[1]);
    if (parts && parseWholeDuration(inFuture[1]) !== null) {
      const instant = addParts(ctx.now, parts, 1, ctx.homeZone);
      return [dateResult({ instant, hasTime: true }, "", ctx, 88)];
    }
  }
  const ago = /^(.+?)\s+ago$/i.exec(text);
  if (ago) {
    const parts = splitDurationParts(ago[1]);
    if (parts && parseWholeDuration(ago[1]) !== null) {
      const instant = addParts(ctx.now, parts, -1, ctx.homeZone);
      return [dateResult({ instant, hasTime: true }, "", ctx, 88)];
    }
  }
  const relative = /^(.+?)\s+(from|after|before)\s+(.+)$/i.exec(text);
  if (relative) {
    const parts = splitDurationParts(relative[1]);
    const base = parseDateExpr(relative[3], ctx);
    if (parts && parseWholeDuration(relative[1]) !== null && base) {
      const sign: 1 | -1 = relative[2].toLowerCase() === "before" ? -1 : 1;
      const instant = addParts(base.instant, parts, sign, ctx.homeZone);
      const hasTime = base.hasTime || parts.some((p) => ["h", "min", "s", "ms"].includes(p.unit));
      return [
        dateResult(
          { instant, hasTime },
          `${relative[1].trim()} ${relative[2].toLowerCase()} ${relative[3].trim()}`,
          ctx,
          88,
        ),
      ];
    }
  }
  return [];
}

export function parseDateQuery(input: string, ctx: ParseContext): QueryResult[] {
  const text = input.trim().replace(/\s+/g, " ");
  if (!text) return [];

  const unix = parseUnix(text, ctx);
  if (unix.length) return unix;

  const until = parseUntil(text, ctx);
  if (until.length) return until;
  const since = parseSince(text, ctx);
  if (since.length) return since;
  const between = parseBetween(text, ctx);
  if (between.length) return between;
  const questions = parseDayQuestions(text, ctx);
  if (questions.length) return questions;

  const math = parseMath(text, ctx);
  if (math.length) return math;
  const offsets = parseOffsets(text, ctx);
  if (offsets.length) return offsets;

  const expr = parseDateExpr(text, ctx);
  if (expr) return [dateResult(expr, "", ctx, expr.hasTime ? 75 : 78)];
  return [];
}
