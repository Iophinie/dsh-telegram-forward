/**
 * dsh-telegram-forward — move part of one chat into a new chat.
 *
 * The new chat is not a fork of the source: only the selected turns are copied,
 * as ordinary user/assistant/tool events framed by turn and step brackets. The
 * copied log is validated by the live Session store before anything is written,
 * then stored through session persistence and attached to the source workspace.
 *
 * Two callers share one implementation:
 *   - the Client UI (`/api/telegram-forward/*` routes, see client.js),
 *   - the `forward_messages` agent tool.
 */

import { randomUUID } from 'node:crypto'
import { buildSeed, collectTurns, describeMessages, describeTurns, titleOf } from './slice.js'

/** Services this plugin cannot work without. */
export const inject = ['sessionPersistence', 'sessions', 'workspaceRegistry']

/** Route paths served to the Web page. */
const TURNS_PATH = '/api/telegram-forward/turns'
const EXTRACT_PATH = '/api/telegram-forward/extract'
const MESSAGES_PATH = '/api/telegram-forward/extract-messages'
const DELETE_PATH = '/api/telegram-forward/delete'

/**
 * Install the routes and the tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning plugin context.
 */
export function apply(ctx) {
  ctx.inject(['connection'], connectionCtx => {
    mountRoute(ctx, connectionCtx, TURNS_PATH, ['GET'], request => handleTurns(ctx, request))
    mountRoute(ctx, connectionCtx, EXTRACT_PATH, ['POST'], request => handleExtract(ctx, request))
    mountRoute(ctx, connectionCtx, MESSAGES_PATH, ['POST'], request => handleExtractMessages(ctx, request))
    mountRoute(ctx, connectionCtx, DELETE_PATH, ['POST'], request => handleDelete(ctx, request))
  })
  ctx.inject(['tools'], toolsCtx => {
    toolsCtx.effect(() => toolsCtx.tools.register(createTool(ctx)), 'telegram-forward: forward_messages tool')
  })
}

/**
 * Register one Fetch route on the authenticated connection channel.
 * @param {object} ctx - plugin context.
 * @param {object} connectionCtx - context that injected `connection`.
 * @param {string} path - absolute route path below `/api`.
 * @param {string[]} methods - accepted HTTP methods.
 * @param {(request: Request) => Promise<Response>} handler - route body.
 */
function mountRoute(ctx, connectionCtx, path, methods, handler) {
  const connection = connectionCtx.connection
  ctx.effect(() => connection.fetch.register({
    path,
    methods,
    requestBody: 'buffered',
    fetch: handler,
  }), `telegram-forward: ${path} route`)
}

/**
 * Answer one JSON response.
 * @param {unknown} body - JSON body.
 * @param {number} [status] - HTTP status.
 * @returns {Response} the response.
 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/** @returns {string} a readable message for any thrown value. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Resolve one stored session's events, flushing a live session first so the
 * durable log contains everything the caller can currently see.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - source session.
 * @returns {Promise<{header: object, events: object[]}>} header and complete event log.
 */
async function readSession(ctx, sessionId) {
  const live = ctx.sessions.get(sessionId)
  if (live !== undefined) {
    try {
      await ctx.sessions.flush(live)
    } catch (error) {
      ctx.logger?.warn?.('telegram-forward: flushing the live session failed; reading durable state', error)
    }
  }
  const handle = await ctx.sessionPersistence.open(sessionId, 'read')
  try {
    const result = await handle.read()
    return { header: handle.header, events: [...result.events] }
  } finally {
    await handle.close()
  }
}

/**
 * Read the turn list of one chat.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - source session.
 * @returns {Promise<{sessionId: string, title: string, turns: object[], agentPreset?: string}>} selection data.
 */
export async function listTurns(ctx, sessionId) {
  const { header, events } = await readSession(ctx, sessionId)
  const turns = collectTurns(events)
  return {
    sessionId: header.id,
    title: titleOf(events),
    turns: describeTurns(turns),
    ...header.agentPreset === undefined ? {} : { agentPreset: header.agentPreset },
  }
}

/**
 * Read the individually selectable messages of one chat.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - source session.
 * @returns {Promise<{sessionId: string, title: string, messages: object[]}>} message list.
 */
