import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import type { RepeatSpec } from "./repeat";
import { getAssetsDir, getRoot, paths } from "./root";

export type AlertStyle = "persistent" | "alarm" | "standard" | "silent";

export interface AlertJob {
  id: string;
  dueMs: number;
  title: string;
  body: string;
  style: AlertStyle;
  /** Recurring schedule. `dueMs` is then the anchor the schedule counts from. */
  repeat?: RepeatSpec;
}

export interface SyncReport {
  added: number;
  removed: number;
  fixed: number;
}

/** Delivers alerts at a future time, independent of whether Raycast is running. */
export interface Scheduler {
  schedule(job: AlertJob): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Makes the system schedule match `jobs`, leaving tasks named in `keepIds` alone. */
  sync(jobs: AlertJob[], keepIds: string[]): Promise<SyncReport>;
}

const TASK_FOLDER = "\\Chrono\\";

/**
 * Task names carry a short hash of the data folder, so two installs or test runs that share the
 * \Chrono\ folder never clean up each other's tasks.
 */
export function taskNameFor(id: string, root: string = getRoot()): string {
  const tag = createHash("sha1").update(root.toLowerCase()).digest("hex").slice(0, 6);
  return `Chrono_${tag}_${id}`;
}
const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
const POWERSHELL = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const SCHTASKS = path.join(systemRoot, "System32", "schtasks.exe");

function run(file: string, args: string[], timeout = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || stdout || error.message).toString().trim()));
      else resolve(stdout.toString().trim());
    });
  });
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Task Scheduler reads trigger times as local wall clock time. */
function localIso(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const WEEKDAY_TAGS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_TAGS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** ISO 8601 duration such as PT1H30M or P2D, which Task Scheduler wants for repeat intervals. */
export function isoDuration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const time = hours || mins ? `T${hours ? `${hours}H` : ""}${mins ? `${mins}M` : ""}` : "";
  return `P${days ? `${days}D` : ""}${time}`;
}

function buildTriggerXml(dueMs: number, repeat?: RepeatSpec): string {
  const start = localIso(new Date(dueMs));
  if (!repeat) {
    const end = localIso(new Date(dueMs + 7 * 86_400_000));
    return `<TimeTrigger>
      <StartBoundary>${start}</StartBoundary>
      <EndBoundary>${end}</EndBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>`;
  }
  switch (repeat.type) {
    case "every":
      return `<TimeTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <Repetition>
        <Interval>${isoDuration(repeat.everyMs)}</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
    </TimeTrigger>`;
    case "daily":
      return `<CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay><DaysInterval>${repeat.everyDays}</DaysInterval></ScheduleByDay>
    </CalendarTrigger>`;
    case "weekly":
      return `<CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByWeek>
        <WeeksInterval>${repeat.everyWeeks}</WeeksInterval>
        <DaysOfWeek>${repeat.days.map((day) => `<${WEEKDAY_TAGS[day]} />`).join("")}</DaysOfWeek>
      </ScheduleByWeek>
    </CalendarTrigger>`;
    case "monthly":
      return `<CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByMonth>
        <DaysOfMonth><Day>${repeat.day === "last" ? "Last" : repeat.day}</Day></DaysOfMonth>
        <Months>${MONTH_TAGS.map((month) => `<${month} />`).join("")}</Months>
      </ScheduleByMonth>
    </CalendarTrigger>`;
    case "yearly":
      return `<CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByMonth>
        <DaysOfMonth><Day>${repeat.day}</Day></DaysOfMonth>
        <Months><${MONTH_TAGS[repeat.month - 1]} /></Months>
      </ScheduleByMonth>
    </CalendarTrigger>`;
  }
}

