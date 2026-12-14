import * as React from "react";


export type ISectionTab = { id: string; title: string; objectIds: string[] };

export function SectionTabs({
  tabs,
  active,
  onChange,
  onNew,
}: {
  tabs: ISectionTab[];
  active: string | null;
  onChange: (id: string | null) => void;
  onNew?: () => void;
}) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const activeButton = rootRef.current?.querySelector<HTMLElement>('button[data-active]');
    activeButton?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [active, tabs.length]);
  if (tabs.length === 0 && !onNew) return null;
  return (
    <div ref={rootRef} className="board-section-tabs" role="tablist" aria-label="Board sections">
      <button
        type="button"
        role="tab"
        data-active={active === null ? "" : undefined}
        onClick={() => onChange(null)}
      >
        All
      </button>
      {tabs.map(tab => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          data-active={active === tab.id ? "" : undefined}
          title={tab.title}
          onClick={() => onChange(tab.id)}
        >
          {tab.title}
          <span className="board-section-tab-count">{tab.objectIds.length}</span>
        </button>
      ))}
      {onNew ? (
        <button type="button" className="board-section-tab-new" title="New tab from template" aria-label="New tab from template" onClick={onNew}>+</button>
      ) : null}
    </div>
  );
}
