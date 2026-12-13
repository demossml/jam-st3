import { createInterface } from "node:readline";
import { callTool, toolDefinitions, type IToolContext } from "./tools";

type IRpcRequest = {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
};

const writeFrame = (frame: Record<string, unknown>) => {
  process.stdout.write(`${JSON.stringify(frame)}\n`);
};

const respond = (id: number | string, result: unknown) =>
  writeFrame({ jsonrpc: "2.0", id, result });

const respondError = (id: number | string, message: string) =>
  writeFrame({ jsonrpc: "2.0", id, error: { code: -32000, message } });

export const errorMessage = (error: unknown) => {
  if (!(error instanceof Error)) return String(error);
  const detail = (error as { detail?: unknown }).detail;
  if (typeof detail !== "string" || !detail.trim()) return error.message;
  return `${error.message}: ${detail.trim()}`;
};

const handleCall = async (
  context: IToolContext,
  id: number | string,
  params: Record<string, unknown>,
) => {
  try {
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const docId = args.docId;
    if (
      context.allowedDocs?.length &&
      typeof docId === "string" &&
      !context.allowedDocs.includes(docId)
    ) {
      throw new Error(`docId is not allowed for this tenant: ${docId}`);
    }
    const result = await callTool(
      context,
      String(params.name ?? ""),
      args,
    );
    respond(id, {
      content: [{ type: "text", text: JSON.stringify(result) }],
    });
  } catch (error) {
    respond(id, {
      isError: true,
      content: [{ type: "text", text: errorMessage(error) }],
    });
  }
};

type IRoute = (
  id: number | string,
  params: Record<string, unknown>,
  context: IToolContext,
) => void;

const ROUTES: Record<string, IRoute> = {
  initialize: id =>
    respond(id, {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "st3-board", version: "0.0.1" },
    }),
  "tools/list": id => respond(id, { tools: toolDefinitions() }),
  "tools/call": (id, params, context) => {
    void handleCall(context, id, params);
  },
};

export const runMcpServer = (context: IToolContext) => {
  const reader = createInterface({ input: process.stdin });
  reader.on("line", line => {
    if (!line.trim()) return;
    let message: IRpcRequest;
    try {
      message = JSON.parse(line) as IRpcRequest;
    } catch {
      return;
    }
    if (message.id === undefined) return;
    const route = ROUTES[message.method ?? ""];
    if (!route) {
      respondError(message.id, `unknown method: ${message.method ?? ""}`);
      return;
    }
    route(message.id, message.params ?? {}, context);
  });
};
