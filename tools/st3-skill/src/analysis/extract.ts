/* oxlint-disable complexity */
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { indexTypeScript, type ICodeSymbol } from "../expand/code-index";

export type CodeApi = { method: string; path: string; line: number };
export type CodeStorage = { mechanism: string; name: string; line: number };

export type CodeFile = {
  path: string;
  rel: string;
  hash: string;
  symbols: ICodeSymbol[];
  apis: CodeApi[];
  storages: CodeStorage[];
  isTest: boolean;
};

const EXCLUDED = new Set(["node_modules", "dist", ".git", ".wrangler", "coverage"]);

export const listCodeFiles = (roots: string[], limit = 3_000) => {
  const files: { path: string; rel: string; root: string }[] = [];
  const walk = (root: string, dir: string) => {
    if (files.length >= limit) return;
    const entries = (() => {
      try {
        return readdirSync(join(root, dir), { withFileTypes: true });
      } catch {
        return [];
      }
    })();
    for (const entry of entries) {
      if (files.length >= limit) return;
      if (EXCLUDED.has(entry.name)) continue;
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(root, rel);
      else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        files.push({ path: join(root, rel), rel: relative(root, join(root, rel)), root });
      }
    }
  };
  for (const root of roots) walk(root, "");
  return files;
};

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

export const extractApis = (text: string): CodeApi[] => {
  const result: CodeApi[] = [];
  const pattern = /\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/g;
  for (const match of text.matchAll(pattern)) {
    result.push({ method: match[1]!.toUpperCase(), path: match[2]!, line: lineOf(text, match.index ?? 0) });
  }
  return result;
};

export const extractStorage = (text: string): CodeStorage[] => {
  const result: CodeStorage[] = [];
  for (const match of text.matchAll(/\benv\.(DB|BUCKET|DOCS|WORKSPACES|AGENT|CONTAINER|RUN_CLOCK)\b/g)) {
    result.push({ mechanism: match[1]!, name: match[1]!, line: lineOf(text, match.index ?? 0) });
  }
  for (const match of text.matchAll(/CREATE TABLE(?:\s+IF NOT EXISTS)?\s+([a-zA-Z0-9_]+)/gi)) {
    result.push({ mechanism: "sql", name: match[1]!, line: lineOf(text, match.index ?? 0) });
  }
  for (const match of text.matchAll(/localStorage\.(?:getItem|setItem)\(\s*["'`]([^"'`]+)["'`]/g)) {
    result.push({ mechanism: "localStorage", name: match[1]!, line: lineOf(text, match.index ?? 0) });
  }
  return result;
};

export const scanCodeRoots = (roots: string[]): CodeFile[] => {
  return listCodeFiles(roots).map(file => {
    const text = readFileSync(file.path, "utf8");
    const isTest = /(^|\/)(tests?|__tests__)\//.test(file.rel) || /\.(test|spec)\.[tj]sx?$/.test(file.rel);
    let symbols: ICodeSymbol[] = [];
    try {
      symbols = indexTypeScript(file.path, text).symbols;
    } catch {
      symbols = [];
    }
    return {
      path: file.path,
      rel: file.rel,
      hash: createHash("sha256").update(text).digest("hex"),
      symbols,
      apis: extractApis(text),
      storages: extractStorage(text),
      isTest,
    };
  });
};
