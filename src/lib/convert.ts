import {
  formatDuration,
  formatNumber,
  parseWholeDuration,
  plainNumber,
  resolveUnit,
  UNIT_MS,
  unitLabel,
} from "./duration";
import type { UnitKey } from "./duration";
import type { QueryResult } from "./types";

const CONNECTOR = /^(.+?)\s+(?:to|in|into|as|=|->|→)\s+(.+)$/i;
const HOW_MANY = /^(?:how\s+many\s+)?([a-z]+)\s+(?:are\s+|is\s+)?(?:in|inside|within|per)\s+(.+)$/i;

type Target = { kind: "unit"; unit: UnitKey } | { kind: "clock" } | { kind: "breakdown"; units: UnitKey[] };

const ORDER: UnitKey[] = ["y", "mo", "w", "d", "h", "min", "s", "ms"];

function parseTarget(text: string): Target | null {
  const cleaned = text.trim().toLowerCase().replace(/\.$/, "");
  if (/^(?:hms|h:m:s|hh:mm:ss|clock|stopwatch)$/.test(cleaned)) return { kind: "clock" };
  const single = resolveUnit(cleaned);
  if (single) return { kind: "unit", unit: single };

  const words = cleaned.split(/\s*(?:,|and|&|\s)\s*/).filter(Boolean);
  if (words.length >= 2) {
    const units: UnitKey[] = [];
    for (const word of words) {
      const unit = resolveUnit(word);
      if (!unit) return null;
      units.push(unit);
    }
    const unique = [...new Set(units)].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    if (unique.length >= 2) return { kind: "breakdown", units: unique };
  }
  return null;
}

function approximates(...units: UnitKey[]): boolean {
  return units.some((unit) => unit === "mo" || unit === "y");
}

function breakdownText(ms: number, units: UnitKey[]): string {
  let remaining = ms;
  const parts: string[] = [];
  units.forEach((unit, index) => {
    const size = UNIT_MS[unit];
    const isLast = index === units.length - 1;
    if (isLast) {
      const value = remaining / size;
      parts.push(`${formatNumber(value, 4)} ${unitLabel(unit, value)}`);
    } else {
      const whole = Math.floor(remaining / size + 1e-9);
      remaining -= whole * size;
      parts.push(`${formatNumber(whole)} ${unitLabel(unit, whole)}`);
    }
  });
  return parts.join(" ");
}

function clockText(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${hours}:${pad(minutes)}:${pad(seconds)}`;
}

function build(sourceText: string, sourceMs: number, target: Target): QueryResult | null {
  let title: string;
  let copy: string;
  let note = "";
  if (target.kind === "unit") {
    const value = sourceMs / UNIT_MS[target.unit];
    title = `${formatNumber(value)} ${unitLabel(target.unit, value)}`;
    copy = `${plainNumber(value)} ${unitLabel(target.unit, value)}`;
    if (approximates(target.unit)) note = " · month = 30.44 days, year = 365.25 days";
  } else if (target.kind === "clock") {
    title = clockText(sourceMs);
    copy = title;
  } else {
    title = breakdownText(sourceMs, target.units);
    copy = title;
    if (approximates(...target.units)) note = " · month = 30.44 days, year = 365.25 days";
  }
  return {
    id: `convert:${sourceText}:${title}`,
    kind: "convert",
    title,
    subtitle: `${sourceText} = ${title}${note}`,
    copy,
    score: 90,
    primary: { type: "copy" },
    secondary:
      sourceMs >= 1000 && sourceMs <= 7 * 86_400_000
        ? [{ type: "startTimer", durationMs: sourceMs, label: "" }]
        : undefined,
  };
}

/** Handles "90 min to hours", "2.5h in minutes", "5000 s to hms", "how many minutes in 3 hours". */
export function parseUnitConversion(input: string): QueryResult[] {
  const text = input.trim();
  const results: QueryResult[] = [];

  const connector = CONNECTOR.exec(text);
  if (connector) {
    const target = parseTarget(connector[2]);
    const sourceMs = parseWholeDuration(connector[1], { colon: "hm" });
    if (target && sourceMs !== null) {
      const result = build(`${formatSource(connector[1], sourceMs)}`, sourceMs, target);
      if (result) results.push(result);
      if (target.kind === "unit" && sourceMs >= 1000) {
        const detail = formatDuration(sourceMs, "long");
        if (detail !== results[0]?.title && sourceMs >= 60_000) {
          results.push({
            id: `convert:detail:${text}`,
            kind: "convert",
            title: detail,
            subtitle: `${formatSource(connector[1], sourceMs)} in days, hours, minutes and seconds`,
            copy: detail,
            score: 60,
            primary: { type: "copy" },
          });
        }
      }
    }
    if (results.length > 0) return results;
  }

  const howMany = HOW_MANY.exec(text);
  if (howMany) {
    const unit = resolveUnit(howMany[1]);
    const sourceMs = parseWholeDuration(howMany[2], { colon: "hm" });
    if (unit && sourceMs !== null) {
      const result = build(formatSource(howMany[2], sourceMs), sourceMs, { kind: "unit", unit });
      if (result) results.push(result);
    }
  }
  return results;
}

function formatSource(raw: string, ms: number): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  return cleaned.length > 0 && cleaned.length < 40 ? cleaned : formatDuration(ms, "short");
}
