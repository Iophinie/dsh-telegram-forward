// Static check: every locale key used by client.js exists in every dictionary.
// Usage: node test/check-locale-keys.mjs
import fs from 'node:fs'
import path from 'node:path'

const file = path.join(import.meta.dirname, '..', 'client.js')
const source = fs.readFileSync(file, 'utf8')

const used = new Set()
for (const match of source.matchAll(/\bt\('([a-zA-Z0-9._-]+)'/g)) used.add(match[1])

// Dictionary blocks: `en: { ... },` up to the closing `},` of that locale.
const locales = {}
for (const name of ['en', 'ru', 'zh']) {
  const start = source.indexOf(`      ${name}: {`)
  if (start < 0) throw new Error(`locale ${name} not found`)
  const end = source.indexOf('\n      },', start)
  const block = source.slice(start, end)
  const keys = new Set()
  for (const match of block.matchAll(/'([a-zA-Z0-9._-]+)':/g)) keys.add(match[1])
  locales[name] = keys
}

let failed = false
for (const [name, keys] of Object.entries(locales)) {
  const missing = [...used].filter(key => !keys.has(key))
  const extra = [...keys].filter(key => !used.has(key))
  console.log(`${name}: ${keys.size} keys, missing ${missing.length}, unused ${extra.length}`)
  if (missing.length > 0) {
    failed = true
    console.log(`  missing: ${missing.join(', ')}`)
  }
  if (extra.length > 0) console.log(`  unused: ${extra.join(', ')}`)
}
process.exitCode = failed ? 1 : 0
