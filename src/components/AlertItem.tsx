import { Action, ActionPanel, Alert, Color, confirmAlert, Icon, List, showToast, Toast } from "@raycast/api";
import {
  addTime,
  cancelAlert,
  clearFinished,
  dueAt,
  isFinished,
  pauseTimer,
  remainingMs,
  renameAlert,
  rescheduleReminder,
  restartTimer,
  resumeTimer,
  snoozeAlert,
} from "../lib/alerts";
import type { AlertItem } from "../lib/alerts";
import { parseDateExpr } from "../lib/dateQuery";
import { describeRepeat } from "../lib/repeat";
import { formatClock, formatDuration, formatRelative } from "../lib/duration";
import { makeContext } from "../lib/env";
import { shortcut } from "../lib/ui";
import { calendarDayDiff, dayWord, formatTime, wallClock } from "../lib/zones";
import { NewReminderForm, NewTimerForm, RenameForm, RescheduleForm } from "./forms";

interface Props {
  item: AlertItem;
  now: number;
  reload: () => Promise<void>;
}

function progressIcon(fraction: number): Icon {
  if (fraction >= 0.875) return Icon.CircleProgress100;
  if (fraction >= 0.625) return Icon.CircleProgress75;
  if (fraction >= 0.375) return Icon.CircleProgress50;
  if (fraction >= 0.125) return Icon.CircleProgress25;
  return Icon.Circle;
}

function dueText(item: AlertItem): string {
  const ctx = makeContext();
  const due = dueAt(item, Date.now());
  const wall = wallClock(ctx.homeZone, due);
  const diff = calendarDayDiff(wallClock(ctx.homeZone, ctx.now), wall);
  const day = diff === 0 ? "Today" : dayWord(diff);
  return `${day} ${formatTime(wall, ctx.hour12)}`;
}

