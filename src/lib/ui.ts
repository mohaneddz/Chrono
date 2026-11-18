import { Color, Icon, Keyboard, showHUD, showToast, Toast } from "@raycast/api";
import { setReminder, startTimer } from "./alerts";
import { addClock } from "./clocks";
import { addCountdown } from "./countdowns";
import { formatDuration } from "./duration";
import { describeRepeat } from "./repeat";
import { getPrefs, resolveHomeZone, resolveHour12 } from "./env";
import { startStopwatch } from "./stopwatches";
import type { ResultAction, ResultKind } from "./types";
import { formatTime, wallClock } from "./zones";

type KeyEquivalent = Keyboard.KeyEquivalent;

/** Control based shortcut that is explicit about both platforms, as Raycast asks for ambiguous modifiers. */
export function shortcut(key: KeyEquivalent, withShift = false): Keyboard.Shortcut {
  return {
    macOS: { modifiers: withShift ? ["cmd", "shift"] : ["cmd"], key },
    Windows: { modifiers: withShift ? ["ctrl", "shift"] : ["ctrl"], key },
  } as Keyboard.Shortcut;
}

export const KIND_ICON: Record<ResultKind, { source: Icon; tintColor: Color }> = {
  timer: { source: Icon.Hourglass, tintColor: Color.Blue },
  reminder: { source: Icon.Bell, tintColor: Color.Orange },
  stopwatch: { source: Icon.Stopwatch, tintColor: Color.Green },
  zone: { source: Icon.Globe, tintColor: Color.Purple },
  convert: { source: Icon.ArrowClockwise, tintColor: Color.Magenta },
  date: { source: Icon.Calendar, tintColor: Color.Red },
  countdown: { source: Icon.Flag, tintColor: Color.Yellow },
  math: { source: Icon.Calculator, tintColor: Color.Blue },
};

export const KIND_LABEL: Record<ResultKind, string> = {
  timer: "Timer",
  reminder: "Reminder",
  stopwatch: "Stopwatch",
  zone: "Time Zone",
  convert: "Conversion",
  date: "Date",
  countdown: "Countdown",
  math: "Time Math",
};

export function actionTitle(action: ResultAction): string {
  switch (action.type) {
    case "startTimer":
      return "Start Timer";
    case "setReminder":
      return "Set Reminder";
    case "startStopwatch":
      return "Start Stopwatch";
    case "saveCountdown":
      return "Save as Countdown";
    case "addClock":
      return `Add ${action.label} to World Clocks`;
    case "copy":
      return "Copy Result";
  }
}

export function actionIcon(action: ResultAction): Icon {
  switch (action.type) {
    case "startTimer":
      return Icon.Play;
    case "setReminder":
      return Icon.Bell;
    case "startStopwatch":
      return Icon.Stopwatch;
    case "saveCountdown":
      return Icon.Flag;
    case "addClock":
      return Icon.Globe;
    case "copy":
      return Icon.CopyClipboard;
  }
}

/** Shows the confirmation. Closes the Raycast window when the preference asks for it. */
export async function announce(message: string, options: { keepOpen?: boolean } = {}): Promise<void> {
  const closeOnStart = getPrefs().closeOnStart ?? true;
  if (closeOnStart && !options.keepOpen) {
    try {
      await showHUD(message);
      return;
    } catch {
      // Fall through to a toast if the HUD is unavailable.
    }
  }
  await showToast({ style: Toast.Style.Success, title: message });
}

export async function fail(title: string, message?: string): Promise<void> {
  await showToast({ style: Toast.Style.Failure, title, message });
}

/** Runs an action and returns the confirmation text, or null for pure copy actions. */
export async function perform(action: ResultAction): Promise<string | null> {
  const hour12 = resolveHour12();
  const zone = resolveHomeZone();
  switch (action.type) {
    case "startTimer": {
      const item = await startTimer({ durationMs: action.durationMs, label: action.label });
      const ends = formatTime(wallClock(zone, item.endsAt ?? Date.now()), hour12);
      return `Timer started · ${formatDuration(action.durationMs, "long", { maxParts: 3 })} · ends ${ends}`;
    }
    case "setReminder": {
      const item = await setReminder({
        dueAt: action.dueAt,
        label: action.label,
        repeat: action.repeat,
        alarm: action.alarm,
      });
      if (action.repeat)
        return `${action.alarm ? "Alarm" : "Repeating reminder"} set · ${item.label} · ${describeRepeat(action.repeat, hour12)}`;
      const wall = wallClock(zone, item.endsAt ?? Date.now());
      const today = wallClock(zone, Date.now());
      const sameDay = wall.year === today.year && wall.month === today.month && wall.day === today.day;
      const when = `${sameDay ? "" : `${wall.month}/${wall.day} `}${formatTime(wall, hour12)}`;
      return `${action.alarm ? "Alarm" : "Reminder"} set · ${item.label} · ${when}`;
    }
    case "startStopwatch": {
      await startStopwatch(action.label);
      return "Stopwatch started";
    }
    case "saveCountdown": {
      const wall = wallClock(zone, action.targetAt);
      const isMidnight = wall.hour === 0 && wall.minute === 0 && wall.second === 0;
      await addCountdown({
        label: action.label,
        targetAt: action.targetAt,
        notify: true,
        notifyAt: isMidnight ? action.targetAt + 9 * 3_600_000 : action.targetAt,
      });
      return `Countdown saved · ${action.label}`;
    }
    case "addClock": {
      await addClock(action.zone, action.label);
      return `Added ${action.label} to World Clocks`;
    }
    case "copy":
      return null;
  }
}
