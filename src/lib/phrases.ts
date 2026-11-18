import { findClock } from "./clock";
import type { ParseContext } from "./types";
import { monthName, wallClock } from "./zones";

const UNIT = "(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Rewrites informal ways of saying a time into forms the date parser understands.
 * "half past 5" becomes 5:30, "eod" becomes 5pm, "in a couple of hours" becomes "in 2 hours".
 */
export function normalizeWhen(text: string, ctx: ParseContext): string {
  let t = text;

  t = t.replace(/\b(?:tmrw|tmr|tomorow|2morrow|2moro)\b/gi, "tomorrow");

  // Clock phrases
  t = t.replace(/\bhalf\s+past\s+(\d{1,2})\b/gi, (_m, h: string) => `${h}:30`);
  t = t.replace(/\bquarter\s+past\s+(\d{1,2})\b/gi, (_m, h: string) => `${h}:15`);
  t = t.replace(/\b(?:a\s+)?quarter\s+(?:to|before)\s+(\d{1,2})\b/gi, (_m, h: string) => `${Number(h) - 1 || 12}:45`);
  t = t.replace(
    /\b(\d{1,2})\s+(?:minutes?\s+)?(?:past|after)\s+(\d{1,2})\b/gi,
    (_m, m: string, h: string) => `${h}:${pad(Number(m))}`,
  );
  t = t.replace(
    /\b(\d{1,2})\s+minutes?\s+(?:to|before)\s+(\d{1,2})\b/gi,
    (_m, m: string, h: string) => `${Number(h) - 1 || 12}:${pad(60 - Number(m))}`,
  );
  t = t.replace(/\b(\d{1,2})\s*o['’]?clock\b/gi, "$1");
  t = t.replace(/(?<![\d:.])(\d{1,2})h(\d{2})\b(?![ms])/gi, "$1:$2");
  t = t.replace(/(?<![\d:.])(1[3-9]|2[0-3])h\b/gi, "$1:00");

  // Vague amounts
  t = t.replace(new RegExp(`\\b(?:a\\s+)?couple(?:\\s+of)?\\s+(?=${UNIT}\\b)`, "gi"), "2 ");
  t = t.replace(new RegExp(`\\ba\\s+few\\s+(?=${UNIT}\\b)`, "gi"), "3 ");
  t = t.replace(new RegExp(`\\bseveral\\s+(?=${UNIT}\\b)`, "gi"), "5 ");

  // The day after tomorrow and the 15th
  t = t.replace(/\b(?:the\s+)?day\s+after\s+tomorrow\b/gi, "in 2 days");
  t = t.replace(/\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b(?!\s+of\s+(?:every|each)\b)/gi, (match, d: string) => {
    const day = Number(d);
    if (day < 1 || day > 31) return match;
    const today = wallClock(ctx.homeZone, ctx.now);
    let month = today.month;
    let year = today.year;
    if (day < today.day) {
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
    return `${monthName(month, true)} ${day} ${year}`;
  });

  const hasClock = () => findClock(t) !== null || /\bat\s+\d{1,2}\b/i.test(t) || /\b\d{1,2}\s*[ap]\.?m\b/i.test(t);

  // End of day and end of week
  t = t.replace(/\b(?:eod|cob|close\s+of\s+business|end\s+of\s+(?:the\s+)?(?:work\s*)?day)\b/gi, () =>
    hasClock() ? "today" : "5pm",
  );
  t = t.replace(/\b(?:eow|end\s+of\s+(?:the\s+)?(?:work\s*)?week)\b/gi, () => (hasClock() ? "friday" : "friday 5pm"));
  t = t.replace(/\b(?:this|on\s+the|over\s+the|for\s+the)\s+weekend\b/gi, () =>
    hasClock() ? "saturday" : "saturday 10am",
  );
  t = t.replace(/\bnext\s+week\b/gi, "next monday");

  // Parts of the day. Only when they follow a qualifier, so a label like "morning run" is left alone.
  if (!hasClock()) {
    const qualifier = "(?:in\\s+the|this|tomorrow|today|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day)";
    t = t.replace(
      new RegExp(`\\b${qualifier}\\s+morning\\b`, "gi"),
      (m) => m.replace(/\s*morning$/i, "").replace(/^in the$/i, "") + " 8am",
    );
    t = t.replace(
      new RegExp(`\\b${qualifier}\\s+afternoon\\b`, "gi"),
      (m) => m.replace(/\s*afternoon$/i, "").replace(/^in the$/i, "") + " 3pm",
    );
    t = t.replace(
      new RegExp(`\\b${qualifier}\\s+evening\\b`, "gi"),
      (m) => m.replace(/\s*evening$/i, "").replace(/^in the$/i, "") + " 6pm",
    );
    t = t.replace(
      new RegExp(`\\b(?:tomorrow|today|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\s+night\\b`, "gi"),
      (m) => m.replace(/\s*night$/i, "") + " 9pm",
    );
    t = t.replace(/\b(?:tonight|at\s+night)\b/gi, "9pm");
    t = t.replace(/\bat\s+lunch(?:\s?time)?\b/gi, "12:30pm");
    t = t.replace(/\bat\s+dinner(?:\s?time)?\b/gi, "7pm");
  }
  return t.replace(/\s{2,}/g, " ").trim();
}
