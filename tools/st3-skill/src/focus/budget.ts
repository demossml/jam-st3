export type IBudgetItem = { id: string; text: string; priority: number };

export const applyBudget = (items: IBudgetItem[], maxChars: number) => {
  const sorted = [...items].toSorted((a, b) => b.priority - a.priority);
  const kept: IBudgetItem[] = [];
  let used = 0;
  for (const item of sorted) {
    if (used + item.text.length > maxChars) continue;
    kept.push(item);
    used += item.text.length;
  }
  return { items: kept, used, dropped: items.length - kept.length };
};
