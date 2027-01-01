// Seam: a build without its API address or film key never ships (production ran
// on the demo catalogue until 2027-01-01 because deploy.yml set neither).
// Run: node --test .github/deploy/bundle-check.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { problems } from './bundle-check.mjs'

const ENV = { PUBLIC_API_BASE: 'https://api.test', PUBLIC_TMDB_API_KEY: 'film-key' }
function out(js) {
  const d = mkdtempSync(join(tmpdir(), 'bundle-check-'))
  mkdirSync(join(d, '_app'))
  writeFileSync(join(d, '_app/a.js'), js)
  return d
}

test('a bundle with both values passes', () => {
  assert.deepEqual(problems(out('x="https://api.test",y="film-key"'), ENV), [])
})
test('each value missing from the bundle is named, never its content', () => {
  const bad = problems(out('nothing'), ENV)
  assert.equal(bad.length, 2)
  assert.match(bad[0], /PUBLIC_API_BASE/)
  assert.match(bad[1], /PUBLIC_TMDB_API_KEY/)
  assert.doesNotMatch(bad.join(), /film-key|api\.test/)
})
test('an unset or blank variable fails', () => {
  assert.equal(problems(out('x'), {}).length, 2)
  assert.equal(problems(out('x="https://api.test"'), { ...ENV, PUBLIC_TMDB_API_KEY: ' ' }).length, 1)
})
test('deploy.yml builds with both and checks the bundle before any deploy', () => {
  const yml = readFileSync(new URL('../workflows/deploy.yml', import.meta.url), 'utf8')
  const build = yml.split(/\n {6}- /).find((s) => s.includes('npm run build')) ?? ''
  assert.match(build, /PUBLIC_API_BASE: https:\/\/openmovies-api\.dawnstudio\.app\n/)
  assert.match(build, /PUBLIC_TMDB_API_KEY: \$\{\{ secrets\.PUBLIC_TMDB_API_KEY \}\}/)
  assert.match(build, /npm run build\n\s+node \.github\/deploy\/bundle-check\.mjs "\$OUT"/)
  assert.ok(yml.indexOf('bundle-check.mjs "$OUT"') < yml.indexOf('run: node .github/deploy/deploy-worker.mjs'))
})
