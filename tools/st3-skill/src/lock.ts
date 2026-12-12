import {
  closeSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const acquireLock = (path: string) => {
  const create = () => {
    const fd = openSync(path, "wx");
    writeSync(fd, String(process.pid));
    closeSync(fd);
  };
  try {
    create();
  } catch {
    const pid = Number(readFileSync(path, "utf8").trim());
    if (Number.isFinite(pid) && pid > 0 && isAlive(pid)) {
      throw new Error(`another st3 bridge is running (pid ${pid})`);
    }
    unlinkSync(path);
    create();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      unlinkSync(path);
    } catch {
      // already gone
    }
  };
};
