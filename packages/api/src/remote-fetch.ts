import { safeRemoteUrl } from "./remote-url";

const isRedirect = (status: number) => status >= 300 && status < 400;

export async function fetchRemoteImage(
  start: URL,
  fetcher: typeof fetch = fetch,
  maxHops = 4,
  timeoutMs = 10_000,
): Promise<Response | null> {
  let target: URL | null = start;
  const deadline = Date.now() + Math.max(1, timeoutMs);
  for (let hop = 0; hop < maxHops; hop += 1) {
    if (!target) break;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timeoutReject: ((reason: Error) => void) | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timeoutReject = reject;
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("remote image timeout"));
      }, remaining);
    });
    let response: Response;
    try {
      response = await Promise.race([
        fetcher(target, { redirect: "manual", signal: controller.signal }),
        timeout,
      ]);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      void timeoutReject;
    }
    if (!isRedirect(response.status)) {
      return response.ok ? response : null;
    }
    const location: string | null = response.headers.get("location");
    response.body?.cancel().catch(() => undefined);
    target = location ? safeRemoteUrl(location, target.origin) : null;
  }
  return null;
}
