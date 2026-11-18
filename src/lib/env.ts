import { environment, getPreferenceValues } from "@raycast/api";
import { configureAlerts } from "./alerts";
import { configureRoot } from "./root";
import type { AlertStyle } from "./scheduler";
import type { ParseContext } from "./types";
import { detectHour12, isValidZone, localZone } from "./zones";

export interface ChronoPreferences {
  alertStyle?: AlertStyle;
  timeFormat?: "system" | "12" | "24";
  homeZone?: string;
  closeOnStart?: boolean;
}

export function getPrefs(): ChronoPreferences {
  try {
    return getPreferenceValues<ChronoPreferences>();
  } catch {
    return {};
  }
}

configureRoot({ root: environment.supportPath, assets: environment.assetsPath });
configureAlerts({ style: () => getPrefs().alertStyle ?? "persistent" });

export function resolveHomeZone(): string {
  const configured = getPrefs().homeZone?.trim();
  if (configured && isValidZone(configured)) return configured;
  return localZone();
}

export function resolveHour12(): boolean {
  const format = getPrefs().timeFormat ?? "system";
  if (format === "12") return true;
  if (format === "24") return false;
  return detectHour12();
}

export function makeContext(now: number = Date.now()): ParseContext {
  return { now, homeZone: resolveHomeZone(), hour12: resolveHour12() };
}
