// Verify the published release against this checkout without installing any
// code from the downloaded archives. Run from a trusted protocol checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verify } from './verify-release.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const repo = 'qubi-protocol/007x'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const pin = read('./release.lock.json')
const tag = process.argv[2] ?? pin.tag
assert(process.argv.length <= 3, 'Usage: node scripts/check-tag.mjs [vX.Y.Z]')
assert.match(tag, /^v[0-9]+\.[0-9]+\.[0-9]+$/)
assert.equal(tag, pin.tag, 'Requested tag differs from release.lock.json')
for (const name of ['core', 'sdk']) {
  assert.equal(tag, 'v' + read('packages/' + name + '/package.json').version, 'Stale pin for ' + name)
}

const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
const source = execFileSync('gh', ['api', 'repos/' + repo + '/commits/' + tag, '--jq', '.sha'],
  { encoding: 'utf8' }).trim()
assert.equal(source, pin.source, 'The published tag does not resolve to the pinned source')
const dir = mkdtempSync(join(tmpdir(), '007x-verify-'))
try {
  const assets = ['manifest.json', 'manifest.sigstore.json', 'core.tgz', 'sdk.tgz', 'recovery.wasm']
  run('gh', ['release', 'download', tag, '--repo', repo, '--dir', dir,
    ...assets.flatMap(file => ['--pattern', file])])
  for (const file of assets) assert(existsSync(join(dir, file)), 'Missing release asset ' + file)
  if (!existsSync('node_modules')) run('npm', ['ci', '--ignore-scripts'])
  run('npm', ['run', 'sdk'])
  const { loadedEngineBytes } = await import('@qubi-protocol/007x-core')
  const bytes = loadedEngineBytes()
  verify(dir, pin, bytes)
  assert.deepEqual(Buffer.from(bytes), readFileSync(join(dir, 'recovery.wasm')))
  console.log('Protocol instance matches the signed release byte for byte.')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
