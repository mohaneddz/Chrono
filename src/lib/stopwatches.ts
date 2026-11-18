import { newId } from "./alerts";
import { readState, updateState } from "./store";

export interface Lap {
  n: number;
  totalMs: number;
  splitMs: number;
}

export interface StopwatchItem {
  id: string;
  label: string;
  createdAt: number;
  status: "running" | "paused";
  startedAt?: number;
  accumMs: number;
  laps: Lap[];
}

interface StopwatchState {
  version: 1;
  items: StopwatchItem[];
}

const EMPTY: StopwatchState = { version: 1, items: [] };
const STATE = "stopwatches";

export function elapsedMs(item: StopwatchItem, now: number): number {
  return (
    item.accumMs + (item.status === "running" && item.startedAt !== undefined ? Math.max(0, now - item.startedAt) : 0)
  );
}

export async function listStopwatches(): Promise<StopwatchItem[]> {
  const state = await readState<StopwatchState>(STATE, EMPTY);
  return Array.isArray(state.items) ? state.items : [];
}

async function change(
  id: string,
  fn: (item: StopwatchItem, now: number) => StopwatchItem | null,
): Promise<StopwatchItem | null> {
  let result: StopwatchItem | null = null;
  const now = Date.now();
  await updateState<StopwatchState>(STATE, EMPTY, (state) => {
    const items = state.items ?? [];
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) return { version: 1, items };
    const updated = fn(items[index], now);
    if (updated === null) items.splice(index, 1);
    else items[index] = updated;
    result = updated;
    return { version: 1, items };
  });
  return result;
}

export async function startStopwatch(label = ""): Promise<StopwatchItem> {
  const now = Date.now();
  const item: StopwatchItem = {
    id: newId(),
    label: label.trim(),
    createdAt: now,
    status: "running",
    startedAt: now,
    accumMs: 0,
    laps: [],
  };
  await updateState<StopwatchState>(STATE, EMPTY, (state) => ({ version: 1, items: [...(state.items ?? []), item] }));
  return item;
}

export const pauseStopwatch = (id: string) =>
  change(id, (item, now) =>
    item.status === "running"
      ? { ...item, status: "paused", accumMs: elapsedMs(item, now), startedAt: undefined }
      : item,
  );

export const resumeStopwatch = (id: string) =>
  change(id, (item, now) => (item.status === "paused" ? { ...item, status: "running", startedAt: now } : item));

export const lapStopwatch = (id: string) =>
  change(id, (item, now) => {
    const total = elapsedMs(item, now);
    if (total <= 0) return item;
    const previous = item.laps.length > 0 ? item.laps[item.laps.length - 1].totalMs : 0;
    return { ...item, laps: [...item.laps, { n: item.laps.length + 1, totalMs: total, splitMs: total - previous }] };
  });

export const resetStopwatch = (id: string) =>
  change(id, (item) => ({ ...item, status: "paused", startedAt: undefined, accumMs: 0, laps: [] }));

export const removeStopwatch = (id: string) => change(id, () => null);

export const renameStopwatch = (id: string, label: string) => change(id, (item) => ({ ...item, label: label.trim() }));

/** Fastest and slowest split among the laps, for highlighting. */
export function lapExtremes(laps: Lap[]): { fastest: number | null; slowest: number | null } {
  if (laps.length < 2) return { fastest: null, slowest: null };
  let fastest = laps[0];
  let slowest = laps[0];
  for (const lap of laps) {
    if (lap.splitMs < fastest.splitMs) fastest = lap;
    if (lap.splitMs > slowest.splitMs) slowest = lap;
  }
  return { fastest: fastest.n, slowest: slowest.n };
}
