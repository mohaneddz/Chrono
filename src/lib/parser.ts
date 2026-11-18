import { parseUnitConversion } from "./convert";
import { parseDateQuery } from "./dateQuery";
import { parseStopwatchQuery, parseTimerQuery } from "./intents";
import { GUESSED_REMINDER_SCORE, parseReminderQuery } from "./reminders";
import type { ParseContext, QueryResult } from "./types";
import { parseZoneQuery } from "./zoneQuery";

const RELATIVE_WORDS = /\b(?:from\s+now|ago|later|hence)\b/i;

/** Turns whatever the user typed into ranked, ready to run results. */
export function parseQuery(input: string, ctx: ParseContext): QueryResult[] {
  const text = input.trim().replace(/\s+/g, " ");
  if (!text) return [];

  const groups: QueryResult[][] = [
    parseStopwatchQuery(text),
    parseReminderQuery(text, ctx),
    RELATIVE_WORDS.test(text) ? [] : parseTimerQuery(text, ctx),
    parseUnitConversion(text),
    parseZoneQuery(text, ctx),
    parseDateQuery(text, ctx),
  ];

  const seen = new Set<string>();
  const merged: QueryResult[] = [];
  for (const result of groups.flat()) {
    if (seen.has(result.id)) continue;
    seen.add(result.id);
    merged.push(result);
  }
  // A reminder guessed from "label plus time" only shows when nothing more specific matched.
  const specific = merged.some((r) => !(r.kind === "reminder" && r.score <= GUESSED_REMINDER_SCORE));
  const kept = specific ? merged.filter((r) => !(r.kind === "reminder" && r.score <= GUESSED_REMINDER_SCORE)) : merged;
  return kept
    .map((result, index) => ({ result, index }))
    .sort((a, b) => b.result.score - a.result.score || a.index - b.index)
    .map((entry) => entry.result);
}
