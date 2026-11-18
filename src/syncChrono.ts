import { updateCommandMetadata } from "@raycast/api";
import { dueAt, listAlerts, nextDue, syncAlerts } from "./lib/alerts";
import { formatRelative } from "./lib/duration";
import "./lib/env";

export default async function Command() {
  try {
    const report = await syncAlerts();
    const next = nextDue(await listAlerts(), Date.now());
    const subtitle = next
      ? `${report.active} scheduled · next ${formatRelative(dueAt(next, Date.now()) - Date.now())}`
      : "Nothing scheduled";
    await updateCommandMetadata({ subtitle });
  } catch (error) {
    console.error("Chrono sync failed", error);
  }
}
