import { z } from "zod";

export type IEnv = Record<string, string | undefined>;

const zUrl = z
  .string()
  .min(1)
  .refine(value => URL.canParse(value), "expected absolute url");

export const zConfig = z.object({
  jamApi: zUrl,
  jamDocs: z.array(z.string().min(1)),
  t3Endpoint: zUrl,
  t3Credential: z.string().min(1),
  t3ProjectId: z.string().min(1),
  t3ThreadId: z.string().min(1).optional(),
  port: z.number().int().min(1).max(65_535),
  dbPath: z.string().min(1),
  lockPath: z.string().min(1),
  coalesceMs: z.number().int().min(0).max(5_000),
  pollMs: z.number().int().min(100).max(10_000),
  maxEditsPerMin: z.number().int().min(1).max(600),
  allowWrite: z.boolean(),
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
    jamApi: env.JAM_API,
    jamDocs: list(env.JAM_DOCS),
    t3Endpoint: env.T3_MCP_ENDPOINT,
    t3Credential: env.T3_CREDENTIAL,
    t3ProjectId: env.T3_PROJECT_ID,
    t3ThreadId: env.T3_THREAD_ID,
    port: integer(env.BRIDGE_PORT, 8790),
    dbPath: env.BRIDGE_DB ?? ".st3/bridge.sqlite",
    lockPath: env.BRIDGE_LOCK ?? ".st3/bridge.lock",
    coalesceMs: integer(env.COALESCE_MS, 200),
    pollMs: integer(env.POLL_MS, 300),
    maxEditsPerMin: integer(env.MAX_EDITS_PER_MIN, 20),
    allowWrite: env.ALLOW_WRITE !== "0",
  });
  if (!result.success) {
    const fields = result.error.issues
      .map(issue => issue.path.join(".") || "config")
      .join(", ");
    throw new Error(`st3 config invalid: ${fields}`);
  }
  return result.data;
};