export async function listMessages(ctx, sessionId) {
  const { header, events } = await readSession(ctx, sessionId)
  const turns = collectTurns(events)
  return {
    sessionId: header.id,
    title: titleOf(events),
    messages: describeMessages(turns),
  }
}

/**
 * Copy a selection of one chat into a new chat.
 *
 * The selection is either whole turns (`turns`, the agent-facing shape) or
 * individual messages (`keys`, the shape the Web selection produces).
 *
 * @param {object} ctx - plugin context.
 * @param {object} request - selection.
 * @param {string} request.sessionId - source session.
 * @param {number[]} [request.turns] - source turn numbers to copy.
 * @param {string[]} [request.keys] - message identities (`u:<rpcId>`, `a:<messageId>`).
 * @param {string} [request.title] - title for the new chat.
 * @param {boolean} [request.includeTools] - copy tool calls and results.
 * @param {string} [request.intro] - opening user message for a selection that starts with a reply.
 * @returns {Promise<object>} the new session id and what was copied.
 */
export async function createSlice(ctx, request) {
  const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : ''
  if (sessionId === '') throw new Error('telegram-forward: a source chat is required')
  const keys = Array.isArray(request?.keys) ? request.keys.map(String).filter(key => key !== '') : []
  const requestedTurns = Array.isArray(request?.turns) ? request.turns.map(Number).filter(Number.isFinite) : []
  if (keys.length === 0 && requestedTurns.length === 0) throw new Error('telegram-forward: select at least one message to copy')

  const { header, events } = await readSession(ctx, sessionId)
  const available = collectTurns(events)
  const knownTurns = new Set(available.map(turn => turn.turn))
  const knownKeys = new Set(available
    .flatMap(turn => turn.entries.map(entry => entry.key))
    .filter(key => typeof key === 'string'))
  const selectedTurns = requestedTurns.filter(turn => knownTurns.has(turn))
  const selectedKeys = keys.filter(key => knownKeys.has(key))
  if (keys.length > 0 && selectedKeys.length === 0) throw new Error('telegram-forward: none of the selected messages exist in this chat')
  if (keys.length === 0 && selectedTurns.length === 0) throw new Error('telegram-forward: none of the selected turns exist in this chat')

  const requestedTitle = typeof request?.title === 'string' ? request.title.trim() : ''
  const title = requestedTitle === ''
    ? buildTitle(titleOf(events), keys.length > 0
      ? `${selectedKeys.length}`
      : formatRange(selectedTurns))
    : requestedTitle
  const includeTools = request?.includeTools !== false
  const requestedIntro = typeof request?.intro === 'string' ? request.intro.trim() : ''
  const built = buildSeed({
    events,
    turns: keys.length > 0 ? undefined : selectedTurns,
    keys: keys.length > 0 ? selectedKeys : undefined,
    title,
    includeTools,
    // A provider transcript must open with a user message: the Web client sends
    // a localized framing line, and the tool path falls back to an English one.
    intro: requestedIntro !== ''
      ? requestedIntro
      : 'Continuing this work: below are messages moved from another chat.',
    createId: () => randomUUID(),
  })

  const written = await writeSliceSession(ctx, sessionId, header, built)
  return {
    ok: true,
    sessionId: written.sessionId,
    sourceSessionId: header.id,
    title,
    turns: built.turns,
    messages: built.messages,
    events: built.events.length,
    chars: built.chars,
    includeTools,
    workspaceId: written.workspaceId,
    attached: written.attached,
  }
}

/**
 * Validate and store one built seed as a new session, then attach it to the
 * source chat's workspace.
 * @param {object} ctx - plugin context.
 * @param {string} sourceSessionId - chat the seed was read from.
 * @param {object} header - source session header.
 * @param {{events: object[]}} built - seed log.
 * @returns {Promise<{sessionId: string, header: object, workspaceId?: string, attached: boolean}>} stored identity.
 */
