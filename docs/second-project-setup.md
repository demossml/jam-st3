# Second project setup

Use a separate board, bridge DB, T3 thread and code root. Do not reuse the
current test board.

## 1. Files

```bash
cd jam-st3
git pull origin main
pnpm install
pnpm --filter @uikit/app build
cd tools/st3-skill && pnpm install && pnpm build
```

## 2. Board

Create a new Jam board for the second project.

Required values:

```text
BOARD_DOC_ID
TENANT_ID
T3_PROJECT_ID
T3_THREAD_ID
T3_MCP_ENDPOINT
T3_CREDENTIAL
ABSOLUTE_PROJECT_PATH
PROJECT_NAME
```

## 3. Env

```bash
mkdir -p ~/.config/st3 ~/.local/share/st3 ~/.local/state/st3/logs
cp jam-st3/scripts/pilot/pilot.env.template ~/.config/st3/pilot.env
chmod 600 ~/.config/st3/pilot.env
$EDITOR ~/.config/st3/pilot.env
```

Fill every `<...>` placeholder.

## 4. Install MCP for this project

```bash
cd jam-st3/tools/st3-skill
node dist/cli.js install \
  --jam http://127.0.0.1:8787 \
  --doc <BOARD_DOC_ID> \
  --project <T3_PROJECT_ID> \
  --thread <T3_THREAD_ID> \
  --t3-endpoint <T3_MCP_ENDPOINT>
```

Restart T3 Code.

## 5. Start

```bash
set -a; source ~/.config/st3/pilot.env; set +a
cd jam-st3
scripts/pilot/start.sh
scripts/pilot/status.sh
```

## 6. First agent prompt

```text
Открой доску через St3 MCP.
Вызови board_guide, board_outline, board_plan_read.
Работай только с BOARD_DOC_ID.
Сначала сделай карту проекта, затем правила и тесты.
Код без разрешения не меняй.
Analysis используй только scoped.
Business rules: extract -> approve -> run.
```

## 7. Verify

```bash
set -a; source ~/.config/st3/pilot.env; set +a
scripts/pilot/backup.sh
curl -s http://127.0.0.1:8790/healthz
```

Expected:
- health ok;
- board page opens;
- T3 sees St3 MCP tools;
- analysis runs scoped;
- rules can be approved and tested.

## 8. Update

```bash
cd jam-st3
git pull origin main
pnpm install
pnpm --filter @uikit/app build
cd tools/st3-skill && pnpm build
launchctl kickstart -k gui/$(id -u)/app.st3.pilot
```
