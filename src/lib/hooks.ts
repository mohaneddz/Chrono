import { useCallback, useEffect, useRef, useState } from "react";

/** Re-renders on an interval so countdowns stay live. Pass null to stop ticking. */
export function useNow(intervalMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (intervalMs === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Loads saved state, exposes a reload, and polls so changes from other commands show up. */
export function useStored<T>(
  load: () => Promise<T>,
  initial: T,
  pollMs = 3000,
): { data: T; isLoading: boolean; reload: () => Promise<void> } {
  const [data, setData] = useState<T>(initial);
  const [isLoading, setIsLoading] = useState(true);
  const loader = useRef(load);
  loader.current = load;
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try {
      const next = await loader.current();
      if (alive.current) setData(next);
    } finally {
      if (alive.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const timer = pollMs > 0 ? setInterval(() => void reload(), pollMs) : null;
    return () => {
      alive.current = false;
      if (timer) clearInterval(timer);
    };
  }, [reload, pollMs]);

  return { data, isLoading, reload };
}
