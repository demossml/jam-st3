#!/usr/bin/env node
/* oxlint-disable complexity */
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { appPaths, personalSkillDirs, projectSkillDirs } from "./install/paths";
import { installSkill, removeSkill } from "./install/skill";
import {
  mergeServer,
  readSettings,
  removeServer,
  writeSettings,
} from "./install/settings";
import {
  installService,
  removeService,
  servicePaths,
  startInstalledService,
  stopInstalledService,
  supportsService,
} from "./install/service";
import { issueT3Token } from "./install/t3-token";
import { readConfigJson, writeConfigFile } from "./install/config-file";
import { runDoctor } from "./install/doctor";
import { runEvalCases, type IEvalCase } from "./eval/runner";
import { readSecurityRegistry, verifySecurityRegistry } from "./security/registry";
import { getDecision, listDecisions, recordDecision } from "./decisions";
import { readPlanManifest, renderPlanMarkdown, stalePlanItems, validatePlanManifest } from "./plans/registry";
import { validateSelfCheck, type ISelfCheckInput } from "./selfcheck";
import { createIntegrationClient } from "./integrations/client";

const root = fileURLToPath(new URL("..", import.meta.url));
const mcpPath = join(root, "dist", "mcp.js");
const bridgePath = join(root, "dist", "bridge.js");
const skillFile = join(root, "SKILL.md");

const flags = () => {
  const args = process.argv.slice(2);
  const command = args.find(arg => !arg.startsWith("--")) ?? "help";
  const get = (name: string) => {
    const index = args.indexOf(`--${name}`);
    if (index !== -1) return args[index + 1];
    const inline = args.find(arg => arg.startsWith(`--${name}=`));
    return inline?.slice(name.length + 3);
  };
  return { command, get, has: (name: string) => args.includes(`--${name}`) };
};

const printHelp = () => {
  process.stdout.write(`st3 - St3 board skill for T3 Code

Usage:
  st3 install [--tenant ID] [--jam URL] [--doc ID] [--thread ID] [--project ID]
              [--t3-endpoint URL] [--jam-token TOKEN] [--jam-cookie COOKIE]
              [--project-dir DIR] [--no-service]
  st3 uninstall [--purge] [--project-dir DIR]
  st3 status
  st3 doctor
  st3 start
  st3 stop
  st3 analysis --doc ID [--root OBJECT_ID] [--json] [--fail-on high]
  st3 rules [--doc ID] [--json]
  st3 eval [--cases file.json] [--json] [--out file]
  st3 security [--json] [--id AUD-XXX]
  st3 decisions [--json] [--id DEC-0001] [--add file.json]
  st3 plan --check|--render|--stale [--file manifest.json]
  st3 selfcheck --file selfcheck.json

Install writes ~/.config/st3/config.json (0600), copies SKILL.md into
~/.claude/skills, ~/.agents/skills, ~/.opencode/skills, registers the st3 MCP
server in ~/.t3/userdata/settings.json and installs the bridge service.
Restart the agent session in T3 after installing.
`);
};

const ensureBuilt = () => {
  if (!existsSync(mcpPath) || !existsSync(bridgePath)) {
    throw new Error("dist missing: run `pnpm build` before install");
  }
};

const pick = (
  cli: string | undefined,
  env: string | undefined,
  fallback: string,
) => cli ?? env ?? fallback;

const pickOptional = (cli: string | undefined, env: string | undefined) =>
  cli ?? env;

const listOf = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);

const credentialOf = () =>
  process.env.T3_CREDENTIAL ??
  process.env.ST3_T3_CREDENTIAL ??
  issueT3Token() ??
  undefined;