async function writeSliceSession(ctx, sourceSessionId, header, built) {
  const newId = `session-${randomUUID()}`
  const createdAt = Date.now()

  // Validate the complete log through the live Session store before it reaches
  // storage: the same invariants a resumed session applies on load. The prepared
  // header also carries the current storage format version.
  const prepared = ctx.sessions.prepare(newId, {
    seed: built.events,
    meta: {
      createdAt,
      isSeeded: false,
      ...header.cwd === undefined ? {} : { cwd: header.cwd },
      ...header.agentPreset === undefined ? {} : { agentPreset: header.agentPreset },
    },
  })
  const nextHeader = { ...prepared.header }

  const handle = await ctx.sessionPersistence.create(nextHeader)
  try {
    await handle.append(built.events)
    await handle.flush()
  } finally {
    await handle.close()
  }

  const workspace = findWorkspace(ctx, sourceSessionId, header)
  let attached = false
  if (workspace !== undefined) {
    try {
      await workspace.attachSession(newId)
      attached = true
    } catch (error) {
      ctx.logger?.error?.(`telegram-forward: stored session ${newId} but the workspace attach failed`, error)
    }
  }

  try {
    ctx.get('sessionProjectionCache')?.coldSnapshot?.(nextHeader, 0, built.events)
  } catch (error) {
    ctx.logger?.warn?.('telegram-forward: warming session projections failed', error)
  }

  return { sessionId: newId, header: nextHeader, workspaceId: workspace?.id, attached }
}

/**
 * Delete selected messages by rebuilding the chat without them.
 *
 * A DSH session log is append-only, so a message cannot be erased in place.
 * The plugin writes a new session holding every *other* message of the chat,
 * opens it, and archives the source chat (restorable from the archive).
 *
 * @param {object} ctx - plugin context.
 * @param {object} request - deletion.
 * @param {string} request.sessionId - source chat.
 * @param {string[]} request.keys - message identities to delete.
 * @param {string} [request.title] - title for the rebuilt chat.
 * @returns {Promise<object>} the rebuilt chat and what it removed.
 */
export async function deleteMessages(ctx, request) {
  const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : ''
  const keys = Array.isArray(request?.keys) ? request.keys.map(String).filter(key => key !== '') : []
  if (sessionId === '') throw new Error('telegram-forward: a source chat is required')
  if (keys.length === 0) throw new Error('telegram-forward: select at least one message to delete')

  await assertIdle(ctx, sessionId)
  const { header, events } = await readSession(ctx, sessionId)
  const turns = collectTurns(events)
  const allKeys = turns
    .flatMap(turn => turn.entries.map(entry => entry.key))
    .filter(key => typeof key === 'string')
  const known = new Set(allKeys)
  const removed = new Set(keys.filter(key => known.has(key)))
  if (removed.size === 0) throw new Error('telegram-forward: none of the selected messages exist in this chat')
  const remaining = allKeys.filter(key => !removed.has(key))
  if (remaining.length === 0) throw new Error('telegram-forward: deleting every message would leave an empty chat')

  const requestedTitle = typeof request?.title === 'string' ? request.title.trim() : ''
  const title = requestedTitle !== '' ? requestedTitle : (titleOf(events).trim() === '' ? 'Chat' : titleOf(events).trim())
  const built = buildSeed({
    events,
    keys: remaining,
    title,
    includeTools: true,
    intro: 'Continuing this chat without the deleted messages.',
    createId: () => randomUUID(),
  })
  const written = await writeSliceSession(ctx, sessionId, header, built)

  let archived = false
  try {
    await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
    archived = true
  } catch (error) {
    ctx.logger?.error?.(`telegram-forward: rebuilt ${written.sessionId} but archiving ${sessionId} failed`, error)
  }

  return {
    ok: true,
    sessionId: written.sessionId,
    sourceSessionId: sessionId,
    title,
    removed: removed.size,
    kept: remaining.length,
    events: built.events.length,
    messages: built.messages,
    archived,
    workspaceId: written.workspaceId,
    attached: written.attached,
  }
}

/**
 * Refuse to delete messages while a turn is running: the read copy would be a
 * partial turn, and archiving would kill the work in progress.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - chat to check.
 */
