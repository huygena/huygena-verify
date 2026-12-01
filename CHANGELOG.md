# Changelog

## v0.4.0 · 2026-12-01

Re-run kits (whitepaper utility 16). Specs stay draft v0.

- New: `huygena-verify kit <manifest> [-o dir]` writes `rerun.sh`, the manifest (byte for byte, so its hash holds), `results.template.json` and a README. The script fetches the code at the pinned commit, pulls the container by digest, checks each dataset's SHA-256 (downloading it when the manifest gives a `url`), runs `env.command` with the seeds and compares the values with the paper. It stops at the first mismatch.
- New library export in both entry points: `rerunKit(manifestText)`. No file system, so a browser can offer the same kit as a download.
- A manifest with lint errors gets no kit. Every manifest value is single-quoted in the generated script.
- README: the certificate demo shows the current `onchain-record` output (`SKIP` unless `--onchain`).

## v0.3.0 · 2026-11-28

Reads the live Huygena contracts on Robinhood Chain. Specs stay draft v0; files written by 0.1.0 and 0.2.0 still verify.

- New: `cert --onchain` (library: `verifyCertificate(cert, { onchain: true })`). The `onchain-record` check reads the certificate from HuygenaCertificates and compares run id, paper, manifest hash, bundle root, attestation hash, nodes and every verdict. Any field that differs is named.
- New: `huygena-verify onchain <run-id>` reads a certificate from the registry.
- New: `huygena-verify bounty [<id>] [--paper doi:…]` reads one bounty or lists bounties from HuygenaEscrow: status, USDG escrowed, deadline, fee fixed at creation, settling certificate.
- New library exports in both entry points: `readCertificate`, `readBounty`, `listBounties`, `certificateCount`, `paperKey`, `runKey`, `ROBINHOOD_CHAIN`. Plain JSON-RPC `eth_call`, any endpoint (`--rpc`, `HUYGENA_RPC_URL`), no key and no wallet.
- Changed: without `onchain`, `onchain-record` is now `skipped` instead of `planned`.
- New dependency: `@noble/hashes` (keccak256 for paper and run keys).

## v0.2.0 · 2026-11-26

Specs stay draft v0; files written by 0.1.0 still verify.

- Fixed: `huygena-verify hash <dir> -o <file>` on Windows. When the output file sat on another drive or outside the folder, its absolute path was added to the bundle's `ignore` list. CI now passes on Linux and Windows.
- README links point to huygena.xyz.

## v0.1.0 · 2026-11-25

First release. Everything runs offline. Specs are draft v0.

- Run manifest spec v0: `schema/manifest.v0.schema.json` and the matching zod `ManifestSchema`. YAML or JSON.
- `parseManifest` and `lintManifest`: schema errors plus rules that catch a run nobody could repeat. Container pinned by tag instead of digest, code pinned to a branch or a short SHA, claims without a tolerance, missing seeds, duplicate claim ids, unfilled `<placeholders>`, a tolerance band that reaches the value of no effect, unknown fields with a suggestion. Each finding has a severity, a rule id and a path.
- `manifestHash`: SHA-256 over RFC 8785 canonical JSON of the parsed manifest, so YAML and JSON spellings of the same data hash the same.
- `hashBundle` and `hashFiles`: content-addressed evidence bundle (`bundle.json`). Sorted POSIX paths, SHA-256 and size per file, and a root hash that equals `sha256sum` output piped into `sha256sum`, so it can be checked with coreutils.
- `verifyBundle` and `diffBundle`: name every modified, added and missing file. Also catches a hand-edited `bundle.json` whose file list no longer hashes to its root.
- `compare`: per-claim verdicts (`Replicated`, `Partially replicated`, `Failed`, `Could not run`) from one or two nodes, with the delta and the reason. With two nodes a verdict is issued only when both agree; otherwise the claim is a mismatch. Draft v0 tolerance rules.
- `verifyCertificate`: certificate v0. Recomputes the manifest hash, the bundle root, each verdict, the attestation report hash and the step outputs. Attestation signature verification and the on-chain lookup are reported as `planned`.
- CLI `huygena-verify`: `manifest`, `hash`, `bundle`, `compare`, `cert`, `init`, `--json` everywhere, documented exit codes.
- `huygena-verify/core` entry point for browsers and edge runtimes (Web Crypto, no Node built-ins).
- `examples/`: a manifest, results from two nodes, an evidence folder, its `bundle.json` and a certificate.
