/* oxlint-disable complexity */
/* oxlint-disable max-lines-per-function */
import * as React from "react";

const BRIDGE = import.meta.env.VITE_ST3_BRIDGE_URL ?? "http://127.0.0.1:8790";

const call = async (path: string, body: unknown) => {
  const response = await fetch(`${BRIDGE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!response.ok)
    throw new Error(String(data.error ?? `HTTP ${response.status}`));
  return data;
};

const autoKey = (docId?: string) => `st3:auto-sync:${docId ?? "board"}`;

const SyncIcon = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <path d="M15.5 7.5A6 6 0 0 0 5 6l-1.5 2M4.5 12.5A6 6 0 0 0 15 14l1.5-2" />
    <path d="M3 4v4h4M17 16v-4h-4" />
  </svg>
);
const AutoIcon = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <path d="M10 3v3M10 14v3M3 10h3M14 10h3M5 5l2 2M13 13l2 2M15 5l-2 2M7 13l-2 2" />
    <circle cx="10" cy="10" r="2.5" />
  </svg>
);
const ImplementIcon = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <path d="M6 4l9 6-9 6z" />
  </svg>
);

function ToolButton({
  label,
  title,
  busy,
  pressed,
  primary,
  onClick,
  children,
}: {
  label: string;
  title: string;
  busy: boolean;
  pressed?: boolean;
  primary?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`board-icon-btn${primary ? " board-sync-primary" : ""}`}
      aria-label={label}
      aria-pressed={pressed}
      data-tip={title}
      disabled={busy}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function SyncControls({
  auto,
  busy,
  status,
  setAuto,
  run,
  implement,
}: {
  auto: boolean;
  busy: boolean;
  status: string;
  setAuto: (value: boolean) => void;
  run: () => void;
  implement: () => void;
}) {
  const buttons = [
    {
      key: "auto",
      label: "Автосинхронизация схемы",
      title: auto
        ? "Автосинхронизация: включена"
        : "Автосинхронизация: выключена",
      pressed: auto,
      onClick: () => setAuto(!auto),
      icon: <AutoIcon />,
    },
    {
      key: "sync",
      label: "Синхронизировать схему с кодом",
      title: status
        ? `Синхронизировать сейчас — ${status}`
        : "Синхронизировать схему с кодом",
      onClick: run,
      icon: <SyncIcon />,
    },
    {
      key: "implement",
      label: "Реализовать схему",
      title: status
        ? `Реализовать схему — ${status}`
        : "Реализовать схему в коде",
      primary: true,
      onClick: implement,
      icon: <ImplementIcon />,
    },
  ];
  return (
    <div className="board-sync-buttons">
      {buttons.map(button => (
        <ToolButton
          key={button.key}
          label={button.label}
          title={button.title}
          busy={busy}
          pressed={button.pressed}
          primary={button.primary}
          onClick={button.onClick}
        >
          {button.icon}
        </ToolButton>
      ))}
    </div>
  );
}

const callAction = (kind: "sync" | "implement", docId: string) =>
  kind === "sync" ? call("/st3/sync", { docId }) : call("/st3/jobs", { docId });

const formatResult = (
  kind: "sync" | "implement",
  data: Record<string, unknown>,
) =>
  kind === "sync"
    ? `sync: +${(data.implemented as string[])?.length ?? 0}, missing ${(data.missing as string[])?.length ?? 0}`
    : `job: ${String(data.jobId ?? "queued")} · block ${String(data.currentBlockId ?? "—")}`;

const useSyncBar = (docId?: string) => {
  const [auto, setAutoState] = React.useState(
    () => Boolean(docId) && window.localStorage.getItem(autoKey(docId)) === "1",
  );
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState("");
  const setAuto = (value: boolean) => {
    if (!docId) return;
    setAutoState(value);
    window.localStorage.setItem(autoKey(docId), value ? "1" : "0");
    void call("/st3/sync/settings", { docId, auto: value }).catch(error =>
      setStatus(String(error)),
    );
  };
  const run = async (kind: "sync" | "implement") => {
    if (!docId) return;
    setBusy(true);
    setStatus(kind === "sync" ? "Синхронизация…" : "Запуск реализации…");
    try {
      const data = await callAction(kind, docId);
      setStatus(formatResult(kind, data));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "ошибка");
    } finally {
      setBusy(false);
    }
  };
  return { auto, busy, status, setAuto, run };
};

type ActiveJob = {
  id: string;
  proposal_id: string;
  status: string;
  current_block_id?: string;
};

const useActiveJob = (docId?: string) => {
  const [job, setJob] = React.useState<ActiveJob | null>(null);
  React.useEffect(() => {
    if (!docId) return;
    let live = true;
    const load = () =>
      fetch(`${BRIDGE}/st3/jobs/active?docId=${encodeURIComponent(docId)}`)
        .then(r => r.json())
        .then((data: { job?: ActiveJob | null }) => {
          if (live) setJob(data.job ?? null);
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [docId]);
  return { job, clear: () => setJob(null) };
};

export function SyncBar({
  docId,
  implementing = [],
}: {
  docId?: string;
  implementing?: string[];
}) {
  const { auto, busy, status, setAuto, run } = useSyncBar(docId);
  const { job, clear } = useActiveJob(docId);
  const notice =
    status ||
    (job
      ? `job ${job.status}: ${job.current_block_id ?? job.proposal_id}`
      : "") ||
    (implementing.length ? `Реализация: ${implementing.join(", ")}` : "");
  return (
    <>
      <div className="board-sync-inline" aria-live="polite">
        <SyncControls
          auto={auto}
          busy={busy}
          status={status}
          setAuto={setAuto}
          run={() => void run("sync")}
          implement={() => void run("implement")}
        />
      </div>
      {notice ? (
        <div className="board-sync-toast">
          {notice}
          {job ? (
            <button
              type="button"
              onClick={() =>
                void fetch(`${BRIDGE}/st3/jobs/cancel`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ jobId: job.id }),
                }).then(clear)
              }
            >
              Cancel
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
