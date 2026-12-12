import type { IFocusScope } from "./scope";
import type { ICodeContext } from "./context";

export type IPromptInput = {
  task: string;
  scope: IFocusScope;
  context: ICodeContext;
  acceptance: string[];
};

export const buildFocusPrompt = (input: IPromptInput): string =>
  [
    `Task: ${input.task}`,
    `Scope: ${input.scope.objectIds.join(", ")}`,
    `Depth: ${input.scope.depth}`,
    `Code refs: ${input.context.codeRefs.join(", ") || "(none)"}`,
    `Tests: ${input.context.tests.join(", ") || "(none)"}`,
    `Contracts: ${input.context.contracts.join(", ") || "(none)"}`,
    "Rules: touch only scope ids; do not redraw whole board; run tests.",
    `Acceptance: ${input.acceptance.join("; ")}`,
  ].join("\n");
