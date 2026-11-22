/**
 * Contract check for the two HTTP routes the Client uses.
 * The routes are called directly with a stub context, so no store is touched.
 * Usage: node test/route-contract.mjs
 */
import assert from 'node:assert/strict'
import { handleDelete, handleExtract, handleExtractMessages, handleTurns } from '../index.js'

/** A context stub whose persistence refuses every session. */
function stubCtx() {
  return {
    sessions: { get: () => undefined, flush: async () => {} },
    sessionPersistence: {
      open: async id => { throw new Error(`session "${id}" does not exist`) },
    },
    workspaceRegistry: { list: () => [] },
    logger: { warn() {}, error() {} },
    get: () => undefined,
  }
}

const results = []

async function check(name, promise, expected) {
  const response = await promise
  const body = await response.json()
  const ok = response.status === expected.status
    && (expected.ok === undefined || body.ok === expected.ok)
    && (expected.errorIncludes === undefined || String(body.error).includes(expected.errorIncludes))
  results.push({ name, ok, status: response.status, body })
  assert.equal(ok, true, `${name}: unexpected ${response.status} ${JSON.stringify(body)}`)
}

await check(
  'turns: missing sessionId',
  handleTurns(stubCtx(), new Request('http://local/api/telegram-forward/turns')),
  { status: 400, ok: false, errorIncludes: 'sessionId' },
)

await check(
  'turns: unknown session',
  handleTurns(stubCtx(), new Request('http://local/api/telegram-forward/turns?sessionId=session-nope')),
  { status: 404, ok: false, errorIncludes: 'does not exist' },
)

await check(
  'extract: broken JSON',
  handleExtract(stubCtx(), new Request('http://local/api/telegram-forward/extract', { method: 'POST', body: '{not json' })),
  { status: 400, ok: false, errorIncludes: 'JSON' },
)

await check(
  'extract: empty selection',
  handleExtract(stubCtx(), new Request('http://local/api/telegram-forward/extract', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'session-nope', turns: [] }),
  })),
  { status: 400, ok: false, errorIncludes: 'at least one message' },
)

await check(
  'extract: missing source',
  handleExtract(stubCtx(), new Request('http://local/api/telegram-forward/extract', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ turns: [1] }),
  })),
  { status: 400, ok: false, errorIncludes: 'source chat is required' },
)

await check(
  'extract: unknown session',
  handleExtract(stubCtx(), new Request('http://local/api/telegram-forward/extract', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'session-nope', turns: [1] }),
  })),
  { status: 400, ok: false, errorIncludes: 'does not exist' },
)

await check(
  'extract-messages: broken JSON',
  handleExtractMessages(stubCtx(), new Request('http://local/api/telegram-forward/extract-messages', { method: 'POST', body: 'nope' })),
  { status: 400, ok: false, errorIncludes: 'JSON' },
)

await check(
  'extract-messages: empty selection',
  handleExtractMessages(stubCtx(), new Request('http://local/api/telegram-forward/extract-messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'session-nope', keys: [] }),
  })),
  { status: 400, ok: false, errorIncludes: 'at least one message' },
)

await check(
  'extract-messages: unknown session',
  handleExtractMessages(stubCtx(), new Request('http://local/api/telegram-forward/extract-messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'session-nope', keys: ['u:rpc-1'], intro: 'intro' }),
  })),
  { status: 400, ok: false, errorIncludes: 'does not exist' },
)

await check(
  'delete: broken JSON',
  handleDelete(stubCtx(), new Request('http://local/api/telegram-forward/delete', { method: 'POST', body: 'nope' })),
  { status: 400, ok: false, errorIncludes: 'JSON' },
)

await check(
  'delete: empty selection',
  handleDelete(stubCtx(), new Request('http://local/api/telegram-forward/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'session-nope', keys: [] }),
  })),
  { status: 400, ok: false, errorIncludes: 'at least one message to delete' },
)

await check(
  'delete: unknown session',
  handleDelete(stubCtx(), new Request('http://local/api/telegram-forward/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 'session-nope', keys: ['u:rpc-1'] }),
  })),
  { status: 400, ok: false, errorIncludes: 'does not exist' },
)

for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}: ${result.status} ${JSON.stringify(result.body)}`)
console.log(`${results.filter(result => result.ok).length}/${results.length} route checks passed`)
