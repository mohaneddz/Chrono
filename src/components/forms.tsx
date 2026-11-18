import { Action, ActionPanel, Form, Icon, showToast, Toast, useNavigation } from "@raycast/api";
import { useMemo, useState } from "react";
import { addCountdown } from "../lib/countdowns";
import { parseDateExpr } from "../lib/dateQuery";
import { formatDuration } from "../lib/duration";
import { makeContext } from "../lib/env";
import { parseTimerBody } from "../lib/intents";
import { parseReminderBody, parseReminderText } from "../lib/reminders";
import { describeRepeat } from "../lib/repeat";
import { announce, fail, perform } from "../lib/ui";
import { formatDateLong, formatTime, wallClock } from "../lib/zones";

interface FormProps {
  onDone?: () => void | Promise<void>;
  initialLabel?: string;
}

function describeWhen(instant: number): string {
  const ctx = makeContext();
  const wall = wallClock(ctx.homeZone, instant);
  return `${formatDateLong(wall)} at ${formatTime(wall, ctx.hour12)}`;
}

export function NewTimerForm({ onDone }: FormProps) {
  const { pop } = useNavigation();
  const [when, setWhen] = useState("");
  const [label, setLabel] = useState("");

  const parsed = useMemo(() => (when.trim() ? parseTimerBody(when, makeContext())[0] : null), [when]);

  async function submit() {
    if (!parsed) {
      await fail("Could not read that duration", "Try 25 min, 1h30m, 90s or until 5pm");
      return;
    }
    const message = await perform({
      type: "startTimer",
      durationMs: parsed.durationMs,
      label: label.trim() || parsed.label,
    });
    await onDone?.();
    pop();
    if (message) await announce(message, { keepOpen: true });
  }

  return (
    <Form
      navigationTitle="New Timer"
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Start Timer" icon={Icon.Play} onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="when"
        title="Duration"
        placeholder="25 min, 1h30m, 90s, until 5pm"
        value={when}
        onChange={setWhen}
        autoFocus
      />
      <Form.TextField id="label" title="Label" placeholder="Optional" value={label} onChange={setLabel} />
      <Form.Description
        title="Preview"
        text={
          parsed
            ? `${formatDuration(parsed.durationMs, "long", { maxParts: 3 })}${parsed.label && !label ? ` · ${parsed.label}` : ""}`
            : when.trim()
              ? "Not recognized yet"
              : "Type a duration"
        }
      />
    </Form>
  );
}

export function NewReminderForm({ onDone, initialLabel }: FormProps) {
  const { pop } = useNavigation();
  const [text, setText] = useState(initialLabel ?? "");

  const parsed = useMemo(() => (text.trim() ? parseReminderText(text, makeContext()).parsed : null), [text]);

  async function submit() {
    if (!parsed) {
      await fail("Add a time", "Try: in 2 hours to call mom, every weekday at 8am stand up, alarm 7am");
      return;
    }
    if (parsed.error) {
      await fail(parsed.error);
      return;
    }
    if (parsed.dueAt <= Date.now()) {
      await fail("That time has already passed");
      return;
    }
    const message = await perform({
      type: "setReminder",
      dueAt: parsed.dueAt,
      label: parsed.label || (parsed.alarm ? "Alarm" : "Reminder"),
      repeat: parsed.repeat,
      alarm: parsed.alarm,
    });
    await onDone?.();
    pop();
    if (message) await announce(message, { keepOpen: true });
  }

  return (
    <Form
      navigationTitle="New Reminder"
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Set Reminder" icon={Icon.Bell} onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="text"
        title="Reminder"
        placeholder="in 2 hours to call mom, every weekday 8am, alarm 7am"
        value={text}
        onChange={setText}
        autoFocus
      />
      <Form.Description
        title="Preview"
        text={
          parsed?.error
            ? parsed.error
            : parsed
              ? `${parsed.label || (parsed.alarm ? "Alarm" : "Reminder")} · ${
                  parsed.repeat
                    ? `${describeRepeat(parsed.repeat, makeContext().hour12)}, first ${describeWhen(parsed.dueAt)}`
                    : describeWhen(parsed.dueAt)
                }${parsed.defaulted && !parsed.repeat ? " (9:00 by default)" : ""}`
              : text.trim()
                ? "Add a time, like in 2 hours or tomorrow at 9am"
                : "Describe what and when"
        }
      />
    </Form>
  );
}

