/**
 * Smoke test for the Windows alert engine. Registers a real Task Scheduler task a few seconds out,
 * waits for the toast script to run, then checks that it cleaned up after itself.
 *
 *   npm run checkScheduler
 *
 * A toast will appear when it works.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { configureRoot, paths } from "../src/lib/root";
import { ensureRuntimeFiles, spawnWaiter, taskNameFor, windowsScheduler } from "../src/lib/scheduler";

const delaySeconds = Number(process.argv[2] ?? 8);

async function main(): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "chrono-smoke-"));
  configureRoot({ root, assets: path.resolve(__dirname, "..", "assets") });
  const id = `smoke${Date.now().toString(36)}`;
  const dueMs = Date.now() + delaySeconds * 1000;

  const job = {
    id,
    dueMs,
    title: "Chrono smoke test",
    body: process.argv.includes("--waiter") ? "Fallback waiter path" : `Scheduled ${delaySeconds}s ahead`,
    style: "persistent" as const,
  };

  const started = Date.now();
  if (process.argv.includes("--waiter")) {
    // Exercise the fallback used when Task Scheduler refuses a task.
    await ensureRuntimeFiles();
    await fs.writeFile(paths.job(id), JSON.stringify(job));
    spawnWaiter(job);
  } else {
    await windowsScheduler.schedule(job);
  }
  console.log(`scheduled in ${Date.now() - started} ms, due in ${delaySeconds}s`);

  const logFile = path.join(paths.logs(), "fire.log");
  const deadline = dueMs + 25_000;
  let fired = "";
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    fired = await fs.readFile(logFile, "utf8").catch(() => "");
    if (fired.includes(`fired ${id}`)) break;
  }

  const ok = fired.includes(`fired ${id}`);
  console.log(ok ? `fired: ${fired.trim().split("\n").pop()}` : `NOT FIRED. fire.log says:\n${fired || "(empty)"}`);

  // The script logs first and tidies up a moment later, so give it a few seconds.
  let jobLeft = true;
  let taskLeft = true;
  for (let attempt = 0; attempt < 20 && (jobLeft || taskLeft); attempt++) {
    jobLeft = await fs
      .stat(paths.job(id))
      .then(() => true)
      .catch(() => false);
    try {
      execFileSync("schtasks.exe", ["/Query", "/TN", `\\Chrono\\${taskNameFor(id)}`], { stdio: "ignore" });
      taskLeft = true;
    } catch {
      taskLeft = false;
    }
    if (jobLeft || taskLeft) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.log(`job file cleaned up: ${!jobLeft}, task cleaned up: ${!taskLeft}`);

  if (taskLeft) await windowsScheduler.cancel(id);

  // Sync should create what is missing and remove what is not wanted.
  const farOut = Date.now() + 3_600_000;
  const orphan = {
    id: `orphan${Date.now().toString(36)}`,
    dueMs: farOut,
    title: "orphan",
    body: "",
    style: "silent" as const,
  };
  const wanted = {
    id: `wanted${Date.now().toString(36)}`,
    dueMs: farOut,
    title: "wanted",
    body: "",
    style: "silent" as const,
  };
  await windowsScheduler.schedule(orphan);
  const report = await windowsScheduler.sync([wanted], []);
  const listing = execFileSync("schtasks.exe", ["/Query", "/FO", "CSV", "/NH"], { encoding: "utf8" });
  const syncOk = listing.includes(taskNameFor(wanted.id)) && !listing.includes(taskNameFor(orphan.id));
  console.log(`sync added ${report.added}, removed ${report.removed}: ${syncOk ? "ok" : "FAILED"}`);
  await windowsScheduler.cancel(wanted.id);
  await windowsScheduler.cancel(orphan.id);

  await fs.rm(root, { recursive: true, force: true });
  process.exit(ok && !jobLeft && !taskLeft && syncOk ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
