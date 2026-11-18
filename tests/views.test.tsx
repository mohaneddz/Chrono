import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import type { ReactTestInstance, ReactTestRenderer } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), "chrono-views-"));
process.env.CHRONO_TEST_ROOT = testRoot;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function launchProps(args: Record<string, string>): { arguments: Record<string, string>; launchType: never } {
  return { arguments: args, launchType: "userInitiated" as never };
}

async function mount(element: React.ReactElement, settleMs = 60): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(element);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  });
  return renderer;
}

function html(renderer: ReactTestRenderer): string {
  return JSON.stringify(renderer.toJSON());
}

function findAction(renderer: ReactTestRenderer, title: string): ReactTestInstance {
  const match = renderer.root.findAll(
    (node) => node.props?.title === title && typeof node.props.onAction === "function",
  )[0];
  if (!match) throw new Error(`no action titled "${title}"`);
  return match;
}

let alerts: typeof import("../src/lib/alerts");
let stopwatches: typeof import("../src/lib/stopwatches");
let countdowns: typeof import("../src/lib/countdowns");
let schedulerModule: typeof import("../src/lib/scheduler");

beforeAll(async () => {
  // The live clocks tick between assertions, which React flags even though nothing is wrong.
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    const message = String(args[0]);
    if (message.includes("not wrapped in act") || message.includes("react-test-renderer is deprecated")) return;
    originalError(...args);
  };
  alerts = await import("../src/lib/alerts");
  stopwatches = await import("../src/lib/stopwatches");
  countdowns = await import("../src/lib/countdowns");
  schedulerModule = await import("../src/lib/scheduler");
  await import("../src/lib/env");
  // Never touch the real Task Scheduler from view tests.
  schedulerModule.setScheduler({
    schedule: async () => undefined,
    cancel: async () => undefined,
    sync: async (jobs) => ({ added: jobs.length, removed: 0, fixed: 0 }),
  });
});

afterAll(() => {
  fs.rmSync(testRoot, { recursive: true, force: true });
});