const installInputs = () => {
  const { get } = flags();
  const paths = appPaths();
  const projectDir = get("project-dir");
  return {
    paths,
    projectDir,
    credential: credentialOf(),
    tenantId: pickOptional(get("tenant"), process.env.ST3_TENANT_ID) ?? "default",
    projectId: pickOptional(get("project"), process.env.T3_PROJECT_ID),
    threadId: pickOptional(get("thread"), process.env.T3_THREAD_ID),
    t3Endpoint: pick(
      get("t3-endpoint"),
      process.env.T3_MCP_ENDPOINT,
      "http://127.0.0.1:3773/mcp",
    ),
    jamUrl: pick(get("jam"), process.env.JAM_API, "http://127.0.0.1:8787"),
    jamToken: pickOptional(get("jam-token"), process.env.ST3_JAM_TOKEN),
    jamCookie: pickOptional(get("jam-cookie"), process.env.ST3_JAM_COOKIE),
    docs: listOf(get("doc") ?? process.env.JAM_DOCS),
    port: Number(get("port") ?? 8790),
  };
};

const writeInstallConfig = (input: ReturnType<typeof installInputs>) => {
  writeConfigFile(input.paths.config, {
    tenantId: input.tenantId,
    jamUrl: input.jamUrl,
    jamDocs: input.docs,
    jamToken: input.jamToken,
    jamCookie: input.jamCookie,
    t3Endpoint: input.t3Endpoint,
    t3Credential: input.credential,
    t3ProjectId: input.projectId || undefined,
    t3ThreadId: input.threadId || undefined,
    port: input.port,
    dbPath: input.paths.db,
    coalesceMs: 200,
    pollMs: 300,
  });
};

const installFiles = (input: ReturnType<typeof installInputs>) => {
  const targets = input.projectDir
    ? projectSkillDirs(input.projectDir)
    : personalSkillDirs();
  installSkill(targets, skillFile);
  const settings = readSettings(input.paths.settings);
  const next = mergeServer(settings, {
    name: "st3",
    projectId: input.projectId,
    server: {
      command: process.execPath,
      args: [mcpPath],
      env: { ST3_CONFIG: input.paths.config },
    },
  });
  writeSettings(input.paths.settings, next);
  return { targets };
};

const startService = (input: ReturnType<typeof installInputs>) => {
  if (!supportsService()) {
    return "service: unsupported on this OS; use `st3 start` for a manual bridge";
  }
  if (!input.credential) {
    return "service: skipped (no T3 credential; set T3_CREDENTIAL)";
  }
  const service = installService({
    node: process.execPath,
    bridge: bridgePath,
    config: input.paths.config,
    logDir: join(input.paths.dataDir, "logs"),
  });
  if (!service) return "service: unsupported on this OS";
  try {
    service.start();
    return `service: ${service.kind} started (${service.path})`;
  } catch (error) {
    return `service: installed, start failed: ${String(error)}`;
  }
};

const install = () => {
  const { has } = flags();
  ensureBuilt();
  const input = installInputs();
  writeInstallConfig(input);
  process.stdout.write(`config: ${input.paths.config}\n`);
  const { targets } = installFiles(input);
  process.stdout.write(`skills: ${targets.join(", ")}\n`);
  process.stdout.write(`mcp: st3 -> ${mcpPath}\n`);
  if (!has("no-service")) {
    process.stdout.write(`${startService(input)}\n`);
  }
  process.stdout.write(
    "\nNext: in T3 run Command Palette -> Restart agent session, then type `$st3`.\n",
  );
};

const pidPath = () => join(appPaths().dataDir, "bridge.pid");

const manualStart = () => {
  const paths = appPaths();
  mkdirSync(join(paths.dataDir, "logs"), { recursive: true });
  const out = openSync(join(paths.dataDir, "logs", "bridge.log"), "a");
  const err = openSync(join(paths.dataDir, "logs", "bridge.err.log"), "a");
  const child = spawn(
    process.execPath,
    [bridgePath, `--config=${paths.config}`],
    {
      detached: true,
      stdio: ["ignore", out, err],
    },
  );
  child.unref();
  writeFileSync(pidPath(), String(child.pid));
  process.stdout.write(`bridge started manually (pid ${child.pid})\n`);
};

const manualStop = () => {
  const path = pidPath();
  if (!existsSync(path))
    throw new Error("no manual bridge pid; nothing to stop");
  const pid = Number(readFileSync(path, "utf8").trim());
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // already gone
  }
  unlinkSync(path);
  process.stdout.write("bridge stopped\n");
};

const serviceInstalled = () => {
  const paths = servicePaths();
  return existsSync(paths.launchd) || existsSync(paths.systemd);
};

