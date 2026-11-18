import fs from "node:fs/promises";
import path from "node:path";
import { paths } from "./root";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

/** Reads a state file, falling back when it is missing and setting aside a file that fails to parse. */
export async function readState<T>(name: string, fallback: T): Promise<T> {
  const file = paths.state(name);
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return fallback;
  }
  try {
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw) as T;
  } catch {
    try {
      await fs.rename(file, `${file}.corrupt`);
    } catch {
      // Nothing more to do. The fallback keeps the extension working.
    }
    return fallback;
  }
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      lastError = error;
      await sleep(15 + attempt * 20);
    }
  }
  throw lastError;
}

/** Writes through a temp file so a crash never leaves half a state file behind. */
export async function writeState<T>(name: string, value: T): Promise<void> {
  const file = paths.state(name);
  await ensureDir(path.dirname(file));
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(temp, JSON.stringify(value, null, 2), "utf8");
  await renameWithRetry(temp, file);
}

const STALE_LOCK_MS = 15_000;
const CONTENDED = new Set(["EEXIST", "EPERM", "EACCES", "EBUSY"]);

/** Wall clock time that ignores test doubles for Date and matches what file timestamps use. */
function wallNow(): number {
  return performance.timeOrigin + performance.now();
}

async function acquireLock(name: string): Promise<() => Promise<void>> {
  const lockDir = `${paths.state(name)}.lock`;
  await ensureDir(path.dirname(lockDir));
  const deadline = wallNow() + 5000;
  for (;;) {
    try {
      await fs.mkdir(lockDir);
      return async () => {
        await fs.rmdir(lockDir).catch(() => undefined);
      };
    } catch (error) {
      // Windows reports EPERM or EBUSY when another process is mid delete of the same lock folder.
      if (!CONTENDED.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      try {
        const stat = await fs.stat(lockDir);
        if (wallNow() - stat.mtimeMs > STALE_LOCK_MS) await fs.rmdir(lockDir).catch(() => undefined);
      } catch {
        // The lock vanished between attempts, which is fine.
      }
      if (wallNow() > deadline) {
        // Another process is stuck. Proceeding is safer than losing the user's change.
        await fs.rmdir(lockDir).catch(() => undefined);
      }
      await sleep(15 + Math.random() * 25);
    }
  }
}

/** Read, change and write a state file under a cross process lock so concurrent commands cannot clobber each other. */
export async function updateState<T>(name: string, fallback: T, mutate: (current: T) => T | void): Promise<T> {
  const release = await acquireLock(name);
  try {
    const current = await readState<T>(name, fallback);
    const result = mutate(current);
    const next = (result === undefined ? current : result) as T;
    await writeState(name, next);
    return next;
  } finally {
    await release();
  }
}
