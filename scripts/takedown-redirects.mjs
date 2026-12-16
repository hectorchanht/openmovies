#!/usr/bin/env node
// Post-build: append Cloudflare Pages edge redirects for every copyright
// takedown in src/lib/takedowns.json to <out>/_redirects, so a reported URL
// never even loads the player shell. Runs inside `npm run build`, so every
// deploy route (CI deploy.yml, scripts/deploy-web.py) carries it.
// The line format must equal takedownRedirects() in src/lib/takedown.ts
// (src/lib/takedown.test.ts enforces).
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** @param {readonly { id: number }[]} items */
export function redirectLines(items) {
  const ids = [...new Set(items.map((t) => t.id))].sort((a, b) => a - b)
  return ids.flatMap((id) => [`/watch/${id} /unavailable?id=${id} 302`, `/title/${id} /unavailable?id=${id} 302`]).map((l) => l + '\n').join('')
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const out = resolve(process.argv[2] || join(root, 'build'))
  if (!existsSync(join(out, 'index.html'))) { console.error(`takedown-redirects: no build at ${out}`); process.exit(1) }
  const items = JSON.parse(readFileSync(join(root, 'src/lib/takedowns.json'), 'utf8'))
  const file = join(out, '_redirects')
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : ''
  writeFileSync(file, prev + (prev && !prev.endsWith('\n') ? '\n' : '') + redirectLines(items))
  console.log(`takedown-redirects: ${items.length} takedown(s) -> ${file}`)
}
