import type { DocDO } from "./doc";

export type Env = {
  DB: D1Database;
  BUCKET: R2Bucket;
  DOCS: DurableObjectNamespace<DocDO>;
  AGENT: DurableObjectNamespace;
  RUN_CLOCK: DurableObjectNamespace;
  WORKSPACES: R2Bucket;
  AI: Ai;
  DEEPSEEK_API_KEY?: string;
  SPRITE_TOKEN?: string;
  SPRITE_API_URL?: string;
  ENVIRONMENT?: string;
  AUTH_MODE?: "session" | "access";
  DEV_USER_ID?: string;
  APP_ORIGIN?: string;
  SESSION_SECRET?: string;
  AUTH_ORIGIN?: string;
  AUTH_RP_ID?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  INTEGRATION_ENCRYPTION_KEY?: string;
};

export type Variables = {
  user: string;
};
