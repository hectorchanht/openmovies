#!/usr/bin/env node
// Fail-closed build configuration. Without PUBLIC_API_BASE the site has no
// sign-in, sync or resolver cache; without PUBLIC_TMDB_API_KEY it shows the demo
// catalogue. Neither breaks the build, so this reads the scripts that would ship.
// Same rule as scripts/deploy-web.py. Values are never printed, only names.
// Usage: PUBLIC_API_BASE=… PUBLIC_TMDB_API_KEY=… node .github/deploy/bundle-check.mjs <outDir>
// Exit 0 = both are in the bundle; 1 = one is unset or did not reach it.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const REQUIRED = ['PUBLIC_API_BASE', 'PUBLIC_TMDB_API_KEY']

export function problems(out, env) {
  const js = readdirSync(out, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, f), 'utf8'))
  return REQUIRED.flatMap((name) => {
    const value = (env[name] || '').trim()
    if (!value) return [`${name} is not set for the build`]
    return js.some((t) => t.includes(value)) ? [] : [`${name} is set but is in none of the ${js.length} scripts in the build`]
  })
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const bad = problems(process.argv[2] || 'build', process.env)
  for (const p of bad) console.log(`::error::${p}: nothing is deployed`)
  if (!bad.length) console.log(`bundle ok: holds ${REQUIRED.join(' + ')} (values withheld)`)
  process.exit(bad.length ? 1 : 0)
}
