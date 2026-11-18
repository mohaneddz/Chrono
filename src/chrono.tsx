import { Action, ActionPanel, Color, Icon, LaunchProps, LaunchType, launchCommand, List } from "@raycast/api";
import { useEffect, useMemo, useState } from "react";
import { AlertListItem } from "./components/AlertItem";
import { NewReminderForm, NewTimerForm } from "./components/forms";
import { dueAt, isFinished, listAlerts, syncAlerts } from "./lib/alerts";
import type { AlertItem } from "./lib/alerts";
import { formatStopwatch } from "./lib/duration";
import { makeContext } from "./lib/env";
import { useNow, useStored } from "./lib/hooks";
import { parseQuery } from "./lib/parser";
import { elapsedMs, listStopwatches } from "./lib/stopwatches";
import type { StopwatchItem } from "./lib/stopwatches";
import type { QueryResult, ResultAction } from "./lib/types";
import { actionIcon, actionTitle, announce, fail, KIND_ICON, KIND_LABEL, perform, shortcut } from "./lib/ui";

const EXAMPLES: Array<{ text: string; hint: string; icon: Icon }> = [
  { text: "timer 25 min", hint: "Start a timer", icon: Icon.Hourglass },
  { text: "remind me in 2 hours to call mom", hint: "Schedule a reminder", icon: Icon.Bell },
  { text: "5pm in Tokyo", hint: "Convert a time between zones", icon: Icon.Globe },
  { text: "90 min to hours", hint: "Convert units", icon: Icon.ArrowClockwise },
  { text: "3 days from now", hint: "Date math", icon: Icon.Calendar },
  { text: "days until christmas", hint: "Count the days", icon: Icon.Flag },
  { text: "1h30m + 45m", hint: "Add and subtract time", icon: Icon.Calculator },
  { text: "stopwatch", hint: "Start a stopwatch with laps", icon: Icon.Stopwatch },
];

interface Props {
  arguments: { query?: string };
}

export default function Command(props: LaunchProps<{ arguments: Props["arguments"] }>) {
  const [query, setQuery] = useState(props.arguments?.query ?? props.fallbackText ?? "");
  const now = useNow(1000);
  const alerts = useStored(listAlerts, [] as AlertItem[]);
  const stopwatches = useStored(listStopwatches, [] as StopwatchItem[]);

  useEffect(() => {
    // Heals any missing or stale scheduled alerts whenever the command opens.
    void syncAlerts().catch(() => undefined);
  }, []);

  const baseResults = useMemo(() => parseQuery(query, makeContext()), [query]);
  const isLive = baseResults.some((result) => result.live);
  const results = isLive ? parseQuery(query, makeContext(now)) : baseResults;

  async function run(action: ResultAction) {
    try {
      const message = await perform(action);
      if (message) {
        setQuery("");
        await announce(message);
        await alerts.reload();
        await stopwatches.reload();
      }
    } catch (error) {
      await fail("Could not do that", String(error));
    }
  }

  const trimmed = query.trim();

  return (
    <List
      isLoading={alerts.isLoading && trimmed === ""}
      searchText={query}
      onSearchTextChange={setQuery}
      filtering={false}
      searchBarPlaceholder="timer 30 min, remind me in 2 hours, 5pm in Tokyo, 90 min to hours"
    >
      {trimmed === "" ? (
        <Overview
          alerts={alerts.data}
          stopwatches={stopwatches.data}
          now={now}
          reload={alerts.reload}
          setQuery={setQuery}
        />
      ) : results.length > 0 ? (
        <List.Section title="Results">
          {results.map((result) => (
            <ResultItem key={result.id} result={result} run={run} />
          ))}
        </List.Section>
      ) : (
        <List.EmptyView
          icon={Icon.QuestionMarkCircle}
          title="Not sure what that means yet"
          description={
            "Try a timer, a reminder, a time zone, or a date. For example:\ntimer 25 min · remind me tomorrow at 9am to call mom\n5pm in Tokyo · 90 min to hours · days until dec 25"
          }
          actions={
            <ActionPanel>
              <Action.Push
                title="Set Reminder from This Text"
                icon={Icon.Bell}
                target={<NewReminderForm initialLabel={trimmed} onDone={alerts.reload} />}
              />
              <Action.Push title="New Timer" icon={Icon.Hourglass} target={<NewTimerForm onDone={alerts.reload} />} />
            </ActionPanel>
          }
        />
      )}
    </List>
  );
}

