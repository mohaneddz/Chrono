import { Action, ActionPanel, Color, Icon, List, showToast, Toast } from "@raycast/api";
import { useMemo, useState } from "react";
import { addClock, listClocks, moveClock, removeClock } from "./lib/clocks";
import type { ClockItem } from "./lib/clocks";
import { describeOffsetDifference } from "./lib/zoneQuery";
import { makeContext } from "./lib/env";
import { useNow, useStored } from "./lib/hooks";
import { shortcut } from "./lib/ui";
import {
  calendarDayDiff,
  dayWord,
  formatDateShort,
  formatTime,
  offsetLabel,
  suggestZones,
  wallClock,
} from "./lib/zones";

export default function Command() {
  const ctx = makeContext();
  const now = useNow(5000);
  const [search, setSearch] = useState("");
  const { data, isLoading, reload } = useStored(() => listClocks(ctx.homeZone), [] as ClockItem[], 4000);

  const query = search.trim().toLowerCase();
  const saved = query
    ? data.filter((c) => c.label.toLowerCase().includes(query) || c.zone.toLowerCase().includes(query))
    : data;
  const suggestions = useMemo(() => {
    if (query.length < 2) return [];
    const savedZones = new Set(data.map((c) => c.zone));
    return suggestZones(query, 10).filter((s) => !savedZones.has(s.zone));
  }, [query, data]);

  const home = wallClock(ctx.homeZone, now);

  return (
    <List
      isLoading={isLoading}
      filtering={false}
      searchText={search}
      onSearchTextChange={setSearch}
      navigationTitle="World Clocks"
      searchBarPlaceholder="Filter clocks or type a city to add"
    >
      <List.Section title="Clocks" subtitle={String(saved.length)}>
        {saved.map((clock) => {
          const wall = wallClock(clock.zone, now);
          const delta = calendarDayDiff(home, wall);
          const offset = wall.offsetMs - home.offsetMs;
          const isHome = clock.zone === ctx.homeZone;
          const time = formatTime(wall, ctx.hour12);
          const daytime = wall.hour >= 6 && wall.hour < 18;
          return (
            <List.Item
              key={clock.id}
              id={clock.id}
              icon={{ source: daytime ? Icon.Sun : Icon.Moon, tintColor: daytime ? Color.Orange : Color.Purple }}
              title={clock.label}
              subtitle={`${formatDateShort(wall)}${delta !== 0 ? ` · ${dayWord(delta).toLowerCase()}` : ""}`}
              accessories={[
                { text: isHome ? "Home" : describeOffsetDifference(offset), tooltip: offsetLabel(wall.offsetMs) },
                { text: { value: time, color: Color.PrimaryText } },
              ]}
              actions={
                <ActionPanel>
                  <ActionPanel.Section>
                    <Action.CopyToClipboard title="Copy Time" content={`${time} in ${clock.label}`} />
                    <Action.CopyToClipboard
                      title="Copy Date and Time"
                      content={`${formatDateShort(wall)} ${time} (${clock.label}, ${offsetLabel(wall.offsetMs)})`}
                      shortcut={shortcut("c", true)}
                    />
                  </ActionPanel.Section>
                  <ActionPanel.Section>
                    <Action
                      title="Raise Clock"
                      icon={Icon.ArrowUp}
                      shortcut={shortcut("arrowUp")}
                      onAction={async () => {
                        await moveClock(clock.id, -1);
                        await reload();
                      }}
                    />
                    <Action
                      title="Lower Clock"
                      icon={Icon.ArrowDown}
                      shortcut={shortcut("arrowDown")}
                      onAction={async () => {
                        await moveClock(clock.id, 1);
                        await reload();
                      }}
                    />
                    <Action
                      title="Remove Clock"
                      icon={Icon.Trash}
                      style={Action.Style.Destructive}
                      shortcut={shortcut("x")}
                      onAction={async () => {
                        await removeClock(clock.id);
                        await reload();
                        await showToast({ style: Toast.Style.Success, title: `Removed ${clock.label}` });
                      }}
                    />
                  </ActionPanel.Section>
                </ActionPanel>
              }
            />
          );
        })}
      </List.Section>
      {suggestions.length > 0 && (
        <List.Section title="Add a Time Zone">
          {suggestions.map((zone) => {
            const wall = wallClock(zone.zone, now);
            return (
              <List.Item
                key={zone.zone}
                icon={{ source: Icon.PlusCircle, tintColor: Color.Blue }}
                title={zone.label}
                subtitle={zone.zone}
                accessories={[{ text: formatTime(wall, ctx.hour12) }, { text: offsetLabel(wall.offsetMs) }]}
                actions={
                  <ActionPanel>
                    <Action
                      title={`Add ${zone.label}`}
                      icon={Icon.Plus}
                      onAction={async () => {
                        await addClock(zone.zone, zone.label);
                        setSearch("");
                        await reload();
                        await showToast({ style: Toast.Style.Success, title: `Added ${zone.label}` });
                      }}
                    />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      )}
      <List.EmptyView icon={Icon.Globe} title="No clocks yet" description="Type a city or country to add it." />
    </List>
  );
}
