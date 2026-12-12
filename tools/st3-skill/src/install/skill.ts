import { existsSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export const installSkill = (targets: string[], skillFile: string) => {
  if (!existsSync(skillFile))
    throw new Error(`SKILL.md not found: ${skillFile}`);
  for (const target of targets) {
    mkdirSync(target, { recursive: true });
    copyFileSync(skillFile, join(target, "SKILL.md"));
  }
  return targets;
};

export const removeSkill = (targets: string[]) => {
  for (const target of targets) {
    rmSync(target, { recursive: true, force: true });
  }
};
