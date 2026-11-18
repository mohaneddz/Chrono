/**
 * Checks recurring alerts against the real Windows Task Scheduler.
 *
 *   npm run checkRepeat
 *
 * 1. Registers one task for every schedule type to prove Task Scheduler accepts the XML.
 * 2. Runs a repeating alert every minute and waits for it to fire twice, then checks it is still scheduled.
 * Two toasts will appear.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { nextRun } from "../src/lib/repeat";
import type { RepeatSpec } from "../src/lib/repeat";
import { configureRoot, paths } from "../src/lib/root";
import { taskNameFor, windowsScheduler } from "../src/lib/scheduler";

function taskExists(id: string): boolean {
  try {
    execFileSync("schtasks.exe", ["/Query", "/TN", `\\Chrono\\${taskNameFor(id)}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "chrono-repeat-"));
  configureRoot({ root, assets: path.resolve(__dirname, "..", "assets") });
  const now = Date.now();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const specs: Array<[string, RepeatSpec]> = [
    ["daily", { type: "daily", everyDays: 2, hour: 9, minute: 30, anchorMs: now }],
    ["weekly", { type: "weekly", everyWeeks: 1, days: [1, 3, 5], hour: 8, minute: 0, anchorMs: now }],
    ["monthly", { type: "monthly", day: 15, hour: 9, minute: 0, anchorMs: now }],
    ["monthlyLast", { type: "monthly", day: "last", hour: 17, minute: 0, anchorMs: now }],
    ["yearly", { type: "yearly", month: 12, day: 25, hour: 9, minute: 0, anchorMs: now }],
    ["every", { type: "every", everyMs: 90 * 60_000, anchorMs: now + 3_600_000 }],
  ];
  let allOk = true;
  for (const [name, spec] of specs) {
    const id = `rep${name}${now.toString(36)}`;
    const dueMs = spec.type === "every" ? spec.anchorMs : nextRun(spec, now, zone);
    const anchored = { ...spec, anchorMs: dueMs } as RepeatSpec;
    await windowsScheduler.schedule({ id, dueMs, title: `check ${name}`, body: "", style: "silent", repeat: anchored });
    const ok = taskExists(id);
    allOk &&= ok;
    console.log(`${ok ? "ok    " : "FAILED"} ${name} task registered`);
    await windowsScheduler.cancel(id);
  }

  // A real repeating alert: every minute, first run in about five seconds.
  const id = `repeatrun${now.toString(36)}`;
  const first = Date.now() + 5000;
  await windowsScheduler.schedule({
    id,
    dueMs: first,
    title: "Chrono repeat check",
    body: "Should appear twice",
    style: "standard",
    repeat: { type: "every", everyMs: 60_000, anchorMs: first },
  });
  console.log("waiting for two runs, about 70 seconds...");
  const log = path.join(paths.logs(), "fire.log");
  const deadline = Date.now() + 100_000;
  let count = 0;
  while (Date.now() < deadline && count < 2) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const text = await fs.readFile(log, "utf8").catch(() => "");
    count = text.split("\n").filter((line) => line.includes(`fired ${id}`)).length;
  }
  const stillScheduled = taskExists(id);
  const jobKept = await fs
    .stat(paths.job(id))
    .then(() => true)
    .catch(() => false);
  console.log(`fired ${count} time(s), still scheduled: ${stillScheduled}, job file kept: ${jobKept}`);
  allOk &&= count >= 2 && stillScheduled && jobKept;

  await windowsScheduler.cancel(id);
  await fs.rm(root, { recursive: true, force: true });
  console.log(allOk ? "ALL GOOD" : "SOMETHING FAILED");
  process.exit(allOk ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
