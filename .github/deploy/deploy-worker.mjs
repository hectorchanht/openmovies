#!/usr/bin/env node
// Deploy the API Worker (worker/index.ts) from this commit, next to Pages, so
// the site and its API cannot drift apart (DMCA b95df0dd0d4b789d: Pages had the
// takedown for days while the API still resolved the title).
//
//   node .github/deploy/deploy-worker.mjs --check   read-only: token, bindings, D1 columns
//   node .github/deploy/deploy-worker.mjs           deploy
//
// Order: add missing D1 columns (worker/add-columns.json, additive only) ->
// upload a version that INHERITS every live binding (no secret passes through
// CI) except RETIRED_BINDINGS -> compare its bindings with the live version ->
// move traffic -> live check -> on failure move traffic back to the previous version and exit 1.
// A token without D1:Edit skips the column step with a warning, but only while
// every column is "optional" (the Worker works without it); otherwise it stops.
// The Worker then adds the columns itself on /health (503 while one is missing).
// New tables, bindings or secrets still go through scripts/deploy-api.py.
// Env: CLOUDFLARE_API_TOKEN (Workers Scripts:Edit; D1:Edit to add columns), CLOUDFLARE_ACCOUNT_ID.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SERVICE = 'openmovies-api'
const ORIGIN = 'https://openmovies-api.dawnstudio.app'
const CONTROL = { type: 'movie', id: 27205 }
/** Bindings the Worker no longer reads; a deploy drops them from the live set. */
const RETIRED_BINDINGS = ['AUTH_SECRET']
const json = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))

/** Cloudflare API client; throws with Cloudflare's own error text. */
export function client({ token, account, fetchImpl = fetch }) {
  return async (method, path, body) => {
    const form = body instanceof FormData
    const r = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      body: body ? (form ? body : JSON.stringify(body)) : undefined
    })
    const d = await r.json().catch(() => ({}))
    if (!r.ok || d.success === false) throw new Error(`${method} ${path.split('?')[0]}: HTTP ${r.status} ${JSON.stringify(d.errors ?? [])}`)
    return d.result
  }
}

/** The version serving traffic now. A gradual (split) rollout is refused. */
export async function liveVersion(cf) {
  const { deployments } = await cf('GET', `/workers/scripts/${SERVICE}/deployments`)
  const v = deployments?.[0]?.versions ?? []
  if (v.length !== 1) throw new Error(`expected one live version, found ${v.length}`)
  const d = await cf('GET', `/workers/scripts/${SERVICE}/versions/${v[0].version_id}`)
  return { id: d.id, bindings: d.resources.bindings ?? [], runtime: d.resources.script_runtime ?? {} }
}

/** What two versions must share. Secret values are never returned by the API. */
export function bindingKeys(bindings) {
  return bindings.map((b) => [b.type, b.name, b.database_id ?? b.id ?? b.text ?? ''].join(':')).sort()
}

export async function missingColumns(cf, live, columns) {
  const db = live.bindings.find((b) => b.type === 'd1' && b.name === 'DB')
  const dbId = db?.database_id ?? db?.id
  if (!dbId) throw new Error('live Worker has no D1 binding named DB')
  const out = []
  for (const c of columns) {
    const [r] = await cf('POST', `/d1/database/${dbId}/query`, { sql: `PRAGMA table_info(${c.table})` })
    if (!r.results.length) throw new Error(`table ${c.table} is missing: run scripts/deploy-api.py`)
    if (!r.results.some((x) => x.name === c.column)) out.push(c)
  }
  return { dbId, missing: out }
}

/** missingColumns, or a warning when the token may not read D1 and the Worker can do without. */
export async function columnsOrSkip(cf, live, columns, log = console.log) {
  try { return await missingColumns(cf, live, columns) } catch (e) {
    if (!/HTTP 403/.test(e.message) || !columns.every((c) => c.optional)) throw e
    log(`::warning::API Worker: the token has no D1:Edit permission, so ${columns.map((c) => `${c.table}.${c.column}`).join(', ')} was not checked here; the Worker adds it itself on /health, which the live check requires to be 200.`)
    return { missing: [] }
  }
}