export function buildTaskXml(id: string, dueMs: number, fireScript: string, root: string, repeat?: RepeatSpec): string {
  const args = `--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${fireScript}" -Root "${root}" -Id ${id} -Task ${taskNameFor(id, root)}`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Chrono alert. Safe to delete.</Description></RegistrationInfo>
  <Triggers>
    ${buildTriggerXml(dueMs, repeat)}
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>
    <Priority>5</Priority>
    ${repeat ? "" : "<DeleteExpiredTaskAfter>P1D</DeleteExpiredTaskAfter>"}
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>conhost.exe</Command>
      <Arguments>${escapeXml(args)}</Arguments>
    </Exec>
  </Actions>
</Task>`;
}

async function copyIfChanged(from: string, to: string): Promise<void> {
  try {
    const [a, b] = await Promise.all([fs.stat(from), fs.stat(to).catch(() => null)]);
    if (b && b.size === a.size && b.mtimeMs >= a.mtimeMs) return;
  } catch {
    return;
  }
  await fs.copyFile(from, to);
}

let preparedFor = "";

/** Copies the toast script and icon next to the data so scheduled tasks never depend on the extension install path. */
export async function ensureRuntimeFiles(): Promise<void> {
  const root = getRoot();
  if (preparedFor === root) return;
  await Promise.all([
    fs.mkdir(paths.bin(), { recursive: true }),
    fs.mkdir(paths.jobs(), { recursive: true }),
    fs.mkdir(paths.logs(), { recursive: true }),
  ]);
  const assets = getAssetsDir();
  if (assets) {
    await Promise.all(
      [
        ["fire.ps1", "fire.ps1"],
        ["toast.png", "icon.png"],
      ].map(([source, target]) => copyIfChanged(path.join(assets, source), path.join(paths.bin(), target))),
    );
  }
  // Files from earlier versions that nothing reads any more.
  await Promise.all(["chronoctl.ps1", "plan.json"].map((name) => fs.rm(path.join(paths.bin(), name), { force: true })));
  preparedFor = root;
}

/** Writes the job file the toast script reads. Skips identical content and never leaves a partial file. */
async function writeJobFile(job: AlertJob): Promise<void> {
  const body = JSON.stringify({
    id: job.id,
    title: job.title,
    body: job.body,
    style: job.style,
    dueMs: job.dueMs,
    recurring: job.repeat ? true : undefined,
  });
  const file = paths.job(job.id);
  try {
    if ((await fs.readFile(file, "utf8")) === body) return;
  } catch {
    // Not written yet.
  }
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, body, "utf8");
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.rename(temp, file);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 20 + attempt * 30));
    }
  }
  await fs.rm(temp, { force: true });
  throw lastError;
}

/** Last resort when Task Scheduler refuses the task: a hidden process that sleeps until the due time. */
export function spawnWaiter(job: AlertJob): void {
  const fire = path.join(paths.bin(), "fire.ps1");
  const delaySeconds = Math.max(0, Math.ceil((job.dueMs - Date.now()) / 1000));
  const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;
  const command = `Start-Sleep -Seconds ${delaySeconds}; & ${quote(fire)} -Root ${quote(getRoot())} -Id ${job.id}`;
  const child = spawn(
    POWERSHELL,
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-Command", command],
    {
      // Not detached: a console less process makes powershell.exe exit without running the command.
      stdio: "ignore",
      windowsHide: true,
    },
  );
  child.unref();
}

async function registerOnce(job: AlertJob): Promise<void> {
  const xmlPath = path.join(paths.bin(), `${job.id}.xml`);
  // A trigger in the past is rejected, so anything due right now is nudged a couple of seconds ahead.
  const dueMs = job.repeat ? job.dueMs : Math.max(job.dueMs, Date.now() + 2000);
  const xml = buildTaskXml(job.id, dueMs, path.join(paths.bin(), "fire.ps1"), getRoot(), job.repeat);
  await fs.writeFile(xmlPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]));
  try {
    await run(SCHTASKS, ["/Create", "/TN", `${TASK_FOLDER}${taskNameFor(job.id)}`, "/XML", xmlPath, "/F"]);
  } finally {
    await fs.rm(xmlPath, { force: true });
  }
}

async function register(job: AlertJob): Promise<void> {
  try {
    await registerOnce(job);
  } catch {
    // Task Scheduler occasionally rejects a create that succeeds a moment later.
    await new Promise((resolve) => setTimeout(resolve, 250));
    await registerOnce(job);
  }
}

async function logProblem(message: string): Promise<void> {
  await fs
    .appendFile(path.join(paths.logs(), "fire.log"), `${new Date().toISOString()} ${message}\n`)
    .catch(() => undefined);
}

function waiterMarker(id: string): string {
  return path.join(paths.bin(), `${id}.waiter`);
}

/**
 * Every sync runs in a fresh process, so a marker file is how a later run knows a waiter for this due
 * time is already sleeping. Without it a task Task Scheduler keeps refusing would spawn one per run.
 */
async function waiterAlreadyRunning(job: AlertJob): Promise<boolean> {
  const recorded = await fs.readFile(waiterMarker(job.id), "utf8").catch(() => "");
  return Number(recorded) === job.dueMs && job.dueMs > Date.now();
}

async function registerOrFallBack(job: AlertJob): Promise<void> {
  try {
    await register(job);
    await fs.rm(waiterMarker(job.id), { force: true });
  } catch (error) {
    await logProblem(`schtasks failed for ${job.id}: ${String(error)}`);
    if (await waiterAlreadyRunning(job)) return;
    spawnWaiter(job);
    await fs.writeFile(waiterMarker(job.id), String(job.dueMs), "utf8").catch(() => undefined);
  }
}

/** Reads this data folder's alert ids out of `schtasks /Query /FO CSV /NH` output, ignoring other installs. */
export function parseTaskIds(csv: string, root: string = getRoot()): Set<string> {
  const prefix = taskNameFor("", root);
  const ids = new Set<string>();
  for (const line of csv.split(/\r?\n/)) {
    const match = /^"\\Chrono\\([^"]+)"/.exec(line.trim());
    if (match && match[1].startsWith(prefix)) ids.add(match[1].slice(prefix.length));
  }
  return ids;
}

async function listTaskIds(): Promise<Set<string>> {
  return parseTaskIds(await run(SCHTASKS, ["/Query", "/FO", "CSV", "/NH"]));
}

async function deleteTask(id: string): Promise<void> {
  await run(SCHTASKS, ["/Delete", "/TN", `${TASK_FOLDER}${taskNameFor(id)}`, "/F"]).catch(() => undefined);
}

export const windowsScheduler: Scheduler = {
  async schedule(job) {
    await ensureRuntimeFiles();
    await writeJobFile(job);
    await registerOrFallBack(job);
  },

  async cancel(id) {
    await fs.rm(paths.job(id), { force: true });
    await fs.rm(waiterMarker(id), { force: true });
    await deleteTask(id);
  },

  async sync(jobs, keepIds) {
    await ensureRuntimeFiles();
    await Promise.all(jobs.map(writeJobFile));

    const wanted = new Set(jobs.map((job) => job.id));
    const keep = new Set(keepIds);
    const files = await fs.readdir(paths.jobs()).catch(() => [] as string[]);
    const stale = files
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -5))
      .filter((id) => !wanted.has(id) && !keep.has(id));
    await Promise.all(stale.flatMap((id) => [fs.rm(paths.job(id), { force: true }), fs.rm(waiterMarker(id), { force: true })]));

    // Listing every task on the machine is the costly part. With nothing scheduled and no job file
    // just removed, there is nothing in Task Scheduler that could be ours.
    if (jobs.length === 0 && stale.length === 0) return { added: 0, removed: 0, fixed: 0 };

    const existing = await listTaskIds();
    const missing = jobs.filter((job) => !existing.has(job.id));
    const orphans = [...existing].filter((id) => !wanted.has(id) && !keep.has(id));
    await Promise.all(missing.map(registerOrFallBack));
    await Promise.all(orphans.map(deleteTask));
    return { added: missing.length, removed: orphans.length, fixed: 0 };
  },
};

let active: Scheduler = windowsScheduler;

export function getScheduler(): Scheduler {
  return active;
}

/** Tests swap in a fake so they never touch Task Scheduler. */
export function setScheduler(scheduler: Scheduler): void {
  active = scheduler;
}
