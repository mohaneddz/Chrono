import {
  Action,
  ActionPanel,
  Alert,
  Color,
  confirmAlert,
  Icon,
  LaunchProps,
  List,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useRef } from "react";
import { RenameForm } from "./components/forms";
import { formatDuration, formatStopwatch } from "./lib/duration";
import "./lib/env";
import { useNow, useStored } from "./lib/hooks";
import {
  elapsedMs,
  lapExtremes,
  lapStopwatch,
  listStopwatches,
  pauseStopwatch,
  removeStopwatch,
  renameStopwatch,
  resetStopwatch,
  resumeStopwatch,
  startStopwatch,
} from "./lib/stopwatches";
import type { StopwatchItem } from "./lib/stopwatches";
import { shortcut } from "./lib/ui";

function detailMarkdown(item: StopwatchItem, now: number): string {
  const elapsed = elapsedMs(item, now);
  const lines = [
    `# ${formatStopwatch(elapsed)}`,
    "",
    item.status === "running" ? "Running" : elapsed > 0 ? "Paused" : "Ready",
  ];
  if (item.laps.length > 0) {
    const { fastest, slowest } = lapExtremes(item.laps);
    lines.push("", "| Lap | Split | Total |", "| --- | --- | --- |");
    for (const lap of [...item.laps].reverse()) {
      const mark = lap.n === fastest ? " 🟢" : lap.n === slowest ? " 🔴" : "";
      lines.push(`| ${lap.n} | ${formatStopwatch(lap.splitMs)}${mark} | ${formatStopwatch(lap.totalMs)} |`);
    }
    const splits = item.laps.map((l) => l.splitMs);
    const average = splits.reduce((a, b) => a + b, 0) / splits.length;
    lines.push("", `Average lap ${formatStopwatch(average)} over ${formatDuration(elapsed, "short", { maxParts: 3 })}`);
  } else {
    lines.push("", "Press Ctrl L to record a lap.");
  }
  return lines.join("\n");
}

export default function Command(props: LaunchProps<{ arguments: { label?: string } }>) {
  const { data, isLoading, reload } = useStored(listStopwatches, [] as StopwatchItem[], 2000);
  const anyRunning = data.some((s) => s.status === "running");
  const now = useNow(anyRunning ? 100 : null);
  const startedFromArgument = useRef(false);

  useEffect(() => {
    // "stopwatch gym" from the root search starts one straight away.
    const label = props.arguments?.label?.trim();
    if (label && !startedFromArgument.current) {
      startedFromArgument.current = true;
      void startStopwatch(label).then(reload);
    }
  }, [props.arguments?.label, reload]);

  async function act(title: string, work: () => Promise<unknown>) {
    await work();
    await reload();
    await showToast({ style: Toast.Style.Success, title });
  }

  const ordered = [...data].sort((a, b) =>
    a.status === b.status ? b.createdAt - a.createdAt : a.status === "running" ? -1 : 1,
  );

  return (
    <List
      isLoading={isLoading}
      isShowingDetail={ordered.length > 0}
      navigationTitle="Stopwatch"
      searchBarPlaceholder="Filter stopwatches"
    >
      {ordered.map((item) => {
        const elapsed = elapsedMs(item, now || Date.now());
        const running = item.status === "running";
        return (
          <List.Item
            key={item.id}
            id={item.id}
            icon={{ source: running ? Icon.Stopwatch : Icon.Pause, tintColor: running ? Color.Green : Color.Orange }}
            title={item.label || "Stopwatch"}
            accessories={[{ text: formatStopwatch(elapsed) }]}
            detail={<List.Item.Detail markdown={detailMarkdown(item, now || Date.now())} />}
            actions={
              <ActionPanel>
                <ActionPanel.Section>
                  {running ? (
                    <Action
                      title="Pause"
                      icon={Icon.Pause}
                      onAction={() => act("Paused", () => pauseStopwatch(item.id))}
                    />
                  ) : (
                    <Action
                      title="Resume"
                      icon={Icon.Play}
                      onAction={() => act("Resumed", () => resumeStopwatch(item.id))}
                    />
                  )}
                  <Action
                    title="Record Lap"
                    icon={Icon.Flag}
                    shortcut={shortcut("l")}
                    onAction={() => act("Lap recorded", () => lapStopwatch(item.id))}
                  />
                  <Action
                    title="New Stopwatch"
                    icon={Icon.Plus}
                    shortcut={shortcut("n")}
                    onAction={() => act("Stopwatch started", () => startStopwatch())}
                  />
                </ActionPanel.Section>
                <ActionPanel.Section>
                  <Action.CopyToClipboard
                    title="Copy Time"
                    content={formatStopwatch(elapsed)}
                    shortcut={shortcut("c", true)}
                  />
                  {item.laps.length > 0 && (
                    <Action.CopyToClipboard
                      title="Copy Laps"
                      content={item.laps
                        .map((l) => `Lap ${l.n}: ${formatStopwatch(l.splitMs)} (total ${formatStopwatch(l.totalMs)})`)
                        .join("\n")}
                    />
                  )}
                  <Action.Push
                    title="Rename"
                    icon={Icon.Pencil}
                    shortcut={shortcut("e")}
                    target={
                      <RenameForm
                        current={item.label}
                        title="Rename Stopwatch"
                        onSubmit={async (label) => {
                          await renameStopwatch(item.id, label);
                          await reload();
                        }}
                      />
                    }
                  />
                </ActionPanel.Section>
                <ActionPanel.Section>
                  <Action
                    title="Reset"
                    icon={Icon.ArrowClockwise}
                    shortcut={shortcut("r")}
                    onAction={() => act("Reset", () => resetStopwatch(item.id))}
                  />
                  <Action
                    title="Delete Stopwatch"
                    icon={Icon.Trash}
                    style={Action.Style.Destructive}
                    shortcut={shortcut("x")}
                    onAction={async () => {
                      if (
                        elapsed < 5000 ||
                        (await confirmAlert({
                          title: "Delete this stopwatch?",
                          message: formatStopwatch(elapsed),
                          primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
                        }))
                      ) {
                        await act("Deleted", () => removeStopwatch(item.id));
                      }
                    }}
                  />
                </ActionPanel.Section>
              </ActionPanel>
            }
          />
        );
      })}
      <List.EmptyView
        icon={Icon.Stopwatch}
        title="No stopwatches running"
        description="Press Enter to start one. Laps are saved and it keeps counting when Raycast is closed."
        actions={
          <ActionPanel>
            <Action
              title="Start Stopwatch"
              icon={Icon.Play}
              onAction={() => act("Stopwatch started", () => startStopwatch())}
            />
          </ActionPanel>
        }
      />
    </List>
  );
}
