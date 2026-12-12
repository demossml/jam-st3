import * as React from "react";
import type { IProvenance } from "@uikit/protocol";

type ProposalState = {
  doc: {
    objects: Record<string, { provenance?: IProvenance }>;
  };
};

export type ProposalFilter = "all" | "implemented" | "proposed";

const StackIcon = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <rect x="3" y="4" width="14" height="4" rx="1" />
    <rect x="3" y="10" width="14" height="4" rx="1" opacity=".55" />
  </svg>
);
const CodeIcon = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <rect x="4" y="4" width="12" height="12" rx="2" />
  </svg>
);
const HypothesisIcon = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <rect x="4" y="4" width="12" height="12" rx="2" stroke-dasharray="3 2" />
  </svg>
);

export function ProposalFilter({
  filter,
  setFilter,
}: {
  filter: ProposalFilter;
  setFilter: (value: ProposalFilter) => void;
}) {
  const options = [
    { value: "all" as const, label: "Показать всё", icon: <StackIcon /> },
    { value: "implemented" as const, label: "Только код", icon: <CodeIcon /> },
    {
      value: "proposed" as const,
      label: "Только гипотезы",
      icon: <HypothesisIcon />,
    },
  ];
  return (
    <div
      className="board-proposal-filter"
      role="group"
      aria-label="Фильтр гипотез"
    >
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          className="board-icon-btn"
          aria-label={option.label}
          data-tip={option.label}
          aria-pressed={filter === option.value}
          data-active={filter === option.value ? "" : undefined}
          onClick={() => setFilter(option.value)}
        >
          {option.icon}
        </button>
      ))}
    </div>
  );
}

export const hasOpenProposals = (state: ProposalState) =>
  Object.values(state.doc.objects).some(object => {
    const status = object.provenance?.state;
    return (
      status === "proposed" ||
      status === "approved" ||
      status === "implementing"
    );
  });

export function ProposalBadges({
  state,
  filter,
}: {
  state: ProposalState;
  docId?: string;
  filter: ProposalFilter;
}) {
  const active = hasOpenProposals(state);
  React.useEffect(() => {
    const world = document.querySelector<HTMLElement>(".board-world");
    if (world) world.dataset.provenanceFilter = active ? filter : "all";
  }, [filter, active]);
  return null;
}
