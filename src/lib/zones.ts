export interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 is Sunday. */
  weekday: number;
  offsetMs: number;
}

export interface ResolvedZone {
  /** IANA id, or a fixed offset id such as UTC+05:30. */
  zone: string;
  /** Short friendly name, such as Tokyo or Eastern Time. */
  label: string;
}

const FIXED_OFFSET = /^UTC([+-])(\d{2}):(\d{2})$/;

function fixedOffsetMs(zone: string): number | null {
  const match = FIXED_OFFSET.exec(zone);
  if (!match) return null;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3])) * 60_000;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatterCache.set(zone, formatter);
  }
  return formatter;
}

export function isValidZone(zone: string): boolean {
  if (fixedOffsetMs(zone) !== null) return true;
  try {
    formatterFor(zone);
    return true;
  } catch {
    return false;
  }
}

export function wallClock(zone: string, utcMs: number): WallClock {
  const fixed = fixedOffsetMs(zone);
  if (fixed !== null) {
    const shifted = new Date(utcMs + fixed);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
      second: shifted.getUTCSeconds(),
      weekday: shifted.getUTCDay(),
      offsetMs: fixed,
    };
  }
  const values: Record<string, number> = {};
  for (const part of formatterFor(zone).formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  const hour = values.hour === 24 ? 0 : values.hour;
  const asUtc = Date.UTC(values.year, values.month - 1, values.day, hour, values.minute, values.second);
  const truncated = Math.floor(utcMs / 1000) * 1000;
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour,
    minute: values.minute,
    second: values.second,
    weekday: new Date(Date.UTC(values.year, values.month - 1, values.day)).getUTCDay(),
    offsetMs: asUtc - truncated,
  };
}

export function offsetAt(zone: string, utcMs: number): number {
  return wallClock(zone, utcMs).offsetMs;
}

/** Converts a wall clock reading in a zone to a UTC instant, handling DST changes. */
export function zonedToUtc(
  zone: string,
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = offsetAt(zone, guess);
  let result = guess - first;
  const second2 = offsetAt(zone, result);
  if (second2 !== first) result = guess - second2;
  return result;
}

