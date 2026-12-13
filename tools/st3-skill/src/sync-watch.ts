import { watch, type FSWatcher } from "node:fs";

export const startCodeWatcher = (
  roots: string[],
  onChange: (file?: string) => void,
  delayMs = 2_500,
) => {
  const watchers: FSWatcher[] = [];
  let timer: NodeJS.Timeout | undefined;
  let pendingFile: string | undefined;
  const schedule = (file?: string) => {
    if (file) pendingFile = file;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const file = pendingFile;
      pendingFile = undefined;
      onChange(file);
    }, delayMs);
  };
  for (const root of roots) {
    try {
      watchers.push(watch(root, { recursive: true }, (_event, file) => schedule(String(file ?? ""))));
    } catch {
      // root missing or watch unsupported
    }
  }
  return () => {
    if (timer) clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
};
