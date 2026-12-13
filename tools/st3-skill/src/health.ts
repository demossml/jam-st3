import { createServer } from "node:http";

export type IHealthPayload = {
  ok: boolean;
  service: string;
  uptimeMs: number;
  checks: Record<string, boolean>;
  details?: Record<string, unknown>;
};

export const healthPayload = (input: {
  startedAt: number;
  now: number;
  checks?: Record<string, boolean>;
  details?: Record<string, unknown>;
}): IHealthPayload => {
  const checks = input.checks ?? {};
  return {
    ok: Object.values(checks).every(Boolean),
    service: "st3-bridge",
    uptimeMs: Math.max(0, input.now - input.startedAt),
    checks,
    details: input.details,
  };
};

export type IHealthServer = {
  port: number;
  close: () => Promise<void>;
};

export const startHealthServer = async (input: {
  port: number;
  host?: string;
  payload: () => IHealthPayload;
  onRequest?: (
    request: import("node:http").IncomingMessage,
    response: import("node:http").ServerResponse,
  ) => Promise<boolean>;
}): Promise<IHealthServer> => {
  const server = createServer(async (request, response) => {
    if (input.onRequest && (await input.onRequest(request, response))) return;
    if (request.url !== "/healthz") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(input.payload()));
  });
  const listening = Promise.withResolvers<void>();
  server.once("error", listening.reject);
  server.listen(input.port, input.host ?? "127.0.0.1", listening.resolve);
  await listening.promise;
  const address = server.address();
  const port =
    typeof address === "object" && address ? address.port : input.port;
  return {
    port,
    close: async () => {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      server.close(error => (error ? reject(error) : resolve()));
      await promise;
    },
  };
};
