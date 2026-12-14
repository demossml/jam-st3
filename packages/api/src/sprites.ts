import type { Env } from "./env";

type SpriteExecResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

const API = "https://api.sprites.dev";
const EXEC_BUDGET_MS = 15 * 60 * 1000;

const spriteName = (docId: string) =>
  `uikit-${docId
    .replace(/[^a-z0-9-]/gi, "-")
    .toLowerCase()
    .slice(0, 54)}`;

async function spriteApi(
  env: Env,
  path: string,
  init: RequestInit = {},
  timeoutMs?: number,
) {
  if (!env.SPRITE_TOKEN) throw new Error("SPRITE_TOKEN is not configured");
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${env.SPRITE_TOKEN}`);
  const controller = new AbortController();
  const timer = timeoutMs
    ? setTimeout(() => controller.abort(), timeoutMs)
    : undefined;
  try {
    return await fetch(`${env.SPRITE_API_URL ?? API}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getSprite(env: Env, name: string) {
  const response = await spriteApi(
    env,
    `/v1/sprites/${encodeURIComponent(name)}`,
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Sprite lookup failed: ${response.status}`);
  return (await response.json()) as {
    id: string;
    name: string;
    url: string | null;
    status: string;
    last_running_at: string | null;
  };
}

export async function ensureSprite(env: Env, docId: string) {
  const name = spriteName(docId);
  const existing = await getSprite(env, name);
  if (existing) return existing;
  const response = await spriteApi(
    env,
    `/v1/sprites?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, start: true }),
    },
  );
  if (!response.ok && response.status !== 409) {
    throw new Error(`Sprite create failed: ${response.status}`);
  }
  const created = await getSprite(env, name);
  if (!created) throw new Error("Sprite was not created");
  return created;
}

function decodeFrames(bytes: Uint8Array) {
  const decoder = new TextDecoder();
  const stdout: string[] = [];
  const stderr: string[] = [];
  let exitCode = 0;
  let cursor = 0;
  while (cursor < bytes.length) {
    const stream = bytes[cursor++];
    let end = cursor;
    while (end < bytes.length && ![1, 2, 3].includes(bytes[end])) end += 1;
    const payload = bytes.slice(cursor, end);
    if (stream === 1) stdout.push(decoder.decode(payload));
    if (stream === 2) stderr.push(decoder.decode(payload));
    if (stream === 3) exitCode = payload[0] ?? 0;
    cursor = end;
  }
  return { exitCode, stdout: stdout.join(""), stderr: stderr.join("") };
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function execOnce(
  env: Env,
  sprite: { name: string },
  query: URLSearchParams,
  timeoutMs: number,
) {
  return spriteApi(
    env,
    `/v1/sprites/${encodeURIComponent(sprite.name)}/exec?${query}`,
    { method: "POST" },
    timeoutMs,
  );
}

async function recreateUnstarted(
  env: Env,
  docId: string,
  sprite: { name: string },
) {
  const info = await getSprite(env, sprite.name);
  if (!info || info.last_running_at !== null) return null;
  await spriteApi(env, `/v1/sprites/${encodeURIComponent(sprite.name)}`, {
    method: "DELETE",
  });
  await wait(1_000);
  return ensureSprite(env, docId);
}

async function execWithRetry(
  env: Env,
  sprite: { name: string },
  query: URLSearchParams,
  deadline: number,
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    let response: Response;
    try {
      response = await execOnce(env, sprite, query, remaining);
    } catch {
      return {
        exitCode: 124,
        stdout: "",
        stderr: "Sprite exec timed out after 15 minutes",
      };
    }
    if (response.ok) {
      return decodeFrames(new Uint8Array(await response.arrayBuffer()));
    }
    if (response.status !== 503) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `Sprite exec failed: ${response.status} ${await response.text()}`,
      };
    }
    await wait(1_000 * (attempt + 1));
    if (Date.now() >= deadline) return null;
    const updated = await getSprite(env, sprite.name);
    if (updated) sprite = updated;
  }
  return null;
}

export async function spriteExec(
  env: Env,
  docId: string,
  command: string,
  cwd?: string,
): Promise<SpriteExecResult> {
  let sprite = await ensureSprite(env, docId);
  const query = new URLSearchParams();
  for (const arg of ["bash", "-lc", command]) query.append("cmd", arg);
  if (cwd) query.set("dir", cwd);
  const deadline = Date.now() + EXEC_BUDGET_MS;
  const first = await execWithRetry(env, sprite, query, deadline);
  if (first) return first;
  const replacement = await recreateUnstarted(env, docId, sprite);
  if (!replacement) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: "Sprite exec failed: 503 after wake retries; workspace preserved",
    };
  }
  const second = await execWithRetry(env, replacement, query, deadline);
  return (
    second ?? {
      exitCode: 1,
      stdout: "",
      stderr: "Sprite exec failed: 503 after wake retries",
    }
  );
}

export async function startSpritePreview(
  env: Env,
  docId: string,
  command: string,
  port: number,
) {
  const sprite = await ensureSprite(env, docId);
  const base = `/v1/sprites/${encodeURIComponent(sprite.name)}/services/web`;
  await spriteApi(env, base, { method: "DELETE" }).catch(() => undefined);
  const response = await spriteApi(env, base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      cmd: "bash",
      args: ["-lc", command],
      dir: "/home/sprite",
      http_port: port,
    }),
  });
  if (!response.ok) {
    throw new Error(`Preview service failed: ${response.status}`);
  }
  const info = await getSprite(env, sprite.name);
  if (!info?.url) throw new Error("Sprite has no preview URL");
  return { name: sprite.name, url: info.url };
}

async function activePreviewPort(
  env: Env,
  sprite: { name: string },
  port?: number,
) {
  if (!port) return null;
  const service = await spriteApi(
    env,
    `/v1/sprites/${encodeURIComponent(sprite.name)}/services/web`,
  );
  if (!service.ok) return null;
  const active = (await service.json()) as { http_port?: number };
  return active.http_port && active.http_port !== port
    ? active.http_port
    : null;
}


export const validateSpritePath = (path: string): string | null => {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { return null; }
  if (
    decoded.startsWith("//") ||
    decoded.includes("\\") ||
    decoded.includes("\r") ||
    decoded.includes("\n") ||
    /^[a-z][a-z0-9+.-]*:/i.test(decoded)
  ) return null;
  return path;
};

export async function spriteProxy(
  env: Env,
  docId: string,
  request: Request,
  path: string,
  port?: number,
) {
  const sprite = await ensureSprite(env, docId);
  if (!sprite.url) throw new Error("Sprite has no URL");
  const mismatch = await activePreviewPort(env, sprite, port);
  if (mismatch) {
    return new Response(
      `Preview service is on port ${mismatch}, not ${port}. Only one Sprite preview port is active at a time.`,
      { status: 409 },
    );
  }
  const safePath = validateSpritePath(path);
  if (!safePath) return new Response("Invalid preview path", { status: 400 });
  const url = new URL(request.url);
  const base = new URL(sprite.url);
  const target = new URL(`${safePath}${url.search}`, base);
  if (target.origin !== base.origin) return new Response("Preview origin mismatch", { status: 400 });
  const response = await fetch(target, {
    method: request.method,
    headers: {
      authorization: `Bearer ${env.SPRITE_TOKEN ?? ""}`,
      "content-type":
        request.headers.get("content-type") ?? "application/octet-stream",
    },
    body:
      request.method === "GET" || request.method === "HEAD"
        ? undefined
        : request.body,
  });
  return response;
}
