import * as React from "react";
import { sectionContents } from "./section";
import type { BoardDoc, Point } from "./model";

type SectionTabState = {
  doc: BoardDoc;
  positions: Record<string, Point>;
};

export function SectionTabs({
  state,
  active,
  onChange,
}: {
  state: SectionTabState;
  active: string | null;
  onChange: (id: string | null) => void;
}) {
  const sections = state.doc.order.filter(
    id => state.doc.objects[id]?.kind === "section",
  );
  if (sections.length === 0) return null;
  return (
    <div className="board-section-tabs" role="tablist" aria-label="Board sections">
      <button
        type="button"
        role="tab"
        data-active={active === null ? "" : undefined}
        onClick={() => onChange(null)}
      >
        All
      </button>
      {sections.map(id => (
        <button
          key={id}
          type="button"
          role="tab"
          data-active={active === id ? "" : undefined}
          title={state.doc.objects[id]?.text}
          onClick={() => onChange(id)}
        >
          {state.doc.objects[id]?.text?.trim() || "Section"}
          <span className="board-section-tab-count">{sectionContents(id, state.doc, state.positions).length}</span>
        </button>
      ))}
    </div>
  );
}
