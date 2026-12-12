import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const api = process.env.JAM_API ?? "http://127.0.0.1:8787";
const doc = process.env.JAM_DOC ?? "doc-98df8384-b2f4-4627-8879-4e0da1264bb8";
const bin = new URL("../dist/mcp.js", import.meta.url).pathname;
const child = spawn(process.execPath, [bin], {
  env: {
    PATH: process.env.PATH,
    JAM_API: api,
    BRIDGE_DB: "/tmp/st3-detail.sqlite",
  },
  stdio: ["pipe", "pipe", "pipe"],
});
let stderr = "";
child.stderr.on("data", c => (stderr += c));
let buffer = "";
let nextId = 0;
const pending = new Map();
child.stdout.on("data", chunk => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line) continue;
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  }
});
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    const started = performance.now();
    pending.set(id, msg =>
      msg.error
        ? reject(new Error(msg.error.message))
        : resolve({ value: msg.result, ms: performance.now() - started }),
    );
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
    );
  });
const call = async (name, args) => {
  const out = await rpc("tools/call", { name, arguments: args });
  return { value: JSON.parse(out.value.content[0].text), ms: out.ms };
};
await rpc("initialize", {});
await call("board_clear", { docId: doc, runNonce: "v2", scope: "all" });

const diagrams = JSON.parse(
  readFileSync(new URL("../docs/detail-map.json", import.meta.url), "utf8"),
).diagrams;

const results = [];
for (const item of diagrams) {
  const out = await call("board_diagram", {
    docId: doc,
    runNonce: "v2",
    diagram: { ...item, prune: false },
    validate: true,
  });
  results.push({
    id: item.id,
    ms: Math.round(out.ms),
    nodes: item.nodes.length,
    edges: item.edges.length,
    validation: (out.value.validation ?? []).map(i => i.code),
    error: out.value.error ?? null,
  });
}
const all = await call("board_validate", { docId: doc });
const snap = await (await fetch(`${api}/api/docs/${doc}/snapshot`)).json();
writeFileSync(
  "/tmp/detail-v2.json",
  JSON.stringify(
    {
      diagrams,
      results,
      issues: all.value.issues,
      rev: snap.rev,
      objects: snap.snapshot.doc.order.length,
      connectors: snap.snapshot.doc.connectors.length,
    },
    null,
    1,
  ),
);
console.log(
  JSON.stringify(
    {
      results,
      issues: all.value.issues.map(i => i.code),
      rev: snap.rev,
      objects: snap.snapshot.doc.order.length,
      connectors: snap.snapshot.doc.connectors.length,
      stderr: stderr.trim().slice(0, 300) || null,
    },
    null,
    1,
  ),
);
child.stdin.end();
