import type { IBoardSnapshot } from "../protocol/types";

const object = (id: string, text: string) => ({
  id,
  kind: "rect" as const,
  text,
  color: "shape-gray-tint",
});

export const evalFixtures = (): Record<string, IBoardSnapshot> => ({
  workflow: {
    doc: {
      version: 1,
      title: "Workflow fixture",
      objects: {
        receive: object("receive", "Приёмка товара"),
        writeoff: object("writeoff", "Списание товара"),
        unrelated: object("unrelated", "Прочее"),
      },
      connectors: [],
      sizes: {
        receive: { width: 200, height: 64 },
        writeoff: { width: 200, height: 64 },
        unrelated: { width: 200, height: 64 },
      },
      order: ["receive", "writeoff", "unrelated"],
      tabs: [
        { id: "tab-1", title: "Приёмка", objectIds: ["receive"], kind: "domain" },
        { id: "tab-2", title: "Списание", objectIds: ["writeoff"], kind: "domain" },
      ],
    },
    positions: {
      receive: { x: 0, y: 0 },
      writeoff: { x: 300, y: 0 },
      unrelated: { x: 600, y: 0 },
    },
  },
  combined: {
    doc: {
      version: 1,
      title: "Combined fixture",
      objects: {
        receive: object("receive", "Приёмка товара"),
        writeoff: object("writeoff", "Списание товара"),
      },
      connectors: [],
      sizes: {
        receive: { width: 200, height: 64 },
        writeoff: { width: 200, height: 64 },
      },
      order: ["receive", "writeoff"],
      tabs: [
        {
          id: "tab-1",
          title: "Приёмка -> Списание",
          objectIds: ["receive", "writeoff"],
          kind: "workflow",
          aliases: ["приемка", "списание"],
        },
      ],
    },
    positions: { receive: { x: 0, y: 0 }, writeoff: { x: 300, y: 0 } },
  },
  alias: {
    doc: {
      version: 1,
      title: "Alias fixture",
      objects: { receive: object("receive", "Приёмка товара") },
      connectors: [],
      sizes: { receive: { width: 200, height: 64 } },
      order: ["receive"],
      tabs: [
        {
          id: "tab-1",
          title: "Поступления",
          objectIds: ["receive"],
          kind: "domain",
          aliases: ["приемка"],
        },
      ],
    },
    positions: { receive: { x: 0, y: 0 } },
  },
  ambiguous: {
    doc: {
      version: 1,
      title: "Ambiguous fixture",
      objects: { receive: object("receive", "Приёмка товара") },
      connectors: [],
      sizes: { receive: { width: 200, height: 64 } },
      order: ["receive"],
      tabs: [
        { id: "tab-1", title: "Приёмка", objectIds: ["receive"], kind: "domain" },
        { id: "tab-2", title: "Приёмка", objectIds: ["receive"], kind: "domain" },
      ],
    },
    positions: { receive: { x: 0, y: 0 } },
  },
  empty: {
    doc: {
      version: 1,
      title: "Empty fixture",
      objects: { receive: object("receive", "Приёмка товара") },
      connectors: [],
      sizes: { receive: { width: 200, height: 64 } },
      order: ["receive"],
      tabs: [],
    },
    positions: { receive: { x: 0, y: 0 } },
  },
});
