import * as React from "react";

type EmbedSnapshot = {
  doc: {
    title?: string;
    order: string[];
    objects: Record<string, { id: string; kind: string; text?: string; widget?: { type?: string; title?: string } }>;
    sizes: Record<string, { width: number; height: number }>;
    tabs?: Array<{ id: string; title: string; objectIds: string[]; kind?: string }>;
  };
  positions: Record<string, { x: number; y: number }>;
};

type EmbedData = {
  docId: string;
  tabId: string | null;
  role: "viewer" | "editor";
  rev: number;
  snapshot: { doc: EmbedSnapshot["doc"]; positions: EmbedSnapshot["positions"] } | null;
};

export function EmbedPage({ docId }: { docId: string }) {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") ?? "";
  const [data, setData] = React.useState<EmbedData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState<string | null>(params.get("tab"));
  const bridgeUrl = import.meta.env.VITE_ST3_BRIDGE_URL ?? "http://127.0.0.1:8790";
  const load = React.useCallback(async () => {
    if (!token) {
      setError("Embed token is missing");
      return;
    }
    const response = await fetch(`/api/embed/${encodeURIComponent(token)}/snapshot`, { cache: "no-store" });
    const body = (await response.json()) as EmbedData & { error?: string };
    if (!response.ok) {
      setError(body.error ?? "Invalid embed token");
      return;
    }
    setData(body);
    setActiveTab(current => current ?? body.tabId ?? null);
    setError(null);
  }, [token]);
  React.useEffect(() => {
    void load().catch(() => setError("Failed to load embedded board"));
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(`${bridgeUrl}/st3/events?docId=${encodeURIComponent(docId)}`);
    const refresh = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as { docId?: string; tabId?: string | null };
        if (payload.docId && payload.docId !== docId) return;
        if (payload.tabId) setActiveTab(payload.tabId);
        void load();
      } catch { /* ignore */ }
    };
    source.addEventListener("tab.activate", refresh);
    source.addEventListener("present.start", refresh);
    return () => source.close();
  }, [bridgeUrl, docId, load]);
  if (error) {
    return <div className="app-notice" role="alert">{error}</div>;
  }
  if (!data?.snapshot) {
    return <div className="app-notice" role="status">Loading embedded board…</div>;
  }
  const { doc, positions } = data.snapshot;
  const tabs = doc.tabs ?? [];
  const active = tabs.find(tab => tab.id === activeTab) ?? null;
  const ids = active ? active.objectIds.filter(id => Boolean(doc.objects[id])) : doc.order.filter(id => doc.objects[id] && doc.objects[id]!.kind !== "section");
  const boxes = ids
    .map(id => ({ id, position: positions[id], size: doc.sizes[id], object: doc.objects[id]! }))
    .filter((box): box is { id: string; position: { x: number; y: number }; size: { width: number; height: number }; object: EmbedSnapshot["doc"]["objects"][string] } => Boolean(box.position && box.size && box.object));
  if (boxes.length === 0) {
    return (
      <div className="embed-shell">
        <header className="embed-top"><strong>{doc.title ?? "Board"}</strong><a href={`/board/${docId}`}>Open full board</a></header>
        <div className="app-notice">This tab has no objects yet.</div>
      </div>
    );
  }
  const minX = Math.min(...boxes.map(box => box.position.x));
  const minY = Math.min(...boxes.map(box => box.position.y));
  const maxX = Math.max(...boxes.map(box => box.position.x + box.size.width));
  const maxY = Math.max(...boxes.map(box => box.position.y + box.size.height));
  const width = maxX - minX + 80;
  const height = maxY - minY + 80;
  return (
    <div className="embed-shell">
      <header className="embed-top">
        <strong>{doc.title ?? "Board"}</strong>
        <span>{active?.title ?? "All"}</span>
        <span className="embed-role">{data.role}</span>
        <a href={`/board/${docId}${activeTab ? `?tab=${encodeURIComponent(activeTab)}` : ""}`}>Open full board</a>
      </header>
      {tabs.length > 0 ? (
        <nav className="embed-tabs">
          <button type="button" data-active={activeTab === null ? "" : undefined} onClick={() => setActiveTab(null)}>All</button>
          {tabs.map(tab => (
            <button key={tab.id} type="button" data-active={activeTab === tab.id ? "" : undefined} onClick={() => setActiveTab(tab.id)}>{tab.title}</button>
          ))}
        </nav>
      ) : null}
      <main className="embed-stage">
        <div className="embed-world" style={{ width, height, transform: `scale(1)` }}>
          {boxes.map(box => (
            <div
              key={box.id}
              className={`embed-object embed-object--${box.object.kind}`}
              style={{
                left: box.position.x - minX + 40,
                top: box.position.y - minY + 40,
                width: box.size.width,
                height: box.size.height,
              }}
            >
              <div className="embed-object-title">{box.object.widget?.title || box.object.text || box.object.kind}</div>
              {box.object.widget ? <span className="embed-object-meta">{box.object.widget.type}</span> : null}
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
