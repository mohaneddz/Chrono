import { Action, ActionPanel, Icon, List } from "@raycast/api";
import { AlertListItem } from "./components/AlertItem";
import { NewReminderForm } from "./components/forms";
import { dueAt, isFinished, listAlerts } from "./lib/alerts";
import type { AlertItem } from "./lib/alerts";
import "./lib/env";
import { useNow, useStored } from "./lib/hooks";
import { shortcut } from "./lib/ui";

export default function Command() {
  const now = useNow(1000);
  const { data, isLoading, reload } = useStored(listAlerts, [] as AlertItem[]);
  const reminders = data.filter((item) => item.kind === "reminder");

  const upcoming = reminders.filter((r) => !isFinished(r, now)).sort((a, b) => dueAt(a, now) - dueAt(b, now));
  const fired = reminders.filter((r) => isFinished(r, now)).sort((a, b) => (b.endsAt ?? 0) - (a.endsAt ?? 0));

  return (
    <List isLoading={isLoading} navigationTitle="Upcoming Reminders" searchBarPlaceholder="Filter reminders">
      <List.Section title="Upcoming" subtitle={String(upcoming.length)}>
        {upcoming.map((item) => (
          <AlertListItem key={item.id} item={item} now={now} reload={reload} />
        ))}
      </List.Section>
      <List.Section title="Recently Fired" subtitle={String(fired.length)}>
        {fired.map((item) => (
          <AlertListItem key={item.id} item={item} now={now} reload={reload} />
        ))}
      </List.Section>
      <List.EmptyView
        icon={Icon.Bell}
        title="No reminders scheduled"
        description="Press Ctrl N, or type remind me in 2 hours to call mom in the Chrono command."
        actions={
          <ActionPanel>
            <Action.Push
              title="New Reminder"
              icon={Icon.Plus}
              shortcut={shortcut("n")}
              target={<NewReminderForm onDone={reload} />}
            />
          </ActionPanel>
        }
      />
    </List>
  );
}
