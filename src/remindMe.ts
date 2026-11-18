import { LaunchProps } from "@raycast/api";
import { makeContext } from "./lib/env";
import { parseReminderText } from "./lib/reminders";
import { announce, fail, perform } from "./lib/ui";

export default async function Command(props: LaunchProps<{ arguments: { reminder: string } }>) {
  const ctx = makeContext();
  const { parsed } = parseReminderText(props.arguments.reminder, ctx);
  if (!parsed) {
    await fail("Add a time", "Try: in 2 hours to call mom, every weekday at 8am stand up, alarm 7am");
    return;
  }
  if (parsed.error) {
    await fail(parsed.error);
    return;
  }
  if (parsed.dueAt <= ctx.now) {
    await fail("That time has already passed");
    return;
  }
  try {
    const message = await perform({
      type: "setReminder",
      dueAt: parsed.dueAt,
      label: parsed.label || (parsed.alarm ? "Alarm" : "Reminder"),
      repeat: parsed.repeat,
      alarm: parsed.alarm,
    });
    if (message) await announce(message);
  } catch (error) {
    await fail("Could not set the reminder", String(error));
  }
}
