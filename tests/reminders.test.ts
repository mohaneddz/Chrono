import { describe, expect, it } from "vitest";
import { parseQuery } from "../src/lib/parser";
import { parseReminderText } from "../src/lib/reminders";
import { describeRepeat, nextRun } from "../src/lib/repeat";
import type { RepeatSpec } from "../src/lib/repeat";
import type { ParseContext } from "../src/lib/types";
import { zonedToUtc } from "../src/lib/zones";

// Wednesday 18 November 2026, 13:00 in Algiers (UTC+1, no daylight saving).
const ZONE = "Africa/Algiers";
const ctx: ParseContext = { now: Date.UTC(2026, 10, 18, 12, 0, 0), homeZone: ZONE, hour12: true, systemZone: ZONE };
const MIN = 60_000;
const HOUR = 3_600_000;

const local = (y: number, mo: number, d: number, h: number, mi = 0) => zonedToUtc(ZONE, y, mo, d, h, mi, 0);

function parsed(text: string) {
  const result = parseReminderText(text, ctx).parsed;
  if (!result) throw new Error(`not parsed: ${text}`);
  return result;
}

function top(text: string) {
  const results = parseQuery(text, ctx);
  if (results.length === 0) throw new Error(`no results for "${text}"`);
  return results[0];
}

describe("one off reminders in many phrasings", () => {
  const cases: Array<[string, number, string]> = [
    // Delay first, with or without "remind me"
    ["in 2 hours remind me to call mom", ctx.now + 2 * HOUR, "Call mom"],
    ["in 2 hours call mom", ctx.now + 2 * HOUR, "Call mom"],
    ["in 2h to call mom", ctx.now + 2 * HOUR, "Call mom"],
    ["in 30 seconds check the oven", ctx.now + 30_000, "Check the oven"],
    ["in 45 sec stretch", ctx.now + 45_000, "Stretch"],
    ["in 10 minutes: call mom", ctx.now + 10 * MIN, "Call mom"],
    ["in 10 min - call mom", ctx.now + 10 * MIN, "Call mom"],
    ["in a couple of hours remind me to eat", ctx.now + 2 * HOUR, "Eat"],
    ["in a few minutes check email", ctx.now + 3 * MIN, "Check email"],
    ["in half an hour call mom", ctx.now + 30 * MIN, "Call mom"],
    ["in an hour and a half water the plants", ctx.now + 90 * MIN, "Water the plants"],
    ["in one hour call dad", ctx.now + HOUR, "Call dad"],
    // Label first
    ["call mom in 2 hours", ctx.now + 2 * HOUR, "Call mom"],
    ["remind me call mom in 2 hours", ctx.now + 2 * HOUR, "Call mom"],
    ["call mom in 2 hours remind me", ctx.now + 2 * HOUR, "Call mom"],
    // Other prefixes
    ["remember to buy milk in 20 minutes", ctx.now + 20 * MIN, "Buy milk"],
    ["don't forget to buy milk in 20 minutes", ctx.now + 20 * MIN, "Buy milk"],
    ["dont let me forget to buy milk in 20 minutes", ctx.now + 20 * MIN, "Buy milk"],
    ["make sure I buy milk in 20 minutes", ctx.now + 20 * MIN, "Buy milk"],
    ["tell me to stretch in 15 min", ctx.now + 15 * MIN, "Stretch"],
    ["ping me in 5 min", ctx.now + 5 * MIN, ""],
    ["nudge me in 5 min about the pizza", ctx.now + 5 * MIN, "The pizza"],
    ["set a reminder for 10 minutes call mom", ctx.now + 10 * MIN, "Call mom"],
    ["please remind me about the meeting at 3pm", local(2026, 11, 18, 15), "The meeting"],
    ["reminder: pay rent tomorrow", local(2026, 11, 19, 9), "Pay rent"],
    // Clock times
    ["at 5pm remind me to leave", local(2026, 11, 18, 17), "Leave"],
    ["remind me at 5 to leave", local(2026, 11, 18, 17), "Leave"],
    ["remind me at 17h30 to leave", local(2026, 11, 18, 17, 30), "Leave"],
    ["remind me at half past 5 to leave", local(2026, 11, 18, 17, 30), "Leave"],
    ["remind me at quarter to 5 to leave", local(2026, 11, 18, 16, 45), "Leave"],
    ["remind me at 20 past 3 to leave", local(2026, 11, 18, 15, 20), "Leave"],
    ["remind me at 5 o'clock to leave", local(2026, 11, 18, 17), "Leave"],
    ["remind me at noon to eat", local(2026, 11, 19, 12), "Eat"],
    ["remind me tomorrow at 9 to call", local(2026, 11, 19, 9), "Call"],
    ["remind me friday at 5 to leave early", local(2026, 11, 20, 17), "Leave early"],
    // Relative days and parts of the day
    ["remind me tomorrow to call mom", local(2026, 11, 19, 9), "Call mom"],
    ["remind me tmrw to call mom", local(2026, 11, 19, 9), "Call mom"],
    ["remind me tomorrow morning to run", local(2026, 11, 19, 8), "Run"],
    ["remind me this evening to cook", local(2026, 11, 18, 18), "Cook"],
    ["remind me tonight to lock up", local(2026, 11, 18, 21), "Lock up"],
    ["remind me in the evening to cook", local(2026, 11, 18, 18), "Cook"],
    ["remind me at lunch to call", local(2026, 11, 19, 12, 30), "Call"],
    ["remind me eod to send the report", local(2026, 11, 18, 17), "Send the report"],
    ["remind me end of day to send the report", local(2026, 11, 18, 17), "Send the report"],
    ["remind me end of week to review", local(2026, 11, 20, 17), "Review"],
    ["remind me this weekend to clean", local(2026, 11, 21, 10), "Clean"],
    ["remind me next week to plan", local(2026, 11, 23, 9), "Plan"],
    ["remind me the day after tomorrow to pay", local(2026, 11, 20, 9), "Pay"],
    ["remind me the day after tomorrow at 5pm to pay", local(2026, 11, 20, 17), "Pay"],
    ["remind me in 3 days to call", local(2026, 11, 21, 9), "Call"],
    ["remind me in 2 weeks to renew", local(2026, 12, 2, 9), "Renew"],
    ["remind me on the 25th to pay rent", local(2026, 11, 25, 9), "Pay rent"],
    ["remind me on the 5th to pay rent", local(2026, 12, 5, 9), "Pay rent"],
    ["remind me on dec 25 at 9am to open gifts", local(2026, 12, 25, 9), "Open gifts"],
    ["remind me next tuesday 8am to call", local(2026, 11, 24, 8), "Call"],
  ];
  for (const [text, dueAt, label] of cases) {
    it(`reads "${text}"`, () => {
      const result = parsed(text);
      expect(new Date(result.dueAt).toISOString()).toBe(new Date(dueAt).toISOString());
      expect(result.label).toBe(label);
      expect(result.repeat).toBeUndefined();
    });
  }
});

