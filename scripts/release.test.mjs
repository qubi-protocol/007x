import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { loadedEngineBytes } from '@qubi-protocol/007x-core'
import { verifyArchives } from './verify-release.mjs'
const hash = b => createHash('sha256').update(b).digest('hex')
const files = { 'core.tgz': Buffer.from('current core'), 'sdk.tgz': Buffer.from('current sdk'), 'recovery.wasm': loadedEngineBytes() }
const pin = {tag:'v0.1.3', source:'7'.repeat(40)}
const manifest = { ...pin, repository:'qubi-protocol/007x', workflow:'qubi-protocol/007x/.github/workflows/release.yml',
  sha256:Object.fromEntries(Object.entries(files).map(([n,b])=>[n,hash(b)])) }

test('the exported module bytes cannot mutate the instance', () => {
  verifyArchives(manifest, n => files[n], pin)
  const changed = loadedEngineBytes()
  changed[1] ^= 1
  assert.deepEqual(loadedEngineBytes(),files['recovery.wasm'])
  assert.throws(()=>verifyArchives(manifest, n => n === 'recovery.wasm' ? changed : files[n], pin), /Wasm/)
})
test('a stale SDK, modified core archive, swapped signing workflow or wrong commit fails', () => {
  for (const name of ['core.tgz','sdk.tgz']) {
    assert.throws(()=>verifyArchives(manifest, n => n === name ? Buffer.from('stale') : files[n], pin), /package/)
  }
  for (const alt of [{source:'a'.repeat(40)},{workflow:'example'},{repository:'example'}]) {
    assert.throws(()=>verifyArchives({...manifest,...alt}, n=>files[n],pin))
  }
})
