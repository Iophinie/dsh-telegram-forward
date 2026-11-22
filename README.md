# Telegram-style message forwarding for DeepSeek Harness

A DSH plugin that forwards **individual messages** from one chat into a **new chat**, the way you
forward messages in Telegram. The new chat gets a real copy of those messages as its history — the
agent continues from that context immediately — and the source chat is left untouched.

- **Package:** `dsh-telegram-forward`
- **Plugin title:** Telegram-style message forwarding
- **Agent tool:** `forward_messages`
- **UI:** a `Select` button in the chat header, right-click on any message, per-message toggles,
  a bottom bar and a “move to a new chat” window.

## How it works

1. Open the chat you want to take messages from.
2. Click **Select** in the chat header, or **right-click any message**. Right-click turns selection on
   and ticks that message; a second right-click clears it.
3. Tick more messages with the per-message pills — they appear above your own messages and in the
   action row under each agent reply (for older replies the row shows on hover, like the other DSH
   actions).
4. The bottom bar shows `Selected: N`; press **New chat**.
5. In the window, optionally set the title (empty = generated), keep or drop
   “Copy tool calls and their output”, then press **Create chat**.
6. The plugin creates the chat, refreshes the chat list and opens it. `Esc` goes back, then leaves
   selection mode.

The agent can do the same through the `forward_messages` tool: `action: "list"` (turns),
`action: "messages"` (individually selectable messages with their keys), `action: "extract"`
(create the chat from `turns` or `keys`).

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
  `sessionPersistence`, attaches it to the workspace; serves
  `GET /api/telegram-forward/turns`, `POST /api/telegram-forward/extract`,
  `POST /api/telegram-forward/extract-messages`; registers the `forward_messages` tool.
- `slice.js` — pure transform: turns/messages → seed events (turn/step brackets, empty system head,
  tool pairing, framing line).
- `client.js` — Web UI in the `conversation.session.header.utilities`,
  `conversation.chat.user.before`, `conversation.chat.assistant-actions` and `shell.overlay` slots.

## Кратко по-русски

Плагин для DeepSeek Harness: **отметьте сообщения в чате и перенесите их в новый чат**.
Кнопка «Выбрать» в шапке чата или правый клик по сообщению включает режим выделения; отметки
появляются над вашими сообщениями и в строке действий под ответами. Внизу — «Новый чат»:
задаёте название, при желании отключаете копирование вызовов инструментов, жмёте «Создать чат» —
чат создаётся, список обновляется, чат открывается. Исходный чат не меняется, данные не покидают
машину. Подробности и ограничения — в разделах выше.

## License

MIT — see [LICENSE](LICENSE).
