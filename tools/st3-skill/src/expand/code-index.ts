/* oxlint-disable max-lines-per-function */
/* oxlint-disable complexity */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

export type ICodeSymbol = {
  id: string;
  file: string;
  name: string;
  kind: "function" | "method" | "class";
  startLine: number;
  endLine: number;
  parent?: string;
};

export type ICodeStatement = {
  kind: string;
  text: string;
  startLine: number;
  endLine: number;
};

export type ICodeIndex = {
  file: string;
  hash: string;
  symbols: ICodeSymbol[];
  statements: ICodeStatement[];
};

const lineOf = (source: ts.SourceFile, position: number) =>
  source.getLineAndCharacterOfPosition(position).line + 1;

export const indexTypeScript = (file: string, text: string): ICodeIndex => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const hash = createHash("sha256").update(text).digest("hex");
  const symbols: ICodeSymbol[] = [];
  const statements: ICodeStatement[] = [];

  const add = (
    name: string,
    kind: ICodeSymbol["kind"],
    node: ts.Node,
    parent?: string,
  ) => {
    symbols.push({
      id: `${file}#${parent ? `${parent}.` : ""}${name}`,
      file,
      name,
      kind,
      startLine: lineOf(source, node.getStart(source)),
      endLine: lineOf(source, node.getEnd()),
      parent,
    });
  };

  const visit = (node: ts.Node, parent?: string) => {
    if (ts.isClassDeclaration(node) && node.name) {
      add(node.name.text, "class", node, parent);
      ts.forEachChild(node, child => visit(child, node.name!.text));
      return;
    }
    if (ts.isMethodDeclaration(node) && node.name) {
      add(node.name.getText(source), "method", node, parent);
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      add(node.name.text, "function", node, parent);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      add(node.name.text, "function", node, parent);
    }
    if (ts.isStatement(node) && statements.length < 500) {
      statements.push({
        kind: ts.SyntaxKind[node.kind] ?? "Statement",
        text: node.getText(source).replace(/\s+/g, " ").slice(0, 240),
        startLine: lineOf(source, node.getStart(source)),
        endLine: lineOf(source, node.getEnd()),
      });
    }
    ts.forEachChild(node, child => visit(child, parent));
  };

  visit(source);
  return { file, hash, symbols, statements };
};

const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

const matchingBraceLine = (text: string, openOffset: number) => {
  let depth = 0;
  for (let index = openOffset; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return lineAt(text, index);
    }
  }
  return lineAt(text, text.length);
};

export const indexKotlin = (file: string, text: string): ICodeIndex => {
  const hash = createHash("sha256").update(text).digest("hex");
  const symbols: ICodeSymbol[] = [];
  const classRanges: Array<{ name: string; start: number; end: number }> = [];
  const classPattern = /^[ \t]*(?:(?:data|sealed|abstract|open|internal|private|public|protected)\s+)*(class|interface|object|enum class)\s+([A-Za-z_]\w*)/gm;
  for (const match of text.matchAll(classPattern)) {
    const offset = match.index ?? 0;
    const open = text.indexOf("{", offset);
    const end = open >= 0 ? text.lastIndexOf("}", matchingBraceOffset(text, open)) : offset;
    const name = match[2]!;
    classRanges.push({ name, start: offset, end });
    symbols.push({ id: `${file}#${name}`, file, name, kind: "class", startLine: lineAt(text, offset), endLine: lineAt(text, end) });
  }
  const funPattern = /^[ \t]*(?:(?:private|public|internal|protected|open|override|suspend|inline|operator)\s+)*fun\s+(?:<[^>]+>\s*)?([A-Za-z_]\w*)\s*\(/gm;
  for (const match of text.matchAll(funPattern)) {
    const offset = match.index ?? 0;
    const name = match[1]!;
    const parent = classRanges.find(range => offset > range.start && offset < range.end)?.name;
    const open = text.indexOf("{", offset);
    const end = open >= 0 ? text.lastIndexOf("}", matchingBraceOffset(text, open)) : offset;
    symbols.push({ id: `${file}#${parent ? `${parent}.` : ""}${name}`, file, name, kind: parent ? "method" : "function", startLine: lineAt(text, offset), endLine: lineAt(text, end), parent });
  }
  return { file, hash, symbols, statements: [] };
};

const matchingBraceOffset = (text: string, openOffset: number) => {
  let depth = 0;
  for (let index = openOffset; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length;
};

export const indexFile = (file: string): ICodeIndex => {
  const text = readFileSync(file, "utf8");
  return /\.kts?$/.test(file) ? indexKotlin(file, text) : indexTypeScript(file, text);
};

export type ICodeCandidate = {
  codeRef: string;
  file: string;
  symbol: string;
  kind: ICodeSymbol["kind"];
  startLine: number;
  endLine: number;
  score: number;
};

const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9а-я]+/gi, " ")
    .trim();

const tokensOf = (value: string) => normalize(value).split(/\s+/).filter(Boolean);

const walk = (root: string, dir: string, out: string[], limit: number) => {
  if (out.length >= limit) return;
  const entries = (() => {
    try {
      return readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      return [];
    }
  })();
  for (const entry of entries) {
    if (out.length >= limit) return;
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git" || entry.name === ".wrangler" || entry.name === "build") continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(root, rel, out, limit);
    else if (/\.(ts|tsx|js|jsx|kt|kts)$/.test(entry.name)) out.push(rel);
  }
};

const scoreSymbol = (query: string, symbol: ICodeSymbol): number => {
  const q = normalize(query);
  const name = normalize(symbol.name);
  if (!q || !name) return 0;
  if (q === name) return 100;
  if (q.startsWith(`${name} `)) return 95;
  if (q.includes(name)) return 80 + Math.min(10, name.length / 5);
  if (name.includes(q)) return 60;
  const qTokens = new Set(tokensOf(query));
  const nameTokens = tokensOf(symbol.name);
  const shared = nameTokens.filter(token => qTokens.has(token)).length;
  return shared > 0 ? 30 + shared * 5 : 0;
};

export const searchSymbols = (
  roots: string[],
  query: string,
  limit = 5,
): ICodeCandidate[] => {
  const files: string[] = [];
  for (const root of roots) walk(root, "", files, 5_000);
  const candidates: ICodeCandidate[] = [];
  for (const root of roots) {
    for (const rel of files) {
      const full = join(root, rel);
      let index: ICodeIndex;
      try {
        index = indexFile(full);
      } catch {
        continue;
      }
      for (const symbol of index.symbols) {
        const score = scoreSymbol(query, symbol);
        if (score <= 0) continue;
        candidates.push({
          codeRef: relative(root, full),
          file: full,
          symbol: symbol.name,
          kind: symbol.kind,
          startLine: symbol.startLine,
          endLine: symbol.endLine,
          score,
        });
      }
    }
  }
  const unique = new Map<string, ICodeCandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.codeRef}#${candidate.symbol}`;
    const existing = unique.get(key);
    if (!existing || candidate.score > existing.score) unique.set(key, candidate);
  }
  return [...unique.values()]
    .toSorted((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))
    .slice(0, limit);
};
