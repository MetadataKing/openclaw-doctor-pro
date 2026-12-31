# Changelog

## 3.0.0-beta.1 — experimental source beta (31 December 2026)
**Linux fixture-tested source beta.** Major prerelease because previous automatic repair, activation, deactivation and publishing behavior has intentionally been removed from this safety-focused candidate. The number is provisional and has not been reserved in any registry.

### Added
- Bounded JSON/JSON5 inspection, profile-aware native paths and unresolved-reference detection.
- Offline configuration checks and redacted structured/text/HTML reports.
- Explicit fixed-loopback Ollama catalogue/running-model probes on supported runtimes; no inference or model pull.
- Explicit NVIDIA memory query; Windows and Linux AMD/Intel vendor inventory; Linux AMD VRAM accounting; WSL GPU-bridge metadata.
- Conservative Windows path and default WSL host-mount guards, symlink-parent checks and WSL loopback withholding.
- Offline repair-preview advice with only static allowlisted suggestions and documented impacts.
- Version and experimental source beta status in report metadata and CLI identity.
- Offline, hash-checked native-runtime fixture verifier with a strict test receipt.

### Breaking behavior
- Legacy repair/licensing/publishing flags reject requests. No repair application or license bypass is implemented.
- No automatic installs, process termination, secret rotation, webhook changes, remote publishing, or inference.
- A missing configuration may be an incomplete inspection rather than a failure.
- Conservative path rules may refuse previously accepted files; JSON5 reader rejects duplicate keys, nonfinite values, and excessive input.
- Node 24 is the only provisional test target; earlier engines are not certified. This does not install or enforce Node when directly invoking the CLI.
- Tool support and hardware/model readiness are not certified by metadata.

### Verification status
Linux fixture verification only. Windows/WSL2 platform behavior is covered by mock fixtures, not tested on those native operating systems. Actual native operating-system tests, hardware drivers, OpenClaw schema compatibility, real model service, tool calling, remain unverified. MIT license and attribution are included with the source.

## Original baseline
The original MetadataKing repository snapshot (commit da41f76ce9c353161879eeb0218705375276b603) declared package version 2.0.0. This changelog describes the experimental beta; it does not retroactively assert prior release history.
