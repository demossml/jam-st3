import { watch, type FSWatcher } from "node:fs";

export const startCodeWatcher = (
  roots: string[],
  onChange: () => void,
  delayMs = 2_500,
) => {
  const watchers: FSWatcher[] = [];
  let timer: NodeJS.Timeout | undefined;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onChange, delayMs);
  };
  for (const root of roots) {
    try {
      watchers.push(watch(root, { recursive: true }, schedule));
    } catch {
      // root missing or watch unsupported
    }
  }
  return () => {
    if (timer) clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
};
