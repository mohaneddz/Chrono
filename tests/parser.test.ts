import { describe, expect, it } from "vitest";
import { parseQuery } from "../src/lib/parser";
import type { ParseContext, QueryResult } from "../src/lib/types";
import { wallClock, zonedToUtc } from "../src/lib/zones";

// Wednesday 18 November 2026, 12:00 UTC, which is 13:00 in Algiers (UTC+1).
const ctx: ParseContext = { now: Date.UTC(2026, 10, 18, 12, 0, 0), homeZone: "Africa/Algiers", hour12: true };
const MIN = 60_000;
const HOUR = 3_600_000;

function top(query: string): QueryResult {
  const results = parseQuery(query, ctx);
  if (results.length === 0) throw new Error(`no results for "${query}"`);
  return results[0];
}

function local(year: number, month: number, day: number, hour: number, minute = 0): number {
  return zonedToUtc("Africa/Algiers", year, month, day, hour, minute, 0);
}

describe("timers", () => {
  const timerCases: Array<[string, number, string]> = [
    ["timer 30 min", 30 * MIN, ""],
    ["timer 30", 30 * MIN, ""],
    ["30 min timer", 30 * MIN, ""],
    ["set a timer for 1h30m", 90 * MIN, ""],
    ["start timer 90s", 90_000, ""],
    ["timer 5 min tea", 5 * MIN, "Tea"],
    ["timer for 10 minutes called pasta", 10 * MIN, "Pasta"],
    ["countdown 2 hours", 2 * HOUR, ""],
    ["timer 1:30:00", 90 * MIN, ""],
    ["timer half an hour", 30 * MIN, ""],
    ["pomodoro", 25 * MIN, "Pomodoro"],
    ["25m", 25 * MIN, ""],
    ["1h30m", 90 * MIN, ""],
  ];
  for (const [query, expectedMs, label] of timerCases) {
    it(`reads "${query}"`, () => {
      const result = top(query);
      expect(result.primary).toEqual({ type: "startTimer", durationMs: expectedMs, label });
    });
  }

  it("offers seconds as an alternative for a bare number", () => {
    const results = parseQuery("timer 90", ctx).filter((r) => r.kind === "timer");
    expect(results[0].primary).toMatchObject({ durationMs: 90 * MIN });
    expect(results[1].primary).toMatchObject({ durationMs: 90_000 });
  });

  it("runs a timer until a clock time", () => {
    const result = top("timer until 5pm");
    // 17:00 Algiers is four hours after 13:00.
    expect(result.primary).toMatchObject({ type: "startTimer", durationMs: 4 * HOUR });
  });

  it("does not treat relative phrases as timers", () => {
    expect(parseQuery("3 days from now", ctx).some((r) => r.kind === "timer")).toBe(false);
    expect(parseQuery("2 weeks ago", ctx).some((r) => r.kind === "timer")).toBe(false);
  });
});

describe("reminders", () => {
  it("reads a delay and a label", () => {
    const result = top("remind me in 2 hours to call mom");
    expect(result.primary).toEqual({ type: "setReminder", dueAt: ctx.now + 2 * HOUR, label: "Call mom" });
  });

  it("reads a label first and a delay last", () => {
    const result = top("remind me to drink water in 45 min");
    expect(result.primary).toEqual({ type: "setReminder", dueAt: ctx.now + 45 * MIN, label: "Drink water" });
  });

  it("reads a delay without the word in", () => {
    const result = top("remind me 10 min stretch");
    expect(result.primary).toEqual({ type: "setReminder", dueAt: ctx.now + 10 * MIN, label: "Stretch" });
  });

  it("reads tomorrow with an explicit time", () => {
    const result = top("remind me tomorrow at 9am to send the invoice");
    expect(result.primary).toEqual({ type: "setReminder", dueAt: local(2026, 11, 19, 9), label: "Send the invoice" });
  });

  it("defaults a bare day to nine in the morning", () => {
    const result = top("remind me friday to pay rent");
    expect(result.primary).toEqual({ type: "setReminder", dueAt: local(2026, 11, 20, 9), label: "Pay rent" });
  });

  it("picks the next occurrence of an hour without am or pm", () => {
    // It is 13:00 locally, so "at 5" means 17:00 today rather than 05:00 tomorrow.
    const result = top("remind me at 5 to leave");
    expect(result.primary).toEqual({ type: "setReminder", dueAt: local(2026, 11, 18, 17), label: "Leave" });
  });

  it("moves a passed time to tomorrow", () => {
    const result = top("remind me at 9am to stand up");
    expect(result.primary).toEqual({ type: "setReminder", dueAt: local(2026, 11, 19, 9), label: "Stand up" });
  });

  it("suggests times when none is given", () => {
    const results = parseQuery("remind me to call mom", ctx).filter((r) => r.kind === "reminder");
    expect(results.length).toBeGreaterThanOrEqual(3);
    expect(results[0].primary).toMatchObject({ type: "setReminder", dueAt: ctx.now + 15 * MIN, label: "Call mom" });
  });

  it("treats a delay followed by text as a reminder", () => {
    const result = top("in 20 minutes check the oven");
    expect(result.kind).toBe("reminder");
    expect(result.primary).toMatchObject({ dueAt: ctx.now + 20 * MIN, label: "Check the oven" });
  });
});

