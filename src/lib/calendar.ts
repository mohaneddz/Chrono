import { UNIT_MS } from "./duration";
import type { DurationPart } from "./duration";
import { calendarDayDiff, wallClock, zonedToUtc } from "./zones";
import type { WallClock } from "./zones";

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function dayOfYear(wall: Pick<WallClock, "year" | "month" | "day">): number {
  return calendarDayDiff({ year: wall.year, month: 1, day: 1 }, wall) + 1;
}

/** ISO 8601 week number and the year it belongs to. */
export function isoWeek(wall: Pick<WallClock, "year" | "month" | "day">): { week: number; year: number } {
  const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day));
  const dayNumber = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNumber);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return { week: Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7), year: date.getUTCFullYear() };
}

/** Local midnight of the day containing the instant. */
export function startOfDay(zone: string, instant: number): number {
  const wall = wallClock(zone, instant);
  return zonedToUtc(zone, wall.year, wall.month, wall.day, 0, 0, 0);
}

/**
 * Adds or subtracts a duration, treating years, months, weeks and days as calendar units so that
 * "March 3 plus 2 months" lands on May 3 and daylight saving changes do not shift the clock time.
 */
export function addParts(instant: number, parts: DurationPart[], sign: 1 | -1, zone: string): number {
  const wall = wallClock(zone, instant);
  let year = wall.year;
  let monthIndex = wall.month - 1;
  let day = wall.day;
  let extraMs = 0;

  for (const part of parts) {
    const whole = Math.trunc(part.value);
    const fraction = part.value - whole;
    switch (part.unit) {
      case "y":
        year += sign * whole;
        extraMs += sign * fraction * UNIT_MS.y;
        break;
      case "mo":
        monthIndex += sign * whole;
        extraMs += sign * fraction * UNIT_MS.mo;
        break;
      case "w":
        day += sign * whole * 7;
        extraMs += sign * fraction * UNIT_MS.w;
        break;
      case "d":
        day += sign * whole;
        extraMs += sign * fraction * UNIT_MS.d;
        break;
      default:
        extraMs += sign * part.value * UNIT_MS[part.unit];
    }
  }

  const monthsTotal = year * 12 + monthIndex;
  const finalYear = Math.floor(monthsTotal / 12);
  const finalMonth = (((monthsTotal % 12) + 12) % 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(finalYear, finalMonth));
  // Day arithmetic can overflow the month, so let Date normalise it after clamping the start day.
  const hasDayShift = parts.some((p) => p.unit === "d" || p.unit === "w");
  let base: number;
  if (hasDayShift) {
    const normalised = new Date(
      Date.UTC(finalYear, finalMonth - 1, Math.min(wall.day, daysInMonth(finalYear, finalMonth)) + (day - wall.day)),
    );
    base = zonedToUtc(
      zone,
      normalised.getUTCFullYear(),
      normalised.getUTCMonth() + 1,
      normalised.getUTCDate(),
      wall.hour,
      wall.minute,
      wall.second,
    );
  } else {
    base = zonedToUtc(zone, finalYear, finalMonth, clampedDay, wall.hour, wall.minute, wall.second);
  }
  return Math.round(base + extraMs);
}

export interface CalendarDiff {
  negative: boolean;
  years: number;
  months: number;
  days: number;
  totalDays: number;
}

/** Calendar difference between two dates in a zone, such as 1 year 2 months 5 days. */
export function calendarDiff(fromInstant: number, toInstant: number, zone: string): CalendarDiff {
  const negative = toInstant < fromInstant;
  const a = wallClock(zone, negative ? toInstant : fromInstant);
  const b = wallClock(zone, negative ? fromInstant : toInstant);
  let months = (b.year - a.year) * 12 + (b.month - a.month);
  if (b.day < a.day) months -= 1;
  const anchorMonths = a.year * 12 + (a.month - 1) + months;
  const anchorYear = Math.floor(anchorMonths / 12);
  const anchorMonth = (anchorMonths % 12) + 1;
  const anchorDay = Math.min(a.day, daysInMonth(anchorYear, anchorMonth));
  const days = calendarDayDiff({ year: anchorYear, month: anchorMonth, day: anchorDay }, b);
  return {
    negative,
    years: Math.floor(months / 12),
    months: months % 12,
    days,
    totalDays: calendarDayDiff(a, b),
  };
}

export function describeCalendarDiff(diff: CalendarDiff): string {
  const parts: string[] = [];
  if (diff.years) parts.push(`${diff.years} ${diff.years === 1 ? "year" : "years"}`);
  if (diff.months) parts.push(`${diff.months} ${diff.months === 1 ? "month" : "months"}`);
  if (diff.days || parts.length === 0) parts.push(`${diff.days} ${diff.days === 1 ? "day" : "days"}`);
  return parts.join(" ");
}
