const LABEL_NOISE_LEADING =
  /^(?:for|called|named|labell?ed|titled|to|that|about|of|with|me|and|then|please|starting|from|at|on|in|by|this)(?:\s+|$)/i;
const LABEL_NOISE_TRAILING =
  /(?:^|\s+)(?:for|called|named|in|at|on|by|to|that|of|and|then|starting|from|every|each|after|within)$/i;

/** Tidies what is left of a sentence once the time has been taken out, so it can be used as a label. */
export function cleanLabel(text: string): string {
  let label = text.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 5; i++) {
    const next = label
      .replace(LABEL_NOISE_LEADING, "")
      .replace(LABEL_NOISE_TRAILING, "")
      .replace(/^[\s,;:.\-–]+|[\s,;:.\-–]+$/g, "");
    if (next === label) break;
    label = next;
  }
  label = label.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : "";
}
