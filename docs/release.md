# Verify the Rust engine in 007X v0.1.3

[Release assets](https://github.com/qubi-protocol/007x/releases/tag/v0.1.3) · [Source commit](https://github.com/qubi-protocol/007x/commit/7741a2cd3fd554847dcc569802d8bd98dd3b8842) · [Signing run](https://github.com/qubi-protocol/007x/actions/runs/49346410220) · [Release workflow](https://github.com/qubi-protocol/007x/blob/v0.1.3/.github/workflows/release.yml)

The release workflow built the Rust engine on Ubuntu, checked the embedded module against two clean builds and packaged the core and SDK once. GitHub Actions signed one manifest covering both npm archives and the standalone WebAssembly module. The backend and frontend consume those same archives.

## One command from a clean checkout

Use the protocol repository’s `main` branch for this check. The [lock file](../release.lock.json) and [helper](../scripts/check-tag.mjs) were added after the signed tag was published. Use Node.js 26.3.0, npm, `tar` and an authenticated [GitHub CLI](https://cli.github.com/manual/gh_auth_login) with attestation support. The check needs read access to public GitHub releases and, on the first run, the npm registry.

```sh
node scripts/check-tag.mjs v0.1.3
```

The optional argument must match the checkout’s pin and both workspace versions. The helper resolves the published tag to a commit and [downloads](https://cli.github.com/manual/gh_release_download) all five named assets into a temporary directory. If the checkout has no `node_modules`, it runs `npm ci --ignore-scripts`. Then `npm run sdk` builds the local TypeScript workspaces.

The [release verifier](../scripts/verify-release.mjs) checks the pinned manifest hash and uses [GitHub CLI attestation verification](https://cli.github.com/manual/gh_attestation_verify) with the downloaded Sigstore bundle. It requires the repository `qubi-protocol/007x`, signer workflow `.github/workflows/release.yml`, reference `refs/tags/v0.1.3`, pinned source digest and a GitHub-hosted runner. It checks both archive digests before reading their contents. It then compares the packaged JavaScript and package metadata with the built workspaces. The bytes passed to `WebAssembly.Module` must match both the module embedded in `core.tgz` and the standalone `recovery.wasm`.

A successful run exits with code zero and ends with the following output.

```text
Authenticated v0.1.3 7741a2cd3fd554847dcc569802d8bd98dd3b8842 WASM a25c67e97571d221524e13eb0678cceff0a10555593d801ccedf459ee203360e
Protocol instance matches the signed release byte for byte.
```

| File | SHA-256 |
| --- | --- |
| [manifest.json](https://github.com/qubi-protocol/007x/releases/download/v0.1.3/manifest.json) | `1ae6674d5e63375d0974ce92e4a935918444e10b735bafc9f4670c55c5ea236b` |
| [recovery.wasm](https://github.com/qubi-protocol/007x/releases/download/v0.1.3/recovery.wasm) | `a25c67e97571d221524e13eb0678cceff0a10555593d801ccedf459ee203360e` |
| [core.tgz](https://github.com/qubi-protocol/007x/releases/download/v0.1.3/core.tgz) | `e127c479e82a546018d9e783dd248b72d1e837e7d22844a3dda3720b2aaff966` |
| [sdk.tgz](https://github.com/qubi-protocol/007x/releases/download/v0.1.3/sdk.tgz) | `356e9ca47a913b69cc4b85c27529ea8e176add9e36b906651ae4c021ba133b0b` |

The [signature bundle](https://github.com/qubi-protocol/007x/releases/download/v0.1.3/manifest.sigstore.json) authenticates the manifest. The source commit and manifest pin are the trust anchors for the local check. Review the checkout before running its scripts. The signature covers these release artifacts only. It makes no claims about the correctness of a particular transfer.

## Rebuild the exact Rust module

Use Ubuntu 24.04 x86-64 with Node.js 26.3.0, npm 11.16.0, Git and rustup. Run these commands from a directory where a new checkout can be created.

```sh
git clone --depth 1 --branch v0.1.3 https://github.com/qubi-protocol/007x.git 007x-v0.1.3
cd 007x-v0.1.3
test "$(git rev-parse HEAD)" = 7741a2cd3fd554847dcc569802d8bd98dd3b8842 || exit 1
rustup toolchain install 1.96.0 --profile minimal --target wasm32-unknown-unknown
RUSTUP_TOOLCHAIN=1.96.0 node scripts/verify-engine.mjs --strict
```

The [strict check](https://github.com/qubi-protocol/007x/blob/v0.1.3/scripts/verify-engine.mjs) compares two independent clean builds with the module committed at the tag. All three must have the SHA-256 value shown above. It also compares interpreter results across 11,671 journals covering 15 states. A build on a different native host can produce different bytes. Omitting `--strict` still tests interpreter behavior and repeatability on that host, but a passing behavioral check alone cannot establish byte identity.

## Check both deployments

| Source | What to inspect |
| --- | --- |
| [Backend CI](https://github.com/qubi-protocol/007x-backend/blob/main/.github/workflows/verify.yml) · [Frontend CI](https://github.com/qubi-protocol/007x-frontend/blob/main/.github/workflows/verify.yml) | Each consumer authenticates the manifest and checks the archives before installation. It checks the installed package files and loaded bytes again afterward. |
| [Backend health](https://007x-backend.vercel.app/health) | Compare `release.wasmSha256`, `release.source` and `release.manifestSha256` with the pinned values. The service hashes its loaded module. |
| [Browser engine](https://007x-frontend.vercel.app/drew#release) | The browser computes SHA-256 from a copy of the bytes used for its WebAssembly instance. Compare that value with the module above. |
| [Deployed check](https://github.com/qubi-protocol/007x-frontend/blob/main/scripts/check-recovery.mjs) | The browser and API each report their app revision separately. The check compares both revisions with the requested builds and both module digests with the pinned manifest. |

To test rejection of a modified module, stale archive or incorrect source, run `node --test scripts/release.test.mjs` after building the SDK. A passing release check verifies provenance and byte equality. To inspect an actual payment independently, use the [historical transfer replay](evm-transfer.md).
