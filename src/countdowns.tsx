import { Action, ActionPanel, Alert, Color, confirmAlert, Icon, List, showToast, Toast } from "@raycast/api";
import { NewCountdownForm, RenameForm } from "./components/forms";
import { listCountdowns, removeCountdown, renameCountdown } from "./lib/countdowns";
import type { CountdownItem } from "./lib/countdowns";
import { formatClock, formatDuration } from "./lib/duration";
import { makeContext } from "./lib/env";
import { useNow, useStored } from "./lib/hooks";
import { shortcut } from "./lib/ui";
import { formatDateLong, formatTime, wallClock } from "./lib/zones";

export default function Command() {
  const ctx = makeContext();
  const now = useNow(1000);
  const { data, isLoading, reload } = useStored(listCountdowns, [] as CountdownItem[]);

  const upcoming = data.filter((c) => c.targetAt > now);
  const passed = data.filter((c) => c.targetAt <= now).reverse();

  const row = (item: CountdownItem) => {
    const delta = item.targetAt - now;
    const wall = wallClock(ctx.homeZone, item.targetAt);
    const hasTime = wall.hour !== 0 || wall.minute !== 0;
    const days = Math.floor(Math.abs(delta) / 86_400_000);
    const text =
      delta > 0
        ? days >= 2
          ? `${days} days`
          : formatClock(delta)
        : `${formatDuration(Math.abs(delta), "long", { maxParts: 2 })} ago`;
    return (
      <List.Item
        key={item.id}
        id={item.id}
        icon={{ source: delta > 0 ? Icon.Flag : Icon.CheckCircle, tintColor: delta > 0 ? Color.Yellow : Color.Green }}
        title={item.label}
        subtitle={`${formatDateLong(wall)}${hasTime ? ` · ${formatTime(wall, ctx.hour12)}` : ""}`}
        accessories={[
          { text: { value: text, color: delta > 0 && delta < 86_400_000 ? Color.Orange : Color.PrimaryText } },
          ...(item.notify && delta > 0 ? [{ icon: Icon.Bell, tooltip: "Alerts when it arrives" }] : []),
        ]}
        actions={
          <ActionPanel>
            <ActionPanel.Section>
              <Action.CopyToClipboard
                title="Copy Time Left"
                content={
                  delta > 0
                    ? `${formatDuration(delta, "long", { maxParts: 3 })} until ${item.label}`
                    : `${item.label} was ${text}`
                }
              />
              <Action.Push
                title="New Countdown"
                icon={Icon.Plus}
                shortcut={shortcut("n")}
                target={<NewCountdownForm onDone={reload} />}
              />
              <Action.Push
                title="Rename"
                icon={Icon.Pencil}
                shortcut={shortcut("e")}
                target={
                  <RenameForm
                    current={item.label}
                    title="Rename Countdown"
                    onSubmit={async (label) => {
                      await renameCountdown(item.id, label);
                      await reload();
                    }}
                  />
                }
              />
            </ActionPanel.Section>
            <ActionPanel.Section>
              <Action
                title="Delete Countdown"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={shortcut("x")}
                onAction={async () => {
                  if (
                    await confirmAlert({
                      title: `Delete ${item.label}?`,
                      primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
                    })
                  ) {
                    await removeCountdown(item.id);
                    await reload();
                    await showToast({ style: Toast.Style.Success, title: "Countdown deleted" });
                  }
                }}
              />
            </ActionPanel.Section>
          </ActionPanel>
        }
      />
    );
  };

  return (
    <List isLoading={isLoading} navigationTitle="Countdowns" searchBarPlaceholder="Filter countdowns">
      <List.Section title="Coming Up" subtitle={String(upcoming.length)}>
        {upcoming.map(row)}
      </List.Section>
      <List.Section title="Passed" subtitle={String(passed.length)}>
        {passed.map(row)}
      </List.Section>
      <List.EmptyView
        icon={Icon.Flag}
        title="No countdowns yet"
        description="Save one here, or type days until dec 25 in the Chrono command."
        actions={
          <ActionPanel>
            <Action.Push
              title="New Countdown"
              icon={Icon.Plus}
              shortcut={shortcut("n")}
              target={<NewCountdownForm onDone={reload} />}
            />
          </ActionPanel>
        }
      />
    </List>
  );
}