async function assertIdle(ctx, sessionId) {
  const controller = ctx.get('sessionController')
  if (controller === null || controller === undefined || typeof controller.state !== 'function') return
  let state
  try {
    state = await controller.state({ sessionId })
  } catch {
    return
  }
  if (state !== null && typeof state === 'object' && state.running === true) {
    throw new Error('telegram-forward: stop the running turn in this chat before deleting messages')
  }
}

/**
 * Turn-based slice, used by the agent tool.
 * @param {object} ctx - plugin context.
 * @param {object} request - `{sessionId, turns, title, includeTools}`.
 * @returns {Promise<object>} the new session id and what was copied.
 */
export function extractSlice(ctx, request) {
  return createSlice(ctx, {
    sessionId: request?.sessionId,
    turns: request?.turns,
    title: request?.title,
    includeTools: request?.includeTools,
  })
}

/**
 * Message-based slice, used by the Web selection.
 * @param {object} ctx - plugin context.
 * @param {object} request - `{sessionId, keys, title, includeTools, intro}`.
 * @returns {Promise<object>} the new session id and what was copied.
 */
export function extractMessages(ctx, request) {
  return createSlice(ctx, {
    sessionId: request?.sessionId,
    keys: request?.keys,
    title: request?.title,
    includeTools: request?.includeTools,
    intro: request?.intro,
  })
}

/**
 * Title for the new chat when the caller supplies none.
 * @param {string} sourceTitle - title of the source chat.
 * @param {string} label - what was copied (`3–5`, `12`).
 * @returns {string} a bounded title.
 */
function buildTitle(sourceTitle, label) {
  const base = sourceTitle.trim() === '' ? 'Chat slice' : sourceTitle.trim()
  const title = `${base} · ${label}`
  const limit = 80
  return title.length > limit ? `${title.slice(0, limit - 1)}…` : title
}

/**
 * Compact rendering of selected turn numbers.
 * @param {number[]} turns - ascending turn numbers.
 * @returns {string} `3–5` for a run, `3,5,7` otherwise.
 */
function formatRange(turns) {
  const ordered = [...turns].sort((left, right) => left - right)
  const contiguous = ordered.every((turn, index) => index === 0 || turn === ordered[index - 1] + 1)
  if (ordered.length > 2 && contiguous) return `${ordered[0]}–${ordered.at(-1)}`
  return ordered.join(',')
}

/**
 * The workspace that owns a session, falling back to a matching directory.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - source session.
 * @param {object} header - source session header.
 * @returns {object|undefined} the workspace entity.
 */
function findWorkspace(ctx, sessionId, header) {
  try {
    const workspaces = ctx.workspaceRegistry.list()
    for (const workspace of workspaces) {
      if (Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId)) return workspace
    }
    if (typeof header.cwd === 'string' && header.cwd !== '') {
      const wanted = pathKey(header.cwd)
      for (const workspace of workspaces) {
        if (typeof workspace.path === 'string' && pathKey(workspace.path) === wanted) return workspace
      }
    }
  } catch (error) {
    ctx.logger?.warn?.('telegram-forward: workspace lookup failed', error)
  }
  return undefined
}

/**
 * Comparable form of a directory path.
 * @param {string} value - path in host syntax.
 * @returns {string} normalized path key.
 */
function pathKey(value) {
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/**
 * Serve `GET /api/telegram-forward/turns?sessionId=…`.
 * @param {object} ctx - plugin context.
 * @param {Request} request - incoming request.
 * @returns {Promise<Response>} turn list.
 */
export async function handleTurns(ctx, request) {
  const sessionId = new URL(request.url, 'http://telegram-forward.invalid').searchParams.get('sessionId')
  if (sessionId === null || sessionId === '') return json({ ok: false, error: 'sessionId is required' }, 400)
  try {
    const data = await listTurns(ctx, sessionId)
    return json({ ok: true, ...data })
  } catch (error) {
    return json({ ok: false, error: messageOf(error) }, 404)
  }
}

/**
 * Serve `POST /api/telegram-forward/extract`.
 * @param {object} ctx - plugin context.
 * @param {Request} request - incoming request.
 * @returns {Promise<Response>} the new session identity.
 */
export async function handleExtract(ctx, request) {
  let body
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, error: 'the request body must be JSON' }, 400)
  }
  try {
    const result = await extractSlice(ctx, body ?? {})
    return json(result)
  } catch (error) {
    return json({ ok: false, error: messageOf(error) }, 400)
  }
}

