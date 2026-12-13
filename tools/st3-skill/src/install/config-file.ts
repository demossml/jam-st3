import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  chmodSync,
} from "node:fs";
import { dirname } from "node:path";

export type IInstallConfig = {
  tenantId: string;
  jamUrl: string;
  jamDocs: string[];
  jamToken?: string;
  jamCookie?: string;
  t3Endpoint: string;
  t3Credential?: string;
  t3ProjectId?: string;
  t3ThreadId?: string;
  port: number;
  dbPath: string;
  coalesceMs: number;
  pollMs: number;
};

export const writeConfigFile = (path: string, config: IInstallConfig) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
};

export const readConfigJson = (path: string): IInstallConfig => {
  if (!existsSync(path)) throw new Error(`config not found: ${path}`);
  return JSON.parse(readFileSync(path, "utf8")) as IInstallConfig;
};
