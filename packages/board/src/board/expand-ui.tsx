/* oxlint-disable complexity */
/* oxlint-disable max-lines-per-function */
import * as React from "react";
import { createPortal } from "react-dom";

const BRIDGE = import.meta.env.VITE_ST3_BRIDGE_URL ?? "http://127.0.0.1:8790";

type Expansion = {
  level: number;
  status: "draft" | "fresh" | "stale" | "partial" | "error";
  childIds: string[];
  collapsed: boolean;
};

type ExpandState = {
  doc: {
    objects: Record<string, { expansion?: Expansion }>;
    sizes: Record<string, { width: number; height: number }>;
  };
  positions: Record<string, { x: number; y: number }>;
};

export function ExpansionBadges({
  state,
  docId,
  onOpen,
}: {
  state: ExpandState;
  docId?: string;
  onOpen: (parentId: string) => void;
}) {
  return (
    <>
      {Object.entries(state.doc.objects).map(([id, object]) => {
        const expansion = object.expansion;
        const position = state.positions[id];
        const size = state.doc.sizes[id];
        if (!expansion || !position || !size) return null;
        return (
          <button
            key={`exp-${id}`}
            type="button"
            className="board-expansion-badge"
            data-stale={expansion.status === "stale" ? "" : undefined}
            style={{ left: position.x, top: position.y }}
            title={`L${expansion.level} · ${expansion.status}`}
            onClick={() => docId && onOpen(id)}
          >
            L{expansion.level}
            {expansion.status === "stale" ? "!" : ""}
          </button>
        );
      })}
    </>
  );
}

function CodeMapBody({
  data,
}: {
  data: {
    files?: Array<{
      file: string;
      symbols: Array<{
        name: string;
        kind: string;
        startLine: number;
        endLine: number;
      }>;
      statements?: Array<{
        kind: string;
        text: string;
        startLine: number;
        endLine: number;
      }>;
    }>;
    error?: string;
  } | null;
}) {
  if (data?.error) return <p>{data.error}</p>;
  if (!data?.files?.length) return <p>Нет codeRefs или symbols.</p>;
  return (
    <>
      {data.files.map(file => (
        <section key={file.file}>
          <strong>{file.file}</strong>
          <ul>
            {file.symbols.map(symbol => (
              <li key={`${file.file}:${symbol.name}`}>
                {symbol.kind} {symbol.name} · L{symbol.startLine}–
                {symbol.endLine}
              </li>
            ))}
          </ul>
          {file.statements?.length ? (
            <details>
              <summary>Строки: {file.statements.length}</summary>
              <ol start={file.statements[0]?.startLine ?? 1}>
                {file.statements.slice(0, 200).map((statement, index) => (
                  <li key={`${file.file}:stmt:${statement.startLine}:${index}`}>
                    L{statement.startLine}–{statement.endLine} {statement.kind}:{" "}
                    {statement.text}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </section>
      ))}
    </>
  );
}

function RefreshButton({
  docId,
  parentId,
  onRefresh,
}: {
  docId?: string;
  parentId: string;
  onRefresh: () => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        if (!docId) return;
        void fetch(`${BRIDGE}/st3/refresh`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ docId, parentId }),
        })
          .then(response => response.json())
          .then(
            (diff: {
              stale?: boolean;
              added?: string[];
              removed?: string[];
            }) => {
              const changed =
                diff.stale ||
                (diff.added?.length ?? 0) > 0 ||
                (diff.removed?.length ?? 0) > 0;
              if (
                changed &&
                !window.confirm(
                  `Обновить expansion? +${diff.added?.length ?? 0} / -${diff.removed?.length ?? 0}`,
                )
              )
                return;
              return fetch(`${BRIDGE}/st3/expand`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ docId, parentId, level: 2 }),
              }).then(onRefresh);
            },
          );
      }}
    >
      Refresh
    </button>
  );
}

export function CodeMapPanel({
  docId,
  parentId,
  onClose,
}: {
  docId?: string;
  parentId: string;
  onClose: () => void;
}) {
  const [data, setData] = React.useState<{
    files?: Array<{
      file: string;
      symbols: Array<{
        name: string;
        kind: string;
        startLine: number;
        endLine: number;
      }>;
      statements?: Array<{
        kind: string;
        text: string;
        startLine: number;
        endLine: number;
      }>;
    }>;
    error?: string;
  } | null>(null);
  const [reload, setReload] = React.useState(0);
  React.useEffect(() => {
    if (!docId) return;
    fetch(`${BRIDGE}/st3/code-map`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ docId, parentId }),
    })
      .then(response => response.json())
      .then(setData)
      .catch(error => setData({ error: String(error) }));
  }, [docId, parentId, reload]);
  return createPortal(
    <div className="board-codemap-backdrop" onPointerDown={onClose}>
      <div
        className="board-codemap"
        onPointerDown={event => event.stopPropagation()}
      >
        <header>
          <span>Focus / {parentId}</span>
          <span>
            <RefreshButton
              docId={docId}
              parentId={parentId}
              onRefresh={() => setReload(value => value + 1)}
            />
            <button type="button" onClick={onClose}>
              ×
            </button>
          </span>
        </header>
        <CodeMapBody data={data} />
      </div>
    </div>,
    document.body,
  );
}

