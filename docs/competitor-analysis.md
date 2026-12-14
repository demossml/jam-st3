# Competitor analysis: whiteboards, integrations and agent-native boards

Дата: 2026-12-15

Цель: сравнить St3/Jam с FigJam, Miro, Mural, tldraw, Excalidraw, Lucidspark и
Whimsical по интеграциям и возможностям самой доски; выделить сильные стороны,
которых у нас нет и которые имеет смысл внедрить.

## Краткий вывод

Конкуренты сильнее не в «интеллекте» доски, а в продуктовой оболочке вокруг неё:

- шаблоны и готовые сценарии;
- фасилитация: таймеры, голосования, private mode, laser pointer, follow;
- нативные интеграции с Jira/Slack/Notion/Confluence/Zoom;
- embeds и rich-link превью;
- экспорт/импорт и библиотеки фигур;
- offline/local-first и встроенная доска прямо в чат/агент.

Наша сильная сторона — agent-native доска: MCP, codeRefs, analysis, business
rules, tests, логические вкладки, per-tab memory, audit trail, approvals,
leases, decisions, plans and self-check.

## Сильные стороны конкурентов

| Продукт | Сильные стороны | Источники |
|---|---|---|
| FigJam / Figma | 300+ шаблонов, голосование, комментарии, AI-организация стикеров, встраивание Figma Make-прототипов, экосистема Figma / Slack / Jira / Notion | [Figma collaboration tools](https://www.figma.com/resource-library/design-collaboration-tools/), [Figma Make embeds](https://www.figma.com/blog/introducing-figma-make-embeds/), [FigJam agentic workflows](https://www.figma.com/blog/how-to-design-agentic-tools-for-work/) |
| Miro | 160+ интеграций (Jira, GitHub, GitLab, Confluence, Notion, Slack, Teams, Zoom, Asana), video calls, timers, voting, breakout frames, AI Flowcharts, AI clustering, custom widgets без кода (2x2, таблицы, burndown, voting tracker) | [Miro integrations](https://miro.com/technical-diagramming/integrations/), [Miro AI flowchart collaboration](https://miro.com/ai/flowchart-ai/collaboration-features/), [Miro custom widgets](https://help.miro.com/hc/en-us/articles/40082578077202-Custom-Widgets-BETA), [Miro brainstorming](https://miro.com/brainstorming/design-thinking-practitioners/) |
| Mural | Сотни шаблонов, Facilitation Superpowers: timer, private mode, voting sessions, laser pointer, facilitator guides, custom toolbar | [Mural templates](https://www.mural.co/templates), [Mural quickstart](https://support.mural.co/s/article/how-to-use-mural-your-quickstart-guide), [Mural integrations](https://www.mural.co/integrations) |
| tldraw | Offline desktop без аккаунта и сервера, локальные файлы, AI-агенты редактируют canvas, MCP App внутри Cursor, SDK sync/multiplayer, user following | [tldraw offline](https://tldraw.dev/blog/tldraw-offline), [tldraw MCP App](https://tldraw.dev/blog/tldraw-mcp-app), [tldraw user following](https://tldraw.dev/sdk-features/user-following) |
| Excalidraw | Open-source/self-host, hand-drawn стиль, E2E-шифрование в collaborative-сценариях, библиотеки фигур, экспорт PNG/SVG/clipboard, React SDK | [Excalidraw libraries](https://libraries.excalidraw.com/?theme=light&sort=updates), [Excalidraw self-hosting](https://plus.excalidraw.com/docs/self-hosting/excalidraw-open-source-selfhosting), [Excalidraw GitHub](https://github.com/excalidraw/excalidraw) |
| Lucidspark | Voting sessions с timer, Zoom-интеграция, Dynamic Table / Sort and Gather, связка с Lucidchart, шаблоны и интеграции | [Lucidspark voting/timer](https://help.lucid.co/hc/en-us/articles/14995416237460-Use-Voting-sessions-to-collaborate-in-Lucidspark), [Lucidspark guide](https://lucid.co/blog/the-ultimate-lucidspark-guide), [Lucidspark organizers](https://lucid.co/blog/lucid-organizers) |
| Whimsical | Интеграции Jira, Confluence, Notion, GitHub, Slack, Linear, Asana, ClickUp, Trello, Monday, Zendesk, Google Docs, Canva; flowchart/wireframe/mind map/sequence diagrams; Whiteboard in ChatGPT | [Whimsical vs FigJam](https://whimsical.com/compare/whimsical-vs-figjam), [Whimsical Whiteboard in ChatGPT](https://whimsical.com/releases/2026-5-whiteboard-in-chatgpt) |

## Что у нас уже есть и является преимуществом

- MCP-first агент: 75 MCP tools, а не только ручная доска.
- Semantic board tools: чтение, рисование, diagram compiler, validation.
- Code-aware слой: `codeRefs`, code-to-diagram sync, analysis, Kotlin/TS indexing.
- Business rules + linked tests + coverage.
- Логические вкладки и bounded context: `All` как summary, а не свалка объектов.
- Focus scopes и expansion blocks.
- Identity guard, action ledger, undo, approvals, leases, tab memory, decision memory, plan manifests, self-check.
- Локальный bridge и agent workflow, которого нет у Miro/Mural/FigJam в такой форме.

Нам не нужно догонять конкурентов по базовому белому холсту. Нужно добавить
продуктовые слои, которые делают agent-first подход удобным для людей.

## Что нам стоит забрать: приоритетный список

### P0

1. **Шаблоны и starter-сценарии**
   - шаблоны аудита кода;
   - анализ бизнес-логики;
   - business rules + tests;
   - архитектурная схема;
   - review-таб;
   - «приёмка -> склад -> списание»;
   - incident/audit/decision board;
   - создание вкладки из шаблона одним действием.

2. **Нативные интеграции с code/issue/chat-экосистемой**
   - GitHub / GitLab: findings -> issues, PR links, commits;
   - Jira / Linear: findings and business rules -> tasks;
   - Slack / Teams: notifications about findings, approvals, tab changes;
   - Notion / Confluence: publish tab summary/reports;
   - Google Docs / Drive: export reports.

3. **Embeds и rich-link превью**
   - preview cards;
   - embed Figma / Figma Make;
   - YouTube/Loom/video;
   - GitHub PR/issue preview;
   - Google Docs/Notion/Confluence preview;
   - images with source metadata.

4. **Экспорт/импорт и интероп**
   - PNG, SVG, PDF, JSON;
   - Mermaid export/import;
   - Excalidraw import;
   - report export by tab: summary + findings + rules + decisions;
   - clipboard copy.

5. **Facilitation kit**
   - timer;
   - voting sessions;
   - private mode;
   - laser pointer;
   - presenter/follow mode;
   - breakout frames;
   - привязка к логической вкладке.

### P1

6. **Встроенная доска в чат/агентский интерфейс**
   - inline canvas в T3/чате;
   - live viewport вкладки;
   - agent changes in real time;
   - Approve/Undo/Open tab buttons in chat.

7. **Offline/local-first и self-host**
   - offline PWA/desktop;
   - локальные `.jam`/`.json` files;
   - sync when online;
   - self-host for sensitive audits;
   - E2EE/encryption for sensitive boards.

8. **Структурированные widgets**
   - tables / dynamic table;
   - mind map;
   - timeline/roadmap;
   - sequence diagram;
   - wireframe blocks;
   - custom domain widgets;
   - findings/rules/decisions tables as board objects.

9. **Переиспользуемые библиотеки и domain-палитры**
   - Kotlin/Android blocks;
   - TypeScript/backend blocks;
   - API/DB/queue blocks;
   - security/audit blocks;
   - codeRef and business-rule templates;
   - library items preserve `provenance.codeRefs`.

10. **Present/follow режим**
    - follow user/agent;
    - presenter mode;
    - hide chrome;
    - spotlight selected block;
    - viewport sync.

### P2

11. **Гранулярные права и гости**
    - expiring links;
    - per-tab permissions;
    - guest read-only;
    - SSO/SCIM;
    - audit log;
    - domain restriction.

12. **Публичные шаблоны/плагины**
    - не копировать огромный marketplace; сначала curated набор под наши сценарии.

## Что не стоит копировать

- большую библиотеку шаблонов и плагинов с первого дня;
- встроенные видеозвонки — лучше интеграция Zoom/Meet/Teams;
- 160 интеграций сразу — начать с GitHub/Jira/Linear/Slack/Notion/Confluence;
- AI внутри доски как отдельный продукт — AI должен быть частью agent-loop;
- публичный editor по умолчанию — уже исправлено в security fixes.

## Рекомендуемый порядок

1. Шаблоны вкладок/сценариев.
2. Интеграции GitHub/Jira/Linear/Slack/Notion.
3. Embeds/rich links.
4. Export/import PNG/SVG/PDF/Mermaid/Excalidraw.
5. Facilitation: timer, voting, private mode, spotlight, follow.
6. Inline board в чате/агенте.
7. Offline/local-first/self-host.
8. Widgets: tables, mind map, timeline, wireframe.
9. Domain libraries с codeRefs.
10. Гранулярные права и enterprise.

Главный принцип: не превращать St3 в ещё один Miro. Наше преимущество —
agent-native доска с code-aware контекстом; все заимствования должны усиливать
этот контур.
