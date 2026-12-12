export type IFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type IMcpOptions = {
  endpoint: string;
  credential: string;
  fetchImpl?: IFetch;
  timeoutMs?: number;
  sessionTtlMs?: number;
};

type IRpcBody = {
  result?: unknown;
  error?: { code?: number; message?: string };
};

type IRuntime = {
  endpoint: string;
  credential: string;
  fetcher: IFetch;
  timeoutMs: number;
  sessionTtlMs: number;
  sessionId: string | null;
  sessionAt: number;
  nextId: number;
};

export class T3Error extends Error {
  readonly code: string;

  constructor(message: string, code = "t3_error") {
    super(message);
    this.name = "T3Error";
    this.code = code;
  }
}

export class T3ToolError extends T3Error {
  constructor(message: string, code: string) {
    super(message, code);
    this.name = "T3ToolError";
  }
}

const parseFrame = (text: string): IRpcBody => {
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    try {
      return JSON.parse(line.slice(5).trim()) as IRpcBody;
    } catch {
      // keep scanning frames
    }
  }
  try {
    return JSON.parse(text) as IRpcBody;
  } catch {
    throw new T3Error("mcp returned no json", "bad_response");
  }
};

const tryJson = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const post = async (
  runtime: IRuntime,
  payload: Record<string, unknown>,
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), runtime.timeoutMs);
  try {
    return await runtime.fetcher(runtime.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: runtime.credential,
        ...(runtime.sessionId ? { "mcp-session-id": runtime.sessionId } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

const openSession = async (runtime: IRuntime) => {
  runtime.sessionId = null;
  const response = await post(runtime, {
    jsonrpc: "2.0",
    id: runtime.nextId++,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "st3-bridge", version: "0.0.1" },
    },
  });
  await response.text();
  const sessionId = response.headers.get("mcp-session-id");
  if (response.status === 401) {
    throw new T3Error("mcp unauthorized", "unauthorized");
  }
  if (!sessionId) throw new T3Error("mcp session missing", "no_session");
  runtime.sessionId = sessionId;
  runtime.sessionAt = Date.now();
  await post(runtime, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {},
  });
};

const ensureSession = async (runtime: IRuntime) => {
  const fresh =
    runtime.sessionId !== null &&
    Date.now() - runtime.sessionAt < runtime.sessionTtlMs;
  if (!fresh) await openSession(runtime);
};

type IToolPayload = {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
};

const readToolResult = async (response: Response): Promise<IToolPayload> => {
  if (response.status === 401) {
    throw new T3Error("mcp unauthorized", "unauthorized");
  }
  if (!response.ok) {
    throw new T3Error(`mcp http ${response.status}`, "http_error");
  }
  const body = parseFrame(await response.text());
  if (body.error) {
    throw new T3Error(body.error.message ?? "mcp rpc error", "rpc_error");
  }
  return (body.result ?? {}) as IToolPayload;
};

const failureCode = (value: unknown) => {
  if (value && typeof value === "object" && "code" in value) {
    const code = value.code;
    if (typeof code === "string") return code;
  }
  return "tool_failed";
};

const failureMessage = (value: unknown, text?: string) => {
  if (value && typeof value === "object" && "message" in value) {
    const message = value.message;
    if (typeof message === "string") return message;
  }
  return String(text ?? "tool failed");
};

const decodeToolResult = (result: IToolPayload): unknown => {
  const text = result.content?.[0]?.text;
  const value = typeof text === "string" ? tryJson(text) : result;
  const failure = result["_meta"]?.["website.effect/toolError"];
  if (!failure && !result.isError) return value;
  throw new T3ToolError(failureMessage(value, text), failureCode(value));
};

const callTool = async (
  runtime: IRuntime,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  const response = await post(runtime, {
    jsonrpc: "2.0",
    id: runtime.nextId++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return decodeToolResult(await readToolResult(response));
};

const withSessionRetry = async (
  runtime: IRuntime,
  run: () => Promise<unknown>,
): Promise<unknown> => {
  await ensureSession(runtime);
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof T3Error) || error.code !== "unauthorized") {
      throw error;
    }
    await openSession(runtime);
    return run();
  }
};

export const createMcpClient = (options: IMcpOptions) => {
  const runtime: IRuntime = {
    endpoint: options.endpoint,
    credential: options.credential,
    fetcher: options.fetchImpl ?? fetch,
    timeoutMs: options.timeoutMs ?? 30_000,
    sessionTtlMs: options.sessionTtlMs ?? 60_000,
    sessionId: null,
    sessionAt: 0,
    nextId: 1,
  };
  return {
    call: (name: string, args: Record<string, unknown> = {}) =>
      withSessionRetry(runtime, () => callTool(runtime, name, args)),
    health: () => withSessionRetry(runtime, async () => ({ ok: true })),
  };
};
