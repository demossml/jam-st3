import type { IBoardSnapshot } from "../protocol/types";
import { reconcileTabs, tabContext, type ITabContext } from "../board/tabs";

export type TabReport = {
  title: string;
  markdown: string;
  context: ITabContext;
};

export const buildTabReport = (
  snapshot: IBoardSnapshot,
  tabId: string | null,
  fallbackTitle?: string,
): TabReport => {
  const tabs = snapshot.doc.tabs?.length ? reconcileTabs(snapshot).tabs : [];
  const definitions = tabs.length
    ? tabs
    : undefined;
  const context = tabContext(snapshot, tabId, definitions);
  const selected = tabId ? tabs.find(tab => tab.id === tabId) : undefined;
  const title =
    fallbackTitle ||
    selected?.title ||
    (tabId ? `Tab ${tabId}` : `${snapshot.doc.title} - All`);
  const reportObjects = tabId
    ? context.objects
    : snapshot.doc.order.flatMap(id => {
        const object = snapshot.doc.objects[id];
        if (!object || object.kind === "section") return [];
        return [{
          id,
          kind: object.kind,
          text: object.text,
          codeRefs: object.provenance?.codeRefs ?? [],
        }];
      });
  const reportConnectors = tabId
    ? context.connectors
    : snapshot.doc.connectors.map(connector => ({
        id: connector.id,
        from: connector.from.objectId,
        to: connector.to.objectId,
        label: connector.label,
      }));
  const lines: string[] = [
    `# ${title}`,
    "",
    context.summary,
    "",
    "## Objects",
  ];
  for (const object of reportObjects) {
    lines.push(`- **${object.id}** (${object.kind}): ${object.text.replace(/\n/g, " ")}`);
    if (object.codeRefs.length) {
      lines.push(`  - codeRefs: ${object.codeRefs.join(", ")}`);
    }
  }
  if (reportConnectors.length) {
    lines.push("", "## Connections");
    for (const connector of reportConnectors) {
      lines.push(
        `- ${connector.from} -> ${connector.to}${connector.label ? ` (${connector.label})` : ""}`,
      );
    }
  }
  if (selected?.memory) {
    lines.push("", "## Memory");
    if (selected.memory.summary) lines.push(selected.memory.summary);
    if ((selected.memory.openQuestions ?? []).length) {
      lines.push("", "### Open questions");
      for (const question of selected.memory.openQuestions ?? []) {
        lines.push(`- ${question}`);
      }
    }
    if ((selected.memory.verified ?? []).length) {
      lines.push("", "### Verified");
      for (const item of selected.memory.verified ?? []) lines.push(`- ${item}`);
    }
    if ((selected.memory.unknowns ?? []).length) {
      lines.push("", "### Unknowns");
      for (const item of selected.memory.unknowns ?? []) lines.push(`- ${item}`);
    }
    if ((selected.memory.changedFiles ?? []).length) {
      lines.push("", "### Changed files");
      for (const file of selected.memory.changedFiles ?? []) lines.push(`- ${file}`);
    }
    if ((selected.memory.decisions ?? []).length) {
      lines.push("", "### Decisions");
      for (const decision of selected.memory.decisions ?? []) lines.push(`- ${decision}`);
    }
  }
  if (!tabId && context.tabs?.length) {
    lines.push("", "## Tabs");
    for (const tab of context.tabs) {
      lines.push(`- ${tab.title} (${tab.objects} objects)`);
    }
  }
  return {
    title,
    markdown: lines.join("\n"),
    context,
  };
};