function ResultItem({ result, run }: { result: QueryResult; run: (action: ResultAction) => Promise<void> }) {
  const icon = KIND_ICON[result.kind];
  const primary = result.primary;
  return (
    <List.Item
      id={result.id}
      icon={{ source: icon.source, tintColor: icon.tintColor }}
      title={result.title}
      subtitle={result.subtitle}
      accessories={[{ tag: { value: KIND_LABEL[result.kind], color: icon.tintColor } }]}
      actions={
        <ActionPanel>
          <ActionPanel.Section>
            {primary.type === "copy" ? (
              <Action.CopyToClipboard title="Copy Result" content={result.copy} />
            ) : (
              <Action title={actionTitle(primary)} icon={actionIcon(primary)} onAction={() => run(primary)} />
            )}
            {(result.secondary ?? []).map((action, index) => (
              <Action
                key={`${action.type}:${index}`}
                title={secondaryTitle(action)}
                icon={actionIcon(action)}
                onAction={() => run(action)}
              />
            ))}
            {primary.type !== "copy" && (
              <Action.CopyToClipboard title="Copy Result" content={result.copy} shortcut={shortcut("c", true)} />
            )}
          </ActionPanel.Section>
          {result.alternates && result.alternates.length > 0 && (
            <ActionPanel.Section title="Copy As">
              {result.alternates.map((alternate) => (
                <Action.CopyToClipboard key={alternate.label} title={alternate.label} content={alternate.text} />
              ))}
            </ActionPanel.Section>
          )}
        </ActionPanel>
      }
    />
  );
}

function secondaryTitle(action: ResultAction): string {
  switch (action.type) {
    case "startTimer":
      return "Start Timer for This";
    case "setReminder":
      return "Remind Me Then";
    default:
      return actionTitle(action);
  }
}

function Overview({
  alerts,
  stopwatches,
  now,
  reload,
  setQuery,
}: {
  alerts: AlertItem[];
  stopwatches: StopwatchItem[];
  now: number;
  reload: () => Promise<void>;
  setQuery: (text: string) => void;
}) {
  const running = alerts
    .filter((a) => a.kind === "timer" && !isFinished(a, now))
    .sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity));
  const upcoming = alerts
    .filter((a) => a.kind === "reminder" && !isFinished(a, now))
    .sort((a, b) => dueAt(a, now) - dueAt(b, now));
  const done = alerts
    .filter((a) => isFinished(a, now))
    .sort((a, b) => (b.endsAt ?? 0) - (a.endsAt ?? 0))
    .slice(0, 5);
  const liveStopwatches = stopwatches.filter((s) => s.status === "running");

  return (
    <>
      {running.length > 0 && (
        <List.Section title="Timers">
          {running.map((item) => (
            <AlertListItem key={item.id} item={item} now={now} reload={reload} />
          ))}
        </List.Section>
      )}
      {upcoming.length > 0 && (
        <List.Section title="Upcoming Reminders">
          {upcoming.slice(0, 6).map((item) => (
            <AlertListItem key={item.id} item={item} now={now} reload={reload} />
          ))}
        </List.Section>
      )}
      {liveStopwatches.length > 0 && (
        <List.Section title="Stopwatches">
          {liveStopwatches.map((sw) => (
            <List.Item
              key={sw.id}
              icon={{ source: Icon.Stopwatch, tintColor: Color.Green }}
              title={sw.label || "Stopwatch"}
              accessories={[{ text: formatStopwatch(elapsedMs(sw, now)) }]}
              actions={
                <ActionPanel>
                  <Action
                    title="Open Stopwatch"
                    icon={Icon.Stopwatch}
                    onAction={() => launchCommand({ name: "stopwatch", type: LaunchType.UserInitiated })}
                  />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      )}
      {done.length > 0 && (
        <List.Section title="Finished">
          {done.map((item) => (
            <AlertListItem key={item.id} item={item} now={now} reload={reload} />
          ))}
        </List.Section>
      )}
      <List.Section title={running.length + upcoming.length + liveStopwatches.length > 0 ? "Try" : "Type anything"}>
        {EXAMPLES.map((example) => (
          <List.Item
            key={example.text}
            icon={{ source: example.icon, tintColor: Color.SecondaryText }}
            title={example.text}
            accessories={[{ text: example.hint }]}
            actions={
              <ActionPanel>
                <Action title="Try This Example" icon={Icon.Wand} onAction={() => setQuery(example.text)} />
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
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </>
  );
}
