import { randomBytes } from "node:crypto";
import { formatDuration } from "./duration";
import { describeRepeat, nextRun } from "./repeat";
import type { RepeatSpec } from "./repeat";
import { getScheduler } from "./scheduler";
import type { AlertJob, AlertStyle, SyncReport } from "./scheduler";
import { readState, updateState } from "./store";

export type AlertKind = "timer" | "reminder";

export interface AlertItem {
  id: string;
  kind: AlertKind;
  label: string;
  createdAt: number;
  /** Total length, for timers. */
  durationMs?: number;
  status: "running" | "paused";
  /** When it is due, while running. */
  endsAt?: number;
  /** Time left, while paused. */
  remainingMs?: number;
  /** Set when a saved countdown owns this reminder. */
  countdownId?: string;
  /** Recurring schedule. Windows Task Scheduler fires it, so it keeps going with Raycast closed. */
  repeat?: RepeatSpec;
  /** Overrides the alert style preference. Alarms ring until dismissed. */
  style?: AlertStyle;
}

interface AlertsState {
  version: 1;
  items: AlertItem[];
}

const EMPTY: AlertsState = { version: 1, items: [] };
const STATE = "alerts";
const KEEP_FINISHED_MS = 24 * 3_600_000;

let styleProvider: () => AlertStyle = () => "persistent";

export function configureAlerts(options: { style: () => AlertStyle }): void {
  styleProvider = options.style;
}

export function newId(): string {
  return randomBytes(6).toString("hex");
}

export async function listAlerts(): Promise<AlertItem[]> {
  const state = await readState<AlertsState>(STATE, EMPTY);
  return Array.isArray(state.items) ? state.items : [];
}

/** When the item fires next. Recurring items compute it, one off items use their stored time. */
export function dueAt(item: AlertItem, now: number): number {
  if (item.repeat) return nextRun(item.repeat, now);
  return item.endsAt ?? now;
}

export function isFinished(item: AlertItem, now: number): boolean {
  return !item.repeat && item.status === "running" && (item.endsAt ?? 0) <= now;
}

export function remainingMs(item: AlertItem, now: number): number {
  if (item.status === "paused") return item.remainingMs ?? 0;
  return Math.max(0, dueAt(item, now) - now);
}

export function jobFor(item: AlertItem): AlertJob {
  const duration = item.durationMs ? formatDuration(item.durationMs, "long", { maxParts: 3 }) : "";
  const isTimer = item.kind === "timer";
  const title = isTimer ? item.label || "Timer finished" : item.label || "Reminder";
  const defaultBody = item.style === "alarm" ? "Alarm" : "Reminder";
  const body = isTimer
    ? item.label
      ? `Timer finished · ${duration}`
      : `${duration} elapsed`
    : item.repeat
      ? describeRepeat(item.repeat, false)
      : defaultBody;
  const configured = styleProvider();
  const style = item.style === "alarm" && configured !== "silent" ? "alarm" : configured;
  return {
    id: item.id,
    dueMs: item.repeat ? item.repeat.anchorMs : (item.endsAt ?? Date.now()),
    title: item.style === "alarm" && !item.label ? "Alarm" : title,
    body,
    style,
    repeat: item.repeat,
  };
}

async function schedule(item: AlertItem): Promise<void> {
  if (item.status !== "running" || (item.endsAt === undefined && !item.repeat)) return;
  await getScheduler().schedule(jobFor(item));
}

async function mutate(
  id: string,
  change: (item: AlertItem, now: number) => AlertItem | null,
): Promise<AlertItem | null> {
  let result: AlertItem | null = null;
  const now = Date.now();
  await updateState<AlertsState>(STATE, EMPTY, (state) => {
    const items = Array.isArray(state.items) ? state.items : [];
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) return { ...state, items };
    const updated = change(items[index], now);
    if (updated === null) items.splice(index, 1);
    else items[index] = updated;
    result = updated;
    return { version: 1, items };
  });
  return result;
}

export async function startTimer(input: { durationMs: number; label?: string }): Promise<AlertItem> {
  const now = Date.now();
  const item: AlertItem = {
    id: newId(),
    kind: "timer",
    label: input.label?.trim() ?? "",
    createdAt: now,
    durationMs: input.durationMs,
    status: "running",
    endsAt: now + input.durationMs,
  };
  await updateState<AlertsState>(STATE, EMPTY, (state) => ({ version: 1, items: [...(state.items ?? []), item] }));
  await schedule(item);
  return item;
}

export async function setReminder(input: {
  dueAt: number;
  label?: string;
  countdownId?: string;
  repeat?: RepeatSpec;
  alarm?: boolean;
}): Promise<AlertItem> {
  const item: AlertItem = {
    id: newId(),
    kind: "reminder",
    label: input.label?.trim() || (input.alarm ? "Alarm" : "Reminder"),
    createdAt: Date.now(),
    status: "running",
    endsAt: input.dueAt,
    countdownId: input.countdownId,
    repeat: input.repeat,
    style: input.alarm ? "alarm" : undefined,
  };
  await updateState<AlertsState>(STATE, EMPTY, (state) => ({ version: 1, items: [...(state.items ?? []), item] }));
  await schedule(item);
  return item;
}

