export const UNIT_MS = {
  ms: 1,
  s: 1000,
  min: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  mo: 2_629_800_000,
  y: 31_557_600_000,
} as const;

export type UnitKey = keyof typeof UNIT_MS;

const UNIT_ALIASES: Record<string, UnitKey> = {
  ms: "ms",
  msec: "ms",
  msecs: "ms",
  millisecond: "ms",
  milliseconds: "ms",
  s: "s",
  sec: "s",
  secs: "s",
  second: "s",
  seconds: "s",
  m: "min",
  min: "min",
  mins: "min",
  minute: "min",
  minutes: "min",
  h: "h",
  hr: "h",
  hrs: "h",
  hour: "h",
  hours: "h",
  d: "d",
  day: "d",
  days: "d",
  w: "w",
  wk: "w",
  wks: "w",
  week: "w",
  weeks: "w",
  mo: "mo",
  mos: "mo",
  month: "mo",
  months: "mo",
  y: "y",
  yr: "y",
  yrs: "y",
  year: "y",
  years: "y",
};

const UNIT_LABELS: Record<UnitKey, [string, string]> = {
  ms: ["millisecond", "milliseconds"],
  s: ["second", "seconds"],
  min: ["minute", "minutes"],
  h: ["hour", "hours"],
  d: ["day", "days"],
  w: ["week", "weeks"],
  mo: ["month", "months"],
  y: ["year", "years"],
};

const unitPattern = Object.keys(UNIT_ALIASES)
  .sort((a, b) => b.length - a.length)
  .join("|");

export function resolveUnit(word: string): UnitKey | null {
  return UNIT_ALIASES[word.toLowerCase().replace(/\.$/, "")] ?? null;
}

export function unitLabel(unit: UnitKey, amount: number): string {
  return Math.abs(amount) === 1 ? UNIT_LABELS[unit][0] : UNIT_LABELS[unit][1];
}

const SMALL_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const ONES = "one|two|three|four|five|six|seven|eight|nine";
const WORD_NUMBER = new RegExp(
  `\\b(?:(${TENS})[ -](${ONES})|${Object.keys(SMALL_WORDS).join("|")})\\b(?=\\s*(?:${unitPattern})(?![a-z]))`,
  "gi",
);