export function CodeMapPortal({ docId }: { docId?: string }) {
  const [parentId, setParentId] = React.useState<string | null>(null);
  React.useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ parentId?: string }>).detail;
      if (detail?.parentId) setParentId(detail.parentId);
    };
    window.addEventListener("st3:code-map", handler);
    return () => window.removeEventListener("st3:code-map", handler);
  }, []);
  return parentId ? (
    <CodeMapPanel
      docId={docId}
      parentId={parentId}
      onClose={() => setParentId(null)}
    />
  ) : null;
}

export function ObjectExpansionMenu({ docId }: { docId?: string }) {
  const [menu, setMenu] = React.useState<{
    parentId: string;
    x: number;
    y: number;
  } | null>(null);
  const [codeMap, setCodeMap] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const pollRef = React.useRef<number | null>(null);
  React.useEffect(
    () => () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    },
    [],
  );
  React.useEffect(() => {
    const handler = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const object = target?.closest?.(
        "[data-object-id]",
      ) as HTMLElement | null;
      const parentId = object?.getAttribute("data-object-id");
      if (!parentId) return;
      event.preventDefault();
      setMenu({ parentId, x: event.clientX, y: event.clientY });
    };
    window.addEventListener("contextmenu", handler);
    return () => window.removeEventListener("contextmenu", handler);
  }, []);
  const current = menu;
  const run = async (
    level: number,
    mode: "logical" | "data" | "custom" = "logical",
    modeInput?: unknown,
  ) => {
    if (!docId || !current) return;
    const parentId = current.parentId;
    setMenu(null);
    setPending(parentId);
    setNotice("Разворачиваю блок…");
    const element = document.querySelector(
      `[data-object-id="${CSS.escape(parentId)}"]`,
    );
    element?.classList.add("st3-expanding");
    try {
      let response = await fetch(`${BRIDGE}/st3/expand`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ docId, parentId, level, mode, modeInput }),
      });
      let data = (await response.json().catch(() => ({}))) as {
        error?: string;
        queued?: boolean;
        candidates?: Array<{
          codeRef: string;
          symbol: string;
          kind: string;
          startLine: number;
          endLine: number;
        }>;
      };
      if (response.status === 409 && data.candidates?.length) {
        const choice = window.prompt(
          [
            "Найдено несколько совпадений:",
            ...data.candidates.map(
              (candidate, index) =>
                `${index + 1}. ${candidate.symbol} (${candidate.kind}, L${candidate.startLine}-${candidate.endLine})`,
            ),
          ].join("\n"),
          "1",
        );
        const picked = data.candidates[Number(choice) - 1];
        if (!picked) {
          setNotice("Разложение по коду отменено.");
          return;
        }
        response = await fetch(`${BRIDGE}/st3/expand`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            docId,
            parentId,
            level,
            mode,
            modeInput,
            codeRef: picked.codeRef,
          }),
        });
        data = await response.json().catch(() => ({}));
      }
      if (!response.ok)
        throw new Error(data.error ?? `HTTP ${response.status}`);
      setNotice(
        data.queued
          ? "Задача на разложение отправлена в T3."
          : "Блок разложен.",
      );
    } catch (error) {
      setNotice(
        `Не удалось разложить: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setTimeout(() => {
        element?.classList.remove("st3-expanding");
        setPending(null);
      }, 8_000);
    }
  };
  return (
    <>
      {current ? (
        <div
          className="board-object-menu"
          style={{ left: current.x, top: current.y }}
          onPointerDown={event => event.stopPropagation()}
        >
          <button
            type="button"
            title="Разложить блок на логические подблоки с помощью агента"
            onClick={() => void run(1)}
          >
            Разложить на подблоки
          </button>
          <button
            type="button"
            title="Разложить по codeRefs и функциям из кода"
            onClick={() => void run(2)}
          >
            Разложить по коду
          </button>
          <button
            type="button"
            title="Свернуть дочерние блоки"
            onClick={() => {
              if (!docId) return;
              void fetch(`${BRIDGE}/st3/collapse`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  docId,
                  parentId: current.parentId,
                  collapsed: true,
                }),
              });
              setMenu(null);
            }}
          >
            Свернуть
          </button>
          <button
            type="button"
            title="Открыть карту кода и функций"
            onClick={() => {
              setCodeMap(current.parentId);
              setMenu(null);
            }}
          >
            Карта кода
          </button>
          <button
            type="button"
            title="Закрыть меню"
            onClick={() => setMenu(null)}
          >
            Закрыть
          </button>
        </div>
      ) : null}
      {pending ? (
        <div className="board-expand-pending">
          ⏳ {notice ?? "Разворачиваю…"}
        </div>
      ) : null}
      {codeMap ? (
        <CodeMapPanel
          docId={docId}
          parentId={codeMap}
          onClose={() => setCodeMap(null)}
        />
      ) : null}
    </>
  );
}
