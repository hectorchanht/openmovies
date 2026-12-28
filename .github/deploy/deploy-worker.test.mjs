// Seam: the API Worker ships with every push to main, keeps its bindings, and
// goes back when the live check fails (.github/deploy/deploy-worker.mjs).
// Run: node --test .github/deploy/deploy-worker.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { client, deploy, liveProblems } from './deploy-worker.mjs'

const BINDINGS = [
  { type: 'd1', name: 'DB', database_id: 'db1' },
  { type: 'secret_text', name: 'RESEND_API_KEY' },
  { type: 'plain_text', name: 'MAIL_FROM', text: 'x' }
]
const COLUMNS = [{ table: 'users', column: 'deleted_at', type: 'INTEGER' }]

function fakeCf({ columns = ['id', 'deleted_at'], liveBindings = BINDINGS, newBindings = BINDINGS, d1Denied = false } = {}) {
  const calls = []
  const cf = async (method, path, body) => {
    calls.push({ method, path, body })
    if (path.endsWith('/deployments')) return method === 'GET' ? { deployments: [{ versions: [{ version_id: 'old', percentage: 100 }] }] } : {}
    if (path.includes('/d1/') && d1Denied) throw new Error('POST /d1: HTTP 403 [7403]')
    if (path.includes('/d1/')) return [{ results: body.sql.startsWith('PRAGMA') ? columns.map((name) => ({ name })) : [] }]
    if (path.includes('/versions?')) return { id: 'new' }
    return { id: path.split('/').pop(), resources: { bindings: path.endsWith('/old') ? liveBindings : newBindings, script_runtime: { compatibility_date: '2026-06-05' } } }
  }
  const sql = () => calls.filter((c) => c.path.includes('/d1/')).map((c) => c.body.sql)
  const traffic = () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/deployments')).map((c) => c.body.versions[0].version_id)
  return { cf, calls, sql, traffic }
}
const run = (f, check, columns = COLUMNS) => deploy({ cf: f.cf, code: 'x', sha: 'abc', columns, takedowns: [], check, sleep: async () => {}, log: () => {} })

test('a good deploy inherits every live binding and moves traffic once', async () => {
  const f = fakeCf()
  assert.equal(await run(f, async () => []), 'new')
  const up = f.calls.find((c) => c.path.includes('/versions?'))
  assert.match(up.path, /bindings_inherit=strict/)
  const meta = JSON.parse(await up.body.get('metadata').text())
  assert.deepEqual(meta.bindings, BINDINGS.map((b) => ({ type: 'inherit', name: b.name })))
  assert.equal(meta.compatibility_date, '2026-06-05')
  assert.deepEqual(f.traffic(), ['new'])
  assert.deepEqual(f.sql(), ['PRAGMA table_info(users)'])
})
test('a retired binding is dropped, the rest are inherited', async () => {
  const f = fakeCf({ liveBindings: [...BINDINGS, { type: 'secret_text', name: 'AUTH_SECRET' }] })
  assert.equal(await run(f, async () => []), 'new')
  const meta = JSON.parse(await f.calls.find((c) => c.path.includes('/versions?')).body.get('metadata').text())
  assert.deepEqual(meta.bindings.map((b) => b.name), BINDINGS.map((b) => b.name))
})
test('a missing D1 column is added before the upload', async () => {
  const f = fakeCf({ columns: ['id'] })
  await run(f, async () => [])
  const alter = f.calls.findIndex((c) => c.body?.sql === 'ALTER TABLE users ADD COLUMN deleted_at INTEGER')
  assert.ok(alter > 0 && alter < f.calls.findIndex((c) => c.path.includes('/versions?')))
})
test('no D1 permission: optional columns are skipped, a required one stops the deploy', async () => {
  const f = fakeCf({ d1Denied: true })
  await run(f, async () => [], [{ ...COLUMNS[0], optional: true }])
  assert.deepEqual(f.traffic(), ['new'])
  const g = fakeCf({ d1Denied: true })
  await assert.rejects(run(g, async () => []), /HTTP 403/)
  assert.deepEqual(g.traffic(), [])
})
test('a version that lost a binding never gets traffic', async () => {
  const f = fakeCf({ newBindings: BINDINGS.slice(1) })
  await assert.rejects(run(f, async () => []), /does not carry the live bindings/)
  assert.deepEqual(f.traffic(), [])
})
test('a failed live check moves traffic back and fails the run', async () => {
  const f = fakeCf()
  await assert.rejects(run(f, async () => ['/resolve: want 451, got 200']), /rolled back to old.*want 451/)
  assert.deepEqual(f.traffic(), ['new', 'old'])
})
test('the live check wants 451 for a takedown and 200 for the rest', async () => {
  const take = [{ type: 'movie', id: 1422041 }]
  const origin = (blocked) => async (url) => new Response('', { status: blocked && url.includes('1422041') ? 451 : 200 })
  assert.deepEqual(await liveProblems(take, 'https://x.test', origin(true)), [])
  assert.deepEqual(await liveProblems(take, 'https://x.test', origin(false)), ['/resolve?type=movie&id=1422041: want 451, got 200'])
  assert.equal((await liveProblems(take, 'https://x.test', async () => new Response('', { status: 451 }))).length, 3)
})
test('a Cloudflare permission error is surfaced, never swallowed', async () => {
  const cf = client({ token: 't', account: 'a', fetchImpl: async () => new Response('{"success":false,"errors":[{"code":10000}]}', { status: 403 }) })
  await assert.rejects(cf('GET', '/x'), /HTTP 403.*10000/)
})
test('deploy.yml runs the Worker deploy on main', () => {
  const y = readFileSync(new URL('../workflows/deploy.yml', import.meta.url), 'utf8')
  assert.match(y, /if: env\.PROD == 'true'\n\s+run: node \.github\/deploy\/deploy-worker\.mjs\n/)
})