export function RescheduleForm({ initial, onSubmit }: { initial: string; onSubmit: (dueAt: number) => Promise<void> }) {
  const { pop } = useNavigation();
  const [text, setText] = useState("");
  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    const ctx = makeContext();
    const expr = parseDateExpr(text, ctx);
    if (expr && expr.instant > ctx.now) return expr.instant;
    const reminder = parseReminderBody(text, ctx);
    return reminder && reminder.dueAt > ctx.now ? reminder.dueAt : null;
  }, [text]);

  return (
    <Form
      navigationTitle="Reschedule"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Reschedule"
            icon={Icon.Clock}
            onSubmit={async () => {
              if (parsed === null) {
                await fail("Could not read that time");
                return;
              }
              await onSubmit(parsed);
              pop();
              await showToast({ style: Toast.Style.Success, title: "Rescheduled", message: describeWhen(parsed) });
            }}
          />
        </ActionPanel>
      }
    >
      <Form.Description title="Reminder" text={initial} />
      <Form.TextField
        id="text"
        title="New Time"
        placeholder="in 30 min, tomorrow 9am, friday 3pm"
        value={text}
        onChange={setText}
        autoFocus
      />
      <Form.Description
        title="Preview"
        text={parsed !== null ? describeWhen(parsed) : text.trim() ? "Not recognized yet" : "Type a new time"}
      />
    </Form>
  );
}

export function RenameForm({
  current,
  title,
  onSubmit,
}: {
  current: string;
  title: string;
  onSubmit: (label: string) => Promise<void>;
}) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle={title}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save"
            icon={Icon.Pencil}
            onSubmit={async (values: { label: string }) => {
              await onSubmit(values.label);
              pop();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField id="label" title="Name" defaultValue={current} autoFocus />
    </Form>
  );
}

export function NewCountdownForm({ onDone }: FormProps) {
  const { pop } = useNavigation();
  const [label, setLabel] = useState("");
  const [when, setWhen] = useState("");
  const [notify, setNotify] = useState(true);
  const target = useMemo(() => {
    if (!when.trim()) return null;
    return parseDateExpr(when, makeContext());
  }, [when]);

  return (
    <Form
      navigationTitle="New Countdown"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save Countdown"
            icon={Icon.Flag}
            onSubmit={async () => {
              if (!target) {
                await fail("Could not read that date", "Try dec 25, 2027-01-01, next friday 5pm or christmas");
                return;
              }
              const wall = wallClock(makeContext().homeZone, target.instant);
              const midnight = wall.hour === 0 && wall.minute === 0;
              await addCountdown({
                label: label.trim() || target.name || "Countdown",
                targetAt: target.instant,
                notify,
                notifyAt: midnight ? target.instant + 9 * 3_600_000 : target.instant,
              });
              await onDone?.();
              pop();
              await showToast({ style: Toast.Style.Success, title: "Countdown saved" });
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField id="label" title="Name" placeholder="Launch day" value={label} onChange={setLabel} autoFocus />
      <Form.TextField
        id="when"
        title="Date"
        placeholder="dec 25, 2027-01-01, next friday 5pm"
        value={when}
        onChange={setWhen}
      />
      <Form.Description
        title="Preview"
        text={target ? describeWhen(target.instant) : when.trim() ? "Not recognized yet" : "Type a date or time"}
      />
      <Form.Checkbox id="notify" label="Alert me when it arrives" value={notify} onChange={setNotify} />
    </Form>
  );
}
