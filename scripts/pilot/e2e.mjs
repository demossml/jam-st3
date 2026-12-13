import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const skill = join(root, "tools/st3-skill");
const api = process.env.JAM_API ?? "http://127.0.0.1:8787";
const bridge = process.env.ST3_BRIDGE ?? "http://127.0.0.1:8790";
const docId = process.env.JAM_DOCS?.split(",")[0]?.trim();
const codeRoots = process.env.ST3_CODE_ROOTS ?? root;
if (!docId) throw new Error("JAM_DOCS is required");

const env = {
  ...process.env,
  JAM_API: api,
  BRIDGE_DB: process.env.BRIDGE_DB ?? "/tmp/st3-actions.sqlite",
  ST3_CODE_ROOTS: codeRoots,
};

const rpc = (name, args, child) =>
  new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9);
    const timer = setTimeout(() => reject(new Error(`rpc timeout: ${name}`)), 30_000);
    let buffer = "";
    const onData = chunk => {
      buffer += chunk.toString();
      const line = buffer.split("\n").find(item => item.includes(`"id":${id}`));
      if (!line) return;
      buffer = "";
      clearTimeout(timer);
      child.stdout.off("data", onData);
      try {
        const message = JSON.parse(line);
        if (message.error) reject(new Error(message.error.message ?? name));
        else resolve(JSON.parse(message.result.content[0].text));
      } catch (error) {
        reject(error);
      }
    };
    child.stdout.on("data", onData);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) + "\n");
  });

const startMcp = () => {
  const child = spawn(process.execPath, [join(skill, "dist/mcp.js")], { env, stdio: ["pipe", "pipe", "inherit"] });
  return child;
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const getSnapshot = async () => {
  const response = await fetch(`${api}/api/docs/${docId}/snapshot`);
  if (!response.ok) throw new Error(`snapshot HTTP ${response.status}`);
  return response.json();
};
const putSnapshot = async (snapshot, rev) => {
  const response = await fetch(`${api}/api/docs/${docId}/snapshot`, {
    method: "PUT",
    headers: { "content-type": "application/json", "if-match": String(rev) },
    body: JSON.stringify(snapshot),
  });
  if (!response.ok) throw new Error(`snapshot PUT ${response.status}`);
  return response.json();
};

const stamp = Date.now();
const parent = `pilot-e2e-${stamp}`;
const childId = `${parent}/child`;
let mcp = startMcp();
let original;
let originalRev;
try {
  for (const [name, url] of [["api", `${api}/api/docs`], ["bridge", `${bridge}/healthz`]]) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${name} health ${response.status}`);
  }

  const current = await getSnapshot();
  original = structuredClone(current.snapshot);
  originalRev = current.rev;
  const snapshot = structuredClone(current.snapshot);
  snapshot.doc.objects[parent] = {
    id: parent,
    kind: "rect",
    text: "Pilot e2e",
    color: "shape-gray-tint",
  };
  snapshot.doc.sizes[parent] = { width: 200, height: 64 };
  snapshot.positions[parent] = { x: 0, y: -500 };
  snapshot.doc.order.push(parent);
  await putSnapshot(snapshot, current.rev);

  const focus = await rpc("board_focus_create", { docId, objectIds: [parent], edgeIds: [], depth: 1 }, mcp);
  const focusId = focus.scope.id;
  const outline = await rpc("board_scope_outline", { focusId }, mcp);
  if (!outline.scope.objectIds.includes(parent)) throw new Error("focus outline missing parent");

  await rpc("board_expand_block", {
    docId,
    parentId: parent,
    level: 1,
    children: [{ id: childId, text: "Pilot child" }],
  }, mcp);
  await rpc("board_collapse_block", { docId, parentId: parent, collapsed: true }, mcp);
  await rpc("board_collapse_block", { docId, parentId: parent, collapsed: false }, mcp);

  mcp.kill();
  await sleep(300);
  mcp = startMcp();
  const restored = await rpc("board_focus_get", { focusId }, mcp);
  if (restored.scope.id !== focusId) throw new Error("focus did not survive MCP restart");

  const analysis = await fetch(`${bridge}/st3/analysis/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ docId, rootObjectIds: [parent] }),
  }).then(response => {
    if (!response.ok) throw new Error(`analysis ${response.status}`);
    return response.json();
  });
  if (!analysis.run?.id) throw new Error("analysis run missing");
  console.log(JSON.stringify({ ok: true, focusId, analysisRun: analysis.run.id, findings: analysis.findings.length }, null, 2));
} finally {
  if (mcp) mcp.kill();
  if (original && typeof originalRev === "number") {
    try { await putSnapshot(original, (await getSnapshot()).rev); } catch (error) { console.error("cleanup failed", error); }
  }
}
