import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { getAssetsDir, getRoot, paths } from "./root";

export type AlertStyle = "persistent" | "alarm" | "standard" | "silent";

export interface AlertJob {
  id: string;
  dueMs: number;
  title: string;
  body: string;
  style: AlertStyle;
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

export function buildTaskXml(id: string, dueMs: number, fireScript: string, root: string): string {
  const due = new Date(dueMs);
  const end = new Date(dueMs + 7 * 86_400_000);
  const args = `--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${fireScript}" -Root "${root}" -Id ${id}`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Chrono alert. Safe to delete.</Description></RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <StartBoundary>${localIso(due)}</StartBoundary>
      <EndBoundary>${localIso(end)}</EndBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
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
    <DeleteExpiredTaskAfter>P1D</DeleteExpiredTaskAfter>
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

/** Copies the PowerShell scripts and icon next to the data so scheduled tasks never depend on the extension install path. */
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
        ["chronoctl.ps1", "chronoctl.ps1"],
        ["toast.png", "icon.png"],
      ].map(([source, target]) => copyIfChanged(path.join(assets, source), path.join(paths.bin(), target))),
    );
  }
  preparedFor = root;
}

function writeJobFile(job: AlertJob): Promise<void> {
  const body = JSON.stringify({ id: job.id, title: job.title, body: job.body, style: job.style, dueMs: job.dueMs });
  return fs.writeFile(paths.job(job.id), body, "utf8");
}

/** Last resort when Task Scheduler refuses the task: a hidden process that sleeps until the due time. */
function spawnWaiter(job: AlertJob): void {
  const fire = path.join(paths.bin(), "fire.ps1");
  const delaySeconds = Math.max(0, Math.ceil((job.dueMs - Date.now()) / 1000));
  const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;
  const command = `Start-Sleep -Seconds ${delaySeconds}; & ${quote(fire)} -Root ${quote(getRoot())} -Id ${job.id}`;
  const child = spawn(
    POWERSHELL,
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-Command", command],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    },
  );
  child.unref();
}

async function register(job: AlertJob): Promise<void> {
  const xmlPath = path.join(paths.bin(), `${job.id}.xml`);
  const xml = buildTaskXml(job.id, job.dueMs, path.join(paths.bin(), "fire.ps1"), getRoot());
  await fs.writeFile(xmlPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]));
  try {
    await run(SCHTASKS, ["/Create", "/TN", `${TASK_FOLDER}Chrono_${job.id}`, "/XML", xmlPath, "/F"]);
  } finally {
    await fs.rm(xmlPath, { force: true });
  }
}

export const windowsScheduler: Scheduler = {
  async schedule(job) {
    await ensureRuntimeFiles();
    await writeJobFile(job);
    try {
      await register(job);
    } catch (error) {
      await fs
        .appendFile(
          path.join(paths.logs(), "fire.log"),
          `${new Date().toISOString()} schtasks failed for ${job.id}: ${String(error)}\n`,
        )
        .catch(() => undefined);
      spawnWaiter(job);
    }
  },

  async cancel(id) {
    await fs.rm(paths.job(id), { force: true });
    await run(SCHTASKS, ["/Delete", "/TN", `${TASK_FOLDER}Chrono_${id}`, "/F"]).catch(() => undefined);
  },

  async sync(jobs, keepIds) {
    await ensureRuntimeFiles();
    await Promise.all(jobs.map(writeJobFile));
    const wanted = new Set([...jobs.map((j) => j.id), ...keepIds]);
    const existing = await fs.readdir(paths.jobs()).catch(() => [] as string[]);
    await Promise.all(
      existing
        .filter((file) => file.endsWith(".json") && !wanted.has(file.slice(0, -5)))
        .map((file) => fs.rm(path.join(paths.jobs(), file), { force: true })),
    );
    const planFile = path.join(paths.bin(), "plan.json");
    await fs.writeFile(
      planFile,
      JSON.stringify({ items: jobs.map((j) => ({ id: j.id, dueMs: j.dueMs })), keep: keepIds }),
      "utf8",
    );
    const output = await run(POWERSHELL, [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      path.join(paths.bin(), "chronoctl.ps1"),
      "-Action",
      "sync",
      "-Root",
      getRoot(),
      "-PlanFile",
      planFile,
    ]);
    try {
      return JSON.parse(output.split(/\r?\n/).pop() ?? "{}") as SyncReport;
    } catch {
      return { added: 0, removed: 0, fixed: 0 };
    }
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
