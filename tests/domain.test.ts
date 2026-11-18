import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addTime,
  cancelAlert,
  clearFinished,
  isFinished,
  listAlerts,
  pauseTimer,
  remainingMs,
  restartTimer,
  resumeTimer,
  setReminder,
  snoozeAlert,
  startTimer,
  syncAlerts,
} from "../src/lib/alerts";
import { addClock, listClocks, moveClock, removeClock } from "../src/lib/clocks";
import { addCountdown, listCountdowns, removeCountdown } from "../src/lib/countdowns";
import { configureRoot, paths } from "../src/lib/root";
import { setScheduler } from "../src/lib/scheduler";
import type { AlertJob, Scheduler } from "../src/lib/scheduler";
import {
  elapsedMs,
  lapExtremes,
  lapStopwatch,
  listStopwatches,
  pauseStopwatch,
  resetStopwatch,
  resumeStopwatch,
  startStopwatch,
} from "../src/lib/stopwatches";
import { readState, updateState, writeState } from "../src/lib/store";

class FakeScheduler implements Scheduler {
  jobs = new Map<string, AlertJob>();
  cancelled: string[] = [];
  lastSync: { jobs: AlertJob[]; keep: string[] } | null = null;

  async schedule(job: AlertJob) {
    this.jobs.set(job.id, job);
  }
  async cancel(id: string) {
    this.jobs.delete(id);
    this.cancelled.push(id);
  }
  async sync(jobs: AlertJob[], keepIds: string[]) {
    this.lastSync = { jobs, keep: keepIds };
    return { added: jobs.length, removed: 0, fixed: 0 };
  }
}

let dir: string;
let fake: FakeScheduler;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "chrono-test-"));
  configureRoot({ root: dir });
  fake = new FakeScheduler();
  setScheduler(fake);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T12:00:00Z"));
});

afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("store", () => {
  it("round trips and falls back", async () => {
    expect(await readState("x", { a: 1 })).toEqual({ a: 1 });
    await writeState("x", { a: 2 });
    expect(await readState("x", { a: 1 })).toEqual({ a: 2 });
  });

  it("recovers from a corrupt file", async () => {
    await fs.mkdir(paths.stateDir(), { recursive: true });
    await fs.writeFile(paths.state("bad"), "{not json", "utf8");
    expect(await readState("bad", { ok: true })).toEqual({ ok: true });
    await expect(fs.stat(`${paths.state("bad")}.corrupt`)).resolves.toBeTruthy();
  });

  it("does not lose concurrent updates", async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        updateState<{ list: number[] }>("race", { list: [] }, (state) => ({ list: [...state.list, i] })),
      ),
    );
    const state = await readState<{ list: number[] }>("race", { list: [] });
    expect(state.list.sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i));
  });
});

describe("timers", () => {
  it("starts a timer and schedules its alert", async () => {
    const item = await startTimer({ durationMs: 600_000, label: "Pasta" });
    expect(item.endsAt).toBe(Date.now() + 600_000);
    const job = fake.jobs.get(item.id)!;
    expect(job.dueMs).toBe(item.endsAt);
    expect(job.title).toBe("Pasta");
    expect(await listAlerts()).toHaveLength(1);
  });

  it("runs several timers at once", async () => {
    await startTimer({ durationMs: 60_000 });
    await startTimer({ durationMs: 120_000 });
    await startTimer({ durationMs: 180_000 });
    expect(await listAlerts()).toHaveLength(3);
    expect(fake.jobs.size).toBe(3);
  });

  it("pauses and resumes with the remaining time intact", async () => {
    const item = await startTimer({ durationMs: 600_000 });
    vi.setSystemTime(Date.now() + 240_000);
    const paused = await pauseTimer(item.id);
    expect(paused?.status).toBe("paused");
    expect(paused?.remainingMs).toBe(360_000);
    expect(fake.jobs.has(item.id)).toBe(false);

    vi.setSystemTime(Date.now() + 3_600_000);
    const resumed = await resumeTimer(item.id);
    expect(resumed?.status).toBe("running");
    expect(resumed?.endsAt).toBe(Date.now() + 360_000);
    expect(fake.jobs.get(item.id)?.dueMs).toBe(resumed?.endsAt);
  });

  it("cancels a timer and its alert", async () => {
    const item = await startTimer({ durationMs: 60_000 });
    await cancelAlert(item.id);
    expect(await listAlerts()).toHaveLength(0);
    expect(fake.jobs.has(item.id)).toBe(false);
  });

  it("adds time to running, paused and finished timers", async () => {
    const running = await startTimer({ durationMs: 60_000 });
    const extended = await addTime(running.id, 30_000);
    expect(extended?.endsAt).toBe(Date.now() + 90_000);
    expect(fake.jobs.get(running.id)?.dueMs).toBe(Date.now() + 90_000);

    await pauseTimer(running.id);
    const pausedPlus = await addTime(running.id, 10_000);
    expect(pausedPlus?.remainingMs).toBe(100_000);

    const quick = await startTimer({ durationMs: 1000 });
    vi.setSystemTime(Date.now() + 5000);
    expect(
      isFinished(
        (await listAlerts()).find((i) => i.id === quick.id)!,
        Date.now(),
      ),
    ).toBe(true);
    const revived = await addTime(quick.id, 300_000);
    expect(revived?.endsAt).toBe(Date.now() + 300_000);
  });

  it("restarts a finished timer from its original length", async () => {
    const item = await startTimer({ durationMs: 5000 });
    vi.setSystemTime(Date.now() + 60_000);
    const restarted = await restartTimer(item.id);
    expect(restarted?.endsAt).toBe(Date.now() + 5000);
  });

  it("reports remaining time", async () => {
    const item = await startTimer({ durationMs: 10_000 });
    vi.setSystemTime(Date.now() + 4000);
    expect(remainingMs((await listAlerts())[0], Date.now())).toBe(6000);
    await pauseTimer(item.id);
    vi.setSystemTime(Date.now() + 99_000);
    expect(remainingMs((await listAlerts())[0], Date.now())).toBe(6000);
  });
});

