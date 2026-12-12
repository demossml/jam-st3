import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { dirname } from "node:path";

export type IMcpServer = {
  command: string;
  args: string[];
  env?: Record<string, string>;
};

type ISettings = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readSettings = (path: string): ISettings => {
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(parsed))
    throw new Error(`${path}: settings must be a JSON object`);
  return parsed;
};

export const writeSettings = (path: string, settings: ISettings) => {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) {
    copyFileSync(path, `${path}.bak-${Date.now()}`);
  }
  writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`, {
    mode: 0o600,
  });
};

const withMcp = (container: ISettings) => {
  const current = container.mcpServers;
  const mcp = isRecord(current) ? { ...current } : {};
  return { container: { ...container, mcpServers: mcp }, mcp };
};

export const mergeServer = (
  settings: ISettings,
  input: { name: string; server: IMcpServer; projectId?: string },
): ISettings => {
  if (!input.projectId) {
    const { container, mcp } = withMcp(settings);
    mcp[input.name] = input.server;
    return container;
  }
  const overrides = isRecord(settings.projectSettingsOverrides)
    ? { ...settings.projectSettingsOverrides }
    : {};
  const project = isRecord(overrides[input.projectId])
    ? { ...(overrides[input.projectId] as ISettings) }
    : {};
  const nested = withMcp(project);
  nested.mcp[input.name] = input.server;
  overrides[input.projectId] = nested.container;
  return { ...settings, projectSettingsOverrides: overrides };
};

export const removeServer = (
  settings: ISettings,
  input: {
    name: string;
    projectId?: string;
    keep?: (server: unknown) => boolean;
  },
): ISettings => {
  const target = input.projectId
    ? (settings.projectSettingsOverrides as ISettings | undefined)?.[
        input.projectId
      ]
    : settings;
  if (!isRecord(target) || !isRecord(target.mcpServers)) return settings;
  const mcp = { ...target.mcpServers };
  if (input.keep && input.keep(mcp[input.name])) return settings;
  delete mcp[input.name];
  if (input.projectId) {
    const overrides = { ...(settings.projectSettingsOverrides as ISettings) };
    overrides[input.projectId] = { ...target, mcpServers: mcp };
    return { ...settings, projectSettingsOverrides: overrides };
  }
  return { ...settings, mcpServers: mcp };
};
