import { performance } from 'node:perf_hooks'
import { inspect, replay, restore, scenarios } from '@qubi-protocol/007x'

const warmup = 1_500
const runs = 15_000
const journals = scenarios.map(({ id }) => replay(id))
const encoded = journals.map(journal => JSON.stringify(journal))
const expected = journals.map(journal => journal.scenario === 'refund' ? 'refunded' : 'delivered')

function measure(label, run) {
  const times = []
  for (let i = -warmup; i < runs; i++) {
    const index = (i + warmup) % journals.length
    const start = performance.now()
    const decision = run(index)
    const duration = performance.now() - start
    if (!decision.terminal || decision.submissions !== 1 || decision.state !== expected[index]) {
      throw new Error('Invalid replay result for ' + journals[index].scenario)
    }
    if (i >= 0) times.push(duration * 1_000)
  }
  times.sort((a, b) => a - b)
  const percentile = p => times[Math.ceil(p * times.length) - 1].toFixed(2)
  console.log(label + '   p50 ' + percentile(0.5) + ' µs   p95 ' + percentile(0.95) + ' µs')
}

console.log('007X  •  Offline replay benchmark  •  Node ' + process.version + '  ' + process.platform + '/' + process.arch)
console.log(journals.length + ' synthetic journals, 8 events each. Per operation, ' + warmup + ' warmup and ' + runs + ' measured runs.')
measure('Inspect in memory', i => inspect(journals[i]))
measure('Restore + inspect', i => inspect(restore(encoded[i])))
console.log('Single-process elapsed time. Excludes startup, network, storage, rendering and blockchain settlement.')
