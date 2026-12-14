# Security model

007X is a transfer observation and replay project. Its main design constraint is that a lost acknowledgement must never trigger a second submission from the recovery tools.

## Trust boundaries

- **[Browser](https://github.com/qubi-protocol/007x-frontend).** All missions use synthetic data. Treat stored journals and exported files as editable input. Store no API keys, secrets or customer data in them.
- **[HTTP service](https://github.com/qubi-protocol/007x-backend).** Use only simulation journals with `POST /v1/inspect`. The service receives the submitted evidence. An identical decision on the server demonstrates consistent replay, without independently authenticating the original transaction.
- **SDK.** Use `restore` for serialized simulation journals. It reconstructs the fixture and checks the supplied evidence. The lower-level `evaluate` function interprets ordered events. It assumes the caller has established their provenance.
- **Engine.** Rust checks the order and consistency of a single event stream. It rejects a second submission in that stream. No global lock, distributed deduplication service or wallet policy prevents activity outside it.
- **CLI and MCP.** Journals arrive on stdin or as an inline JSON string. No tool opens a user-specified file, follows a URL, initiates a trade or requests a signature. The MCP server exposes four read-only operations over local stdio. Tool arguments use strict schemas.
- **qubi experiment.** Limit the [research demo](docs/qubi.md) to synthetic data and generated keys. Its local audit checks delivery of the file. It cannot verify events outside that file or authenticate a real transfer.
- **Optional network reads.** Keep the 0x key on the server. Configure a trusted HTTPS RPC endpoint under operator control. Do not accept an endpoint from a client or agent. Supply only a trusted fetch implementation. The SDK sends the transaction reference to the selected services. Protect request logs and provider credentials accordingly.

The tooling design draws on Drew Raines's work in coordinated disclosure. [AWS credited Drew for his collaboration on an AWS Transform MCP Server issue](https://aws.amazon.com/security/security-bulletins/2026-075-aws/). In 007X, the caller supplies journal contents directly, so an agent has no reason to choose filesystem paths.

The frontend and backend each install a local pair of SDK archives. Generate both with `npm run pack:sdk` from a reviewed protocol revision. Check the archives and lockfile integrity values in each consumer before deploying updates.

## Input limits

| Boundary | Limit |
| --- | --- |
| CLI, MCP and HTTP inspection journal input | 64 KiB |
| MCP stdio read buffer | 512 KiB, including transport overhead |
| SDK simulation restore | 256 KiB and 1,024 events |
| Rust JSON interpreter | 1 MiB and 1,024 events |

An exported journal can be valid while the transfer is pending. Check the decision and the available receipt before reporting an outcome. The SHA-256 value is a comparison aid. Anyone who can edit a file can also recompute its digest.

## Operational limits

A provider response and a matching origin receipt do not independently prove destination settlement. A status timeout, incomplete refund or provider disagreement warrants a fresh observation or human review. 007X does not implement custody, transaction signing, production incident management, consensus verification or a finality policy.

## Reporting issues

For a problem in 007X, contact the repository owner privately. Include the affected revision, runtime versions and the smallest synthetic journal that reproduces the behavior. Omit private keys, credentials, wallet data and real customer records. Keep tests local to the simulator and mocked responses.
