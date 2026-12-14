import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { zTemplateDefinition, type TemplateDefinition } from "./schema";

export type TemplateSummary = {
  id: string;
  version: number;
  title: string;
  description: string;
  category: TemplateDefinition["category"];
  aliases: string[];
  tags: string[];
  variables: number;
  objects: number;
};

const builtinDir = () => {
  const candidates = [
    fileURLToPath(new URL("../../templates", import.meta.url)),
    fileURLToPath(new URL("../templates", import.meta.url)),
    join(process.cwd(), "templates"),
    join(process.cwd(), "tools", "st3-skill", "templates"),
  ];
  return candidates.find(candidate => existsSync(candidate)) ?? candidates[0]!;
};

const parseDefinition = (path: string): TemplateDefinition => {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const parsed = zTemplateDefinition.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`invalid template ${path}: ${parsed.error.issues.map(issue => `${issue.path.join(".")} ${issue.message}`).join("; ")}`);
  }
  return parsed.data;
};

const definitionPaths = (root?: string) => {
  const dirs = [builtinDir()];
  if (process.env.ST3_TEMPLATES_DIR) dirs.push(process.env.ST3_TEMPLATES_DIR);
  if (root) dirs.push(join(root, ".st3", "templates"));
  const paths = new Map<string, string>();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith(".json") || entry === "index.json") continue;
      const full = join(dir, entry);
      try {
        const raw = JSON.parse(readFileSync(full, "utf8")) as { id?: string };
        if (raw.id) paths.set(raw.id, full);
      } catch { /* ignore unrelated json */ }
    }
  }
  return paths;
};

export const listTemplates = (input: { query?: string; category?: string; tag?: string; root?: string } = {}): TemplateSummary[] => {
  const query = input.query?.trim().toLowerCase();
  const result: TemplateSummary[] = [];
  for (const path of definitionPaths(input.root).values()) {
    const definition = parseDefinition(path);
    if (input.category && definition.category !== input.category) continue;
    if (input.tag && !definition.tags.includes(input.tag)) continue;
    if (query) {
      const haystack = [definition.id, definition.title, definition.description, ...definition.aliases, ...definition.tags].join(" ").toLowerCase();
      if (!haystack.includes(query)) continue;
    }
    result.push({
      id: definition.id,
      version: definition.version,
      title: definition.title,
      description: definition.description,
      category: definition.category,
      aliases: definition.aliases,
      tags: definition.tags,
      variables: definition.variables.length,
      objects: definition.objects.length,
    });
  }
  return result.sort((a, b) => a.title.localeCompare(b.title));
};

export const getTemplate = (id: string, root?: string): TemplateDefinition | null => {
  const path = definitionPaths(root).get(id);
  return path ? parseDefinition(path) : null;
};

export const findTemplateForRequest = (request: string, root?: string): TemplateDefinition | null => {
  const words = request.toLowerCase().replace(/ё/g, "е").split(/[^a-zа-я0-9-]+/).filter(word => word.length >= 3);
  if (words.length === 0) return null;
  let best: { definition: TemplateDefinition; score: number } | null = null;
  for (const summary of listTemplates({ root })) {
    const definition = getTemplate(summary.id, root);
    if (!definition) continue;
    const text = [definition.title, definition.description, ...definition.aliases, ...definition.tags].join(" ").toLowerCase().replace(/ё/g, "е");
    const score = words.filter(word => text.includes(word)).length;
    if (score > 0 && (!best || score > best.score)) best = { definition, score };
  }
  return best?.definition ?? null;
};
