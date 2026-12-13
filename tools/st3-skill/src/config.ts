import { readFileSync } from "node:fs";
import { z } from "zod";

export type IEnv = Record<string, string | undefined>;

const zUrl = z
  .string()
  .min(1)
  .refine(value => URL.canParse(value), "expected absolute url");

export const zConfig = z.object({
  tenantId: z.string().min(1).default("default"),
  jamApi: zUrl,
  jamDocs: z.array(z.string().min(1)).min(1),
  jamToken: z.string().min(1).optional(),
  jamCookie: z.string().min(1).optional(),
  codeRoots: z.array(z.string()).default([]),
  autoSync: z.boolean().default(false),
  t3Endpoint: zUrl,
  t3Credential: z.string().min(1).optional(),
  t3ProjectId: z.string().min(1).optional(),
  t3ThreadId: z.string().min(1).optional(),
  port: z.number().int().min(1).max(65_535),
  dbPath: z.string().min(1),
  coalesceMs: z.number().int().min(0).max(5_000),
  pollMs: z.number().int().min(100).max(10_000),
});

export type IConfig = z.infer<typeof zConfig>;

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);

const integer = (value: string | undefined, fallback: number) => {
  if (value === undefined || value.trim() === "") return fallback;
  return Number(value);
};

export const readConfig = (env: IEnv): IConfig => {
  const result = zConfig.safeParse({
    tenantId: env.ST3_TENANT_ID,
    jamApi: env.JAM_API,
    jamDocs: list(env.JAM_DOCS),
    jamToken: env.JAM_TOKEN,
    codeRoots: list(env.ST3_CODE_ROOTS),
    autoSync: env.ST3_AUTO_SYNC === "1",
    t3Endpoint: env.T3_MCP_ENDPOINT,
    t3Credential: env.T3_CREDENTIAL,
    t3ProjectId: env.T3_PROJECT_ID,
    t3ThreadId: env.T3_THREAD_ID,
    port: integer(env.BRIDGE_PORT, 8790),
    dbPath: env.BRIDGE_DB ?? ".st3/bridge.sqlite",
    coalesceMs: integer(env.COALESCE_MS, 200),
    pollMs: integer(env.POLL_MS, 300),
  });
  if (!result.success) {
    const fields = result.error.issues
      .map(issue => issue.path.join(".") || "config")
      .join(", ");
    throw new Error(`st3 config invalid: ${fields}`);
  }
  return result.data;
};

const text = (value: unknown) =>
  typeof value === "string" && value.length > 0 ? value : undefined;

export const readConfigFile = (path: string, env: IEnv = process.env) => {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const merged: IEnv = {
    ST3_TENANT_ID: text(raw.tenantId),
    JAM_API: text(raw.jamUrl),
    JAM_DOCS: Array.isArray(raw.jamDocs) ? raw.jamDocs.join(",") : "",
    JAM_TOKEN: text(raw.jamToken),
    JAM_COOKIE: text(raw.jamCookie),
    ST3_CODE_ROOTS: Array.isArray(raw.codeRoots) ? raw.codeRoots.join(",") : "",
    ST3_AUTO_SYNC: raw.autoSync === true ? "1" : undefined,
    T3_MCP_ENDPOINT: text(raw.t3Endpoint),
    T3_CREDENTIAL: text(raw.t3Credential),
    T3_PROJECT_ID: text(raw.t3ProjectId),
    T3_THREAD_ID: text(raw.t3ThreadId),
    BRIDGE_PORT: raw.port === undefined ? undefined : String(raw.port),
    BRIDGE_DB: text(raw.dbPath),
    COALESCE_MS:
      raw.coalesceMs === undefined ? undefined : String(raw.coalesceMs),
    POLL_MS: raw.pollMs === undefined ? undefined : String(raw.pollMs),
    ...env,
  };
  return readConfig(merged);
};
