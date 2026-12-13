import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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

export type ICodeIndex = {
  file: string;
  hash: string;
  symbols: ICodeSymbol[];
};

const lineOf = (source: ts.SourceFile, position: number) =>
  source.getLineAndCharacterOfPosition(position).line + 1;

export const indexTypeScript = (file: string, text: string): ICodeIndex => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const hash = createHash("sha256").update(text).digest("hex");
  const symbols: ICodeSymbol[] = [];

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
    ts.forEachChild(node, child => visit(child, parent));
  };

  visit(source);
  return { file, hash, symbols };
};

export const indexFile = (file: string): ICodeIndex =>
  indexTypeScript(file, readFileSync(file, "utf8"));