describe("views render with real data", () => {
  it("renders the empty hub with examples", async () => {
    const { default: Command } = await import("../src/chrono");
    const renderer = await mount(<Command {...launchProps({})} />);
    const out = html(renderer);
    expect(out).toContain("timer 25 min");
    expect(out).toContain("5pm in Tokyo");
    renderer.unmount();
  });

  it("shows results for natural language queries in the hub", async () => {
    const { default: Command } = await import("../src/chrono");
    const queries: Array<[string, string]> = [
      ["timer 5 min tea", "Tea"],
      ["remind me in 2 hours to call mom", "Call mom"],
      ["5pm in Tokyo", "Tokyo"],
      ["90 min to hours", "1.5 hours"],
      ["3 days from now", "Date"],
      ["days until christmas", "Countdown"],
      ["1h30m + 45m", "2 hours 15 minutes"],
      ["stopwatch", "Start stopwatch"],
      ["time in dubai", "Dubai"],
      ["every weekday at 8am stand up", "Weekdays at 8:00 AM"],
      ["alarm 7am", "Alarm"],
      ["in 2 hours remind me to call mom", "Call mom"],
      ["call mom in 2 hours", "Call mom"],
    ];
    for (const [query, expected] of queries) {
      const renderer = await mount(<Command {...launchProps({ query })} />, 20);
      expect(html(renderer), query).toContain(expected);
      renderer.unmount();
    }
  });

  it("explains itself when nothing is recognised", async () => {
    const { default: Command } = await import("../src/chrono");
    const renderer = await mount(<Command {...launchProps({ query: "qwertyuiop" })} />, 20);
    expect(html(renderer)).toContain("Not sure what that means yet");
    renderer.unmount();
  });

  it("starts a timer from a hub result and lists it", async () => {
    const { default: Command } = await import("../src/chrono");
    const renderer = await mount(<Command {...launchProps({ query: "timer 10 min pasta" })} />);
    await act(async () => {
      await findAction(renderer, "Start Timer").props.onAction();
    });
    const list = await alerts.listAlerts();
    expect(list.some((item) => item.label === "Pasta" && item.durationMs === 600_000)).toBe(true);
    renderer.unmount();
  });

  it("renders Active Timers with running, paused and finished timers", async () => {
    await alerts.startTimer({ durationMs: 15 * 60_000, label: "Deep work" });
    const paused = await alerts.startTimer({ durationMs: 5 * 60_000, label: "Tea" });
    await alerts.pauseTimer(paused.id);
    await alerts.startTimer({ durationMs: 1, label: "Already done" });
    await new Promise((resolve) => setTimeout(resolve, 15));

    const { default: Command } = await import("../src/manageTimers");
    const renderer = await mount(<Command />);
    const out = html(renderer);
    expect(out).toContain("Deep work");
    expect(out).toContain("Tea");
    expect(out).toContain("Already done");
    expect(out).toContain("Pause Timer");
    expect(out).toContain("Resume Timer");
    expect(out).toContain("Restart Timer");

    await act(async () => {
      await findAction(renderer, "Resume Timer").props.onAction();
    });
    expect((await alerts.listAlerts()).find((i) => i.id === paused.id)?.status).toBe("running");
    renderer.unmount();
  });

  it("renders Upcoming Reminders and snoozes one", async () => {
    const reminder = await alerts.setReminder({ dueAt: Date.now() + 2 * 3_600_000, label: "Call mom" });
    const { default: Command } = await import("../src/upcomingReminders");
    const renderer = await mount(<Command />);
    expect(html(renderer)).toContain("Call mom");
    await act(async () => {
      await findAction(renderer, "Snooze 15 minutes").props.onAction();
    });
    const updated = (await alerts.listAlerts()).find((i) => i.id === reminder.id);
    expect((updated?.endsAt ?? 0) - Date.now()).toBeLessThan(15 * 60_000 + 1000);
    renderer.unmount();
  });

  it("renders the stopwatch with laps", async () => {
    const sw = await stopwatches.startStopwatch("Gym");
    await new Promise((resolve) => setTimeout(resolve, 30));
    await stopwatches.lapStopwatch(sw.id);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await stopwatches.lapStopwatch(sw.id);
    const { default: Command } = await import("../src/stopwatch");
    const renderer = await mount(<Command {...launchProps({})} />);
    const out = html(renderer);
    expect(out).toContain("Gym");
    expect(out).toContain("| Lap | Split | Total |");
    expect(out).toContain("Record Lap");
    renderer.unmount();
  });

  it("shows recurring reminders and alarms with their schedule", async () => {
    const { parseReminderText } = await import("../src/lib/reminders");
    const { makeContext } = await import("../src/lib/env");
    const repeating = parseReminderText("every weekday at 8am stand up", makeContext()).parsed!;
    await alerts.setReminder({ dueAt: repeating.dueAt, label: repeating.label, repeat: repeating.repeat });
    const alarm = parseReminderText("alarm 7am gym", makeContext()).parsed!;
    await alerts.setReminder({ dueAt: alarm.dueAt, label: alarm.label, alarm: true });

    const { default: Command } = await import("../src/upcomingReminders");
    const renderer = await mount(<Command />);
    const out = html(renderer);
    expect(out).toContain("Stand up");
    expect(out).toContain("Weekdays at 8:00 AM");
    expect(out).toContain("Gym");
    expect(out).toContain("Repeat");
    // A recurring reminder has no snooze, since it is not a single moment.
    const repeatingItem = renderer.root.findAll((node) => node.props?.title === "Stand up")[0];
    const titles = repeatingItem
      .findAll((node) => typeof node.props?.title === "string")
      .map((node) => node.props.title as string);
    expect(titles.some((title) => title.includes("Snooze"))).toBe(false);
    expect(titles).toContain("Cancel Reminder");
    renderer.unmount();
  });

  it("renders world clocks and offers suggestions", async () => {
    const { default: Command } = await import("../src/worldClocks");
    const renderer = await mount(<Command />);
    const out = html(renderer);
    expect(out).toContain("Tokyo");
    expect(out).toContain("New York");
    renderer.unmount();
  });

  it("renders countdowns", async () => {
    await countdowns.addCountdown({ label: "Launch day", targetAt: Date.now() + 9 * 86_400_000, notify: true });
    const { default: Command } = await import("../src/countdowns");
    const renderer = await mount(<Command />);
    expect(html(renderer)).toContain("Launch day");
    expect(html(renderer)).toContain("9 days");
    renderer.unmount();
  });
});

describe("quick commands", () => {
  it("Start Timer creates a timer from an argument", async () => {
    const { default: startTimer } = await import("../src/startTimer");
    const before = (await alerts.listAlerts()).length;
    await startTimer({ arguments: { duration: "45s", label: "Quick" }, launchType: "userInitiated" } as never);
    const list = await alerts.listAlerts();
    expect(list.length).toBe(before + 1);
    expect(list.at(-1)).toMatchObject({ label: "Quick", durationMs: 45_000 });
  });

  it("Remind Me creates a reminder from plain English", async () => {
    const { default: remindMe } = await import("../src/remindMe");
    const before = (await alerts.listAlerts()).length;
    await remindMe({ arguments: { reminder: "in 20 minutes check the oven" }, launchType: "userInitiated" } as never);
    const list = await alerts.listAlerts();
    expect(list.length).toBe(before + 1);
    expect(list.at(-1)).toMatchObject({ kind: "reminder", label: "Check the oven" });
  });

  it("Sync reports what is scheduled", async () => {
    const api = await import("@raycast/api");
    const { default: sync } = await import("../src/syncChrono");
    await sync();
    expect(api.updateCommandMetadata).toHaveBeenCalled();
  });
});
