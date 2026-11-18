import type { RepeatSpec } from "./repeat";

export type ResultKind = "timer" | "reminder" | "stopwatch" | "zone" | "convert" | "date" | "countdown" | "math";

export type ResultAction =
  | { type: "startTimer"; durationMs: number; label: string }
  | { type: "setReminder"; dueAt: number; label: string; repeat?: RepeatSpec; alarm?: boolean }
  | { type: "startStopwatch"; label: string }
  | { type: "saveCountdown"; targetAt: number; label: string }
  | { type: "addClock"; zone: string; label: string }
  | { type: "copy" };

export interface QueryResult {
  id: string;
  kind: ResultKind;
  title: string;
  subtitle?: string;
  /** Text placed on the clipboard by the copy action. */
  copy: string;
  /** Higher scores sort first. */
  score: number;
  primary: ResultAction;
  /** Extra actions offered in the action panel, in order. */
  secondary?: ResultAction[];
  /** Other forms of the same answer the user can copy, such as an ISO date. */
  alternates?: Array<{ label: string; text: string }>;
  /** The result changes as time passes, so the UI refreshes it every second. */
  live?: boolean;
}

export interface ParseContext {
  /** Epoch milliseconds treated as the present. */
  now: number;
  /** IANA zone used for "local" time. */
  homeZone: string;
  hour12: boolean;
  /** Zone Windows Task Scheduler runs in. Recurring schedules use it. Defaults to the machine zone. */
  systemZone?: string;
}