describe("alarms", () => {
  it("reads alarm times and leans towards the morning", () => {
    const seven = parsed("alarm 7am");
    expect(seven.dueAt).toBe(local(2026, 11, 19, 7));
    expect(seven.alarm).toBe(true);
    expect(parsed("alarm at 7").dueAt).toBe(local(2026, 11, 19, 7));
    expect(parsed("set an alarm for 6:30").dueAt).toBe(local(2026, 11, 19, 6, 30));
    expect(parsed("wake me up at 7").dueAt).toBe(local(2026, 11, 19, 7));
    expect(parsed("alarm tomorrow 5am").dueAt).toBe(local(2026, 11, 19, 5));
    expect(parsed("alarm in 20 minutes").dueAt).toBe(ctx.now + 20 * MIN);
  });

  it("labels alarms sensibly", () => {
    expect(parsed("alarm 7am").label).toBe("Alarm");
    expect(parsed("wake me up at 7").label).toBe("Wake up");
    expect(parsed("alarm 7am gym").label).toBe("Gym");
  });

  it("makes an alarm action from the hub", () => {
    const result = top("alarm 7am");
    expect(result.kind).toBe("reminder");
    expect(result.primary).toMatchObject({ type: "setReminder", alarm: true, dueAt: local(2026, 11, 19, 7) });
  });
});