describe("reminders", () => {
  it("schedules and snoozes a reminder", async () => {
    const item = await setReminder({ dueAt: Date.now() + 3_600_000, label: "Call mom" });
    expect(fake.jobs.get(item.id)?.title).toBe("Call mom");
    vi.setSystemTime(Date.now() + 3_700_000);
    const snoozed = await snoozeAlert(item.id, 600_000);
    expect(snoozed?.endsAt).toBe(Date.now() + 600_000);
  });

  it("clears finished items", async () => {
    await startTimer({ durationMs: 1000 });
    await startTimer({ durationMs: 900_000 });
    vi.setSystemTime(Date.now() + 10_000);
    expect(await clearFinished()).toBe(1);
    expect(await listAlerts()).toHaveLength(1);
  });
});

describe("sync", () => {
  it("separates upcoming alerts from overdue ones and prunes old history", async () => {
    const upcoming = await startTimer({ durationMs: 3_600_000 });
    const overdue = await startTimer({ durationMs: 1000 });
    const ancient = await startTimer({ durationMs: 1000 });
    vi.setSystemTime(Date.now() + 10_000);
    // Age one finished timer past the retention window.
    await updateState<{ version: 1; items: Array<{ id: string; endsAt?: number }> }>(
      "alerts",
      { version: 1, items: [] },
      (state) => {
        const target = state.items.find((i) => i.id === ancient.id)!;
        target.endsAt = Date.now() - 3 * 86_400_000;
        return state;
      },
    );
    const report = await syncAlerts();
    expect(report.active).toBe(1);
    expect(fake.lastSync?.jobs.map((j) => j.id)).toEqual([upcoming.id]);
    expect(fake.lastSync?.keep).toEqual([overdue.id]);
    expect((await listAlerts()).map((i) => i.id)).not.toContain(ancient.id);
  });
});

describe("stopwatches", () => {
  it("measures elapsed time across pauses", async () => {
    const sw = await startStopwatch("Run");
    vi.setSystemTime(Date.now() + 5000);
    await pauseStopwatch(sw.id);
    vi.setSystemTime(Date.now() + 60_000);
    let [current] = await listStopwatches();
    expect(elapsedMs(current, Date.now())).toBe(5000);
    await resumeStopwatch(sw.id);
    vi.setSystemTime(Date.now() + 2500);
    [current] = await listStopwatches();
    expect(elapsedMs(current, Date.now())).toBe(7500);
  });

  it("records laps with splits and finds extremes", async () => {
    const sw = await startStopwatch();
    for (const gap of [10_000, 7000, 12_000]) {
      vi.setSystemTime(Date.now() + gap);
      await lapStopwatch(sw.id);
    }
    const [current] = await listStopwatches();
    expect(current.laps.map((l) => l.splitMs)).toEqual([10_000, 7000, 12_000]);
    expect(current.laps[2].totalMs).toBe(29_000);
    expect(lapExtremes(current.laps)).toEqual({ fastest: 2, slowest: 3 });
  });

  it("resets", async () => {
    const sw = await startStopwatch();
    vi.setSystemTime(Date.now() + 3000);
    await lapStopwatch(sw.id);
    await resetStopwatch(sw.id);
    const [current] = await listStopwatches();
    expect(current.accumMs).toBe(0);
    expect(current.laps).toEqual([]);
    expect(current.status).toBe("paused");
  });
});

describe("countdowns and clocks", () => {
  it("creates a countdown with a reminder and removes both", async () => {
    const target = Date.now() + 5 * 86_400_000;
    const countdown = await addCountdown({ label: "Launch", targetAt: target });
    expect(await listCountdowns()).toHaveLength(1);
    const alerts = await listAlerts();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].countdownId).toBe(countdown.id);
    await removeCountdown(countdown.id);
    expect(await listCountdowns()).toHaveLength(0);
    expect(await listAlerts()).toHaveLength(0);
  });

  it("seeds world clocks once and edits them", async () => {
    const first = await listClocks("Africa/Algiers");
    expect(first[0].zone).toBe("Africa/Algiers");
    expect(first.length).toBeGreaterThanOrEqual(4);
    const again = await listClocks("Africa/Algiers");
    expect(again.map((c) => c.id)).toEqual(first.map((c) => c.id));

    await addClock("Asia/Kolkata", "Delhi");
    await addClock("Asia/Kolkata", "Delhi");
    let list = await listClocks("Africa/Algiers");
    expect(list.filter((c) => c.zone === "Asia/Kolkata")).toHaveLength(1);

    const last = list[list.length - 1];
    await moveClock(last.id, -1);
    list = await listClocks("Africa/Algiers");
    expect(list[list.length - 2].id).toBe(last.id);

    await removeClock(last.id);
    list = await listClocks("Africa/Algiers");
    expect(list.some((c) => c.id === last.id)).toBe(false);
  });
});
