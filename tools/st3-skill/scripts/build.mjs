import { build } from "esbuild";
import { chmodSync } from "node:fs";

await build({
  entryPoints: { mcp: "src/entry/mcp.ts", bridge: "src/entry/bridge.ts" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outdir: "dist",
  external: ["ws", "typescript"],
  logLevel: "warning",
});
await build({
  entryPoints: ["src/cli.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: "dist/cli.js",
  external: ["ws", "typescript"],
  logLevel: "warning",
});
const cli = "dist/cli.js";
const code = (await import("node:fs/promises")).readFile(cli, "utf8");
const withShebang = (await code).startsWith("#!")
  ? await code
  : `#!/usr/bin/env node\n${await code}`;
(await import("node:fs/promises")).writeFile(cli, withShebang);
chmodSync(cli, 0o755);
console.log("built dist/mcp.js dist/bridge.js dist/cli.js");