describe("reminders with no remind me wording", () => {
  it("treats a leading delay with text as a reminder", () => {
    const result = top("in 2 hours call mom");
    expect(result.kind).toBe("reminder");
    expect(result.primary).toMatchObject({ dueAt: ctx.now + 2 * HOUR, label: "Call mom" });
  });

  it("treats a trailing delay as a reminder", () => {
    const result = top("call mom in 2 hours");
    expect(result.kind).toBe("reminder");
    expect(result.primary).toMatchObject({ dueAt: ctx.now + 2 * HOUR, label: "Call mom" });
  });

  it("guesses a reminder from a label and a time", () => {
    const result = top("dentist friday 3pm");
    expect(result.kind).toBe("reminder");
    expect(result.primary).toMatchObject({ dueAt: local(2026, 11, 20, 15), label: "Dentist" });
    expect(top("meeting tomorrow at 10").primary).toMatchObject({ dueAt: local(2026, 11, 19, 10), label: "Meeting" });
  });

  it("does not hijack conversions, zones or dates", () => {
    expect(top("90 min to hours").kind).toBe("convert");
    expect(top("5pm in Tokyo").kind).toBe("zone");
    expect(top("tomorrow 17:30 Tokyo to London").kind).toBe("zone");
    expect(top("friday 5pm").kind).toBe("date");
    expect(top("3 days from now").kind).toBe("date");
    expect(parseQuery("may the force be with you", ctx).filter((r) => r.kind === "reminder")).toEqual([]);
  });
});

