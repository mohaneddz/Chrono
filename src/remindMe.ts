import { LaunchProps } from "@raycast/api";
import { makeContext } from "./lib/env";
import { parseReminderBody } from "./lib/intents";
import { announce, fail, perform } from "./lib/ui";

export default async function Command(props: LaunchProps<{ arguments: { reminder: string } }>) {
  const ctx = makeContext();
  const text = props.arguments.reminder.replace(/^(?:remind(?:er)?\s+me|remind)\s+/i, "");
  const parsed = parseReminderBody(text, ctx);
  if (!parsed) {
    await fail("Add a time", "Try: in 2 hours to call mom, or tomorrow at 9am send the invoice");
    return;
  }
  if (parsed.dueAt <= ctx.now) {
    await fail("That time has already passed");
    return;
  }
  try {
    const message = await perform({ type: "setReminder", dueAt: parsed.dueAt, label: parsed.label || "Reminder" });
    if (message) await announce(message);
  } catch (error) {
    await fail("Could not set the reminder", String(error));
  }
}