/**
 * Serve `POST /api/telegram-forward/extract-messages`.
 * @param {object} ctx - plugin context.
 * @param {Request} request - incoming request.
 * @returns {Promise<Response>} the new session identity.
 */
export async function handleExtractMessages(ctx, request) {
  let body
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, error: 'the request body must be JSON' }, 400)
  }
  try {
    const result = await extractMessages(ctx, body ?? {})
    return json(result)
  } catch (error) {
    return json({ ok: false, error: messageOf(error) }, 400)
  }
}

/**
 * Serve `POST /api/telegram-forward/delete`.
 * @param {object} ctx - plugin context.
 * @param {Request} request - incoming request.
 * @returns {Promise<Response>} the rebuilt chat identity.
 */
export async function handleDelete(ctx, request) {
  let body
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, error: 'the request body must be JSON' }, 400)
  }
  try {
    const result = await deleteMessages(ctx, body ?? {})
    return json(result)
  } catch (error) {
    return json({ ok: false, error: messageOf(error) }, 400)
  }
}

/**
 * The agent-facing tool: same operations as the Client routes.
 * @param {object} ctx - plugin context.
 * @returns {object} the tool definition.
 */
function createTool(ctx) {
  return {
    name: 'forward_messages',
    description: 'Move part of a chat into a new chat whose history is a real copy of it, or delete messages from a chat by rebuilding it without them. `action: "list"` returns the turns of a chat with short previews; `action: "messages"` returns the individually selectable messages; `action: "extract"` copies the chosen turns or messages into a new chat; `action: "delete"` rebuilds the chat without the chosen messages and archives the old one.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'messages', 'extract', 'delete'],
          description: 'list = read the turn list; messages = read the selectable messages; extract = create the new chat; delete = rebuild the chat without the chosen messages.',
        },
        sessionId: {
          type: 'string',
          description: 'Source chat id. Omit for the calling chat.',
        },
        turns: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Source turn numbers to copy, taken from action=list.',
        },
        keys: {
          type: 'array',
          items: { type: 'string' },
          description: 'Message identities to copy or delete, taken from action=messages. Overrides turns.',
        },
        title: {
          type: 'string',
          description: 'Title for the new chat. Omit to derive one from the source title and the copied part.',
        },
        includeTools: {
          type: 'boolean',
          description: 'Also copy tool calls and their results (file contents, command output). Defaults to true.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {},
      render(args, value) {
        return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }]
      },
    },
    isConcurrencySafe: () => true,
    execute: async (args, exec) => {
      const input = args !== null && typeof args === 'object' ? args : {}
      const action = input.action
      const sessionId = typeof input.sessionId === 'string' && input.sessionId !== ''
        ? input.sessionId
        : typeof exec?.agent?.id === 'string' ? exec.agent.id : ''
      if (action === 'list') {
        if (sessionId === '') throw new Error('telegram-forward: sessionId is required for action=list')
        return listTurns(ctx, sessionId)
      }
      if (action === 'messages') {
        if (sessionId === '') throw new Error('telegram-forward: sessionId is required for action=messages')
        return listMessages(ctx, sessionId)
      }
      if (action === 'extract') {
        if (sessionId === '') throw new Error('telegram-forward: sessionId is required for action=extract')
        const keys = Array.isArray(input.keys) ? input.keys : []
        if (keys.length > 0) {
          return extractMessages(ctx, {
            sessionId,
            keys,
            title: input.title,
            includeTools: input.includeTools,
          })
        }
        return extractSlice(ctx, {
          sessionId,
          turns: input.turns,
          title: input.title,
          includeTools: input.includeTools,
        })
      }
      if (action === 'delete') {
        if (sessionId === '') throw new Error('telegram-forward: sessionId is required for action=delete')
        return deleteMessages(ctx, {
          sessionId,
          keys: input.keys,
          title: input.title,
        })
      }
      throw new Error('telegram-forward: action must be "list", "messages", "extract" or "delete"')
    },
  }
}
