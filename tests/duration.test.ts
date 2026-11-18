import { describe, expect, it } from "vitest";
import {
  findDuration,
  formatClock,
  formatDuration,
  formatNumber,
  formatRelative,
  formatStopwatch,
  parseWholeDuration,
} from "../src/lib/duration";

const MIN = 60_000;
const HOUR = 3_600_000;

describe("parseWholeDuration", () => {
  const cases: Array<[string, number]> = [
    ["30 min", 30 * MIN],
    ["30m", 30 * MIN],
    ["30 minutes", 30 * MIN],
    ["1h30m", 90 * MIN],
    ["1h 30m 10s", 90 * MIN + 10_000],
    ["90s", 90_000],
    ["1.5 hours", 90 * MIN],
    ["1,5 hours", 90 * MIN],
    ["an hour", HOUR],
    ["half an hour", 30 * MIN],
    ["half hour", 30 * MIN],
    ["an hour and a half", 90 * MIN],
    ["2 hours and a half", 150 * MIN],
    ["1 hour and 30 minutes", 90 * MIN],
    ["1 hr, 15 min", 75 * MIN],
    ["thirty minutes", 30 * MIN],
    ["twenty five minutes", 25 * MIN],
    ["a minute", MIN],
    ["2d", 2 * 86_400_000],
    ["1 week", 604_800_000],
    ["for 10 minutes", 10 * MIN],
    ["about 5 min", 5 * MIN],
    ["1:30:00", 90 * MIN],
    ["0:45:00", 45 * MIN],
    ["1:30", 90_000],
  ];
  for (const [input, expected] of cases) {
    it(`parses "${input}"`, () => {
      expect(parseWholeDuration(input)).toBe(expected);
    });
  }

  it("rejects text that is not only a duration", () => {
    expect(parseWholeDuration("30 min tea")).toBeNull();
    expect(parseWholeDuration("hello")).toBeNull();
    expect(parseWholeDuration("5pm")).toBeNull();
  });

  it("applies a default unit only to bare numbers", () => {
    expect(parseWholeDuration("25", { defaultUnit: "min" })).toBe(25 * MIN);
    expect(parseWholeDuration("25")).toBeNull();
  });

  it("reads colon values as hours and minutes on request", () => {
    expect(parseWholeDuration("2:30", { colon: "hm" })).toBe(150 * MIN);
  });
});

describe("findDuration", () => {
  it("returns the remaining text", () => {
    const found = findDuration("5 min tea");
    expect(found?.ms).toBe(5 * MIN);
    expect(found?.rest).toBe("tea");
  });

  it("finds a duration in the middle of a sentence", () => {
    const found = findDuration("call mom in 2 hours");
    expect(found?.ms).toBe(2 * HOUR);
    expect(found?.rest).toBe("call mom in");
  });

  it("does not read a clock time as a duration", () => {
    expect(findDuration("5pm", { defaultUnit: "min" })).toBeNull();
    expect(findDuration("5:30 pm")).toBeNull();
  });

  it("does not confuse dates with durations", () => {
    expect(findDuration("2027-01-01", { defaultUnit: "min" })).toBeNull();
  });
});

describe("formatting", () => {
  it("formats long and short durations", () => {
    expect(formatDuration(90 * MIN)).toBe("1 hour 30 minutes");
    expect(formatDuration(HOUR + 1000, "short")).toBe("1h 1s");
    expect(formatDuration(0)).toBe("0 seconds");
    expect(formatDuration(2 * 86_400_000 + HOUR, "long")).toBe("2 days 1 hour");
  });

  it("formats clocks", () => {
    expect(formatClock(65_000)).toBe("1:05");
    expect(formatClock(HOUR + 5000)).toBe("1:00:05");
    expect(formatClock(59_001)).toBe("1:00");
    expect(formatClock(86_400_000 + HOUR)).toBe("1d 01:00:00");
  });

  it("formats stopwatch readings", () => {
    expect(formatStopwatch(0)).toBe("00:00.00");
    expect(formatStopwatch(62_350)).toBe("01:02.35");
    expect(formatStopwatch(HOUR + 3000)).toBe("1:00:03.00");
  });

  it("formats numbers and relative times", () => {
    expect(formatNumber(1234.5)).toBe("1,234.5");
    expect(formatNumber(1 / 3)).toBe("0.333333");
    expect(formatRelative(5 * MIN)).toBe("in 5 minutes");
    expect(formatRelative(-2 * HOUR)).toBe("2 hours ago");
  });
});
