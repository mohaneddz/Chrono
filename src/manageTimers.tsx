import { Action, ActionPanel, Icon, List } from "@raycast/api";
import { AlertListItem } from "./components/AlertItem";
import { NewTimerForm } from "./components/forms";
import { isFinished, listAlerts } from "./lib/alerts";
import type { AlertItem } from "./lib/alerts";
import "./lib/env";
import { useNow, useStored } from "./lib/hooks";
import { shortcut } from "./lib/ui";

export default function Command() {
  const now = useNow(1000);
  const { data, isLoading, reload } = useStored(listAlerts, [] as AlertItem[]);
  const timers = data.filter((item) => item.kind === "timer");

  const running = timers
    .filter((t) => t.status === "running" && !isFinished(t, now))
    .sort((a, b) => (a.endsAt ?? 0) - (b.endsAt ?? 0));
  const paused = timers.filter((t) => t.status === "paused");
  const finished = timers.filter((t) => isFinished(t, now)).sort((a, b) => (b.endsAt ?? 0) - (a.endsAt ?? 0));

  return (
    <List isLoading={isLoading} navigationTitle="Active Timers" searchBarPlaceholder="Filter timers">
      <List.Section title="Running" subtitle={String(running.length)}>
        {running.map((item) => (
          <AlertListItem key={item.id} item={item} now={now} reload={reload} />
        ))}
      </List.Section>
      <List.Section title="Paused" subtitle={String(paused.length)}>
        {paused.map((item) => (
          <AlertListItem key={item.id} item={item} now={now} reload={reload} />
        ))}
      </List.Section>
      <List.Section title="Finished" subtitle={String(finished.length)}>
        {finished.map((item) => (
          <AlertListItem key={item.id} item={item} now={now} reload={reload} />
        ))}
      </List.Section>
      <List.EmptyView
        icon={Icon.Hourglass}
        title="No timers yet"
        description="Press Ctrl N to start one, or type timer 25 min in the Chrono command."
        actions={
          <ActionPanel>
            <Action.Push
              title="New Timer"
              icon={Icon.Plus}
              shortcut={shortcut("n")}
              target={<NewTimerForm onDone={reload} />}
            />
          </ActionPanel>
        }
      />
    </List>
  );
}