const start = () => {
  ensureBuilt();
  const paths = appPaths();
  if (!existsSync(paths.config))
    throw new Error("config missing: run `st3 install`");
  if (supportsService() && serviceInstalled()) {
    startInstalledService();
    process.stdout.write("service started\n");
    return;
  }
  manualStart();
};

const stop = () => {
  if (supportsService() && serviceInstalled()) {
    stopInstalledService();
    process.stdout.write("service stopped\n");
    return;
  }
  manualStop();
};

const uninstall = () => {
  const { has, get } = flags();
  const paths = appPaths();
  const projectDir = get("project-dir");
  const targets = projectDir
    ? projectSkillDirs(projectDir)
    : personalSkillDirs();
  removeSkill(targets);
  const settings = readSettings(paths.settings);
  const next = removeServer(settings, {
    name: "st3",
    keep: server => {
      const record = server as { args?: unknown } | undefined;
      return (
        !Array.isArray(record?.args) ||
        !record.args.some(arg => String(arg).endsWith("mcp.js"))
      );
    },
  });
  writeSettings(paths.settings, next);
  removeService();
  if (has("purge")) {
    removeSkill([paths.configDir, paths.dataDir]);
  }
  process.stdout.write("st3 uninstalled. Restart the agent session in T3.\n");
};

