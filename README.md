# Jam + St3

> **This fork adds St3** - a skill/tool layer that connects the Jam board to an
> external coding agent such as T3 Code. The AI lives outside the board; Jam is
> the visual instrument the agent reads and writes through MCP and the bridge.
>
> Full St3 documentation: [tools/st3-skill/README.md](tools/st3-skill/README.md)

[![CI](https://github.com/rusintez/jam/actions/workflows/ci.yml/badge.svg)](https://github.com/rusintez/jam/actions/workflows/ci.yml)

## Jam

An open-source collaborative whiteboard and node-graph editor built with React,
[ui-sdk](https://ui-sdk.dev/), and Cloudflare Workers.

![The Jam board](assets/board-preview.png)

Jam is an active prototype. The board supports sections, sticky notes, shapes,
rich text, images, connectors, comments, versions, sharing, exports, a command
palette, dark mode, and a board copilot. The flow editor at `/` is a smaller
node-graph playground built from the same primitives.

## Features

- **Board canvas** — pan, zoom, multi-select, lasso, snapping, guides, resize,
  undo/redo, keyboard nudging, and touch gestures.
- **Objects** — sticky notes, rectangles, ellipses, diamonds, text, images,
  icons, code blocks, and sections.
- **Sections** — create a titled area, drag it to carry its contents, and
  lock/hide the section with its contents.
- **Arrange** — align and distribute selected objects from the toolbar or
  command palette.
- **Rich text and links** — bold, italic, underline, lists, code blocks, and an
  in-canvas link editor.
- **Comments** — anchored threads, replies, resolve, and in-app notifications
  for replies and `@email` mentions.
- **Collaboration** — live snapshots, presence, remote cursors, revision-guarded
  saves, three-way conflict merge, and a pending-save queue that survives a
  reload.
- **Library** — search, rename, duplicate, delete, and recent boards.
- **Sharing** — link roles for owner/editor/viewer access.
- **History and export** — board versions, PNG, PDF, and JSON export.
- **Board copilot** — DeepSeek-backed agent with tool calls and proposals;
  shell and preview tools run in Fly.io Sprites.
- **Local-first board** — plain `/board` works without an account or backend.

## Stack

```text
packages/
  app/          Vite shell, routes, docs library, login
  board/        React/TypeScript board and flow canvas
  api/          Hono Cloudflare Worker, Durable Objects, D1, R2
  api-client/   Typed Hono client
  protocol/     Shared Zod schemas and compact board wire format
  agent/        Board copilot UI and contracts
```

The API uses:

- **Cloudflare Workers** for the HTTP surface
- **Durable Objects** for document snapshots, agents, and run clocks
- **D1** for users, documents, comments, versions, and notifications
- **R2** for image assets, thumbnails, versions, and workspaces
- **WebSockets** for live snapshots, presence, and cursors

`@uikit/board` exports TypeScript source directly; there is no library build.
`@uikit/app` is the only Vite build.

## Requirements

- Node.js 20 or newer
- pnpm 12 (`corepack enable` is the easiest way to get it)
- Optional: a Cloudflare account for the API and deployment

## Local development

```bash
pnpm install
pnpm dev
```

Open <http://localhost:5173>. The local-only board is at `/board`; it autosaves
to `localStorage` and needs no backend.

### Full local stack

The cloud board needs the Worker and a local D1 database.

```bash
cp packages/api/.dev.vars.example packages/api/.dev.vars
pnpm --filter @uikit/api db:migrate:local
pnpm dev:api
```

In a second terminal:

```bash
pnpm dev
```

Then open <http://localhost:5173/board/new>. The Vite dev server proxies `/api`
and WebSockets to the Worker at `http://127.0.0.1:8787`.

Agent shell and preview tools require `SPRITE_TOKEN` in `packages/api/.dev.vars`.
Without it, those tools return a clear “Sprites is not configured” response;
board editing and copilot chat still work.

`packages/api/.dev.vars.example` enables a development-only signed-in user
through `ENVIRONMENT=development` and `DEV_USER_ID`. Never set those values in
production. Google OAuth is optional locally; production login uses Google
OAuth and optional passkeys.

To reset local state, stop the Worker and remove the local Wrangler state:

```bash
rm -rf packages/api/.wrangler
pnpm --filter @uikit/api db:migrate:local
```

## Environment and secrets

No credentials are committed to this repository. Local secrets belong in
`packages/api/.dev.vars`, which is ignored by git. Production secrets belong in
Cloudflare Worker secrets.

Required production secrets:

```bash
cd packages/api
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put GOOGLE_CLIENT_ID
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
```

Optional secrets:

- `DEEPSEEK_API_KEY` — board copilot chat
- `SPRITE_TOKEN`, `SPRITE_API_URL` — required for agent shell and preview tools; without them the copilot can still chat and edit the board

`SESSION_SECRET` must be a long random value. Google OAuth redirect URI for the
production domain is `https://YOUR_DOMAIN/api/auth/callback/google`.

If you fork this project, replace the D1 `database_id`, R2 bucket names, route,
`AUTH_ORIGIN`, `AUTH_RP_ID`, and `APP_ORIGIN` in
[`packages/api/wrangler.toml`](packages/api/wrangler.toml). The IDs currently in
that file are project configuration, not credentials.

## Quality checks

```bash
pnpm verify
```

`pnpm verify` runs lint, format check, typecheck, tests, and build. CI runs the
same command plus `pnpm test:coverage` for every push and pull request.

Lint is strict: `pnpm lint` fails on any warning. The board coverage floor is 88% statements, 75% branches, 93%
functions, and 91% lines. The remaining gap is concentrated in the large canvas
primitives (`board.ts` and `flow.ts`), while extracted state and pure helpers
are individually well covered.

Run individual checks with `pnpm typecheck`, `pnpm test`, `pnpm test:coverage`,
`pnpm lint`, `pnpm format:check`, and `pnpm build`.

- **Vitest** runs the board, API, and protocol tests.
- **Oxlint** enforces correctness, complexity 8, and 50 lines per function. A few
  legacy canvas files are temporarily exempted in `.oxlintrc.json`.
- **Oxfmt** formats at 80 columns with semicolons, two-space soft tabs, and no
  parentheses for a single arrow parameter.

Conventions: type aliases over interfaces, `I`-prefixed domain types, arrow
functions, `node:assert/strict` in tests, extensionless imports, and Zod schemas
named `zThing`.

State-machine audit and reduced TLA-ts models live in
[`docs/state-machine-audit.md`](docs/state-machine-audit.md) and
[`specs/`](specs/README.md):

```bash
npx --yes tla specs/cloud-sync.tla.ts
npx --yes tla specs/agent-run.tla.ts
```

## Deployment

The API is designed for Cloudflare Workers.

```bash
# One-time resources. Use your own names and update wrangler.toml.
pnpm --filter @uikit/api exec wrangler d1 create jam
pnpm --filter @uikit/api exec wrangler r2 bucket create jam-assets
pnpm --filter @uikit/api exec wrangler r2 bucket create jam-workspaces

# Apply D1 migrations and set secrets.
pnpm --filter @uikit/api db:migrate
cd packages/api
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put GOOGLE_CLIENT_ID
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
cd ../..

# Build the app and deploy the Worker.
pnpm deploy
```

The current project is deployed at <https://jam.zsx.app>.

### Auth

- **Development** — `ENVIRONMENT=development` plus `DEV_USER_ID` creates and
  signs in a local user automatically.
- **Production** — Google OAuth, with optional passkeys. Sessions are HttpOnly
  cookies stored in D1.
- **Access mode** — `AUTH_MODE=access` trusts
  `Cf-Access-Authenticated-User-Email` from Cloudflare Access.

## Board architecture

The board primitive is [`packages/board/src/board/board.ts`](packages/board/src/board/board.ts).
The flow primitive is [`packages/board/src/flow/flow.ts`](packages/board/src/flow/flow.ts).
Slot mappings live beside them in `parts.ts`, and the visual design is plain CSS.

Key behaviors:

- snapshots are stored in a Durable Object and indexed in D1
- compact wire encoding keeps saved boards small
- saves carry a revision; stale writes receive `409`
- conflicting saves are merged three-way against the last known base
- pending saves are persisted locally and replayed on reload
- comments, versions, notifications, and share roles live in D1

### Known limitations

- Section containment is geometric (object centers inside the section), not an
  explicit parent-ID tree.
- Notifications are in-app only; there is no email or push delivery.
- Collaboration merges snapshots at save boundaries rather than using a CRDT.
- The board is desktop-first; complex chrome is densest on large screens.

## Controls

| Action           | Mouse / touch                                            | Keyboard                             |
| ---------------- | -------------------------------------------------------- | ------------------------------------ |
| Select           | Drag empty canvas or click an object                     | Space on a focused object            |
| Add to selection | Shift-drag, Shift-click, Cmd/Ctrl-click                  | Shift+Arrow from a focused object    |
| Pan              | Scroll, middle-drag, Space-drag, one- or two-finger drag | —                                    |
| Zoom             | Pinch, Cmd/Ctrl+scroll, zoom controls                    | `+`, `-`, `0`                        |
| Move             | Drag                                                     | Arrow keys (Shift for a larger step) |
| Resize           | Drag a corner handle                                     | Tab to a handle, then arrows         |
| Command palette  | —                                                        | Cmd/Ctrl+K                           |
| Hide chrome      | —                                                        | Cmd/Ctrl+.                           |
| Delete           | Select and press the trash button                        | Delete or Backspace                  |

## License

MIT. See [LICENSE](LICENSE).