export function offsetLabel(offsetMs: number): string {
  if (offsetMs === 0) return "UTC";
  const sign = offsetMs < 0 ? "-" : "+";
  const totalMinutes = Math.abs(offsetMs) / 60_000;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function detectHour12(): boolean {
  const cycle = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle;
  return cycle === "h12" || cycle === "h11";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function weekdayName(index: number, short = false): string {
  const name = WEEKDAYS[((index % 7) + 7) % 7];
  return short ? name.slice(0, 3) : name;
}

export function monthName(month: number, short = false): string {
  const name = MONTHS[month - 1];
  return short ? name.slice(0, 3) : name;
}

export function formatTime(
  wall: Pick<WallClock, "hour" | "minute" | "second">,
  hour12: boolean,
  seconds = false,
): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const tail = seconds ? `:${pad(wall.second)}` : "";
  if (!hour12) return `${pad(wall.hour)}:${pad(wall.minute)}${tail}`;
  const suffix = wall.hour >= 12 ? "PM" : "AM";
  const hour = wall.hour % 12 === 0 ? 12 : wall.hour % 12;
  return `${hour}:${pad(wall.minute)}${tail} ${suffix}`;
}

export function formatDateLong(wall: Pick<WallClock, "year" | "month" | "day" | "weekday">): string {
  return `${weekdayName(wall.weekday)}, ${monthName(wall.month)} ${wall.day}, ${wall.year}`;
}

export function formatDateShort(wall: Pick<WallClock, "month" | "day" | "weekday">): string {
  return `${weekdayName(wall.weekday, true)}, ${monthName(wall.month, true)} ${wall.day}`;
}

export function isoDate(wall: Pick<WallClock, "year" | "month" | "day">): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`;
}

/** Whole calendar days from one wall clock date to another. */
export function calendarDayDiff(
  from: Pick<WallClock, "year" | "month" | "day">,
  to: Pick<WallClock, "year" | "month" | "day">,
): number {
  const a = Date.UTC(from.year, from.month - 1, from.day);
  const b = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((b - a) / 86_400_000);
}

export function dayWord(diff: number): string {
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return diff > 0 ? `In ${diff} days` : `${-diff} days ago`;
}

// ---------------------------------------------------------------------------
// Zone name resolution
// ---------------------------------------------------------------------------

const ALIASES: Record<string, string> = {
  nyc: "America/New_York",
  "new york city": "America/New_York",
  "new york": "America/New_York",
  ny: "America/New_York",
  eastern: "America/New_York",
  "east coast": "America/New_York",
  boston: "America/New_York",
  miami: "America/New_York",
  atlanta: "America/New_York",
  washington: "America/New_York",
  "washington dc": "America/New_York",
  dc: "America/New_York",
  philadelphia: "America/New_York",
  chicago: "America/Chicago",
  central: "America/Chicago",
  houston: "America/Chicago",
  dallas: "America/Chicago",
  austin: "America/Chicago",
  denver: "America/Denver",
  mountain: "America/Denver",
  "salt lake city": "America/Denver",
  phoenix: "America/Phoenix",
  la: "America/Los_Angeles",
  "los angeles": "America/Los_Angeles",
  sf: "America/Los_Angeles",
  "san francisco": "America/Los_Angeles",
  "san jose": "America/Los_Angeles",
  "silicon valley": "America/Los_Angeles",
  seattle: "America/Los_Angeles",
  portland: "America/Los_Angeles",
  vegas: "America/Los_Angeles",
  "las vegas": "America/Los_Angeles",
  "san diego": "America/Los_Angeles",
  pacific: "America/Los_Angeles",
  "west coast": "America/Los_Angeles",
  alaska: "America/Anchorage",
  anchorage: "America/Anchorage",
  hawaii: "Pacific/Honolulu",
  honolulu: "Pacific/Honolulu",
  toronto: "America/Toronto",
  montreal: "America/Toronto",
  ottawa: "America/Toronto",
  vancouver: "America/Vancouver",
  calgary: "America/Edmonton",
  "mexico city": "America/Mexico_City",
  mexico: "America/Mexico_City",
  "sao paulo": "America/Sao_Paulo",
  brazil: "America/Sao_Paulo",
  "rio de janeiro": "America/Sao_Paulo",
  rio: "America/Sao_Paulo",
  "buenos aires": "America/Argentina/Buenos_Aires",
  argentina: "America/Argentina/Buenos_Aires",
  bogota: "America/Bogota",
  colombia: "America/Bogota",
  lima: "America/Lima",
  peru: "America/Lima",
  santiago: "America/Santiago",
  chile: "America/Santiago",
  london: "Europe/London",
  uk: "Europe/London",
  england: "Europe/London",
  britain: "Europe/London",
  "united kingdom": "Europe/London",
  dublin: "Europe/Dublin",
  ireland: "Europe/Dublin",
  lisbon: "Europe/Lisbon",
  portugal: "Europe/Lisbon",
  paris: "Europe/Paris",
  france: "Europe/Paris",
  berlin: "Europe/Berlin",
  germany: "Europe/Berlin",
  munich: "Europe/Berlin",
  madrid: "Europe/Madrid",
  spain: "Europe/Madrid",
  barcelona: "Europe/Madrid",
  rome: "Europe/Rome",
  italy: "Europe/Rome",
  milan: "Europe/Rome",
  amsterdam: "Europe/Amsterdam",
  netherlands: "Europe/Amsterdam",
  brussels: "Europe/Brussels",
  belgium: "Europe/Brussels",
  zurich: "Europe/Zurich",
  switzerland: "Europe/Zurich",
  vienna: "Europe/Vienna",
  austria: "Europe/Vienna",
  stockholm: "Europe/Stockholm",
  sweden: "Europe/Stockholm",
  oslo: "Europe/Oslo",
  norway: "Europe/Oslo",
  copenhagen: "Europe/Copenhagen",
  denmark: "Europe/Copenhagen",
  helsinki: "Europe/Helsinki",
  finland: "Europe/Helsinki",
  warsaw: "Europe/Warsaw",
  poland: "Europe/Warsaw",
  prague: "Europe/Prague",
  budapest: "Europe/Budapest",
  athens: "Europe/Athens",
  greece: "Europe/Athens",
  kyiv: "Europe/Kyiv",
  kiev: "Europe/Kyiv",
  ukraine: "Europe/Kyiv",
  bucharest: "Europe/Bucharest",
  istanbul: "Europe/Istanbul",
  turkey: "Europe/Istanbul",
  moscow: "Europe/Moscow",
  russia: "Europe/Moscow",
  cairo: "Africa/Cairo",
  egypt: "Africa/Cairo",
  algiers: "Africa/Algiers",
  algeria: "Africa/Algiers",
  alger: "Africa/Algiers",
  tunis: "Africa/Tunis",
  tunisia: "Africa/Tunis",
  tripoli: "Africa/Tripoli",
  libya: "Africa/Tripoli",
  casablanca: "Africa/Casablanca",
  morocco: "Africa/Casablanca",
  rabat: "Africa/Casablanca",
  lagos: "Africa/Lagos",
  nigeria: "Africa/Lagos",
  accra: "Africa/Accra",
  ghana: "Africa/Accra",
  nairobi: "Africa/Nairobi",
  kenya: "Africa/Nairobi",
  "addis ababa": "Africa/Addis_Ababa",
  ethiopia: "Africa/Addis_Ababa",
  johannesburg: "Africa/Johannesburg",
  "south africa": "Africa/Johannesburg",
  "cape town": "Africa/Johannesburg",
  riyadh: "Asia/Riyadh",
  saudi: "Asia/Riyadh",
  "saudi arabia": "Asia/Riyadh",
  ksa: "Asia/Riyadh",
  jeddah: "Asia/Riyadh",
  mecca: "Asia/Riyadh",
  makkah: "Asia/Riyadh",
  medina: "Asia/Riyadh",
  dubai: "Asia/Dubai",
  uae: "Asia/Dubai",
  "abu dhabi": "Asia/Dubai",
  doha: "Asia/Qatar",
  qatar: "Asia/Qatar",
  kuwait: "Asia/Kuwait",
  baghdad: "Asia/Baghdad",
  iraq: "Asia/Baghdad",
  amman: "Asia/Amman",
  jordan: "Asia/Amman",
  beirut: "Asia/Beirut",
  lebanon: "Asia/Beirut",
  jerusalem: "Asia/Jerusalem",
  "tel aviv": "Asia/Jerusalem",
  israel: "Asia/Jerusalem",
  tehran: "Asia/Tehran",
  iran: "Asia/Tehran",
  karachi: "Asia/Karachi",
  pakistan: "Asia/Karachi",
  lahore: "Asia/Karachi",
  islamabad: "Asia/Karachi",
  delhi: "Asia/Kolkata",
  "new delhi": "Asia/Kolkata",
  mumbai: "Asia/Kolkata",
  bangalore: "Asia/Kolkata",
  bengaluru: "Asia/Kolkata",
  india: "Asia/Kolkata",
  dhaka: "Asia/Dhaka",
  bangladesh: "Asia/Dhaka",
  kathmandu: "Asia/Kathmandu",
  nepal: "Asia/Kathmandu",
  colombo: "Asia/Colombo",
  bangkok: "Asia/Bangkok",
  thailand: "Asia/Bangkok",
  hanoi: "Asia/Ho_Chi_Minh",
  saigon: "Asia/Ho_Chi_Minh",
  vietnam: "Asia/Ho_Chi_Minh",
  jakarta: "Asia/Jakarta",
  indonesia: "Asia/Jakarta",
  singapore: "Asia/Singapore",
  "kuala lumpur": "Asia/Kuala_Lumpur",
  malaysia: "Asia/Kuala_Lumpur",
  manila: "Asia/Manila",
  philippines: "Asia/Manila",
  "hong kong": "Asia/Hong_Kong",
  hk: "Asia/Hong_Kong",
  beijing: "Asia/Shanghai",
  shanghai: "Asia/Shanghai",
  china: "Asia/Shanghai",
  taipei: "Asia/Taipei",
  taiwan: "Asia/Taipei",
  seoul: "Asia/Seoul",
  korea: "Asia/Seoul",
  "south korea": "Asia/Seoul",
  tokyo: "Asia/Tokyo",
  osaka: "Asia/Tokyo",
  japan: "Asia/Tokyo",
  sydney: "Australia/Sydney",
  melbourne: "Australia/Melbourne",
  canberra: "Australia/Sydney",
  australia: "Australia/Sydney",
  brisbane: "Australia/Brisbane",
  perth: "Australia/Perth",
  adelaide: "Australia/Adelaide",
  auckland: "Pacific/Auckland",
  "new zealand": "Pacific/Auckland",
  nz: "Pacific/Auckland",
  wellington: "Pacific/Auckland",
  reykjavik: "Atlantic/Reykjavik",
  iceland: "Atlantic/Reykjavik",
};

/** Abbreviations resolve to a DST aware zone, which is what people usually mean. */
const ABBREVIATIONS: Record<string, { zone: string; label: string }> = {
  utc: { zone: "UTC", label: "UTC" },
  gmt: { zone: "UTC", label: "GMT" },
  z: { zone: "UTC", label: "UTC" },
  zulu: { zone: "UTC", label: "UTC" },
  est: { zone: "America/New_York", label: "Eastern Time" },
  edt: { zone: "America/New_York", label: "Eastern Time" },
  et: { zone: "America/New_York", label: "Eastern Time" },
  cst: { zone: "America/Chicago", label: "Central Time" },
  cdt: { zone: "America/Chicago", label: "Central Time" },
  ct: { zone: "America/Chicago", label: "Central Time" },
  mst: { zone: "America/Denver", label: "Mountain Time" },
  mdt: { zone: "America/Denver", label: "Mountain Time" },
  mt: { zone: "America/Denver", label: "Mountain Time" },
  pst: { zone: "America/Los_Angeles", label: "Pacific Time" },
  pdt: { zone: "America/Los_Angeles", label: "Pacific Time" },
  pt: { zone: "America/Los_Angeles", label: "Pacific Time" },
  akst: { zone: "America/Anchorage", label: "Alaska Time" },
  akdt: { zone: "America/Anchorage", label: "Alaska Time" },
  hst: { zone: "Pacific/Honolulu", label: "Hawaii Time" },
  bst: { zone: "Europe/London", label: "British Time" },
  wet: { zone: "Europe/Lisbon", label: "Western European Time" },
  cet: { zone: "Europe/Paris", label: "Central European Time" },
  cest: { zone: "Europe/Paris", label: "Central European Time" },
  eet: { zone: "Europe/Athens", label: "Eastern European Time" },
  eest: { zone: "Europe/Athens", label: "Eastern European Time" },
  msk: { zone: "Europe/Moscow", label: "Moscow Time" },
  ist: { zone: "Asia/Kolkata", label: "India Time" },
  pkt: { zone: "Asia/Karachi", label: "Pakistan Time" },
  gst: { zone: "Asia/Dubai", label: "Gulf Time" },
  sgt: { zone: "Asia/Singapore", label: "Singapore Time" },
  hkt: { zone: "Asia/Hong_Kong", label: "Hong Kong Time" },
  jst: { zone: "Asia/Tokyo", label: "Japan Time" },
  kst: { zone: "Asia/Seoul", label: "Korea Time" },
  awst: { zone: "Australia/Perth", label: "Western Australia Time" },
  acst: { zone: "Australia/Adelaide", label: "Central Australia Time" },
  acdt: { zone: "Australia/Adelaide", label: "Central Australia Time" },
  aest: { zone: "Australia/Sydney", label: "Eastern Australia Time" },
  aedt: { zone: "Australia/Sydney", label: "Eastern Australia Time" },
  nzst: { zone: "Pacific/Auckland", label: "New Zealand Time" },
  nzdt: { zone: "Pacific/Auckland", label: "New Zealand Time" },
  wat: { zone: "Africa/Lagos", label: "West Africa Time" },
  cat: { zone: "Africa/Maputo", label: "Central Africa Time" },
  eat: { zone: "Africa/Nairobi", label: "East Africa Time" },
  sast: { zone: "Africa/Johannesburg", label: "South Africa Time" },
};

const BARE_ABBREVIATIONS = new Set([
  "utc",
  "gmt",
  "est",
  "edt",
  "pst",
  "pdt",
  "cst",
  "cdt",
  "mst",
  "mdt",
  "cet",
  "cest",
  "jst",
  "kst",
  "bst",
  "aest",
  "aedt",
]);

const NON_ZONE_WORDS = new Set([
  "ms",
  "s",
  "sec",
  "secs",
  "second",
  "seconds",
  "m",
  "min",
  "mins",
  "minute",
  "minutes",
  "h",
  "hr",
  "hrs",
  "hour",
  "hours",
  "d",
  "day",
  "days",
  "w",
  "week",
  "weeks",
  "mo",
  "month",
  "months",
  "y",
  "yr",
  "year",
  "years",
  "now",
  "today",
  "tomorrow",
  "yesterday",
  "noon",
  "midnight",
  "am",
  "pm",
  "time",
  "date",
  "timer",
  "stopwatch",
]);

let cityIndex: Map<string, string> | null = null;
let validIds: Map<string, string> | null = null;

function titleCase(text: string): string {
  return text.replace(/\b([a-z])/g, (_m, letter: string) => letter.toUpperCase());
}

function buildIndexes(): void {
  validIds = new Map();
  cityIndex = new Map();
  let ids: string[] = [];
  try {
    ids = (Intl as unknown as { supportedValuesOf(key: string): string[] }).supportedValuesOf("timeZone");
  } catch {
    ids = [];
  }
  if (!ids.includes("UTC")) ids.push("UTC");
  // Real zone names that people more often mean as something else, such as the holiday.
  const ambiguousCities = new Set(["christmas", "easter"]);
  for (const id of ids) {
    validIds.set(id.toLowerCase(), id);
    const city = id.split("/").pop()!.replace(/_/g, " ").toLowerCase();
    if (!cityIndex.has(city) && !ambiguousCities.has(city)) cityIndex.set(city, id);
  }
}

function cleanName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[_]/g, " ")
    .replace(/\b(?:the|time ?zone|local time|time|in|city|standard|daylight)\b/g, " ")
    .replace(/[.,!?'"()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseOffsetZone(text: string): ResolvedZone | null {
  const match = /^(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[2]);
  const minutes = match[3] ? Number(match[3]) : 0;
  if (hours > 14 || minutes > 59) return null;
  const sign = match[1];
  const zone = `UTC${sign}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const label = minutes === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${String(minutes).padStart(2, "0")}`;
  return { zone, label };
}

function labelForZone(zone: string): string {
  if (zone === "UTC") return "UTC";
  const last = zone.split("/").pop() ?? zone;
  return titleCase(last.replace(/_/g, " "));
}

const LEGACY_IDS: Record<string, string> = { "Europe/Kyiv": "Europe/Kiev" };

/** Falls back to the legacy id when the runtime's ICU data predates a rename. */
function usableId(zone: string): string {
  if (isValidZone(zone)) return zone;
  const legacy = LEGACY_IDS[zone];
  return legacy && isValidZone(legacy) ? legacy : zone;
}

export function zoneLabel(zone: string): string {
  const fixed = fixedOffsetMs(zone);
  if (fixed !== null) return offsetLabel(fixed);
  return labelForZone(zone);
}

/**
 * Resolves a place or zone name. Accepts cities, countries, abbreviations like EST,
 * UTC offsets like UTC+5:30 and IANA ids. Partial names resolve when they are unambiguous.
 */
export function resolveZone(raw: string, options: { allowPrefix?: boolean; bare?: boolean } = {}): ResolvedZone | null {
  if (!validIds || !cityIndex) buildIndexes();
  const original = raw.trim();
  if (!original) return null;

  const offset = parseOffsetZone(original);
  if (offset) return offset;

  const directKey = original.toLowerCase().replace(/ /g, "_");
  const direct = validIds!.get(directKey);
  if (direct) return { zone: direct, label: labelForZone(direct) };
  if (directKey.includes("/")) {
    const tidy = directKey.replace(/(^|[/_])([a-z])/g, (_m, sep: string, letter: string) => sep + letter.toUpperCase());
    if (isValidZone(tidy)) return { zone: tidy, label: labelForZone(tidy) };
  }

  const name = cleanName(original);
  if (!name || NON_ZONE_WORDS.has(name)) return null;

  const abbreviation = ABBREVIATIONS[name];
  if (abbreviation) {
    // A lone "cat" or "eat" is far more likely a word than a zone, so bare lookups use a short allowlist.
    if (options.bare && !BARE_ABBREVIATIONS.has(name)) return null;
    return { ...abbreviation, zone: usableId(abbreviation.zone) };
  }

  const alias = ALIASES[name];
  if (alias) {
    return { zone: usableId(alias), label: titleCase(name.length <= 3 ? labelForZone(alias).toLowerCase() : name) };
  }

  const city = cityIndex!.get(name);
  if (city) return { zone: city, label: labelForZone(city) };

  if (options.allowPrefix !== false && name.length >= 3 && !/\d/.test(name)) {
    const candidates = new Set<string>();
    for (const key of Object.keys(ALIASES)) if (key.startsWith(name)) candidates.add(ALIASES[key]);
    for (const [key, id] of cityIndex!) if (key.startsWith(name)) candidates.add(id);
    if (candidates.size === 1) {
      const id = usableId([...candidates][0]);
      return { zone: id, label: labelForZone(id) };
    }
    if (candidates.size > 1) {
      // Prefer the alias table, which lists the best known city first.
      const aliasHits = Object.keys(ALIASES)
        .filter((key) => key.startsWith(name))
        .sort((a, b) => a.length - b.length);
      if (aliasHits.length > 0 && name.length >= 4) {
        const best = aliasHits[0];
        return { zone: usableId(ALIASES[best]), label: titleCase(best) };
      }
    }
  }
  return null;
}

export function suggestZones(query: string, limit = 12): ResolvedZone[] {
  if (!validIds || !cityIndex) buildIndexes();
  const name = cleanName(query);
  const results = new Map<string, ResolvedZone>();
  const add = (zone: string, label: string) => {
    if (!results.has(zone)) results.set(zone, { zone, label });
  };
  const exact = resolveZone(query);
  if (exact) add(exact.zone, exact.label);
  for (const key of Object.keys(ALIASES)) {
    if (!name || key.includes(name))
      add(ALIASES[key], titleCase(key.length <= 3 ? labelForZone(ALIASES[key]).toLowerCase() : key));
  }
  for (const [key, id] of cityIndex!) {
    if (!name || key.includes(name)) add(id, labelForZone(id));
  }
  return [...results.values()].slice(0, limit);
}