const status = async () => {
  const paths = appPaths();
  process.stdout.write(
    `config: ${paths.config} ${existsSync(paths.config) ? "present" : "missing"}\n`,
  );
  process.stdout.write(
    `mcp: ${mcpPath} ${existsSync(mcpPath) ? "built" : "missing"}\n`,
  );
  const settings = existsSync(paths.settings)
    ? readSettings(paths.settings)
    : {};
  process.stdout.write(`settings: ${paths.settings}\n`);
  process.stdout.write(
    `st3 in settings: ${JSON.stringify(settings).includes('"st3"') ? "yes" : "no"}\n`,
  );
  process.stdout.write(
    `service: ${Object.values(servicePaths()).filter(existsSync).join(", ") || "none"}\n`,
  );
  const port = existsSync(paths.config)
    ? readConfigJson(paths.config).port
    : 8790;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`);
    process.stdout.write(`bridge: ${response.status}\n`);
  } catch {
    process.stdout.write("bridge: not running\n");
  }
};



const writeReport = (file: string, data: unknown, html = false) => {
  const json = JSON.stringify(data, null, 2);
  if (!html && !file.endsWith(".html")) {
    writeFileSync(file, json);
    return;
  }
  const escape = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const table = (rows: Array<Array<unknown>>, head: string[]) => `
    <table><thead><tr>${head.map(cell => `<th>${escape(cell)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const value = data as Record<string, unknown>;
  const sections: string[] = [];
  if (value.lines && Array.isArray((value.lines as Record<string, unknown>).files)) {
    const lines = (value.lines as { files: Array<Record<string, unknown>> }).files;
    sections.push(`<h2>Line coverage</h2><p>${lines.length} files</p>` + (lines.length ? table(lines.map(item => [item.file, item.covered, item.total, `${item.percent}%`]), ["file", "covered", "total", "percent"]) : "<p>No coverage-final.json yet.</p>"));
  }
  if (Array.isArray(value.history) && (value.history as unknown[]).length) {
    sections.push(`<h2>Coverage history</h2>` + table(
      (value.history as Array<Record<string, unknown>>).map(item => [new Date(Number(item.at)).toISOString(), item.passed, item.failed, item.total]),
      ["at", "passed", "failed", "total"],
    ));
  }
  if (Array.isArray(value.files)) {
    const files = value.files as Array<Record<string, unknown>>;
    sections.push(`<h2>Coverage (${files.length} files)</h2><p>tests ${escape(value.tests)} · linked ${escape(value.linkedTests)} · unlinked ${escape(value.unlinkedTests)}</p>`);
    if (files.length === 0) sections.push("<p>No suite run yet. Run rules or tests to collect coverage.</p>");
    else sections.push(table(
      files.map(item => [item.file, item.passed, item.failed, item.skipped, item.total]),
      ["file", "passed", "failed", "skipped", "total"],
    ));
  }
  if (Array.isArray(value.findings)) {
    sections.push(`<h2>Findings (${value.findings.length})</h2>` + table(
      (value.findings as Array<Record<string, unknown>>).map(item => [item.severity, item.category, item.title, (item.blockIds as unknown[] | undefined)?.join(", ")]),
      ["severity", "category", "title", "blocks"],
    ));
  }
  if (Array.isArray(value.results)) {
    sections.push(`<h2>Rules (${value.results.length})</h2>` + table(
      (value.results as Array<Record<string, unknown>>).map(item => {
        const rule = (item.rule ?? {}) as Record<string, unknown>;
        return [rule.status, rule.severity, rule.title];
      }),
      ["status", "severity", "rule"],
    ));
  }
  if (Array.isArray(value.matched)) {
    sections.push(`<h2>Compare</h2><p>matched ${value.matched.length} · onlyA ${(value.onlyA as unknown[] | undefined)?.length ?? 0} · onlyB ${(value.onlyB as unknown[] | undefined)?.length ?? 0}</p>`);
  }
  if (sections.length === 0) sections.push(`<h2>Raw</h2><pre>${escape(json)}</pre>`);
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>St3 report</title><style>body{font:13px/1.5 ui-monospace,monospace;padding:24px;background:#f8fafc;color:#0f172a}table{border-collapse:collapse;width:100%;margin:8px 0 20px}th,td{border:1px solid #cbd5e1;padding:6px;text-align:left;vertical-align:top}th{background:#e2e8f0}pre{white-space:pre-wrap}</style><h1>St3 report</h1>${sections.join("")}`);
};

const runAnalysis = async (get: (name: string) => string | undefined, has: (name: string) => boolean) => {
  const docId = get("doc") ?? process.env.JAM_DOCS?.split(",")[0]?.trim();
  const port = get("port") ?? process.env.BRIDGE_PORT ?? "8790";
  if (!docId) throw new Error("--doc or JAM_DOCS required");
  const response = await fetch(`http://127.0.0.1:${port}/st3/analysis/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ docId, rootObjectIds: get("root") ? [get("root")] : undefined }),
  });
  const data = await response.json() as { findings?: Array<{ severity?: string; title?: string }>; error?: string };
  if (!response.ok) throw new Error(data.error ?? `analysis HTTP ${response.status}`);
  const findings = data.findings ?? [];
  const out = get("out") ?? get("html");
  if (out) writeReport(out, data, Boolean(get("html")));
  if (has("json")) process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  else for (const finding of findings) process.stdout.write(`${finding.severity ?? "?"} ${finding.title ?? ""}\n`);
  const failOn = get("fail-on") ?? "blocker";
  const rank: Record<string, number> = { low: 1, medium: 2, high: 3, blocker: 4 };
  const threshold = rank[failOn] ?? 4;
  const failed = findings.some(finding => (rank[finding.severity ?? "low"] ?? 1) >= threshold);
  process.exit(failed ? 1 : 0);
};


const runRules = async (get: (name: string) => string | undefined, has: (name: string) => boolean) => {
  const port = get("port") ?? process.env.BRIDGE_PORT ?? "8790";
  if (has("coverage")) {
    const docId = get("doc") ?? process.env.JAM_DOCS?.split(",")[0]?.trim();
    if (!docId) throw new Error("--doc or JAM_DOCS required");
    const response = await fetch(`http://127.0.0.1:${port}/st3/tests/coverage?docId=${encodeURIComponent(docId)}`);
    const data = await response.json() as Record<string, unknown>;
    if (!response.ok) throw new Error(String(data.error ?? `coverage HTTP ${response.status}`));
    const out = get("out") ?? get("html");
    if (out) writeReport(out, data, Boolean(get("html")));
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    process.exit(0);
    return;
  }
  if (has("compare")) {
    const docA = get("a") ?? get("doc-a");
    const docB = get("b") ?? get("doc-b");
    if (!docA || !docB) throw new Error("--a and --b required for compare");
    const response = await fetch(`http://127.0.0.1:${port}/st3/rules/compare`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docA, docB }),
    });
    const data = await response.json() as Record<string, unknown>;
    if (!response.ok) throw new Error(String(data.error ?? `compare HTTP ${response.status}`));
    const out = get("out") ?? get("html");
    if (out) writeReport(out, data, Boolean(get("html")));
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    const diff = data as { onlyA?: unknown[]; onlyB?: unknown[] };
    process.exit((diff.onlyA?.length ?? 0) + (diff.onlyB?.length ?? 0) > 0 ? 1 : 0);
    return;
  }
  const docId = get("doc") ?? process.env.JAM_DOCS?.split(",")[0]?.trim();
  if (!docId) throw new Error("--doc or JAM_DOCS required");
  const response = await fetch(`http://127.0.0.1:${port}/st3/rules/run`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docId }),
  });
  const data = await response.json() as { results?: Array<{ rule?: { status?: string; title?: string } }>; error?: string };
  if (!response.ok) throw new Error(data.error ?? `rules HTTP ${response.status}`);
  const out = get("out") ?? get("html");
  if (out) writeReport(out, data, Boolean(get("html")));
  if (has("json")) process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  else for (const result of data.results ?? []) process.stdout.write(`${result.rule?.status ?? "?"} ${result.rule?.title ?? ""}\n`);
  const failed = (data.results ?? []).some(result => result.rule?.status === "failing" || result.rule?.status === "unknown");
  process.exit(failed ? 1 : 0);
};


