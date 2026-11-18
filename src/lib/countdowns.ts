import { cancelByCountdown, newId, setReminder } from "./alerts";
import { readState, updateState } from "./store";

export interface CountdownItem {
  id: string;
  label: string;
  targetAt: number;
  createdAt: number;
  notify: boolean;
}

interface CountdownState {
  version: 1;
  items: CountdownItem[];
}

const EMPTY: CountdownState = { version: 1, items: [] };
const STATE = "countdowns";

export async function listCountdowns(): Promise<CountdownItem[]> {
  const state = await readState<CountdownState>(STATE, EMPTY);
  const items = Array.isArray(state.items) ? state.items : [];
  return [...items].sort((a, b) => a.targetAt - b.targetAt);
}

/** Saves a countdown. When `notify` is set, a reminder fires at `notifyAt` (default the target time). */
export async function addCountdown(input: {
  label: string;
  targetAt: number;
  notify?: boolean;
  notifyAt?: number;
}): Promise<CountdownItem> {
  const notify = input.notify ?? true;
  const item: CountdownItem = {
    id: newId(),
    label: input.label.trim() || "Countdown",
    targetAt: input.targetAt,
    createdAt: Date.now(),
    notify,
  };
  await updateState<CountdownState>(STATE, EMPTY, (state) => ({ version: 1, items: [...(state.items ?? []), item] }));
  const when = input.notifyAt ?? input.targetAt;
  if (notify && when > Date.now()) await setReminder({ dueAt: when, label: item.label, countdownId: item.id });
  return item;
}

export async function removeCountdown(id: string): Promise<void> {
  await updateState<CountdownState>(STATE, EMPTY, (state) => ({
    version: 1,
    items: (state.items ?? []).filter((item) => item.id !== id),
  }));
  await cancelByCountdown(id);
}

export async function renameCountdown(id: string, label: string): Promise<void> {
  await updateState<CountdownState>(STATE, EMPTY, (state) => ({
    version: 1,
    items: (state.items ?? []).map((item) => (item.id === id ? { ...item, label: label.trim() || item.label } : item)),
  }));
}