export async function pauseTimer(id: string): Promise<AlertItem | null> {
  const updated = await mutate(id, (item, now) => {
    if (item.status !== "running" || isFinished(item, now)) return item;
    return { ...item, status: "paused", remainingMs: Math.max(0, (item.endsAt ?? now) - now), endsAt: undefined };
  });
  if (updated?.status === "paused") await getScheduler().cancel(id);
  return updated;
}

export async function resumeTimer(id: string): Promise<AlertItem | null> {
  const updated = await mutate(id, (item, now) => {
    if (item.status !== "paused") return item;
    return { ...item, status: "running", endsAt: now + (item.remainingMs ?? 0), remainingMs: undefined };
  });
  if (updated) await schedule(updated);
  return updated;
}

export async function cancelAlert(id: string): Promise<void> {
  await mutate(id, () => null);
  await getScheduler().cancel(id);
}

/** Adds time to a running or paused timer. A finished timer restarts with just the added time. */
export async function addTime(id: string, ms: number): Promise<AlertItem | null> {
  const updated = await mutate(id, (item, now) => {
    if (item.repeat) return item;
    if (item.status === "paused")
      return {
        ...item,
        remainingMs: Math.max(1000, (item.remainingMs ?? 0) + ms),
        durationMs: (item.durationMs ?? 0) + ms,
      };
    if (isFinished(item, now))
      return { ...item, endsAt: now + ms, durationMs: item.kind === "timer" ? ms : item.durationMs };
    return {
      ...item,
      endsAt: (item.endsAt ?? now) + ms,
      durationMs: item.kind === "timer" ? (item.durationMs ?? 0) + ms : item.durationMs,
    };
  });
  if (updated) await schedule(updated);
  return updated;
}

export async function restartTimer(id: string): Promise<AlertItem | null> {
  const updated = await mutate(id, (item, now) => {
    if (item.kind !== "timer" || !item.durationMs) return item;
    return { ...item, status: "running", endsAt: now + item.durationMs, remainingMs: undefined };
  });
  if (updated) await schedule(updated);
  return updated;
}

export async function snoozeAlert(id: string, ms: number): Promise<AlertItem | null> {
  const updated = await mutate(id, (item, now) =>
    item.repeat ? item : { ...item, status: "running", endsAt: now + ms, remainingMs: undefined },
  );
  if (updated) await schedule(updated);
  return updated;
}

export async function rescheduleReminder(id: string, dueAt: number): Promise<AlertItem | null> {
  const updated = await mutate(id, (item) =>
    item.repeat ? item : { ...item, status: "running", endsAt: dueAt, remainingMs: undefined },
  );
  if (updated) await schedule(updated);
  return updated;
}

export async function renameAlert(id: string, label: string): Promise<AlertItem | null> {
  const updated = await mutate(id, (item) => ({ ...item, label: label.trim() }));
  if (updated) await schedule(updated);
  return updated;
}

export async function clearFinished(): Promise<number> {
  const now = Date.now();
  const removed: string[] = [];
  await updateState<AlertsState>(STATE, EMPTY, (state) => {
    const items = (state.items ?? []).filter((item) => {
      const done = isFinished(item, now);
      if (done) removed.push(item.id);
      return !done;
    });
    return { version: 1, items };
  });
  await Promise.all(removed.map((id) => getScheduler().cancel(id)));
  return removed.length;
}

export async function cancelByCountdown(countdownId: string): Promise<void> {
  const items = await listAlerts();
  await Promise.all(items.filter((item) => item.countdownId === countdownId).map((item) => cancelAlert(item.id)));
}

/**
 * Brings Task Scheduler in line with the saved timers: re-creates missing tasks, removes orphans,
 * and drops finished entries after a day. Safe to run as often as you like.
 */
export async function syncAlerts(): Promise<SyncReport & { active: number }> {
  const now = Date.now();
  let kept: AlertItem[] = [];
  await updateState<AlertsState>(STATE, EMPTY, (state) => {
    kept = (state.items ?? []).filter(
      (item) => !(isFinished(item, now) && now - (item.endsAt ?? now) > KEEP_FINISHED_MS),
    );
    return { version: 1, items: kept };
  });
  const upcoming = kept.filter((item) => item.status === "running" && (item.repeat || (item.endsAt ?? 0) > now));
  const overdue = kept.filter((item) => item.status === "running" && !item.repeat && (item.endsAt ?? 0) <= now);
  const report = await getScheduler().sync(
    upcoming.map(jobFor),
    overdue.map((item) => item.id),
  );
  return { ...report, active: upcoming.length };
}

/** Next thing due, for a root search subtitle. */
export function nextDue(items: AlertItem[], now: number): AlertItem | null {
  const running = items.filter((item) => item.status === "running" && dueAt(item, now) > now);
  running.sort((a, b) => dueAt(a, now) - dueAt(b, now));
  return running[0] ?? null;
}
