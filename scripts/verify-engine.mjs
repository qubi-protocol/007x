// Compare clean builds on this host and check the shipped interpreter against Rust.
// Neither the checked-in module nor the Cargo target directory is overwritten.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const embedded = 'packages/core/src/engine-bytes.ts'

function unpack(directory) {
  const source = readFileSync(join(directory, embedded), 'utf8')
  const match = /^\/\/ Generated [^\n]+\nexport const engineBytes: string = '([A-Za-z0-9+/]+=*)'\n?$/.exec(source)
  assert(match, 'Expected a generated WebAssembly constant')
  const bytes = Buffer.from(match[1], 'base64')
  assert.equal(bytes.toString('base64'), match[1], 'Invalid base64 in embedded engine')
  return bytes
}

function rebuild() {
  const cwd = mkdtempSync(join(tmpdir(), '007x-engine-'))
  try {
    for (const name of ['Cargo.toml', 'Cargo.lock', 'programs/recovery', 'scripts/build-engine.sh']) {
      cpSync(join(root, name), join(cwd, name), { recursive: true })
    }
    mkdirSync(join(cwd, 'packages/core/src'), { recursive: true })
    execFileSync('sh', ['scripts/build-engine.sh'], {
      cwd, stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: join(cwd, 'target') },
    })
    return unpack(cwd)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

// Invoke the JSON ABI directly so the SDK under test cannot mask a difference.
function interpreter(bytes) {
  const module = new WebAssembly.Module(bytes)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const engine = new WebAssembly.Instance(module).exports
  return events => {
    const input = Buffer.from(JSON.stringify(events))
    const address = engine.reserve(input.length)
    assert(address, 'Unexpected reserve failure')
    new Uint8Array(engine.memory.buffer, address, input.length).set(input)
    const output = engine.run()
    assert(output, 'Unexpected evaluation failure')
    return JSON.parse(Buffer.from(engine.memory.buffer, output, engine.result_len()).toString())
  }
}

const shipped = unpack(root)
const fresh = rebuild()
assert(fresh.equals(rebuild()), 'Two clean builds on the same host produced different Wasm')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
console.log('Two matching clean builds:', digest(fresh))
console.log('Embedded engine:', digest(shipped))

const reference = interpreter(fresh)
const actual = interpreter(shipped)
const states = new Set()
let errors = 0
let checked = 0
function compare(events) {
  const expected = reference(events)
  assert.deepEqual(actual(events), expected, 'Engine mismatch for ' + JSON.stringify(events).slice(0, 500))
  checked++
  if (typeof expected === 'string') errors++
  else states.add(expected.state)
}

const submit = { kind: 'submitted' }
const cut = { kind: 'disconnected' }
const resume = { kind: 'reconnected' }
const status = status => ({ kind: 'status', status })
const failure = (status, recovery) => ({
  kind: 'status', status: 'bridge_failed', failure: { status, recovery },
})
const manual = (bridge, reason = 'out_of_gas') => ({
  kind: 'status', status: 'bridge_failed', bridge, zid: 'case-42',
  failure: { status: 'manual_action_required', reason },
})
const refund = { chainId: 8453, token: '0x' + '12'.repeat(20), settledAmount: '75000000000' }
const alphabet = [
  submit, cut, resume, status('origin_tx_pending'), status('origin_tx_confirmed'),
  status('origin_tx_reverted'), status('bridge_pending'), status('bridge_filled'),
  status('unknown'), status('bridge_failed'), failure('manual_action_required'),
  manual('stargate'), manual('stargate_v2'), manual('arbitrum_bridge'), manual('xbridge'),
  manual('unknown_bridge'), manual('arbitrum_bridge', 'unknown'),
  failure('refund_pending'), failure('refund_succeeded', refund), failure('no_actions_required'),
  failure('failed'), failure('refund_succeeded', { ...refund, settledAmount: null }),
]
const timed = (...events) => events.map((event, at) => ({ ...event, at }))

// Exercise every three-event suffix after submission, including illegal transitions.
compare([])
compare(timed(submit))
for (const a of alphabet) {
  compare(timed(a))
  compare(timed(submit, a))
  for (const b of alphabet) {
    compare(timed(submit, a, b))
    compare(timed(submit, a, cut, resume, b))
    for (const c of alphabet) compare(timed(submit, a, b, c))
  }
}
for (const bad of [{ token: 'USDC' }, { chainId: 0 }, { settledAmount: '-1' }]) {
  compare(timed(submit, failure('refund_succeeded', { ...refund, ...bad })))
}
compare([{ ...submit, at: 5 }, { ...cut, at: 2 }])
compare(timed(submit, status('unrecognized')))
compare(timed(submit, { ...status('bridge_pending'), zid: 'trace-42', bridge: 'stargate' },
  cut, resume, manual(undefined), failure('failed')))
compare(timed(submit, { ...manual('xbridge'), zid: 'invalid\nreference' }))
for (const size of [1024, 1025]) compare(timed(submit, ...Array(size - 1).fill(status('bridge_pending'))))

assert.equal(states.size, 15, 'Incomplete decision-state coverage')
assert(errors > 0, 'Expected invalid histories to produce errors')
console.log('Semantic parity:', checked, 'journals,', states.size, 'states,', errors, 'matching rejections')
if (process.argv.includes('--strict')) {
  assert(shipped.equals(fresh), 'The embedded module must exactly match the pinned clean builds')
}