/** Rewrites "an hour", "half an hour", "thirty minutes", "2 hours and a half" into plain numeric forms. */
export function normalizeNumberWords(input: string): string {
  let text = input;
  text = text.replace(/\b(?:a\s+)?quarter(?:\s+of)?(?:\s+an?)?\s+(hour|hr)s?\b/gi, "0.25 $1");
  text = text.replace(/\bhalf(?:\s+an?)?\s+(?=(?:hour|hr|minute|min|day|week|month|year)s?\b)/gi, "0.5 ");
  text = text.replace(WORD_NUMBER, (match, tens: string | undefined, ones: string | undefined) => {
    if (tens && ones) return String(SMALL_WORDS[tens.toLowerCase()] + SMALL_WORDS[ones.toLowerCase()]);
    return String(SMALL_WORDS[match.toLowerCase()]);
  });
  text = text.replace(new RegExp(`\\b(?:an?)\\s+(?=(?:${unitPattern})(?![a-z]))`, "gi"), "1 ");
  text = text.replace(
    new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${unitPattern})(?![a-z])\\s+and\\s+(?:a\\s+)?half\\b`, "gi"),
    (_m, amount: string, unit: string) => `${Number(amount) + 0.5} ${unit}`,
  );
  return text;
}

const NUM = String.raw`(?:\d+(?:[.,]\d+)?|\.\d+)`;
const PART = String.raw`${NUM}\s*(?:${unitPattern})(?![a-z])`;
const SEQUENCE = new RegExp(String.raw`(?<![\w.:])(${PART})(?:\s*(?:,|and|&|\+)?\s*(?:${PART}))*`, "i");
const PART_GLOBAL = new RegExp(String.raw`(${NUM})\s*(${unitPattern})(?![a-z])`, "gi");
const COLON = /(?<![\w:.])(\d{1,3}):(\d{2})(?::(\d{2}))?(?![\w:])(?!\s*[ap]\.?m\b)/i;

export interface DurationMatch {
  ms: number;
  /** Input with the matched duration removed and spacing collapsed. */
  rest: string;
  /** The text that matched, after normalization. */
  matched: string;
  kind: "units" | "colon" | "bare";
}

export interface DurationOptions {
  /** Unit applied to a lone number such as "30". Omit to disallow bare numbers. */
  defaultUnit?: UnitKey;
  /** How a two part colon value such as 1:30 is read. */
  colon?: "ms" | "hm";
}

function toNumber(text: string): number {
  return Number(text.replace(",", "."));
}

function tidy(text: string): string {
  return text.replace(/\s{2,}/g, " ").replace(/^[\s,;:.\-–]+|[\s,;:.\-–]+$/g, "");
}

export function findDuration(input: string, options: DurationOptions = {}): DurationMatch | null {
  const text = normalizeNumberWords(input);

  const sequence = SEQUENCE.exec(text);
  if (sequence) {
    let total = 0;
    PART_GLOBAL.lastIndex = 0;
    let part: RegExpExecArray | null;
    while ((part = PART_GLOBAL.exec(sequence[0])) !== null) {
      const unit = resolveUnit(part[2]);
      if (unit) total += toNumber(part[1]) * UNIT_MS[unit];
    }
    const start = sequence.index;
    return {
      ms: Math.round(total),
      rest: tidy(text.slice(0, start) + " " + text.slice(start + sequence[0].length)),
      matched: sequence[0],
      kind: "units",
    };
  }

  const colon = COLON.exec(text);
  if (colon) {
    const a = Number(colon[1]);
    const b = Number(colon[2]);
    const c = colon[3] !== undefined ? Number(colon[3]) : null;
    let ms: number;
    if (c !== null) ms = a * UNIT_MS.h + b * UNIT_MS.min + c * UNIT_MS.s;
    else if ((options.colon ?? "ms") === "hm") ms = a * UNIT_MS.h + b * UNIT_MS.min;
    else ms = a * UNIT_MS.min + b * UNIT_MS.s;
    if (b < 60 && (c === null || c < 60)) {
      return {
        ms,
        rest: tidy(text.slice(0, colon.index) + " " + text.slice(colon.index + colon[0].length)),
        matched: colon[0],
        kind: "colon",
      };
    }
  }

  if (options.defaultUnit) {
    const bare = /(?<![\w.:/-])(\d+(?:[.,]\d+)?)(?![\w:/-]|\s*(?:am|pm)\b)/i.exec(text);
    if (bare) {
      return {
        ms: Math.round(toNumber(bare[1]) * UNIT_MS[options.defaultUnit]),
        rest: tidy(text.slice(0, bare.index) + " " + text.slice(bare.index + bare[0].length)),
        matched: bare[0],
        kind: "bare",
      };
    }
  }
  return null;
}

export interface DurationPart {
  value: number;
  unit: UnitKey;
}

/** Breaks "1 year 2 months 3 days" into parts so calendar math can treat months and years properly. */
export function splitDurationParts(input: string): DurationPart[] | null {
  const found = findDuration(input, { colon: "hm" });
  if (!found || found.kind !== "units") return null;
  const parts: DurationPart[] = [];
  PART_GLOBAL.lastIndex = 0;
  let part: RegExpExecArray | null;
  while ((part = PART_GLOBAL.exec(found.matched)) !== null) {
    const unit = resolveUnit(part[2]);
    if (unit) parts.push({ value: toNumber(part[1]), unit });
  }
  return parts.length > 0 ? parts : null;
}

const FILLER =
  /\b(?:for|about|around|approximately|roughly|a|the|of|me|timer|countdown|set|start|in|within|after|from now)\b|[~≈]/gi;

/** True when the whole input is a duration, ignoring filler words like "for" or "about". */
export function parseWholeDuration(input: string, options: DurationOptions = {}): number | null {
  const found = findDuration(input, options);
  if (!found || found.ms <= 0) return null;
  const leftover = found.rest.replace(FILLER, " ").replace(/[\s,]+/g, "");
  return leftover === "" ? found.ms : null;
}

export interface FormatOptions {
  /** Maximum number of non zero parts to show. */
  maxParts?: number;
  /** Round to whole seconds, which is what clocks and countdowns show. */
  roundTo?: "second" | "none";
}

interface Part {
  unit: UnitKey;
  value: number;
}

function splitParts(ms: number, largest: UnitKey = "d"): Part[] {
  const order: UnitKey[] = ["d", "h", "min", "s"];
  const parts: Part[] = [];
  let remaining = Math.abs(Math.round(ms / 1000)) * 1000;
  for (const unit of order.slice(order.indexOf(largest))) {
    const size = UNIT_MS[unit];
    const value = Math.floor(remaining / size);
    remaining -= value * size;
    parts.push({ unit, value });
  }
  return parts;
}

export function formatDuration(ms: number, style: "long" | "short" = "long", options: FormatOptions = {}): string {
  const sign = ms < 0 ? "-" : "";
  const absMs = Math.abs(ms);
  if (absMs < 1000 && absMs > 0 && options.roundTo === "none") {
    return `${sign}${Math.round(absMs)} ms`;
  }
  const parts = splitParts(absMs).filter((p) => p.value > 0);
  if (parts.length === 0) return style === "long" ? "0 seconds" : "0s";
  const limited = parts.slice(0, options.maxParts ?? 4);
  if (style === "short") return sign + limited.map((p) => `${p.value}${p.unit === "min" ? "m" : p.unit}`).join(" ");
  return sign + limited.map((p) => `${p.value} ${unitLabel(p.unit, p.value)}`).join(" ");
}

/** 1:05:09, 5:09, or 2d 03:00:00. Rounds up so a running countdown never reads 0:00 early. */
export function formatClock(ms: number, mode: "ceil" | "floor" = "ceil"): string {
  const sign = ms < 0 ? "-" : "";
  const seconds = Math.max(0, mode === "ceil" ? Math.ceil(Math.abs(ms) / 1000) : Math.floor(Math.abs(ms) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${sign}${days}d ${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
  if (hours > 0) return `${sign}${hours}:${pad(minutes)}:${pad(secs)}`;
  return `${sign}${minutes}:${pad(secs)}`;
}

/** Stopwatch style reading with centiseconds: 01:02.35 or 1:02:03.40. */
export function formatStopwatch(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 10));
  const centis = total % 100;
  const seconds = Math.floor(total / 100) % 60;
  const minutes = Math.floor(total / 6000) % 60;
  const hours = Math.floor(total / 360000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centis)}`
    : `${pad(minutes)}:${pad(seconds)}.${pad(centis)}`;
}

export function formatNumber(value: number, maxDecimals = 6): string {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Number(value.toFixed(maxDecimals));
  return rounded.toLocaleString("en-US", { maximumFractionDigits: maxDecimals });
}

/** Plain number string for the clipboard, without thousands separators. */
export function plainNumber(value: number, maxDecimals = 6): string {
  return String(Number(value.toFixed(maxDecimals)));
}

/** "in 5 minutes" or "5 minutes ago", using the two largest units. */
export function formatRelative(deltaMs: number): string {
  const text = formatDuration(Math.abs(deltaMs), "long", { maxParts: 2 });
  if (Math.abs(deltaMs) < 1000) return "now";
  return deltaMs >= 0 ? `in ${text}` : `${text} ago`;
}
