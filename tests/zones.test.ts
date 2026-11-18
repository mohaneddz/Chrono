import { describe, expect, it } from "vitest";
import { parseUnitConversion } from "../src/lib/convert";
import { parseZoneQuery } from "../src/lib/zoneQuery";
import { offsetAt, resolveZone, wallClock, zonedToUtc } from "../src/lib/zones";
import type { ParseContext } from "../src/lib/types";

// Wednesday 18 November 2026, 12:00 UTC. Algiers is UTC+1 all year.
const ctx: ParseContext = { now: Date.UTC(2026, 10, 18, 12, 0, 0), homeZone: "Africa/Algiers", hour12: true };

describe("zone resolution", () => {
  it("resolves cities, countries and aliases", () => {
    expect(resolveZone("Tokyo")?.zone).toBe("Asia/Tokyo");
    expect(resolveZone("nyc")?.zone).toBe("America/New_York");
    expect(resolveZone("New York")?.zone).toBe("America/New_York");
    expect(resolveZone("japan")?.zone).toBe("Asia/Tokyo");
    expect(resolveZone("algeria")?.zone).toBe("Africa/Algiers");
    expect(resolveZone("Asia/Kolkata")?.zone).toBe("Asia/Kolkata");
  });

  it("resolves abbreviations and offsets", () => {
    expect(resolveZone("PST")?.zone).toBe("America/Los_Angeles");
    expect(resolveZone("est")?.zone).toBe("America/New_York");
    expect(resolveZone("UTC+5:30")?.zone).toBe("UTC+05:30");
    expect(resolveZone("GMT-8")?.zone).toBe("UTC-08:00");
  });

  it("resolves unambiguous prefixes", () => {
    expect(resolveZone("toky")?.zone).toBe("Asia/Tokyo");
    expect(resolveZone("new yo")?.zone).toBe("America/New_York");
  });

  it("rejects unit words and nonsense", () => {
    expect(resolveZone("hours")).toBeNull();
    expect(resolveZone("minutes")).toBeNull();
    expect(resolveZone("zzzzzz")).toBeNull();
  });
});

describe("zone math", () => {
  it("computes offsets with daylight saving", () => {
    expect(offsetAt("America/New_York", Date.UTC(2026, 0, 15, 12))).toBe(-5 * 3_600_000);
    expect(offsetAt("America/New_York", Date.UTC(2026, 6, 15, 12))).toBe(-4 * 3_600_000);
    expect(offsetAt("Asia/Kolkata", Date.UTC(2026, 0, 15, 12))).toBe(5.5 * 3_600_000);
  });

  it("converts wall clock readings to instants", () => {
    expect(zonedToUtc("Asia/Tokyo", 2026, 11, 19, 9, 0)).toBe(Date.UTC(2026, 10, 19, 0, 0));
    expect(zonedToUtc("America/New_York", 2026, 7, 4, 12, 0)).toBe(Date.UTC(2026, 6, 4, 16, 0));
  });

  it("reads wall clocks for fixed offsets", () => {
    const wall = wallClock("UTC+05:30", Date.UTC(2026, 10, 18, 12, 0));
    expect(wall.hour).toBe(17);
    expect(wall.minute).toBe(30);
  });
});

describe("unit conversion", () => {
  const first = (text: string) => parseUnitConversion(text)[0];

  it("converts durations", () => {
    expect(first("90 min to hours").title).toBe("1.5 hours");
    expect(first("2.5 hours in minutes").title).toBe("150 minutes");
    expect(first("3 days to hours").title).toBe("72 hours");
    expect(first("1 week in days").title).toBe("7 days");
    expect(first("1h30m to seconds").title).toBe("5,400 seconds");
  });

  it("formats clock and breakdown targets", () => {
    expect(first("5000 s to hms").title).toBe("1:23:20");
    expect(first("200 minutes to hours and minutes").title).toBe("3 hours 20 minutes");
  });

  it("answers how many questions", () => {
    expect(first("how many minutes in 3 hours").title).toBe("180 minutes");
    expect(first("seconds in a day").title).toBe("86,400 seconds");
  });

  it("ignores things that are not conversions", () => {
    expect(parseUnitConversion("5pm in Tokyo")).toEqual([]);
    expect(parseUnitConversion("timer 5 min")).toEqual([]);
  });
});

describe("zone queries", () => {
  it("converts local time to another city", () => {
    const [primary, secondary] = parseZoneQuery("5pm in Tokyo", ctx);
    // 17:00 Algiers is 16:00 UTC, which is 01:00 the next day in Tokyo.
    expect(primary.title).toBe("1:00 AM tomorrow");
    expect(secondary.title).toBe("9:00 AM");
  });

  it("converts between two named zones", () => {
    const [result] = parseZoneQuery("5pm London to Tokyo", ctx);
    expect(result.title).toBe("2:00 AM tomorrow");
    const [pst] = parseZoneQuery("9am PST to Cairo", ctx);
    expect(pst.title).toBe("7:00 PM");
  });

  it("handles days and 24 hour times", () => {
    const [result] = parseZoneQuery("tomorrow 17:30 Tokyo to London", ctx);
    expect(result.title).toBe("8:30 AM");
    expect(result.copy).toContain("Thu, Nov 19");
  });

  it("shows the current time elsewhere", () => {
    expect(parseZoneQuery("time in Tokyo", ctx)[0].title).toBe("9:00 PM");
    expect(parseZoneQuery("what time is it in new york", ctx)[0].title).toBe("7:00 AM");
    expect(parseZoneQuery("Tokyo time", ctx)[0].title).toBe("9:00 PM");
    expect(parseZoneQuery("tokyo", ctx)[0].title).toBe("9:00 PM");
  });

  it("reports differences", () => {
    const [result] = parseZoneQuery("London to Tokyo", ctx);
    expect(result.title).toBe("Tokyo is 9 h ahead of London");
    expect(parseZoneQuery("time difference between nyc and tokyo", ctx)[0].title).toBe(
      "Tokyo is 14 h ahead of New York",
    );
  });

  it("returns nothing for unrelated text", () => {
    expect(parseZoneQuery("timer 5 min", ctx)).toEqual([]);
    expect(parseZoneQuery("90 min to hours", ctx)).toEqual([]);
    expect(parseZoneQuery("remind me to call mom", ctx)).toEqual([]);
    expect(parseZoneQuery("cat", ctx)).toEqual([]);
  });
});
