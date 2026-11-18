import * as chrono from "chrono-node";
import { findClock } from "./clock";
import {
  calendarDayDiff,
  dayWord,
  formatDateShort,
  formatTime,
  offsetLabel,
  resolveZone,
  wallClock,
  zoneLabel,
  zonedToUtc,
} from "./zones";
import type { ResolvedZone } from "./zones";
import type { ParseContext, QueryResult } from "./types";

const CURRENT_TIME_PATTERNS: RegExp[] = [
  /^(?:what(?:'s|\s+is)?\s+)?(?:the\s+)?(?:current\s+|local\s+)?time\s+(?:is\s+it\s+)?(?:right\s+now\s+)?(?:in|at|for)\s+(.+)$/i,
  /^what\s+time\s+is\s+it\s+(?:right\s+now\s+)?(?:in|at)\s+(.+)$/i,
  /^(?:now|current(?:\s+time)?|time)\s+(?:in|at)\s+(.+)$/i,
  /^(.+?)\s+(?:current\s+)?time(?:\s+now)?$/i,
];

const DIFFERENCE = /^(?:time\s+)?(?:difference|diff)\s+(?:between\s+)?(.+?)\s+(?:and|to|vs\.?|versus|&)\s+(.+)$/i;
const VERSUS = /^(.+?)\s+(?:vs\.?|versus)\s+(.+)$/i;
const CONNECTOR = /^(.+?)\s+(?:in|into|to|->|→|=>|=)\s+(.+)$/i;

export function describeOffsetDifference(deltaMs: number, reference?: string): string {
  if (deltaMs === 0) return reference ? `same time as ${reference}` : "same time";
  const totalMinutes = Math.abs(deltaMs) / 60_000;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const amount = [hours > 0 ? `${hours} h` : "", minutes > 0 ? `${minutes} min` : ""].filter(Boolean).join(" ");
  const direction = deltaMs > 0 ? "ahead" : "behind";
  return reference ? `${amount} ${direction}${deltaMs > 0 ? " of" : ""} ${reference}` : `${amount} ${direction}`;
}

function nowResult(zone: ResolvedZone, ctx: ParseContext): QueryResult {
  const wall = wallClock(zone.zone, ctx.now);
  const home = wallClock(ctx.homeZone, ctx.now);
  const time = formatTime(wall, ctx.hour12);
  const dayDelta = calendarDayDiff(home, wall);
  const parts = [zone.label, formatDateShort(wall), offsetLabel(wall.offsetMs)];
  const diff = wall.offsetMs - home.offsetMs;
  parts.push(describeOffsetDifference(diff, "you"));
  if (dayDelta !== 0) parts.push(dayWord(dayDelta).toLowerCase());
  return {
    id: `zone:now:${zone.zone}`,
    kind: "zone",
    title: time,
    subtitle: parts.join(" · "),
    copy: `${time} in ${zone.label}`,
    score: 95,
    live: true,
    primary: { type: "copy" },
    secondary: [{ type: "addClock", zone: zone.zone, label: zone.label }],
  };
}

function differenceResult(a: ResolvedZone, b: ResolvedZone, ctx: ParseContext): QueryResult {
  const wallA = wallClock(a.zone, ctx.now);
  const wallB = wallClock(b.zone, ctx.now);
  const delta = wallB.offsetMs - wallA.offsetMs;
  const title =
    delta === 0
      ? `${a.label} and ${b.label} share the same time`
      : `${b.label} is ${describeOffsetDifference(delta, a.label)}`;
  const timeA = formatTime(wallA, ctx.hour12);
  const timeB = formatTime(wallB, ctx.hour12);
  return {
    id: `zone:diff:${a.zone}:${b.zone}`,
    kind: "zone",
    title,
    subtitle: `Now: ${timeA} ${a.label} · ${timeB} ${b.label}`,
    copy: `${title}. Now: ${timeA} in ${a.label}, ${timeB} in ${b.label}.`,
    score: 95,
    live: true,
    primary: { type: "copy" },
    secondary: [
      { type: "addClock", zone: b.zone, label: b.label },
      { type: "addClock", zone: a.zone, label: a.label },
    ],
  };
}

interface Moment {
  instant: number;
}

function conversionResult(
  clockText: string,
  from: ResolvedZone,
  to: ResolvedZone,
  moment: Moment,
  ctx: ParseContext,
  score: number,
): QueryResult {
  const source = wallClock(from.zone, moment.instant);
  const target = wallClock(to.zone, moment.instant);
  const dayDelta = calendarDayDiff(source, target);
  const targetTime = formatTime(target, ctx.hour12);
  const sourceTime = formatTime(source, ctx.hour12);
  const title = dayDelta === 0 ? targetTime : `${targetTime} ${dayWord(dayDelta).toLowerCase()}`;
  const delta = target.offsetMs - source.offsetMs;
  const subtitle = `${sourceTime} ${from.label} = ${targetTime} ${to.label} · ${formatDateShort(target)} · ${describeOffsetDifference(delta)}`;
  const future = moment.instant > ctx.now;
  return {
    id: `zone:convert:${clockText}:${from.zone}:${to.zone}:${moment.instant}`,
    kind: "zone",
    title,
    subtitle,
    copy: `${sourceTime} ${from.label} = ${targetTime} ${to.label} (${formatDateShort(target)})`,
    score,
    primary: { type: "copy" },
    secondary: [
      ...(future
        ? [
            {
              type: "setReminder" as const,
              dueAt: moment.instant,
              label: `${sourceTime} ${from.label} / ${targetTime} ${to.label}`,
            },
          ]
        : []),
      { type: "addClock" as const, zone: to.zone, label: to.label },
    ],
  };
}

interface DayParts {
  year: number;
  month: number;
  day: number;
}

/** Splits a leftover phrase into a day expression and whatever remains, which should name a zone. */
function splitDay(rest: string, ctx: ParseContext): { dayText: string | null; remainder: string } {
  if (!rest) return { dayText: null, remainder: "" };
  const parsed = chrono.parse(rest, { instant: new Date(ctx.now), timezone: 0 }, { forwardDate: true });
  if (parsed.length === 0) return { dayText: null, remainder: rest };
  const hit = parsed[0];
  const remainder = (rest.slice(0, hit.index) + " " + rest.slice(hit.index + hit.text.length))
    .replace(/\s+/g, " ")
    .trim();
  return { dayText: hit.text, remainder };
}

function resolveDay(dayText: string | null, zone: string, ctx: ParseContext): DayParts {
  const today = wallClock(zone, ctx.now);
  if (!dayText) return { year: today.year, month: today.month, day: today.day };
  const offsetMinutes = today.offsetMs / 60_000;
  const parsed = chrono.parse(dayText, { instant: new Date(ctx.now), timezone: offsetMinutes }, { forwardDate: true });
  if (parsed.length === 0) return { year: today.year, month: today.month, day: today.day };
  const start = parsed[0].start;
  return {
    year: start.get("year") ?? today.year,
    month: start.get("month") ?? today.month,
    day: start.get("day") ?? today.day,
  };
}

function resolvePair(leftText: string, rightText: string): { from: ResolvedZone | null; to: ResolvedZone | null } {
  return { from: resolveZone(leftText), to: resolveZone(rightText) };
}

export function parseZoneQuery(input: string, ctx: ParseContext): QueryResult[] {
  const text = input.trim().replace(/\s+/g, " ");
  if (!text) return [];
  const home: ResolvedZone = { zone: ctx.homeZone, label: zoneLabel(ctx.homeZone) };

  // "time in Tokyo", "what time is it in NYC", "Tokyo time"
  for (const pattern of CURRENT_TIME_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const zone = resolveZone(match[1]);
    if (zone) return [nowResult(zone, ctx)];
  }

  // "time difference between London and Tokyo"
  const difference = DIFFERENCE.exec(text) ?? VERSUS.exec(text);
  if (difference) {
    const { from, to } = resolvePair(difference[1], difference[2]);
    if (from && to) return [differenceResult(from, to, ctx)];
  }

  const connector = CONNECTOR.exec(text);
  if (connector) {
    const left = connector[1];
    const right = connector[2];
    const clock = findClock(left);

    if (clock) {
      const { dayText, remainder } = splitDay(clock.rest, ctx);
      const dest = resolveZone(right);
      if (!dest) return [];
      const explicitSource = remainder ? resolveZone(remainder) : null;
      if (remainder && !explicitSource) return [];

      const buildFor = (from: ResolvedZone, to: ResolvedZone, score: number) => {
        const day = resolveDay(dayText, from.zone, ctx);
        const instant = zonedToUtc(from.zone, day.year, day.month, day.day, clock.hour, clock.minute, clock.second);
        return conversionResult(clock.matched, from, to, { instant }, ctx, score);
      };

      if (explicitSource) return [buildFor(explicitSource, dest, 95)];
      const results = [buildFor(home, dest, 95)];
      if (dest.zone !== home.zone) results.push(buildFor(dest, home, 85));
      return results;
    }

    if (/^(?:now|current(?:\s+time)?|time|right now)$/i.test(left)) {
      const zone = resolveZone(right);
      return zone ? [nowResult(zone, ctx)] : [];
    }

    const { from, to } = resolvePair(left, right);
    if (from && to) return [differenceResult(from, to, ctx)];
    return [];
  }

  // A lone place name shows its current time.
  const bare = resolveZone(text, { allowPrefix: false, bare: true });
  if (bare && text.length >= 3 && /^[\p{L}\s.'+:\d-]+$/u.test(text)) return [nowResult(bare, ctx)];
  return [];
}