const runEval = async (get: (name: string) => string | undefined, has: (name: string) => boolean) => {
  const casesPath = get("cases") ?? join(root, "evals", "workflow-tabs.json");
  const cases = JSON.parse(readFileSync(casesPath, "utf8")) as IEvalCase[];
  const report = await runEvalCases(cases);
  const out = get("out");
  if (out) writeFileSync(out, JSON.stringify(report, null, 2));
  if (has("json") || !out) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.ok ? 0 : 1);
};


const runSecurity = async (get: (name: string) => string | undefined, has: (name: string) => boolean) => {
  const repoRoot = get("root") ?? (existsSync(join(process.cwd(), "security", "findings.json")) ? process.cwd() : join(root, "..", ".."));
  if (has("id")) {
    const { registry } = readSecurityRegistry(repoRoot);
    const finding = registry.findings.find(item => item.id === get("id"));
    if (!finding) { process.stderr.write(`finding not found: ${get("id")}\n`); process.exit(1); }
    process.stdout.write(`${JSON.stringify(finding, null, 2)}\n`);
    return;
  }
  const result = verifySecurityRegistry(repoRoot);
  if (has("json")) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    for (const finding of result.findings) process.stdout.write(`${finding.id}\t${finding.status}\t${finding.remainingRisk ? "risk" : ""}\n`);
    if (!result.ok) process.stderr.write(`${result.errors.join("\n")}\n`);
  }
  process.exit(result.ok ? 0 : 1);
};


const runDecisions = async (get: (name: string) => string | undefined, has: (name: string) => boolean) => {
  const repoRoot = get("root") ?? (existsSync(join(process.cwd(), "docs", "decisions", "index.json")) ? process.cwd() : join(root, "..", ".."));
  if (has("add")) {
    const file = get("add");
    if (!file) throw new Error("--add <json-file> required");
    const input = JSON.parse(readFileSync(file, "utf8"));
    const decision = recordDecision(input, repoRoot);
    process.stdout.write(`${decision.id}\n`);
    return;
  }
  if (has("id")) {
    const decision = getDecision(get("id") ?? "", repoRoot);
    if (!decision) { process.stderr.write(`decision not found: ${get("id")}\n`); process.exit(1); }
    process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
    return;
  }
  const decisions = listDecisions(get("query"), repoRoot);
  if (has("json")) process.stdout.write(`${JSON.stringify({ decisions }, null, 2)}\n`);
  else for (const decision of decisions) process.stdout.write(`${decision.id}\t${decision.status}\t${decision.title}\n`);
};


