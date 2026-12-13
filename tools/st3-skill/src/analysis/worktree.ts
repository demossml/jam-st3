import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const withIsolatedWorktree = async <T>(
  root: string,
  enabled: boolean,
  run: (cwd: string) => Promise<T>,
): Promise<T> => {
  if (!enabled) return run(root);
  const dir = mkdtempSync(join(tmpdir(), "st3-rule-run-"));
  try {
    execFileSync("git", ["-C", root, "worktree", "add", "--detach", dir, "HEAD"], {
      stdio: "ignore",
    });
    return await run(dir);
  } finally {
    try {
      execFileSync("git", ["-C", root, "worktree", "remove", "--force", dir], {
        stdio: "ignore",
      });
    } catch {
      rmSync(dir, { recursive: true, force: true });
    }
  }
};
