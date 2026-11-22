/**
 * Pure helpers for the dsh-telegram-forward plugin.
 *
 * A chat becomes a *slice* of another chat: the selected turns are copied into a
 * brand-new session log as ordinary `user/message` / `assistant/message` /
 * `tool/call` / `tool/result` events, framed by `turn/*` and `step/*` brackets.
 * The new log is validated by the Host before it is written, so it must follow
 * exactly the event shapes a live agent writes — see the DSH session format.
 *
 * Nothing here touches the filesystem or Cordis: `collectTurns` and `buildSeed`
 * operate on plain event arrays so they can be tested offline.
 */

/** Source kinds of `user/message` that carry real human input. */
const USER_SOURCE_KIND = 'user'

/** Content block types kept in a copied assistant message. */
const ASSISTANT_KEPT_BLOCKS = new Set(['text', 'image', 'file', 'tool-call'])

/** Preview length used by the selection list. */
const PREVIEW_CHARS = 160

/**
 * Render the text of a content-block array.
 * @param {unknown} content - message content blocks.
 * @returns {string} concatenated text, or '' when the blocks carry none.
 */
export function textOf(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/**
 * Collapse whitespace and cut a text to a preview length.
 * @param {string} text - raw text.
 * @param {number} [limit] - maximum length.
 * @returns {string} one-line preview.
 */
export function preview(text, limit = PREVIEW_CHARS) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

/**
 * The message id a copied message keeps, falling back to a fresh id.
 * @param {unknown} id - candidate id.
 * @param {() => string} createId - id factory.
 * @returns {string} a non-empty identifier.
 */
function messageId(id, createId) {
  return typeof id === 'string' && id.length > 0 ? id : createId()
}

/**
 * The stable selection key of one message: `u:<rpcId>` for a real user prompt,
 * `a:<messageId>` for an assistant message. A message without that identity
 * cannot be selected on its own and yields `null`.
 * @param {'user'|'assistant'|'tool-call'|'tool-result'} kind - entry kind.
 * @param {Record<string, any>} event - the source event.
 * @returns {string|null} the selection key.
 */
export function messageKey(kind, event) {
  if (kind === 'user') {
    const rpcId = event?.data?.source?.rpcId
    return typeof rpcId === 'string' && rpcId !== '' ? `u:${rpcId}` : null
  }
  if (kind === 'assistant') {
    const id = event?.data?.message?.id
    return typeof id === 'string' && id !== '' ? `a:${id}` : null
  }
  return null
}

/**
 * Whether an assistant message carries something a reader can select: visible
 * text, an image, or a file. A step that only ran tools is not a "message" the
 * selection should offer.
 * @param {unknown} content - assistant content blocks.
 * @returns {boolean} whether the message has copyable visible content.
 */
function assistantHasContent(content) {
  if (!Array.isArray(content)) return false
  return content.some(block => block !== null && typeof block === 'object'
    && ((block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '')
      || block.type === 'image' || block.type === 'file'))
}

/**
 * Group a session log into turns of copyable content.
 *
 * Only append-origin surface events are considered: a later surface replacement
 * (tool-result pruning, a compaction summary) hides model-visible content, while
 * the append-origin events are the transcript a human already saw.
 *
 * @param {readonly Record<string, any>[]} events - session events in seq order.
 * @returns {{turn: number, startSeq: number, endSeq: number, step: number,
 *   entries: {kind: 'user'|'assistant'|'tool-call'|'tool-result', event: Record<string, any>, step: number, key: string|null}[],
 *   user: string, assistant: string, tools: number, chars: number}[]} turns in log order.
 */
export function collectTurns(events) {
  const turns = []
  let current = null

  const push = (kind, event) => {
    const key = kind === 'assistant' && !assistantHasContent(event.data?.message?.content)
      ? null
      : messageKey(kind, event)
    current.entries.push({ kind, event, step: current.step, key })
    const text = kind === 'user'
      ? textOf(event.data?.content)
      : kind === 'assistant' || kind === 'tool-result' ? textOf(event.data?.message?.content) : ''
    current.chars += text.length
    if (kind === 'user' && current.user === '') current.user = preview(text)
    if (kind === 'assistant' && current.assistant === '') current.assistant = preview(text)
  }

  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const type = event.type
    if (type === 'turn/start') {
      current = {
        turn: typeof event.data?.turn === 'number' ? event.data.turn : turns.length + 1,
        startSeq: event.seq,
        endSeq: event.seq,
        step: 0,
        entries: [],
        user: '',
        assistant: '',
        tools: 0,
        chars: 0,
      }
      turns.push(current)
      continue
    }
    if (current === null) continue
    if (type === 'turn/end') {
      current.endSeq = event.seq
      current = null
      continue
    }
    if (type === 'step/start') {
      if (event.data?.turn === current.turn) current.step = event.data.step ?? current.step
      continue
    }
    if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') continue
    switch (type) {
      case 'user/message':
        if (event.data?.source?.kind !== USER_SOURCE_KIND) continue
        push('user', event)
        break
      case 'assistant/message':
        if (event.data?.turn !== current.turn) continue
        push('assistant', event)
        break
      case 'tool/call':
        if (event.data?.turn !== current.turn) continue
        current.tools += 1
        push('tool-call', event)
        break
      case 'tool/result':
        if (event.data?.turn !== current.turn) continue
        push('tool-result', event)
        break
      default:
        break
    }
  }
  return turns
}