const runPlan = async (get: (name: string) => string | undefined, has: (name: string) => boolean) => {
  const repoRoot = get("root") ?? (existsSync(join(process.cwd(), "plans")) ? process.cwd() : join(root, "..", ".."));
  const file = get("file") ?? join(repoRoot, "plans", "agent-reliability.json");
  const manifest = readPlanManifest(file);
  if (has("render")) { process.stdout.write(renderPlanMarkdown(manifest)); return; }
  if (has("stale")) {
    const stale = stalePlanItems(manifest, repoRoot);
    if (has("json")) process.stdout.write(`${JSON.stringify({ stale }, null, 2)}\n`);
    else for (const item of stale) process.stdout.write(`${item.id}: ${item.reason}\n`);
    process.exit(stale.length ? 1 : 0);
  }
  const errors = validatePlanManifest(manifest, repoRoot);
  if (has("json")) process.stdout.write(`${JSON.stringify({ ok: errors.length === 0, errors }, null, 2)}\n`);
  else if (!errors.length) process.stdout.write("plan ok\n");
  else process.stderr.write(`${errors.join("\n")}\n`);
  process.exit(errors.length ? 1 : 0);
};


const runSelfCheck = async (get: (name: string) => string | undefined) => {
  const file = get("file");
  if (!file) throw new Error("--file <json> required");
  const input = JSON.parse(readFileSync(file, "utf8")) as ISelfCheckInput;
  const report = validateSelfCheck(input, get("root") ?? process.cwd());
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.ok ? 0 : 1);
};


const runIntegrations = async (
  get: (name: string) => string | undefined,
  has: (name: string) => boolean,
) => {
  const api = get("api") ?? process.env.JAM_API ?? "http://127.0.0.1:8787";
  const client = createIntegrationClient({
    api,
    token: get("jam-token") ?? process.env.JAM_TOKEN,
    cookie: get("cookie") ?? process.env.JAM_COOKIE,
  });
  if (has("events")) {
    const events = await client.listEvents(Number(get("limit") ?? 100));
    process.stdout.write(`${JSON.stringify({ events }, null, 2)}\n`);
    return;
  }
  if (has("mappings")) {
    const mappings = await client.listMappings({
      docId: get("doc"),
      connectionId: get("connection"),
    });
    process.stdout.write(`${JSON.stringify({ mappings }, null, 2)}\n`);
    return;
  }
  if (has("connect-url")) {
    const provider = get("provider");
    if (!provider) throw new Error("--provider required");
    const result = await client.oauthStart({
      provider,
      name: get("name"),
      config: get("config") ? JSON.parse(get("config")!) : undefined,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (has("connect")) {
    const provider = get("provider");
    if (!provider) throw new Error("--provider required");
    const config = get("config") ? JSON.parse(get("config")!) : {};
    if (get("webhook-url")) config.webhookUrl = get("webhook-url");
    const connection = await client.connect({
      provider,
      name: get("name"),
      authType: get("auth-type"),
      config,
      token: get("provider-token") ?? process.env.INTEGRATION_TOKEN,
    });
    process.stdout.write(`${JSON.stringify({ connection }, null, 2)}\n`);
    return;
  }
  const [providers, connections] = await Promise.all([
    client.providers(),
    client.listConnections(),
  ]);
  process.stdout.write(`${JSON.stringify({ providers, connections }, null, 2)}\n`);
};

const main = async () => {
  const { command, get, has } = flags();
  if (command === "install") return install();
  if (command === "uninstall") return uninstall();
  if (command === "status") return status();
  if (command === "start") return start();
  if (command === "stop") return stop();
  if (command === "analysis") return runAnalysis(get, has);
  if (command === "rules") return runRules(get, has);
  if (command === "eval") return runEval(get, has);
  if (command === "security") return runSecurity(get, has);
  if (command === "decisions") return runDecisions(get, has);
  if (command === "integrations") return runIntegrations(get, has);
  if (command === "plan") return runPlan(get, has);
  if (command === "selfcheck") return runSelfCheck(get);
  if (command === "doctor") {
    ensureBuilt();
    const paths = appPaths();
    const ok = await runDoctor({
      configPath: paths.config,
      mcpPath,
      bridgePort: 8790,
    });
    process.exit(ok ? 0 : 1);
  }
  printHelp();
};

main().catch(error => {
  process.stderr.write(`st3: ${String(error)}\n`);
  process.exit(1);
});
