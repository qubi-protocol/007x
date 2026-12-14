import { engineBytes } from './engine-bytes.js'
import type { Decision, RecoveryEvent } from './types.js'

interface Engine {
  memory: WebAssembly.Memory
  reserve(length: number): number
  run(): number
  result_len(): number
}

let engine: Engine | undefined
let loadedBytes: Uint8Array | undefined

function load(): Engine {
  const bytes = Uint8Array.from(atob(engineBytes), c => c.charCodeAt(0))
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes))
  loadedBytes = bytes
  return instance.exports as unknown as Engine
}

/** A copy of the exact module input, independent of archive or build metadata. */
export function loadedEngineBytes(): Uint8Array {
  engine ??= load()
  if (!loadedBytes) throw new Error('Engine did not instantiate')
  return loadedBytes.slice()
}

/**
 * Replay one transfer using the same Rust interpreter as the native tests.
 * The module never yields or calls back into JS while it owns the scratch buffer.
 */
export function evaluate(events: readonly RecoveryEvent[]): Decision {
  if (!Array.isArray(events)) throw new TypeError('Expected an array of recovery events')
  if (events.length > 1024) throw new RangeError('Journal exceeds 1024 events')
  const bytes = new TextEncoder().encode(JSON.stringify(events))
  const wasm = engine ??= load()
  const input = wasm.reserve(bytes.length)
  if (!input) throw new RangeError('Journal exceeds 1 MiB')
  new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes)

  const output = wasm.run()
  if (!output) throw new Error('Cannot encode recovery decision')
  // A Rust allocation during evaluation may have resized linear memory.
  const view = new Uint8Array(wasm.memory.buffer, output, wasm.result_len())
  const result: Decision | string = JSON.parse(new TextDecoder().decode(view))
  if (typeof result === 'string') throw new Error(result)
  return result
}
