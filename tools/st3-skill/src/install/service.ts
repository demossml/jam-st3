import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { appPaths } from "./paths";

export type IServiceInput = {
  node: string;
  bridge: string;
  config: string;
  logDir: string;
};

const plist = (input: IServiceInput) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>app.st3.bridge</string>
  <key>ProgramArguments</key><array>
    <string>${input.node}</string>
    <string>${input.bridge}</string>
    <string>--config=${input.config}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${join(input.logDir, "bridge.log")}</string>
  <key>StandardErrorPath</key><string>${join(input.logDir, "bridge.err.log")}</string>
</dict></plist>
`;

const unit = (input: IServiceInput) => `[Unit]
Description=St3 board bridge
After=network.target

[Service]
ExecStart=${input.node} ${input.bridge} --config=${input.config}
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
`;

export const servicePaths = (env: NodeJS.ProcessEnv = process.env) => {
  const { home } = appPaths(env);
  return {
    launchd: join(home, "Library", "LaunchAgents", "app.st3.bridge.plist"),
    systemd: join(home, ".config", "systemd", "user", "st3-bridge.service"),
  };
};

const installLaunchd = (input: IServiceInput, path: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, plist(input));
  return {
    kind: "launchd" as const,
    path,
    start: () => {
      execFileSync("launchctl", [
        "bootstrap",
        `gui/${process.getuid?.() ?? 0}`,
        path,
      ]);
    },
    stop: () => {
      execFileSync("launchctl", [
        "bootout",
        `gui/${process.getuid?.() ?? 0}`,
        path,
      ]);
    },
  };
};

const installSystemd = (input: IServiceInput, path: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, unit(input));
  return {
    kind: "systemd" as const,
    path,
    start: () => {
      execFileSync("systemctl", [
        "--user",
        "enable",
        "--now",
        "st3-bridge.service",
      ]);
    },
    stop: () => {
      execFileSync("systemctl", [
        "--user",
        "disable",
        "--now",
        "st3-bridge.service",
      ]);
    },
  };
};

export const supportsService = () =>
  process.platform === "darwin" || process.platform === "linux";

export const installService = (
  input: IServiceInput,
  env: NodeJS.ProcessEnv = process.env,
) => {
  mkdirSync(input.logDir, { recursive: true });
  const paths = servicePaths(env);
  if (process.platform === "darwin") {
    return installLaunchd(input, paths.launchd);
  }
  if (process.platform === "linux") {
    return installSystemd(input, paths.systemd);
  }
  return null;
};

export const startInstalledService = (env: NodeJS.ProcessEnv = process.env) => {
  const paths = servicePaths(env);
  if (process.platform === "darwin") {
    execFileSync("launchctl", [
      "bootstrap",
      `gui/${process.getuid?.() ?? 0}`,
      paths.launchd,
    ]);
    return;
  }
  execFileSync("systemctl", [
    "--user",
    "enable",
    "--now",
    "st3-bridge.service",
  ]);
};

export const stopInstalledService = (env: NodeJS.ProcessEnv = process.env) => {
  const paths = servicePaths(env);
  if (process.platform === "darwin") {
    execFileSync("launchctl", [
      "bootout",
      `gui/${process.getuid?.() ?? 0}`,
      paths.launchd,
    ]);
    return;
  }
  execFileSync("systemctl", [
    "--user",
    "disable",
    "--now",
    "st3-bridge.service",
  ]);
};

export const removeService = (env: NodeJS.ProcessEnv = process.env) => {
  const paths = servicePaths(env);
  const files = [paths.launchd, paths.systemd].filter(existsSync);
  if (files.length > 0) {
    try {
      stopInstalledService(env);
    } catch {
      // service was not running
    }
  }
  for (const path of files) rmSync(path, { force: true });
};
