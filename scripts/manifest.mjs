import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { loadedEngineBytes } from '@qubi-protocol/007x-core'
import { verifyArchives } from './verify-release.mjs'

const root = 'dist/release/'
const { GITHUB_REPOSITORY: repository, GITHUB_SHA: source, GITHUB_REF_NAME: tag, GITHUB_RUN_ID: run } = process.env
const version = name => JSON.parse(readFileSync('packages/' + name + '/package.json')).version
assert.equal(tag, 'v' + version('sdk'))
assert.equal(tag, 'v' + version('core'))
const read = name => readFileSync(root + name)
const digest = data => createHash('sha256').update(data).digest('hex')
const bytes = Buffer.from(loadedEngineBytes())
const embedded = execFileSync('tar', ['-xOf', root + 'core.tgz', 'package/dist/engine-bytes.js']).toString()
assert.equal(embedded.match(/export const engineBytes = '([^']+)'/)[1], bytes.toString('base64'))
writeFileSync(root + 'recovery.wasm', bytes)
const command = bin => execFileSync(bin, ['--version'], {encoding: 'utf8'}).trim()
const manifest = {
  repository, source, tag, workflow: 'qubi-protocol/007x/.github/workflows/release.yml',
  run: 'https://github.com/' + repository + '/actions/runs/' + run,
  toolchain: { host: 'ubuntu-24.04', arch: process.arch, target: 'wasm32-unknown-unknown',
    rust: command('rustc'), cargo: command('cargo'), node: process.version, npm: command('npm') },
  sha256: Object.fromEntries(['core.tgz', 'sdk.tgz', 'recovery.wasm'].map(x => [x, digest(read(x))])),
}
verifyArchives(manifest, read, {source, tag})
writeFileSync(root + 'manifest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(JSON.stringify(manifest))
