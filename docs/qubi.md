# Seal an exported 007X journal with qubi

The optional [Node adapter](../packages/qubi/src/index.ts) uses [@qubi-protocol/sdk 0.1.2](https://www.npmjs.com/package/@qubi-protocol/sdk/v/0.1.2) to deliver one approved simulation journal to one recipient. It validates the journal with 007X before sealing and again after opening. It preserves the original UTF-8 JSON, including spacing and line breaks.

Use **Node.js 26 or newer**, generated keys and synthetic 007X fixtures. The Next.js app, Rust interpreter, ordinary CLI and MCP server operate independently. Browser exports are plain JSON until sealed locally.

## Run the local experiment

From the repository root, install the optional package and build the SDK and adapter.

```sh
npm ci --include=optional
npm run sdk
npm run build:qubi
npm run --silent qubi
```

With no input the [demo](../packages/qubi/src/cli.ts) replays The Missing Million. To check a browser download, redirect a journal into the command. The file must contain the SDK journal itself. A CLI report or screenshot cannot be replayed.

```sh
npm run --silent qubi < journal.json
```

You can also pipe a generated journal into the demo.

```sh
npm run tools
npm run --silent cli -- replay refund --journal | npm run --silent qubi
```

The demo holds the owner, auditor and recipient in one process. It creates fresh keys on every run. It prints a JSON report with the scenario, recovered state, byte counts, accepted batch digest and two checks. `byteExact` means the recovered bytes matched the input. `tamperRejected` means a second open failed after a ciphertext byte changed. The command persists no files or keys. A new seal produces a new digest even for identical input.

## TypeScript integration

```ts
import { replay } from '@qubi-protocol/007x'
import { generateKeys, sealJournal, auditJournal, openJournal } from '@qubi-protocol/007x-qubi'

const json = JSON.stringify(replay('retry'), null, 2)
const { owner, recipient } = generateKeys()
const { delivery, privateInventory, pins } = sealJournal(
  json, owner, recipient.publicKey, { id: '007x-run-42', epoch: 1 },
)
const accepted = auditJournal(delivery, privateInventory, pins, recipient.privateKey)
const { journal, plaintext } = openJournal(delivery, pins, accepted, recipient.privateKey)
console.log(journal.scenario, plaintext.equals(Buffer.from(json)))
```

The example uses qubi batch v1. The signed inventory binds the approved file and recipient. The SDK generates an ML-DSA-65 authority key and an ML-KEM-768 recipient key. All signing, encryption, wire encoding, digest computation and cryptographic checks use the pinned qubi package.

| Data | Handling |
| --- | --- |
| `delivery` | Encrypted batch bytes for transfer or storage. The format exposes size, item ID and recipient fingerprint. |
| `privateInventory` | Private inventory opening for a local audit. Keep it with the auditor. |
| `pins` | Independently authenticate the owner verification key, scope ID, epoch and signed inventory digest. |
| `accepted` | The auditor releases the accepted batch digest and byte count after the local check. Authenticate these separately for the recipient. |
| `recipient.privateKey` | A controlled witness during local audit and the key used for opening. Keep this key private. |

The recipient checks the trusted acceptance against the delivered bytes before returning plaintext. Recomputing the trusted digest from the delivery at the recipient would lose this check. External deployments would also need key distribution, freshness policy, revocation and controlled storage for private material.

## Evidence and limits

Run `npm test -w @qubi-protocol/007x-qubi` after building the SDK. Tests cover all three scenarios, an interrupted transfer, changed ciphertext, unrelated keys, changed trust pins, substituted inventory and an acceptance for a different valid batch. On Node.js 22 or 24 the project can compile the adapter, and its runtime tests report a skip.

This research alpha performs a **local audit using private witness keys**. The audit process decrypts the file. The signed approval covers the supplied simulation bytes. It makes no claim about real settlement or the truth of statements in a file. The independent [V14 public proof experiment](https://github.com/qubi-protocol/protocol/tree/main/research/v14) has its own artifacts and assumptions. This adapter generates no public zero-knowledge proof and writes nothing on-chain.
