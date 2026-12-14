import { z } from "zod";

export const zTemplateVariable = z.object({
  key: z.string().min(1).max(80),
  label: z.string().min(1).max(200),
  type: z.enum(["text", "codeRef", "path", "choice"]),
  required: z.boolean().optional(),
  default: z.string().max(500).optional(),
  choices: z.array(z.string().max(200)).max(50).optional(),
  description: z.string().max(1_000).optional(),
});

export const zTemplateObject = z.object({
  key: z.string().min(1).max(120),
  kind: z.enum(["sticky", "rect", "ellipse", "diamond", "text", "section"]),
  text: z.string().max(20_000),
  color: z.string().max(80).optional(),
  size: z.object({ width: z.number().positive().max(10_000), height: z.number().positive().max(10_000) }).optional(),
  position: z.object({ x: z.number(), y: z.number() }),
  provenance: z.object({
    state: z.enum(["proposed", "implemented"]),
    codeRefs: z.array(z.string().max(500)).max(50).optional(),
    note: z.string().max(4_000).optional(),
  }).optional(),
  placeholders: z.array(z.string().max(120)).max(50).optional(),
});

export const zTemplateConnector = z.object({
  from: z.string().min(1).max(120),
  to: z.string().min(1).max(120),
  label: z.string().max(500).optional(),
  join: z.enum(["straight", "curve", "elbow"]).optional(),
  dash: z.enum(["solid", "dashed"]).optional(),
});

export const zTemplateDefinition = z.object({
  schema: z.literal(1),
  id: z.string().min(1).max(120).regex(/^[a-z0-9][a-z0-9-]*$/),
  version: z.number().int().positive(),
  title: z.string().min(1).max(200),
  description: z.string().max(4_000),
  category: z.enum(["audit", "business-logic", "architecture", "review", "incident", "workshop"]),
  aliases: z.array(z.string().max(200)).max(50),
  tags: z.array(z.string().max(100)).max(50),
  tabKind: z.enum(["workflow", "diagram"]),
  variables: z.array(zTemplateVariable).max(50),
  objects: z.array(zTemplateObject).min(1).max(200),
  connectors: z.array(zTemplateConnector).max(300),
  memory: z.object({
    summary: z.string().max(4_000).optional(),
    openQuestions: z.array(z.string().max(500)).max(50).optional(),
    verified: z.array(z.string().max(500)).max(50).optional(),
    unknowns: z.array(z.string().max(500)).max(50).optional(),
  }).optional(),
  plan: z.array(z.object({ title: z.string().max(300), status: z.literal("planned") })).max(100).optional(),
});

export type TemplateVariable = z.infer<typeof zTemplateVariable>;
export type TemplateObject = z.infer<typeof zTemplateObject>;
export type TemplateConnector = z.infer<typeof zTemplateConnector>;
export type TemplateDefinition = z.infer<typeof zTemplateDefinition>;
