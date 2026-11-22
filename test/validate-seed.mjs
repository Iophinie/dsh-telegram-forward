/**
 * Offline check for the dsh-telegram-forward transform.
 *
 * Reads a real session log (multi-frame zstd or plain JSONL), builds a slice seed
 * from it and validates the result with the DSH Session constructor from the
 * running installation — the same validation the Host applies before writing.
 *
 * Usage:
 *   node test/validate-seed.mjs <session-log> [--all|--turns 1,2] [--no-tools]
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { buildSeed, collectTurns, describeTurns, titleOf } from '../slice.js'

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** Decode a log whose appends are independent zstd frames, or plain text. */
function readLog(file) {
  const buffer = fs.readFileSync(file)
  if (!buffer.subarray(0, 4).equals(ZSTD_MAGIC)) return buffer.toString('utf8')
  const starts = []
  for (let from = 0; ;) {
    const at = buffer.indexOf(ZSTD_MAGIC, from)
    if (at < 0) break
    starts.push(at)
    from = at + 4
  }
  const parts = []
  for (let index = 0; index < starts.length; index += 1) {
    const end = index + 1 < starts.length ? starts[index + 1] : buffer.length
    parts.push(zlib.zstdDecompressSync(buffer.subarray(starts[index], end)).toString('utf8'))
  }
  return parts.join('')
}

/** Load the installed dsh-session package from the running installation. */
async function loadSessionModule() {
  const require = createRequire(import.meta.url)
  const installDir = process.env.DSH_INSTALL_DIR
  if (!installDir) throw new Error('DSH_INSTALL_DIR is not set; run through the DSH runtime')
  const resolved = require.resolve('@deepseek-ai/dsh-session', { paths: [path.dirname(installDir)] })
  return import(pathToFileURL(resolved).href)
}

function parseArgs(argv) {
  const options = { file: argv[0], turns: null, tools: true, keys: null, mode: null }
  for (let index = 1; index < argv.length; index += 1) {
    if (argv[index] === '--all') options.turns = null
    else if (argv[index] === '--no-tools') options.tools = false
    else if (argv[index] === '--pick') options.mode = argv[++index]
    else if (argv[index] === '--keys') options.keys = argv[++index].split(',').map(value => value.trim()).filter(Boolean)
    else if (argv[index] === '--turns') {
      options.turns = argv[++index].split(',').map(Number).filter(Number.isFinite)
    }
  }
  return options
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!options.file) throw new Error('usage: node test/validate-seed.mjs <session-log> [--turns 1,2] [--no-tools]')

  const text = readLog(options.file)
  const records = text.split('\n').filter(Boolean).map(line => JSON.parse(line))
  const header = records[0]
  const events = records.slice(1).filter(record => record && typeof record.type === 'string')
  if (header?.type !== 'session') throw new Error('first record is not a session header')

  const turns = collectTurns(events)
  console.log(`source: ${path.basename(options.file)} events=${events.length} turns=${turns.length} title=${JSON.stringify(titleOf(events))}`)
  for (const row of describeTurns(turns)) {
    console.log(`  turn ${row.turn}: user=${JSON.stringify(row.user.slice(0, 60))} assistant=${JSON.stringify(row.assistant.slice(0, 60))} tools=${row.tools} chars=${row.chars}`)
  }

  const selected = options.turns ?? turns.map(turn => turn.turn)
  const allKeys = turns.flatMap(turn => turn.entries.map(entry => entry.key)).filter(key => typeof key === 'string')
  const keyModes = {
    every: allKeys,
    assistant: allKeys.filter(key => key.startsWith('a:')),
    user: allKeys.filter(key => key.startsWith('u:')),
    half: allKeys.filter((_, index) => index % 2 === 0),
  }
  const running = []
  if (options.keys !== null) running.push({ label: 'message selection', keys: options.keys })
  if (options.mode !== null) {
    const keys = keyModes[options.mode]
    if (keys === undefined) throw new Error(`unknown --pick mode "${options.mode}" (every|assistant|user|half)`)
    running.push({ label: `message selection (${options.mode}, ${keys.length} keys)`, keys })
  }
  if (running.length === 0) running.push({ label: 'turn selection', turns: selected })

  const { Session } = await loadSessionModule()
  const id = 'session-telegram-forward-validation'
  const sessionHeader = {
    version: header.version,
    id,
    createdAt: Date.now(),
    isSeeded: false,
    ...header.cwd === undefined ? {} : { cwd: header.cwd },
    ...header.agentPreset === undefined ? {} : { agentPreset: header.agentPreset },
  }

  for (const run of running) {
    const built = buildSeed({
      events,
      turns: run.turns,
      keys: run.keys,
      title: 'Slice test',
      includeTools: options.tools,
      intro: run.keys === undefined ? '' : 'Продолжаем работу: ниже перенесённые сообщения.',
    })
    console.log(`seed [${run.label}]: turns=${built.turns} messages=${built.messages} events=${built.events.length} chars=${built.chars}`)
    validate({ Session, id, sessionHeader, built })
  }
}

function validate({ Session, id, sessionHeader, built }) {
  try {
    const session = Session.create(id, built.events, sessionHeader)
    const messages = session.deriveMessages()
    console.log(`PASS validation: surfaceNodes=${session.surface.nodes.length} derivedMessages=${messages.length}`)
    const roles = messages.map(message => message.role)
    console.log(`roles: ${roles.join(' ')}`)

    // The stored format requires surface node 0 to hold the system prompt.
    const firstNodeSeq = session.surface.nodes[0]
    const firstNode = firstNodeSeq === undefined ? undefined : session.eventAt(firstNodeSeq)
    assert(firstNode?.type === 'system/message', 'surface node 0 must be the system prompt')
    // A provider transcript opens with a user message.
    assert(roles[0] === 'user', `first derived message must be user, got ${roles[0]}`)

    // Every assistant tool call must be answered by a tool message right after it,
    // or the provider request cannot be assembled.
    let openCalls = []
    for (const message of messages) {
      if (message.role === 'assistant') {
        assert(openCalls.length === 0, `unanswered tool call before message ${message.id}: ${openCalls.join(',')}`)
        openCalls = (message.content || []).filter(block => block.type === 'tool-call').map(block => block.id)
      } else if (message.role === 'tool') {
        const index = openCalls.indexOf(message.toolCallId)
        assert(index >= 0, `tool result ${message.toolCallId} has no open call`)
        openCalls.splice(index, 1)
      } else if (message.role === 'user') {
        assert(openCalls.length === 0, `user message interrupts tool calls: ${openCalls.join(',')}`)
      }
    }
    console.log('PASS pairing: every tool call is followed by its own results')
  } catch (error) {
    console.log('FAIL validation: ' + (error instanceof Error ? error.message : String(error)))
    process.exitCode = 1
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
