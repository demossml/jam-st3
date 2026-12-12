import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readConfigFile } from "../config";
import { authHeaders } from "../board/client";
import { appPaths } from "./paths";

const checkNode = () => {
  const major = Number(process.versions.node.split(".")[0]);
  return major >= 22
    ? { ok: true, message: `node ${process.version}` }
    : { ok: false, message: `node ${process.version} (need >=22.5)` };
};

const probeSnapshot = async (
  config: Awaited<ReturnType<typeof readConfigFile>>,
  docId: string,
) => {
  const response = await fetch(
    `${config.jamApi}/api/docs/${encodeURIComponent(docId)}/snapshot`,
    {
      headers: authHeaders({
        token: config.jamToken,
        cookie: config.jamCookie,
      }),
    },
  );
  if (!response.ok) return `snapshot -> ${response.status}`;
  const body = (await response.json()) as { rev?: unknown; snapshot?: unknown };
  return typeof body.rev === "number" && "snapshot" in body
    ? "snapshot schema ok"
    : "unexpected snapshot schema";
};

const checkJam = async (config: Awaited<ReturnType<typeof readConfigFile>>) => {
  try {
    const response = await fetch(`${config.jamApi}/api/docs`, {
      headers: authHeaders({
        token: config.jamToken,
        cookie: config.jamCookie,
      }),
    });
    if (!response.ok) {
      return {
        ok: false,
        message: `Jam API ${config.jamApi} -> ${response.status}`,
      };
    }
    const body = (await response.json()) as { docs?: Array<{ id?: string }> };
    const first = body.docs?.[0]?.id;
    if (!first)
      return { ok: true, message: `Jam API ${config.jamApi} (no docs)` };
    const detail = await probeSnapshot(config, first);
    return {
      ok: detail === "snapshot schema ok",
      message: `Jam API ${config.jamApi}: ${detail}`,
    };
  } catch (error) {
    return { ok: false, message: `Jam API unavailable: ${String(error)}` };
  }
};

const checkMcp = (mcp: string, configPath: string) =>
  new Promise<{ ok: boolean; message: string }>(resolve => {
    const child = spawn(process.execPath, [mcp], {
      env: { ...process.env, ST3_CONFIG: configPath },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve({ ok: false, message: "MCP server did not answer in 8s" });
    }, 8_000);
    child.stdout.on("data", chunk => {
      out += chunk.toString();
      if (out.includes('"tools"')) {
        clearTimeout(timer);
        child.kill();
        resolve({ ok: true, message: "MCP tools/list ok" });
      }
    });
    child.on("error", error => {
      clearTimeout(timer);
      resolve({ ok: false, message: `MCP spawn failed: ${String(error)}` });
    });
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {},
      }) + "\n",
    );
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n",
    );
  });

const checkBridge = async (port: number) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`);
    return response.ok
      ? { ok: true, message: `bridge health ok (${port})` }
      : { ok: false, message: `bridge health -> ${response.status}` };
  } catch {
    return { ok: false, message: `bridge not running (${port})` };
  }
};

export const runDoctor = async (input: {
  configPath: string;
  mcpPath: string;
  bridgePort: number;
}) => {
  const paths = appPaths();
  const checks: Array<{ ok: boolean; message: string }> = [checkNode()];
  if (!existsSync(input.configPath)) {
    checks.push({ ok: false, message: `config missing: ${input.configPath}` });
  } else {
    try {
      const config = readConfigFile(input.configPath);
      checks.push(await checkJam(config));
      checks.push(await checkBridge(input.bridgePort));
    } catch (error) {
      checks.push({ ok: false, message: `config invalid: ${String(error)}` });
    }
  }
  checks.push(await checkMcp(input.mcpPath, input.configPath));
  let hasServer = false;
  try {
    hasServer =
      existsSync(paths.settings) &&
      JSON.stringify(JSON.parse(readFileSync(paths.settings, "utf8"))).includes(
        '"st3"',
      );
  } catch {
    hasServer = false;
  }
  checks.push({
    ok: hasServer,
    message: `t3 settings with st3: ${paths.settings}`,
  });
  for (const check of checks) {
    process.stdout.write(`${check.ok ? "ok  " : "fail"} ${check.message}\n`);
  }
  return checks.every(check => check.ok);
};
