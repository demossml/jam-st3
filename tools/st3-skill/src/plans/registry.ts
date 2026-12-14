import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export type PlanItemStatus = "todo" | "in-progress" | "implemented" | "verified" | "blocked" | "partial";

export type IPlanItem = {
  id: string;
  title: string;
  status: PlanItemStatus;
  evidence?: {
    tests?: string[];
    commands?: string[];
    files?: string[];
    commits?: string[];
  };
  updatedAt?: string;
  note?: string;
};

export type IPlanManifest = {
  id: string;
  version: number;
  title: string;
  items: IPlanItem[];
};

const STATUSES: PlanItemStatus[] = ["todo", "in-progress", "implemented", "verified", "blocked", "partial"];

export const readPlanManifest = (path: string): IPlanManifest => JSON.parse(readFileSync(path, "utf8")) as IPlanManifest;

export const validatePlanManifest = (manifest: IPlanManifest, root = process.cwd()) => {
  const errors: string[] = [];
  if (!manifest.id) errors.push("manifest id required");
  if (!Array.isArray(manifest.items)) errors.push("manifest items required");
  const ids = new Set<string>();
  for (const item of manifest.items ?? []) {
    if (ids.has(item.id)) errors.push(`${item.id}: duplicate id`);
    ids.add(item.id);
    if (!STATUSES.includes(item.status)) errors.push(`${item.id}: invalid status ${item.status}`);
    const evidence = item.evidence ?? {};
    const tests = evidence.tests ?? [];
    const commands = evidence.commands ?? [];
    const files = evidence.files ?? [];
    if (item.status === "verified" && tests.length === 0 && commands.length === 0) {
      errors.push(`${item.id}: verified requires a test or verification command`);
    }
    for (const test of tests) {
      if (!existsSync(resolve(root, test))) errors.push(`${item.id}: missing test ${test}`);
    }
    for (const file of [...files]) {
      if (!existsSync(resolve(root, file))) errors.push(`${item.id}: missing file ${file}`);
    }
  }
  return errors;
};

export const stalePlanItems = (manifest: IPlanManifest, root = process.cwd()) => {
  const stale: Array<{ id: string; reason: string }> = [];
  for (const item of manifest.items ?? []) {
    if (!item.updatedAt) continue;
    const updatedAt = Date.parse(item.updatedAt);
    if (Number.isNaN(updatedAt)) {
      stale.push({ id: item.id, reason: "invalid updatedAt" });
      continue;
    }
    const files = [...(item.evidence?.tests ?? []), ...(item.evidence?.files ?? [])];
    for (const file of files) {
      const path = resolve(root, file);
      if (!existsSync(path)) {
        stale.push({ id: item.id, reason: `missing ${file}` });
        continue;
      }
      if (statSync(path).mtimeMs > updatedAt) {
        stale.push({ id: item.id, reason: `changed after ${item.updatedAt}: ${file}` });
      }
    }
  }
  return stale;
};

export const renderPlanMarkdown = (manifest: IPlanManifest) =>
  [
    `# ${manifest.title}`,
    "",
    `Manifest: \`${manifest.id}\` · version ${manifest.version}`,
    "",
    ...(manifest.items ?? []).flatMap(item => {
      const box = item.status === "verified" ? "[x]" : item.status === "implemented" ? "[~]" : item.status === "blocked" ? "[!]" : item.status === "partial" ? "[~]" : "[ ]";
      const lines = [`- ${box} **${item.title}** (\`${item.id}\`): ${item.status}`];
      const tests = item.evidence?.tests ?? [];
      if (tests.length) lines.push(`  - tests: ${tests.join(", ")}`);
      const files = item.evidence?.files ?? [];
      if (files.length) lines.push(`  - files: ${files.join(", ")}`);
      if (item.note) lines.push(`  - note: ${item.note}`);
      return lines;
    }),
    "",
  ].join("\n");
