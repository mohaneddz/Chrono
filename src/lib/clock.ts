export interface ClockMatch {
  /** 24 hour value. */
  hour: number;
  minute: number;
  second: number;
  meridiem: "am" | "pm" | null;
  /** True when the user wrote an unambiguous 24 hour time such as 17:30 or 17h. */
  is24: boolean;
  matched: string;
  /** Input with the clock expression removed. */
  rest: string;
}

function tidy(text: string): string {
  return text.replace(/\s{2,}/g, " ").trim();
}

function to24(hour: number, meridiem: "am" | "pm" | null): number {
  if (!meridiem) return hour;
  if (meridiem === "am") return hour === 12 ? 0 : hour;
  return hour === 12 ? 12 : hour + 12;
}

const WORD_CLOCK = /\b(noon|midday|midnight)\b/i;
const DIGITS_CLOCK = /(?<![\w:.\-/])(\d{1,2})(?:([:h])(\d{2}))?(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?![\w:/-]|\.\d)/gi;

/**
 * Finds a time of day such as 5pm, 5:30 pm, 17:30, 17h30, noon or midnight.
 * A lone number like "5" is not a clock time because it is far too ambiguous.
 */
export function findClock(input: string): ClockMatch | null {
  const word = WORD_CLOCK.exec(input);
  if (word) {
    const isNoon = word[1].toLowerCase() !== "midnight";
    return {
      hour: isNoon ? 12 : 0,
      minute: 0,
      second: 0,
      meridiem: null,
      is24: true,
      matched: word[0],
      rest: tidy(input.slice(0, word.index) + " " + input.slice(word.index + word[0].length)),
    };
  }

  DIGITS_CLOCK.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DIGITS_CLOCK.exec(input)) !== null) {
    const rawHour = Number(match[1]);
    const separator = match[2];
    const minute = match[3] !== undefined ? Number(match[3]) : 0;
    const second = match[4] !== undefined ? Number(match[4]) : 0;
    const meridiemText = match[5]?.toLowerCase().replace(/\./g, "");
    const meridiem = meridiemText === "am" || meridiemText === "pm" ? meridiemText : null;

    const hasColon = separator === ":";
    const hasH = separator === "h";
    if (!meridiem && !hasColon && !hasH) continue;
    if (hasH && !meridiem && match[3] === undefined) continue;
    if (minute > 59 || second > 59) continue;
    if (meridiem && (rawHour < 1 || rawHour > 12)) continue;
    if (!meridiem && rawHour > 23) continue;

    const matched = match[0].trimEnd();
    return {
      hour: to24(rawHour, meridiem),
      minute,
      second,
      meridiem,
      is24: !meridiem,
      matched,
      rest: tidy(input.slice(0, match.index) + " " + input.slice(match.index + matched.length)),
    };
  }

  const spokenHour = /(?<![\w:.\-/])(1[3-9]|2[0-3])h(?![\w:])/i.exec(input);
  if (spokenHour) {
    return {
      hour: Number(spokenHour[1]),
      minute: 0,
      second: 0,
      meridiem: null,
      is24: true,
      matched: spokenHour[0],
      rest: tidy(input.slice(0, spokenHour.index) + " " + input.slice(spokenHour.index + spokenHour[0].length)),
    };
  }
  return null;
}
