# A real USDC transfer from Base to Arbitrum

**8.773803 USDC reached `0x43244df83f1650c0ee034028c4c9add6fa16f651` on Arbitrum.** The sender deposited 8.780000 USDC on Base. The smaller output was specified in the original call. The difference of 0.006197 USDC was already part of the route.

[Base approval](https://basescan.org/tx/0x74b46b366da887384e37df6fb88f6b7d1f173fd7176bd902c73d09cf29b6d7ca) · [Base deposit](https://basescan.org/tx/0x6dd38bdfa38b2dd71f45df8137249c728fc3c2f0c3a14b5ad540aa7af3e2596b) · [Arbitrum fill](https://arbiscan.io/tx/0xfa2217c8a617b8f564c0c0c8e7b405baf6939421cf97b5f90760851c61c7ed7c) · [Across deposit 6551136](https://app.across.to/api/deposit/status?depositId=6551136&originChainId=8453)

This is a public historical transfer observed on December 14, 2026 UTC. 007X did not initiate it. Across reports a fill and links both transaction hashes. **The original 0x quote and status are unavailable.** No 0x routing or support reference is inferred. The separate recovery desk uses simulated transfers.

## Check it yourself

From the repository root, use Node.js 22 or later. No package installation, API key or wallet is required.

```sh
node scripts/verify-transfer.mjs
```

The [read-only verifier](../scripts/verify-transfer.mjs) looks up each block by number. It finds the transaction hashes from indexed events in those blocks, then reads the transactions and receipts. It checks the contract addresses, decodes both calls, pairs the bridge events by origin network and deposit ID, and checks the actual token payment. It compares the result with the [archived RPC fields](evm-transfer.json). A mismatch or an unavailable RPC fails the command.

The default endpoints are `https://base-rpc.publicnode.com` and `https://arb1.arbitrum.io/rpc`. Set `BASE_RPC_URL` and `ARBITRUM_RPC_URL` to use other trusted HTTPS nodes that support historical block and log reads. The only methods are `eth_chainId`, `eth_getBlockByNumber`, `eth_getLogs`, `eth_getTransactionByHash` and `eth_getTransactionReceipt`.

For a local replay, run `node scripts/verify-transfer.mjs --offline`. It checks consistency within the archive. Live mode adds a comparison with independent network reads. Both modes rely on the RPC data and the contracts’ event semantics. Neither establishes the identity of the wallet owner or the recipient’s later balance.

## Three transactions, two networks

All timestamps below are UTC on December 14, 2026. Gas values come from each transaction receipt’s `gasUsed` field.

| Operation | Chain ID | Time | Block | Gas used | Block hash |
| --- | ---: | --- | ---: | ---: | --- |
| [Approve](evm-transfer.json#L2) | 8453 | 16:34:05 | 70378350 | 55,437 | `0x080f6fd3158babc6d7fcec708fb81eadc3d361aa13b90034eb29b59bc6424f5d` |
| [Deposit](evm-transfer.json#L48) | 8453 | 16:34:06 | 70378353 | 73,709 | `0x53586ca64c797f0da259627460b10c9bb50948035ed2857066d4fce182ba9f33` |
| [Fill](evm-transfer.json#L110) | 42161 | 16:34:06 | 533285431 | 106,719 | `0x22d68534baf6fc7636ed6726f6bf91875d08a423a9179b308b1f717d2dab4807` |

The two chains’ timestamps have one-second precision here. Their agreement cannot measure end-to-end latency.

### 1. Approval

The [approval calldata](evm-transfer.json#L18) starts with `0x095ea7b3`, ERC-20 `approve(address,uint256)`. The owner `0xe689c94ee88b0a834e87fa406a1fdc1efcd44270` approved the [Across Base SpokePool](https://github.com/across-protocol/contracts/blob/de7476c2f3aac06654f2b938ff5a251368bd6ac9/broadcast/deployed-addresses.json#L1383-L1390) at `0x09aea4b2242abc8bb4bb78d537a67a245a7bec64` to spend exactly 8,780,000 units of Base USDC. Log 122 records the same owner, spender and amount.

### 2. Deposit

The [deposit calldata](evm-transfer.json#L64) starts with `0xad5425c6`, the [Across deposit function](https://github.com/across-protocol/contracts/blob/de7476c2f3aac06654f2b938ff5a251368bd6ac9/contracts/interfaces/V3SpokePoolInterface.sol#L202-L215). The deposit’s [FundsDeposited event](https://github.com/across-protocol/contracts/blob/de7476c2f3aac06654f2b938ff5a251368bd6ac9/contracts/interfaces/V3SpokePoolInterface.sol#L133-L147) at log 125 gives deposit ID 6551136. Log 124 records the transfer to the Base SpokePool.

| Decoded field | Value |
| --- | --- |
| Depositor | `0xe689c94ee88b0a834e87fa406a1fdc1efcd44270` |
| Recipient | `0x43244df83f1650c0ee034028c4c9add6fa16f651` |
| Source token and amount | `0x833589fcd6edb6e08f4c7c32d4f71b54bda02913` · 8,780,000 base units |
| Destination token and amount | `0xaf88d065e77c8cc2239327c5edb3a432268e5831` · 8,773,803 base units |
| Destination chain | Arbitrum One, 42161 |
| Exclusive relayer | `0xef1ec136931ab5728b0783fd87d109c9d15d31f1` |
| Quote time and fill deadline | Unix seconds 1797265787 and 1797272987 |
| Exclusivity | Input 3 seconds, emitted deadline 1797266049 |
| Message | Empty, with `0x73c0de` after the ABI arguments |

[Circle’s USDC address registry](https://developers.circle.com/stablecoins/usdc-contract-addresses) identifies the two token contracts.

### 3. Delivery

The [fill calldata](evm-transfer.json#L126) starts with `0xdeff4b24`, [fillRelay](https://github.com/across-protocol/contracts/blob/de7476c2f3aac06654f2b938ff5a251368bd6ac9/contracts/interfaces/V3SpokePoolInterface.sol#L294). The relayer called the [Arbitrum SpokePool](https://github.com/across-protocol/contracts/blob/de7476c2f3aac06654f2b938ff5a251368bd6ac9/broadcast/deployed-addresses.json#L1594-L1601) at `0xe35e9842fceaca96570b734083f4a58e8f7c5f2a`. Its relay tuple carries the original depositor, recipient, exclusive relayer, tokens, amounts, origin network, deposit ID and deadlines. It specifies Base for repayment and the relayer’s own address.

The [FilledRelay event](https://github.com/across-protocol/contracts/blob/de7476c2f3aac06654f2b938ff5a251368bd6ac9/contracts/interfaces/V3SpokePoolInterface.sol#L158-L172) at log 0 names the same origin and deposit ID. Its executed recipient and amount agree with the requested values. The separate [ERC-20 Transfer at log 1](evm-transfer.json#L153-L166) came from Arbitrum USDC. It records the relayer as sender, the exact recipient above and `0x85e0ab` (8,773,803) as the amount.

The [SDK regression tests](../packages/sdk/test/history.test.mjs) check the destination receipt directly with `matchReceipt`, without constructing a 0x status. They also change the spender, relay ID, chain, calldata, recipient, amount, token, block and receipt status to check rejection. After `npm ci` and `npm run sdk`, run `node --test packages/sdk/test/history.test.mjs`.