describe("stopwatch", () => {
  it("starts a stopwatch with an optional name", () => {
    expect(top("stopwatch").primary).toEqual({ type: "startStopwatch", label: "" });
    expect(top("stopwatch gym set").primary).toEqual({ type: "startStopwatch", label: "Gym set" });
  });
});

describe("date calculations", () => {
  it("adds a duration to now", () => {
    const result = top("3 days from now");
    expect(result.kind).toBe("date");
    expect(result.title).toBe("Saturday, November 21, 2026 · 1:00 PM");
  });

  it("subtracts from now", () => {
    expect(top("2 weeks ago").title).toBe("Wednesday, November 4, 2026 · 1:00 PM");
  });

  it("handles in plus a duration", () => {
    expect(top("in 3 days").title).toBe("Saturday, November 21, 2026 · 1:00 PM");
  });

  it("uses calendar months", () => {
    expect(top("jan 31 2027 + 1 month").title).toBe("Sunday, February 28, 2027");
    expect(top("march 3 2027 + 2 months").title).toBe("Monday, May 3, 2027");
  });

  it("counts days until a date", () => {
    const result = top("days until dec 25");
    expect(result.kind).toBe("countdown");
    expect(result.title).toContain("37 days");
  });

  it("knows holidays", () => {
    expect(top("days until christmas").title).toContain("37 days");
    expect(top("countdown to new year").title).toContain("44 days");
  });

  it("counts days since a date", () => {
    const result = top("days since 2026-11-01");
    expect(result.title).toContain("17 days");
  });

  it("counts days between dates", () => {
    expect(top("days between 2026-01-01 and 2026-03-01").title).toContain("59 days");
  });

  it("answers weekday questions", () => {
    expect(top("what day is 2027-01-01").title).toBe("Friday");
    expect(top("what day is christmas").title).toBe("Friday");
  });

  it("reports week numbers and leap years", () => {
    expect(top("week number").title).toBe("Week 47");
    expect(top("is 2028 a leap year").title).toBe("Yes, a leap year");
    expect(top("days in february 2028").title).toBe("29 days");
  });

  it("describes a lone date", () => {
    const result = top("next friday");
    expect(result.kind).toBe("date");
    expect(result.title).toBe("Friday, November 27, 2026");
  });

  it("converts unix timestamps", () => {
    expect(top("unix 1700000000").title).toContain("November 14, 2023");
    expect(top("2026-11-18 to unix").title).toBe(String(Math.floor(local(2026, 11, 18, 0) / 1000)));
  });
});

describe("time math", () => {
  it("adds durations", () => {
    const result = top("1h30m + 45m");
    expect(result.title).toBe("2 hours 15 minutes");
    expect(top("2:30 + 1:45").title).toBe("4 hours 15 minutes");
  });

  it("subtracts durations", () => {
    expect(top("2 hours - 45 min").title).toBe("1 hour 15 minutes");
  });

  it("adds to a clock time", () => {
    expect(top("3pm + 2h").title).toBe("5:00 PM");
    expect(top("10:00 + 90 min").title).toBe("11:30 AM");
    expect(top("now + 90 min").title).toBe("2:30 PM");
    expect(top("11pm + 3 hours").title).toBe("2:00 AM tomorrow");
  });

  it("measures the gap between clock times", () => {
    expect(top("5pm - 9am").title).toBe("8 hours");
  });
});

describe("conversions and zones through the combined parser", () => {
  it("handles the headline examples", () => {
    expect(top("90 min to hours").title).toBe("1.5 hours");
    expect(top("5pm in Tokyo").title).toBe("1:00 AM tomorrow");
    expect(top("stopwatch").kind).toBe("stopwatch");
  });

  it("returns nothing for gibberish", () => {
    expect(parseQuery("qwertyuiop", ctx)).toEqual([]);
    expect(parseQuery("", ctx)).toEqual([]);
  });

  it("keeps the home wall clock consistent", () => {
    expect(wallClock("Africa/Algiers", ctx.now).hour).toBe(13);
  });
});
