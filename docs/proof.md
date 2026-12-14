# Reproduce the qubi V14 public replay

[View the replay result](https://007x-frontend.vercel.app/#proof) · [Read the JSON](https://007x-frontend.vercel.app/v14.json) · [Inspect the replay script](https://github.com/qubi-protocol/007x-frontend/blob/main/scripts/replay-proof.mjs)

Can someone reuse a valid receipt for a different delivery? The qubi V14 archive contains two signed approvals for different delivery slots. Both archived receipts cover the **same first delivery** of one synthetic file to one recipient. The verifier accepts each receipt for that delivery and rejects it for the other approved slot.

| Archived receipt | Primary delivery | Alternate delivery | Decoded proof bytes |
| --- | --- | --- | ---: |
| [Generic](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/research/v14/results/generic-receipt.json) | Accepted | Rejected | 3,051,165 |
| [Grouped](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/research/v14/results/grouped-receipt.json) | Accepted | Rejected | 3,051,165 |

The browser displays the saved result. You can check it independently with public inputs and a native verifier. You need no recipient secret, prover, wallet or API key.

## Run it yourself

From a checkout of the [007X frontend](https://github.com/qubi-protocol/007x-frontend), use Node.js 26, Git, `tar`, a POSIX shell and a native Rust toolchain with Cargo. The replay was checked with Node.js 26.3.0 and Rust 1.96.0. The script uses only Node built-ins. The first run downloads the pinned Git revision and any missing Cargo dependencies.

```sh
node scripts/replay-proof.mjs
```

Expect `Both receipts verified. The replay matches public/v14.json byte for byte.` The command exits with an error on a mismatch. It never starts a prover or changes the saved result.

For an offline run, use a clean checkout of [qubi-protocol/protocol at 1dfb060](https://github.com/qubi-protocol/protocol/tree/1dfb060e777ef41011745008b9a9222dc17c20a6/research/v14) and a populated Cargo cache. Supply the checkout root as the last argument.

```sh
node scripts/replay-proof.mjs --offline ../protocol
```

The script checks the checkout revision and refuses tracked changes. It extracts only committed V14 files into a temporary directory, verifies all six [SHA-256 checksums](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/research/v14/results/SHA256SUMS) and runs the unmodified [upstream runner](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/research/v14/replay/run.sh) with locked Rust dependencies. Set `CARGO_TARGET_DIR` to a dedicated directory outside the checkout to reuse compiled dependencies. Add `--write` only when intentionally regenerating `public/v14.json` after verification.

## What the verifier checks

```mermaid
sequenceDiagram
  autonumber
  actor Auditor
  participant Script as Replay script
  participant Files as Pinned archive
  participant TS as TypeScript host
  participant Rust as Rust verifier
  Auditor->>Script: Run the replay
  Script->>Files: Read the pinned tree and checksums
  Files-->>Script: Public inputs, guest image and receipts
  Script->>Script: Check every file in SHA256SUMS
  Script->>Script: Build the verifier with locked dependencies
  Script->>TS: Run the public checks
  TS->>Rust: Check image ID and verifier parameters
  Rust-->>TS: Recomputed profile
  loop Generic and grouped receipts
    loop Primary and alternate delivery
      TS->>Rust: Prepare the pinned ML-KEM public key
      Rust-->>TS: Recomputed public preprocessing
      TS->>TS: Verify signatures and rebuild the journal
      TS->>Rust: Check receipt against this exact journal
      alt Primary journal matches
        Rust->>Rust: Verify the composite receipt
        Rust-->>TS: Accept the primary delivery
      else Alternate journal differs
        Rust-->>TS: Reject at byte comparison
      end
    end
  end
  TS-->>Script: Both outcomes for each receipt
  Script-->>Auditor: Compare deterministic output with v14.json
```

The [TypeScript host](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/research/v14/replay/replay.ts) checks the ML-DSA-65 enrollment and approval signatures, the pinned ML-KEM-768 key and 3,488 bytes of public preprocessing. It reconstructs the exact 6,539-byte journal for each delivery. The [Rust verifier](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/research/v14/replay/src/main.rs) requires a byte-for-byte journal match before verifying the RISC Zero 3.1.0 composite receipt against the pinned guest image and parameters with developer mode disabled.

In the [saved snapshot](https://github.com/qubi-protocol/007x-frontend/blob/main/public/v14.json), each `sha256` hashes the original receipt JSON file, including its formatting. Each `proofBytes` counts only the decoded base64 proof. The snapshot omits machine-dependent timings.

## Scope

The result covers these two receipts and the trust pins in this synthetic archive. Both runs use the same delivery and witness. They provide no comparison across different private inputs. The [research security notes](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/SECURITY.md#v14-replay) leave exact quantum soundness and adaptive quantum zero knowledge unresolved.

The [007X incident desk](https://007x-frontend.vercel.app/#incident) uses a separate [qubi batch SDK audit](qubi.md) with fresh recipient keys on the server. It checks a simulated incident report. Neither that audit nor the archived public replay establishes on-chain settlement or produces a new public proof for a mission.