export function AlertListItem({ item, now, reload }: Props) {
  const finished = isFinished(item, now);
  const paused = item.status === "paused";
  const left = remainingMs(item, now);
  const isTimer = item.kind === "timer";
  const total = item.durationMs ?? 0;

  const title = item.label || (isTimer ? `${formatDuration(total, "short", { maxParts: 3 })} timer` : "Reminder");
  let icon: List.Item.Props["icon"];
  let subtitle = "";
  let accessory: List.Item.Accessory;

  if (finished) {
    icon = { source: Icon.CheckCircle, tintColor: Color.Green };
    subtitle = isTimer ? formatDuration(total, "short", { maxParts: 3 }) : dueText(item);
    accessory = {
      text: {
        value: `${isTimer ? "Finished" : "Fired"} ${formatRelative((item.endsAt ?? now) - now)}`,
        color: Color.Green,
      },
    };
  } else if (paused) {
    icon = { source: Icon.Pause, tintColor: Color.Orange };
    subtitle = `Paused of ${formatDuration(total, "short", { maxParts: 3 })}`;
    accessory = { text: { value: formatClock(left), color: Color.Orange }, tooltip: "Paused" };
  } else if (isTimer) {
    const fraction = total > 0 ? 1 - left / total : 0;
    icon = { source: progressIcon(fraction), tintColor: left < 60_000 ? Color.Orange : Color.Blue };
    subtitle = `Ends ${dueText(item)}`;
    accessory = { text: { value: formatClock(left), color: left < 60_000 ? Color.Orange : Color.PrimaryText } };
  } else if (item.repeat) {
    icon = { source: Icon.Repeat, tintColor: item.style === "alarm" ? Color.Red : Color.Purple };
    subtitle = describeRepeat(item.repeat, makeContext().hour12);
    accessory = { text: `next ${formatRelative(left)}` };
  } else {
    icon = {
      source: item.style === "alarm" ? Icon.Alarm : Icon.Bell,
      tintColor: item.style === "alarm" ? Color.Red : Color.Orange,
    };
    subtitle = dueText(item);
    accessory = { text: formatRelative(left) };
  }

  async function run(label: string, work: () => Promise<unknown>) {
    try {
      await work();
      await reload();
      await showToast({ style: Toast.Style.Success, title: label });
    } catch (error) {
      await showToast({ style: Toast.Style.Failure, title: "That did not work", message: String(error) });
    }
  }

  const tomorrowMorning = () => parseDateExpr("tomorrow 9am", makeContext())?.instant ?? now + 86_400_000;

  const addTimeMenu = (
    <ActionPanel.Submenu title="Add Time" icon={Icon.Plus} shortcut={shortcut("t")}>
      {[
        ["1 minute", 60_000],
        ["5 minutes", 300_000],
        ["10 minutes", 600_000],
        ["30 minutes", 1_800_000],
        ["1 hour", 3_600_000],
      ].map(([name, ms]) => (
        <Action
          key={String(name)}
          title={`Add ${name}`}
          onAction={() => run(`Added ${name}`, () => addTime(item.id, Number(ms)))}
        />
      ))}
    </ActionPanel.Submenu>
  );

  const snoozeMenu = (
    <ActionPanel.Submenu title="Snooze" icon={Icon.Clock} shortcut={shortcut("s")}>
      {[
        ["5 minutes", 300_000],
        ["15 minutes", 900_000],
        ["1 hour", 3_600_000],
        ["3 hours", 10_800_000],
      ].map(([name, ms]) => (
        <Action
          key={String(name)}
          title={`Snooze ${name}`}
          onAction={() => run(`Snoozed ${name}`, () => snoozeAlert(item.id, Number(ms)))}
        />
      ))}
      <Action
        title="Snooze Until Tomorrow 9:00"
        onAction={() => run("Snoozed until tomorrow", () => snoozeAlert(item.id, tomorrowMorning() - Date.now()))}
      />
    </ActionPanel.Submenu>
  );

  const primary = (() => {
    if (finished && isTimer)
      return (
        <Action
          title="Restart Timer"
          icon={Icon.ArrowClockwise}
          onAction={() => run("Timer restarted", () => restartTimer(item.id))}
        />
      );
    if (finished)
      return (
        <Action
          title="Snooze 10 Minutes"
          icon={Icon.Clock}
          onAction={() => run("Snoozed 10 minutes", () => snoozeAlert(item.id, 600_000))}
        />
      );
    if (paused)
      return (
        <Action title="Resume Timer" icon={Icon.Play} onAction={() => run("Resumed", () => resumeTimer(item.id))} />
      );
    if (isTimer)
      return <Action title="Pause Timer" icon={Icon.Pause} onAction={() => run("Paused", () => pauseTimer(item.id))} />;
    if (item.repeat) {
      return (
        <Action.Push
          title="Rename"
          icon={Icon.Pencil}
          target={
            <RenameForm
              current={item.label}
              title="Rename"
              onSubmit={async (label) => {
                await renameAlert(item.id, label);
                await reload();
              }}
            />
          }
        />
      );
    }
    return (
      <Action.Push
        title="Reschedule"
        icon={Icon.Clock}
        target={
          <RescheduleForm
            initial={item.label}
            onSubmit={async (dueAt) => {
              await rescheduleReminder(item.id, dueAt);
              await reload();
            }}
          />
        }
      />
    );
  })();

  return (
    <List.Item
      id={item.id}
      icon={icon}
      title={title}
      subtitle={subtitle}
      accessories={[accessory]}
      keywords={[item.kind, item.label]}
      actions={
        <ActionPanel>
          <ActionPanel.Section>
            {primary}
            {isTimer && !finished && addTimeMenu}
            {isTimer && finished && (
              <Action
                title="Add 5 Minutes"
                icon={Icon.Plus}
                onAction={() => run("Added 5 minutes", () => addTime(item.id, 300_000))}
              />
            )}
            {!isTimer && !item.repeat && snoozeMenu}
            {!isTimer && finished && (
              <Action.Push
                title="Reschedule"
                icon={Icon.Clock}
                shortcut={shortcut("r")}
                target={
                  <RescheduleForm
                    initial={item.label}
                    onSubmit={async (dueAt) => {
                      await rescheduleReminder(item.id, dueAt);
                      await reload();
                    }}
                  />
                }
              />
            )}
          </ActionPanel.Section>
          <ActionPanel.Section>
            <Action.Push
              title="Rename"
              icon={Icon.Pencil}
              shortcut={shortcut("e")}
              target={
                <RenameForm
                  current={item.label}
                  title="Rename"
                  onSubmit={async (label) => {
                    await renameAlert(item.id, label);
                    await reload();
                  }}
                />
              }
            />
            <Action.Push
              title="New Timer"
              icon={Icon.Hourglass}
              shortcut={shortcut("n")}
              target={<NewTimerForm onDone={reload} />}
            />
            <Action.Push
              title="New Reminder"
              icon={Icon.Bell}
              shortcut={shortcut("n", true)}
              target={<NewReminderForm onDone={reload} />}
            />
          </ActionPanel.Section>
          <ActionPanel.Section>
            <Action
              title={finished ? "Dismiss" : isTimer ? "Cancel Timer" : "Cancel Reminder"}
              icon={Icon.Trash}
              style={Action.Style.Destructive}
              shortcut={shortcut("x")}
              onAction={() => run(finished ? "Dismissed" : "Cancelled", () => cancelAlert(item.id))}
            />
            <Action
              title="Clear Finished"
              icon={Icon.XMarkCircle}
              style={Action.Style.Destructive}
              onAction={async () => {
                if (
                  await confirmAlert({
                    title: "Clear all finished timers and reminders?",
                    primaryAction: { title: "Clear", style: Alert.ActionStyle.Destructive },
                  })
                ) {
                  await run("Cleared finished", clearFinished);
                }
              }}
            />
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}
