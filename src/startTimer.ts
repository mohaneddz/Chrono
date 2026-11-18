import { LaunchProps } from "@raycast/api";
import { makeContext } from "./lib/env";
import { parseTimerBody } from "./lib/intents";
import { announce, fail, perform } from "./lib/ui";

export default async function Command(props: LaunchProps<{ arguments: { duration: string; label?: string } }>) {
  const { duration, label } = props.arguments;
  const parsed = parseTimerBody(duration, makeContext())[0];
  if (!parsed) {
    await fail("Could not read that duration", "Try 25, 30 min, 1h30m, 90s or until 5pm");
    return;
  }
  try {
    const message = await perform({
      type: "startTimer",
      durationMs: parsed.durationMs,
      label: label?.trim() || parsed.label,
    });
    if (message) await announce(message);
  } catch (error) {
    await fail("Could not start the timer", String(error));
  }
}