/**
 * Describe turns for a selection UI.
 * @param {ReturnType<typeof collectTurns>} turns - grouped turns.
 * @returns {{turn: number, user: string, assistant: string, tools: number, chars: number}[]} compact rows.
 */
export function describeTurns(turns) {
  return turns.map(turn => ({
    turn: turn.turn,
    user: turn.user,
    assistant: turn.assistant,
    tools: turn.tools,
    chars: turn.chars,
  }))
}

/**
 * The newest title carried by the log, if any.
 * @param {readonly Record<string, any>[]} events - session events.
 * @returns {string} the current title, or ''.
 */
export function titleOf(events) {
  let title = ''
  for (const event of events) {
    if (event?.type === 'session/title' && typeof event.data?.title === 'string') title = event.data.title
  }
  return title
}

/**
 * List the individually selectable messages of a chat.
 * @param {ReturnType<typeof collectTurns>} turns - grouped turns.
 * @returns {{key: string, role: 'user'|'assistant', preview: string}[]} selectable messages in log order.
 */
export function describeMessages(turns) {
  const messages = []
  for (const turn of turns) {
    for (const entry of turn.entries) {
      if (entry.key === null) continue
      if (entry.kind !== 'user' && entry.kind !== 'assistant') continue
      const text = entry.kind === 'user'
        ? textOf(entry.event.data?.content)
        : textOf(entry.event.data?.message?.content)
      messages.push({ key: entry.key, role: entry.kind, preview: preview(text) })
    }
  }
  return messages
}

/**
 * Copy one assistant content block list, keeping only model-safe blocks.
 * A `tool-call` block survives only when its call and result are both copied,
 * so the derived history never carries a tool call without a tool result.
 * @param {unknown} content - source content blocks.
 * @param {ReadonlySet<string>} pairedCalls - call ids that have both sides.
 * @returns {{type: string, [key: string]: any}[]} filtered blocks.
 */
function copyAssistantContent(content, pairedCalls) {
  if (!Array.isArray(content)) return []
  const blocks = []
  for (const block of content) {
    if (!block || typeof block !== 'object' || !ASSISTANT_KEPT_BLOCKS.has(block.type)) continue
    if (block.type === 'tool-call' && !pairedCalls.has(block.id)) continue
    blocks.push(block)
  }
  return blocks
}

/**
 * Build a fresh session log out of a selection.
 *
 * Two selections are accepted: whole turns (`turns`) or individual messages
 * (`keys`, the identities returned by {@link messageKey}). Tool calls and their
 * results ride along with a selected assistant message so the copied history
 * stays a valid provider transcript.
 *
 * @param {object} input - selection.
 * @param {readonly Record<string, any>[]} input.events - source session events.
 * @param {readonly number[]} [input.turns] - source turn numbers to copy.
 * @param {readonly string[]} [input.keys] - message identities to copy.
 * @param {string} [input.title] - title for the new session.
 * @param {boolean} [input.includeTools] - copy tool calls and their results.
 * @param {string} [input.intro] - opening user message added when the copied
 *   history would start with an assistant message.
 * @param {() => string} [input.createId] - id factory for synthesized messages.
 * @returns {{events: Record<string, any>[], turns: number, chars: number, messages: number}} the seed log.
 * @throws {Error} when nothing matches the selection.
 */
