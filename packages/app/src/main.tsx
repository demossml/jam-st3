import * as React from "react";
import { createRoot } from "react-dom/client";

const DocsPage = React.lazy(() =>
  import("./docs").then(module => ({ default: module.DocsPage })),
);
const LoginPage = React.lazy(() =>
  import("./login").then(module => ({ default: module.LoginPage })),
);
const BoardPage = React.lazy(() => import("./board-page"));
const EmbedPage = React.lazy(() => import("./embed-page").then(module => ({ default: module.EmbedPage })));

const rawPath = window.location.pathname.replace(/\/+$/, "");
const path = rawPath === "/docs" ? "/" : rawPath;
if (rawPath === "/docs") {
  window.history.replaceState(
    null,
    "",
    `/${window.location.search}${window.location.hash}`,
  );
}
const embedMatch = /^\/embed\/([^/]+)$/.exec(path);
const embedDocId = embedMatch?.[1] ? decodeURIComponent(embedMatch[1]) : undefined;
const boardMatch = /^\/board(?:\/([^/]+))?$/.exec(path);
const docId = boardMatch?.[1] ? decodeURIComponent(boardMatch[1]) : undefined;
const newBoard = path === "/board/new";

const route = embedDocId ? (
  <EmbedPage docId={embedDocId} />
) : newBoard ? (
  <BoardPage newBoard />
) : boardMatch ? (
  <BoardPage docId={docId} newBoard={false} />
) : path === "/login" ? (
  <LoginPage />
) : (
  <DocsPage />
);

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <React.Suspense
      fallback={
        <div style={{ padding: 24, color: "#6b6457", fontFamily: "system-ui" }}>
          Loading…
        </div>
      }
    >
      {route}
    </React.Suspense>
  </React.StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}