/** Problems with what the origin serves; [] = every takedown is 451 and the rest still plays. */
export async function liveProblems(takedowns, origin = ORIGIN, fetchImpl = fetch) {
  const want = [
    ['/health', 200],
    ['/auth/session', 200],
    [`/resolve?type=${CONTROL.type}&id=${CONTROL.id}`, 200],
    ...takedowns.map((t) => [`/resolve?type=${t.type}&id=${t.id}`, 451])
  ]
  const bad = []
  for (const [path, status] of want) {
    const got = await fetchImpl(origin + path, { headers: { 'cache-control': 'no-cache' } }).then((r) => r.status, (e) => String(e))
    if (got !== status) bad.push(`${path}: want ${status}, got ${got}`)
  }
  return bad
}

const traffic = (cf, id, message) =>
  cf('POST', `/workers/scripts/${SERVICE}/deployments`, {
    strategy: 'percentage',
    versions: [{ version_id: id, percentage: 100 }],
    annotations: { 'workers/message': message }
  })

export async function deploy({ cf, code, sha, columns, takedowns, check = liveProblems, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log }) {
  const prev = await liveVersion(cf)
  log(`live version (rollback target): ${prev.id}`)

  const { dbId, missing } = await columnsOrSkip(cf, prev, columns, log)
  for (const c of missing) {
    await cf('POST', `/d1/database/${dbId}/query`, { sql: `ALTER TABLE ${c.table} ADD COLUMN ${c.column} ${c.type}` })
    log(`D1 column added: ${c.table}.${c.column}`)
  }

  const keep = prev.bindings.filter((b) => !RETIRED_BINDINGS.includes(b.name))
  const form = new FormData()
  form.set('metadata', new Blob([JSON.stringify({
    main_module: 'index.js',
    bindings: keep.map((b) => ({ type: 'inherit', name: b.name })),
    compatibility_date: prev.runtime.compatibility_date,
    compatibility_flags: prev.runtime.compatibility_flags ?? [],
    annotations: { 'workers/message': `GitHub ${sha}` }
  })], { type: 'application/json' }))
  form.set('index.js', new Blob([code], { type: 'application/javascript+module' }), 'index.js')
  const { id } = await cf('POST', `/workers/scripts/${SERVICE}/versions?bindings_inherit=strict`, form)
  const next = await cf('GET', `/workers/scripts/${SERVICE}/versions/${id}`)
  const want = bindingKeys(keep), got = bindingKeys(next.resources.bindings ?? [])
  if (JSON.stringify(want) !== JSON.stringify(got)) throw new Error(`version ${id} does not carry the live bindings; no traffic moved`)
  log(`version ${id} uploaded, ${got.length} bindings match`)

  let bad
  try {
    await traffic(cf, id, `GitHub ${sha}`)
    // Two clean rounds in a row: a rollout can answer from old and new for a while.
    for (let i = 0, clean = 0; i < 12; i++) {
      bad = await check(takedowns)
      clean = bad.length ? 0 : clean + 1
      if (clean === 2) { log(`live: ${id} serves ${sha}`); return id }
      await sleep(10_000)
    }
  } catch (e) { bad = [String(e)] }
  await traffic(cf, prev.id, `rollback: ${sha} failed its live check`)
  throw new Error(`rolled back to ${prev.id}: ${bad.join('; ') || 'live check never settled'}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, GITHUB_SHA: sha = 'local' } = process.env
    if (!token || !account) throw new Error('CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID missing')
    const cf = client({ token, account })
    const columns = json('worker/add-columns.json'), takedowns = json('src/lib/takedowns.json')
    const code = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'),
      ['worker/index.ts', '--bundle', '--format=esm', '--platform=neutral', '--target=es2022'], { cwd: ROOT, maxBuffer: 64 << 20 })
    if (process.argv.includes('--check')) {
      const live = await liveVersion(cf)
      console.log(`live version ${live.id}; bindings: ${live.bindings.map((b) => `${b.name}(${b.type})`).join(', ')}; compat ${live.runtime.compatibility_date}`)
      const { missing } = await columnsOrSkip(cf, live, columns)
      console.log(`D1 columns known to be missing: ${missing.map((c) => `${c.table}.${c.column}`).join(', ') || 'none'}; bundle ${code.length} bytes`)
      console.log(`live problems a deploy would fix: ${(await liveProblems(takedowns)).join('; ') || 'none'}`)
    } else await deploy({ cf, code, sha, columns, takedowns })
  } catch (e) {
    console.log(`::error::API Worker: ${e.message}`)
    process.exit(1)
  }
}
