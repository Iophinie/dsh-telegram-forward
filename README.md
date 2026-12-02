# Telegram-style message forwarding for DeepSeek Harness

A DSH plugin that **forwards and deletes individual messages** the way you do it in Telegram.
Forwarding moves the selected messages into a new chat as its real history (the agent continues from
that context immediately) and leaves the source chat untouched. Deletion rebuilds the chat without the
selected messages and archives the current chat, which can be restored later.

- **Package:** `dsh-telegram-forward`
- **Plugin title:** Telegram-style message forwarding
- **Agent tool:** `forward_messages`
- **UI:** a `Select` button in the chat header, right-click on any message, per-message toggles,
  a bottom bar with **New chat** and **Delete**, and the matching windows.

## How it works

1. Open the chat you want to take messages from.
2. Click **Select** in the chat header, or **right-click any message**. Right-click turns selection on
   and ticks that message; a second right-click clears it. Right-clicking a link, a file chip or any
   button is never hijacked: those keep their own context menu, and you select such a message with the
   circle or the header control.
3. Every rendered message gets a **circle at its right edge**, and selected messages get a **light
   tint** — the same feedback as multi-select in Telegram. The header counter follows.
   (If the chat flow cannot be measured, the plugin falls back to per-message pills above your own
   messages and in the action row under replies.)
4. The bottom bar shows `Selected: N` with three actions: **New chat**, **Delete**, **Cancel**
   (`Esc` leaves the window, then selection mode).
5. **New chat** → optionally set the title, keep or drop “Copy tool calls and their output”, press
   **Create chat**. The chat is created, the list refreshes and the chat opens.
6. **Delete** → a confirmation window shows the count and what happens; press **Delete** to rebuild
   the chat without those messages. The current chat moves to the archive.

The agent can do the same through the `forward_messages` tool: `action: "list"` (turns),
`action: "messages"` (individually selectable messages with their keys), `action: "extract"`
(create the chat from `turns` or `keys`), `action: "delete"` (rebuild the chat without `keys`).

## What deletion means in DSH

DeepSeek Harness keeps an **append-only session log**, so a message cannot be erased in place. The
plugin therefore implements deletion the closest way the format allows:

1. it writes a **new session** containing every other message of the chat;
2. it **archives the source chat** (`stopActivity`), so it disappears from the sidebar and can be
   restored from the archived list;
3. it opens the rebuilt chat, under the same title, workspace, working directory and agent preset.

Limitations of that approach:

- plan/goal/todo/background-task state does not travel to the rebuilt chat;
- the rebuilt chat starts with the model selected by the profile default (the source chat's
  per-session model choice is not an event this plugin copies);
- deletion is refused while a turn is running in that chat — stop the generation first;
- restoring the source chat from the archive gives back the original, including the “deleted”
  messages, so deletion is reversible rather than destructive.

## What is copied

- the selected user messages and agent replies (text, images, files);
- every selected reply keeps **its** tool calls and their results (while the switch is on), so the
  copied history stays a valid provider transcript;
- only the visible transcript: runtime reminders, skill catalogs, injected context and service events
  (request headers, compaction, approvals) are not copied;
- reasoning and dynamic-tool blocks are dropped;
- agent steps without visible text (tool-only steps) are not offered — they are not “messages”;
- if the selection starts with a reply, one short framing line is prepended so the history opens with
  a user message.

The new chat is written into the same workspace, with the same working directory and agent preset as
the source. Its log is validated by the live `Session` store before it is written (turn/step
structure, tool-call/result pairing), so resuming it works like any other chat.

## Limitations

- History is copied, not state: plans, goals, todos, background jobs and session permissions do not
  travel.
- Only real messages with a durable identity can be selected; service injections and tool-only steps
  cannot.
- Selection is per message; a range is built by several clicks.
- A very large selection with tool output produces a long starting context.
- If the source chat's working directory no longer exists, the new chat is created without a workspace.

## Install

The plugin is a DSH bundle. Install a local checkout through **Plugins → Add plugin → local directory**,
or install the package name once it is published. After installing, refresh the Web GUI once.

## Development

No build step: plain ES modules.

```powershell
# from the package directory, through the running DSH runtime
$env:ELECTRON_RUN_AS_NODE = '1'

# 1) seed building: real log -> seed -> validation with the live Session constructor
#    modes: --all, --turns 1,2, --pick every|assistant|user|half, --keys u:…,a:…
& $env:DSH_NODE_EXECUTABLE .\test\validate-seed.mjs <path-to-session.v4.jsonl.zstd> --pick assistant

# 2) HTTP route contract (400/404, JSON errors)
& $env:DSH_NODE_EXECUTABLE .\test\route-contract.mjs

# 3) locale completeness (en/ru/zh: every key used and defined)
& $env:DSH_NODE_EXECUTABLE .\test\check-locale-keys.mjs
```

Architecture:

- `index.js` — Host plugin: reads a stored session, builds the new log, validates it, writes it through
  `sessionPersistence`, attaches it to the workspace, archives the source chat on deletion; serves
  `GET /api/telegram-forward/turns`, `POST /api/telegram-forward/extract`,
  `POST /api/telegram-forward/extract-messages`, `POST /api/telegram-forward/delete`; registers the
  `forward_messages` tool.
- `slice.js` — pure transform: turns/messages → seed events (turn/step brackets, empty system head,
  tool pairing, framing line).
- `client.js` — Web UI in the `conversation.session.header.utilities`,
  `conversation.chat.user.before`, `conversation.chat.assistant-actions` and `shell.overlay` slots.

## Кратко по-русски

Плагин для DeepSeek Harness: **отметьте сообщения в чате и перенесите их в новый чат** (или удалите).
Кнопка «Выбрать» в шапке чата или правый клик по сообщению включает режим выделения; у каждого
сообщения справа появляется кружок, выбранные подсвечиваются лёгкой заливкой — как в мультивыборе
Telegram. Правый клик по ссылке, файлу или кнопке не перехватывается: у них остаётся своё меню, а
такое сообщение выделяется кружком или кнопкой в шапке. Внизу панель с тремя действиями:
«Новый чат», «Удалить», «Отмена». «Новый чат» — задаёте название, при желании отключаете копирование
вызовов инструментов, жмёте «Создать чат»: чат создаётся, список обновляется, чат открывается.
«Удалить» — подтверждаете, и чат пересобирается без выбранных сообщений, а текущий уходит в архив
(его можно вернуть): журнал DSH append-only, стереть события на месте нельзя. Исходный чат при
переносе не меняется, данные не покидают машину. Подробности и ограничения — в разделах выше.

## License

MIT — see [LICENSE](LICENSE).
