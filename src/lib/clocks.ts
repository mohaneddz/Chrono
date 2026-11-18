import { newId } from "./alerts";
import { readState, updateState } from "./store";
import { zoneLabel } from "./zones";

export interface ClockItem {
  id: string;
  zone: string;
  label: string;
}

interface ClockState {
  version: 1;
  seeded: boolean;
  items: ClockItem[];
}

const EMPTY: ClockState = { version: 1, seeded: false, items: [] };
const STATE = "clocks";

function defaults(homeZone: string): ClockItem[] {
  const zones: Array<[string, string]> = [
    [homeZone, zoneLabel(homeZone)],
    ["America/New_York", "New York"],
    ["Europe/London", "London"],
    ["Asia/Dubai", "Dubai"],
    ["Asia/Tokyo", "Tokyo"],
  ];
  const seen = new Set<string>();
  const items: ClockItem[] = [];
  for (const [zone, label] of zones) {
    if (seen.has(zone)) continue;
    seen.add(zone);
    items.push({ id: newId(), zone, label });
  }
  return items;
}

/** Lists saved clocks, seeding a sensible starter set the first time. */
export async function listClocks(homeZone: string): Promise<ClockItem[]> {
  const state = await readState<ClockState>(STATE, EMPTY);
  if (state.seeded) return state.items;
  const next = await updateState<ClockState>(STATE, EMPTY, (current) => {
    if (current.seeded) return current;
    return { version: 1, seeded: true, items: defaults(homeZone) };
  });
  return next.items;
}

export async function addClock(zone: string, label: string): Promise<void> {
  await updateState<ClockState>(STATE, EMPTY, (state) => {
    const items = state.items ?? [];
    if (items.some((item) => item.zone === zone)) return { version: 1, seeded: true, items };
    return { version: 1, seeded: true, items: [...items, { id: newId(), zone, label }] };
  });
}

export async function removeClock(id: string): Promise<void> {
  await updateState<ClockState>(STATE, EMPTY, (state) => ({
    version: 1,
    seeded: true,
    items: (state.items ?? []).filter((item) => item.id !== id),
  }));
}

export async function moveClock(id: string, direction: -1 | 1): Promise<void> {
  await updateState<ClockState>(STATE, EMPTY, (state) => {
    const items = [...(state.items ?? [])];
    const index = items.findIndex((item) => item.id === id);
    const target = index + direction;
    if (index === -1 || target < 0 || target >= items.length) return { version: 1, seeded: true, items };
    [items[index], items[target]] = [items[target], items[index]];
    return { version: 1, seeded: true, items };
  });
}
