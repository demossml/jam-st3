/* oxlint-disable max-lines-per-function */
import { acquireLock } from "../src/lock";
import { createBridge } from "../src/bridge";
import { createBoardClient } from "../src/board/client";
import { createLogger } from "../src/logger";
import { openDb } from "../src/db";
import { createDbScopeStore } from "../src/focus/scope";
import { setFocusStore } from "../src/focus/api";
import { healthPayload, startHealthServer } from "../src/health";
import { createMcpClient } from "../src/t3/mcp";
import { createThreadClient } from "../src/t3/messages";
import { createSender } from "../src/t3/send";
import { readConfig, readConfigFile } from "../src/config";
import { createActionHandler } from "../src/actions";
import { startCodeWatcher } from "../src/sync-watch";
import { getSyncSetting } from "../src/db";
import { recoverBridgeState } from "../src/startup";
import { runSync } from "../src/sync";
import { refreshTestIndex } from "../src/analysis/test-index";
import { listAllRules } from "../src/analysis/rule-store";
import { getActiveBoard } from "../src/agent/identity";
import { linkRulesToTests } from "../src/analysis/rule-engine";

const configPath =
  process.argv.find(arg => arg.startsWith("--config="))?.slice(9) ??
  (process.argv.includes("--config")
    ? process.argv[process.argv.indexOf("--config") + 1]
    : undefined);

const startServer = (
  config: ReturnType<typeof readConfig>,
  actions: ReturnType<typeof createActionHandler>,
  startedAt: number,
  db: import("node:sqlite").DatabaseSync,
  eventClients: Set<import("node:http").ServerResponse>,
) =>
  startHealthServer({
    port: config.port,
    onRequest: async (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/st3/events") {
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
          "access-control-allow-origin": "*",
        });
        response.write(`event: ready\ndata: {}\n\n`);
        eventClients.add(response);
        request.on("close", () => eventClients.delete(response));
        return true;
      }
      return actions(request, response);
    },
    payload: () =>
      healthPayload({
        startedAt,
        now: Date.now(),
        checks: { bridge: true, thread: Boolean(config.t3ThreadId) },
        details: {
          tenantId: config.tenantId,
          docs: config.jamDocs,
          activeBoard: getActiveBoard(db),
          pendingOutbox: (db.prepare("SELECT COUNT(*) AS count FROM outbox WHERE status='pending'").get() as { count: number }).count,
          runningJobs: (db.prepare("SELECT COUNT(*) AS count FROM jobs WHERE status IN ('starting','running')").get() as { count: number }).count,
        },
      }),
  });

const main = async () => {
  const config = configPath
    ? readConfigFile(configPath)
    : readConfig(process.env);
  const log = createLogger(line => process.stdout.write(`${line}\n`));
  const db = openDb(config.dbPath);
  setFocusStore(createDbScopeStore(db, config.tenantId));
  recoverBridgeState(db, (message, data) => log.info(message, data));
  const release = acquireLock(`${config.dbPath}.lock`);
  const board = createBoardClient({
    api: config.jamApi,
    token: config.jamToken,
    cookie: config.jamCookie,
  });
  if (!config.t3Credential) {
    throw new Error(
      "T3 credential missing: run `st3 doctor` / set T3_CREDENTIAL",
    );
  }
  const mcp = createMcpClient({
    endpoint: config.t3Endpoint,
    credential: config.t3Credential,
  });
  const threads = createThreadClient(mcp);
  const sender = createSender({ db, send: input => threads.send(input) });
  const bridge = createBridge({ config, db, board, threads, sender, log });
  const startedAt = Date.now();
  const eventClients = new Set<import("node:http").ServerResponse>();
  const broadcast = (event: { type: string; docId: string; tabId?: string | null; version?: number; eventId?: string; [key: string]: unknown }) => {
    const id = event.eventId ?? (event.version !== undefined ? `tab-${event.version}` : undefined);
    const payload = `${id ? `id: ${id}\n` : ""}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const client of eventClients) {
      try { client.write(payload); } catch { eventClients.delete(client); }
    }
  };
  const actions = createActionHandler({
    board,
    send: (docId, text, mode) => bridge.send(docId, text, mode),
    log,
    db,
    tenantId: config.tenantId,
    allowedDocs: config.jamDocs,
    codeRoots: config.codeRoots,
    onEvent: broadcast,
  });
  const server = await startServer(config, actions, startedAt, db, eventClients);
  await bridge.start();
  const stopWatcher = startCodeWatcher(config.codeRoots, file => {
    const isTest = !file || /(^|\/)(tests?|__tests__)\//.test(file) || /\.(test|spec)\.[tj]sx?$/.test(file);
    if (isTest) {
      try {
        const tests = refreshTestIndex(db, config.codeRoots);
        const linked = linkRulesToTests(db, listAllRules(db));
        log.info("test index refreshed by watcher", { tests: tests.length, linked, file });
      } catch (error) {
        log.warn("test index refresh failed", { error: String(error) });
      }
    }
    for (const docId of bridge.docs()) {
      const auto = config.autoSync || Boolean(getSyncSetting(db, docId)?.auto);
      if (!auto) continue;
      void runSync(
        { board, log, codeRoots: config.codeRoots, db },
        docId,
      ).catch(error =>
        log.warn("auto sync failed", { docId, error: String(error) }),
      );
    }
  });
  log.info("st3 bridge listening", { port: server.port, tenantId: config.tenantId, docs: config.jamDocs });
  const stop = async () => {
    stopWatcher();
    bridge.stop();
    await server.close();
    db.close();
    release();
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void stop());
  }
};

main().catch(error => {
  process.stderr.write(`st3 bridge failed: ${String(error)}\n`);
  process.exit(1);
});