export function buildSeed({ events, turns, keys, title = '', includeTools = true, intro = '', createId }) {
  const id = typeof createId === 'function' ? createId : () => cryptoRandomId()
  const source = collectTurns(events)
  const byKeys = Array.isArray(keys) && keys.length > 0
  const wantedKeys = new Set(byKeys ? keys.map(String) : [])
  const wantedTurns = new Set((turns ?? []).map(Number).filter(Number.isFinite))
  const picked = []
  for (const turn of source) {
    if (byKeys) {
      const entries = turn.entries.filter(entry => entry.key !== null && wantedKeys.has(entry.key))
      if (entries.length > 0) picked.push({ source: turn, entries })
    } else if (wantedTurns.has(turn.turn)) {
      picked.push({ source: turn, entries: turn.entries })
    }
  }
  if (picked.length === 0) {
    throw new Error(byKeys
      ? 'telegram-forward: none of the selected messages exist in this chat'
      : 'telegram-forward: none of the selected turns exist in this chat')
  }

  // A message-level selection carries only messages: the tool events of a
  // selected reply are restored here so its tool-call blocks keep their results.
  if (byKeys && includeTools) {
    for (const turn of picked) {
      const kept = new Set()
      for (const entry of turn.entries) {
        if (entry.kind !== 'assistant') continue
        const step = entry.step
        for (const block of entry.event.data?.message?.content ?? []) {
          if (block && block.type === 'tool-call') kept.add(`${step}::${block.id}`)
        }
      }
      if (kept.size === 0) continue
      for (const entry of turn.source.entries) {
        if (entry.kind !== 'tool-call' && entry.kind !== 'tool-result') continue
        const callId = entry.kind === 'tool-call'
          ? String(entry.event.data?.callId ?? '')
          : String(entry.event.data?.message?.toolCallId ?? entry.event.data?.message?.source?.callId ?? '')
        if (!kept.has(`${entry.step}::${callId}`)) continue
        if (!turn.entries.includes(entry)) turn.entries.push(entry)
      }
      turn.entries.sort((left, right) => left.event.seq - right.event.seq)
    }
  }

  // Which tool calls have both a call event and a result event inside the slice.
  const callIds = new Set()
  const resultIds = new Set()
  for (const turn of picked) {
    for (const entry of turn.entries) {
      if (entry.kind === 'tool-call') callIds.add(String(entry.event.data?.callId ?? ''))
      if (entry.kind === 'tool-result') {
        const data = entry.event.data ?? {}
        resultIds.add(String(data.message?.toolCallId ?? data.message?.source?.callId ?? ''))
      }
    }
  }
  const paired = new Set(includeTools
    ? [...callIds].filter(callId => callId !== '' && resultIds.has(callId))
    : [])

  // The provider transcript must open with a user message, so a selection that
  // starts with a reply gets one short framing prompt.
  const firstSurface = picked
    .flatMap(turn => turn.entries)
    .find(entry => entry.kind === 'user' || entry.kind === 'assistant')
  const needsIntro = typeof intro === 'string' && intro.trim() !== ''
    && (firstSurface === undefined || firstSurface.kind !== 'user')

  const seed = []
  let seq = 0
  let chars = 0
  let messageCount = 0
  const push = event => {
    seed.push({ ...event, seq: seq++ })
  }

  let newTurn = 0
  for (const pickedTurn of picked) {
    const turn = pickedTurn.source
    newTurn += 1
    const turnTime = typeof pickedTurn.entries[0]?.event?.time === 'number' ? pickedTurn.entries[0].event.time : Date.now()
    push({ type: 'turn/start', time: turnTime, data: { turn: newTurn } })

    // Keep the source's step grouping, renumbered per turn from 1.
    let step = 0
    let stepGroup = null
    const flushStep = () => {
      if (stepGroup === null) return
      push({ type: 'step/end', time: stepGroup.time, data: { turn: newTurn, step } })
      stepGroup = null
    }
    const openStep = (sourceStep, time) => {
      if (stepGroup !== null && stepGroup.sourceStep === sourceStep) return
      flushStep()
      step += 1
      stepGroup = { sourceStep, time: typeof time === 'number' ? time : turnTime }
      push({ type: 'step/start', time: stepGroup.time, data: { turn: newTurn, step } })
      if (newTurn === 1 && step === 1) {
        // An empty system head keeps surface node 0 occupied, so a resumed Agent
        // replaces it with the real prompt instead of appending a system message
        // after the copied history.
        push({
          type: 'system/message',
          time: stepGroup.time,
          data: {
            turn: newTurn,
            step,
            message: { id: id(), role: 'system', content: [], source: { kind: 'system-prompt' } },
          },
          surfaceOp: 'append',
        })
        if (needsIntro) {
          chars += intro.length
          push({
            type: 'user/message',
            time: stepGroup.time,
            data: { id: id(), role: 'user', content: [{ type: 'text', text: intro }], source: { kind: 'user' } },
            surfaceOp: 'append',
          })
        }
      }
    }

    const callSeqByCallId = new Map()
    for (const entry of pickedTurn.entries) {
      const sourceStep = typeof entry.step === 'number' ? entry.step : 0
      switch (entry.kind) {
        case 'user': {
          const message = entry.event.data
          if (message === undefined) break
          chars += textOf(message.content).length
          openStep(sourceStep, entry.event.time)
          push({ type: 'user/message', time: entry.event.time, data: message, surfaceOp: 'append' })
          break
        }
        case 'assistant': {
          const data = entry.event.data ?? {}
          const source = data.message?.source
          if (!source || typeof source.provider !== 'string' || typeof source.model !== 'string') {
            throw new Error('telegram-forward: an assistant message has no provider/model source and cannot be copied')
          }
          const content = copyAssistantContent(data.message.content, paired)
          if (content.length === 0) break
          const text = textOf(content)
          chars += text.length
          openStep(sourceStep, entry.event.time)
          push({
            type: 'assistant/message',
            time: entry.event.time,
            data: {
              turn: newTurn,
              step,
              message: {
                id: messageId(data.message.id, id),
                role: 'assistant',
                content,
                source: { kind: 'model', provider: source.provider, model: source.model },
              },
              stream: [],
            },
            surfaceOp: 'append',
          })
          break
        }
        case 'tool-call': {
          const data = entry.event.data ?? {}
          const callId = String(data.callId ?? '')
          if (!paired.has(callId)) break
          openStep(sourceStep, entry.event.time)
          callSeqByCallId.set(callId, seq)
          push({
            type: 'tool/call',
            time: entry.event.time,
            data: { turn: newTurn, step, callId: data.callId, name: data.name, arguments: typeof data.arguments === 'string' ? data.arguments : JSON.stringify(data.arguments ?? {}) },
          })
          break
        }
        case 'tool-result': {
          const data = entry.event.data ?? {}
          const message = data.message
          const callId = String(message?.toolCallId ?? message?.source?.callId ?? '')
          if (!paired.has(callId)) break
          openStep(sourceStep, entry.event.time)
          const callSeq = callSeqByCallId.get(callId)
          const resultData = {
            turn: newTurn,
            step,
            message: {
              id: messageId(message?.id, id),
              role: 'tool',
              source: { kind: 'tool', callId },
              toolCallId: callId,
              content: Array.isArray(message?.content) ? message.content : [],
              ...message?.isError === true ? { isError: true } : {},
            },
            ...data.meta === undefined ? {} : { meta: data.meta },
            ...data.error !== undefined && message?.isError === true ? { error: data.error } : {},
          }
          chars += textOf(resultData.message.content).length
          push({
            type: 'tool/result',
            time: entry.event.time,
            data: resultData,
            surfaceOp: 'append',
            ...callSeq === undefined ? {} : { sourceEventSeqs: [callSeq] },
          })
          break
        }
        default:
          break
      }
    }
    flushStep()
    push({
      type: 'turn/end',
      time: typeof pickedTurn.entries.at(-1)?.event?.time === 'number' ? pickedTurn.entries.at(-1).event.time : turnTime,
      data: { turn: newTurn, reason: { kind: 'completed' } },
    })
    if (newTurn === 1 && typeof title === 'string' && title.trim().length > 0) {
      push({
        type: 'session/title',
        time: turnTime,
        data: { title: title.trim(), messageSeqs: [], source: { kind: 'user' } },
      })
    }
  }

  // Count the copied transcript messages for the caller's summary.
  for (const event of seed) {
    if (event.type === 'user/message' || event.type === 'assistant/message') messageCount += 1
  }

  return { events: seed, turns: newTurn, chars, messages: messageCount }
}

/**
 * A random identifier without importing the crypto module (browser-safe).
 * @returns {string} a random UUID-shaped id.
 */
function cryptoRandomId() {
  const globalCrypto = globalThis.crypto
  if (globalCrypto && typeof globalCrypto.randomUUID === 'function') return globalCrypto.randomUUID()
  const bytes = new Uint8Array(16)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