describe("recurring reminders", () => {
  function spec(text: string): RepeatSpec {
    const result = parsed(text);
    if (!result.repeat) throw new Error(`not recurring: ${text}`);
    return result.repeat;
  }

  it("reads intervals", () => {
    expect(spec("remind me every 2 hours to drink water")).toMatchObject({ type: "every", everyMs: 2 * HOUR });
    expect(spec("every hour stretch")).toMatchObject({ type: "every", everyMs: HOUR });
    expect(spec("every 30 minutes check the oven")).toMatchObject({ type: "every", everyMs: 30 * MIN });
    expect(spec("every 1h30m hydrate")).toMatchObject({ type: "every", everyMs: 90 * MIN });
    expect(parsed("every 2 hours drink water").dueAt).toBe(ctx.now + 2 * HOUR);
    expect(parsed("every 2 hours drink water").label).toBe("Drink water");
  });

  it("refuses repeats faster than a minute", () => {
    const result = parsed("remind me every 30 seconds to blink");
    expect(result.error).toMatch(/minute/i);
  });

  it("reads daily schedules", () => {
    expect(spec("remind me every day at 9am to take vitamins")).toMatchObject({ type: "daily", hour: 9, minute: 0 });
    expect(spec("daily at 10:30 standup")).toMatchObject({ type: "daily", hour: 10, minute: 30 });
    expect(spec("every morning take vitamins")).toMatchObject({ type: "daily", hour: 8 });
    expect(spec("every evening journal")).toMatchObject({ type: "daily", hour: 18 });
    expect(spec("every night lock the door")).toMatchObject({ type: "daily", hour: 21 });
    expect(spec("every other day at 7pm water plants")).toMatchObject({ type: "daily", everyDays: 2, hour: 19 });
    expect(spec("every 3 days at 8 check mail")).toMatchObject({ type: "daily", everyDays: 3, hour: 8 });
    expect(parsed("every day at 9am take vitamins").label).toBe("Take vitamins");
  });

  it("reads weekly schedules", () => {
    expect(spec("every monday at 10 standup")).toMatchObject({ type: "weekly", days: [1], hour: 10 });
    expect(spec("every mon and fri 9am gym")).toMatchObject({ type: "weekly", days: [1, 5], hour: 9 });
    expect(spec("every monday, wednesday and friday at 6pm run")).toMatchObject({
      type: "weekly",
      days: [1, 3, 5],
      hour: 18,
    });
    expect(spec("tuesdays at 7pm trivia")).toMatchObject({ type: "weekly", days: [2], hour: 19 });
    expect(spec("every weekday at 8am stand up")).toMatchObject({ type: "weekly", days: [1, 2, 3, 4, 5], hour: 8 });
    expect(spec("weekends at 10 sleep in")).toMatchObject({ type: "weekly", days: [0, 6], hour: 10 });
    expect(spec("every week on friday report")).toMatchObject({ type: "weekly", days: [5] });
    expect(spec("every 2 weeks on monday sync")).toMatchObject({ type: "weekly", everyWeeks: 2, days: [1] });
    expect(parsed("every weekday at 8am stand up").label).toBe("Stand up");
  });

  it("reads monthly and yearly schedules", () => {
    expect(spec("monthly on the 15th pay rent")).toMatchObject({ type: "monthly", day: 15, hour: 9 });
    expect(spec("every month on the 1st at 8am review budget")).toMatchObject({ type: "monthly", day: 1, hour: 8 });
    expect(spec("on the last day of every month send invoices")).toMatchObject({ type: "monthly", day: "last" });
    expect(spec("every 15th pay the card")).toMatchObject({ type: "monthly", day: 15 });
    expect(spec("every dec 25 call grandma")).toMatchObject({ type: "yearly", month: 12, day: 25 });
    expect(spec("annually on march 3 renew passport")).toMatchObject({ type: "yearly", month: 3, day: 3 });
    expect(spec("every year on 14 february flowers")).toMatchObject({ type: "yearly", month: 2, day: 14 });
  });

  it("finds the right first run", () => {
    // Wednesday 13:00 local. 9am daily is tomorrow, 8am weekdays is tomorrow, Friday is in two days.
    expect(parsed("every day at 9am vitamins").dueAt).toBe(local(2026, 11, 19, 9));
    expect(parsed("every day at 6pm journal").dueAt).toBe(local(2026, 11, 18, 18));
    expect(parsed("every weekday at 8am stand up").dueAt).toBe(local(2026, 11, 19, 8));
    expect(parsed("every friday at 9 report").dueAt).toBe(local(2026, 11, 20, 9));
    expect(parsed("monthly on the 15th pay rent").dueAt).toBe(local(2026, 12, 15, 9));
    expect(parsed("monthly on the 25th pay rent").dueAt).toBe(local(2026, 11, 25, 9));
    expect(parsed("every dec 25 call grandma").dueAt).toBe(local(2026, 12, 25, 9));
  });

  it("computes later runs and weekend skipping", () => {
    const weekdays = parsed("every weekday at 8am stand up").repeat!;
    // After Friday 8am the next run is Monday.
    expect(nextRun(weekdays, local(2026, 11, 20, 9), ZONE)).toBe(local(2026, 11, 23, 8));
    const everyOther = parsed("every other day at 7pm water").repeat!;
    expect(nextRun(everyOther, local(2026, 11, 18, 20), ZONE)).toBe(local(2026, 11, 20, 19));
    const biweekly = parsed("every 2 weeks on monday at 9 sync").repeat!;
    expect(nextRun(biweekly, local(2026, 11, 23, 10), ZONE)).toBe(local(2026, 12, 7, 9));
    const lastDay = parsed("last day of every month at 5pm invoices").repeat!;
    expect(nextRun(lastDay, local(2026, 11, 18, 12), ZONE)).toBe(local(2026, 11, 30, 17));
    expect(nextRun(lastDay, local(2026, 11, 30, 18), ZONE)).toBe(local(2026, 12, 31, 17));
    const interval = parsed("every 2 hours drink").repeat!;
    expect(nextRun(interval, ctx.now + 5 * HOUR, ZONE)).toBe(ctx.now + 6 * HOUR);
  });

  it("describes schedules in plain English", () => {
    const text = (s: string) => describeRepeat(parsed(s).repeat!, true);
    expect(text("every 2 hours x")).toBe("Every 2 hours");
    expect(text("every hour x")).toBe("Every hour");
    expect(text("every day at 9am x")).toBe("Every day at 9:00 AM");
    expect(text("every weekday at 8am x")).toBe("Weekdays at 8:00 AM");
    expect(text("every weekend at 10am x")).toBe("Weekends at 10:00 AM");
    expect(text("every monday at 10 x")).toBe("Every Monday at 10:00 AM");
    expect(text("every mon and fri 9am x")).toBe("Every Mon, Fri at 9:00 AM");
    expect(text("monthly on the 1st at 8am x")).toBe("Monthly on the 1st at 8:00 AM");
    expect(text("monthly on the 22nd at 8am x")).toBe("Monthly on the 22nd at 8:00 AM");
    expect(text("every dec 25 x")).toBe("Every Dec 25 at 9:00 AM");
  });

  it("offers recurring reminders straight from the search box", () => {
    const result = top("every weekday at 8am stand up");
    expect(result.kind).toBe("reminder");
    expect(result.primary).toMatchObject({ type: "setReminder", label: "Stand up" });
    expect(result.subtitle).toContain("Weekdays at 8:00 AM");
    expect(top("remind me every 2 hours to drink water").primary).toMatchObject({ label: "Drink water" });
    expect(top("alarm every weekday at 7am").primary).toMatchObject({ alarm: true });
  });
});

describe("reminder wording does not leak into other queries", () => {
  it("leaves timers and conversions alone", () => {
    expect(top("timer 5 min").kind).toBe("timer");
    expect(top("25m").kind).toBe("timer");
    expect(top("90 min to hours").kind).toBe("convert");
    expect(parseQuery("qwertyuiop", ctx)).toEqual([]);
  });
});
