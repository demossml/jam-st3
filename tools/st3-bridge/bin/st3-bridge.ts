import { createBridge } from "../src/bridge";
import { createBoardClient } from "../src/board/client";
import { createLogger } from "../src/logger";
import { openDb } from "../src/db";
import { healthPayload, startHealthServer } from "../src/health";
import { createMcpClient } from "../src/t3/mcp";
import { createThreadClient } from "../src/t3/messages";
import { createSender } from "../src/t3/send";
import { readConfig } from "../src/config";

const main = async () => {
  const config = readConfig(process.env);
  const log = createLogger(line => process.stdout.write(`${line}\n`));
  const db = openDb(config.dbPath);
  const board = createBoardClient({ api: config.jamApi });
  const mcp = createMcpClient({
    endpoint: config.t3Endpoint,
    credential: config.t3Credential,
  });
  const threads = createThreadClient(mcp);
  const sender = createSender({ db, send: input => threads.send(input) });
  const bridge = createBridge({ config, db, board, threads, sender, log });
  const startedAt = Date.now();
  const server = await startHealthServer({
    port: config.port,
    payload: () =>
      healthPayload({
        startedAt,
        now: Date.now(),
        checks: { bridge: true },
      }),
  });
  await bridge.start();
  log.info("st3 bridge listening", { port: server.port });
  const stop = async () => {
    bridge.stop();
    await server.close();
    db.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
};

main().catch(error => {
  process.stderr.write(`st3 bridge failed: ${String(error)}\n`);
  process.exit(1);
});
