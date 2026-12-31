# Beta validation kit — 3.0.0-beta.1 (experimental source beta)
**Linux fixture-tested source scope only.** Native Windows/WSL2 validation is outstanding. This kit enables reproducible verification in existing isolated runtimes without installation.

## Preconditions
- Use an already provisioned disposable/isolated machine or native WSL2 distribution with Node **24.x** already available. The operator must establish isolation outside the verifier. No network, real OpenClaw installation, GPU driver, or Ollama service is required for the test suite. Do not install, provision or spend without approval.
- Extract the source archive into a local native filesystem directory inside that isolated runner. Put the entire candidate directory under the nominated existing absolute workspace directory. Do not use the real Windows user profile, a shared production directory, mounted Windows drive from WSL, UNC path, or a symlink/junction path. Do not transform candidate line endings or edit files; byte hashes will fail.
- Keep the runner offline. The suite exercises actual OS file I/O on synthetic fixtures and uses simulated GPU and HTTP adapters. It does not verify real hardware or real service behavior. Do not enable probe options on production.

## Native Windows (PowerShell, existing isolated runner only)
From the extracted `candidate` directory, using the already installed Node executable:

```powershell
node --version
node tools/verify-beta.mjs --expect windows --workspace "C:\IsolatedDoctorReview" --attest-isolated
```

The example workspace must already exist and contain the extracted candidate. Use its actual isolated path, not this example if it points to a different location.

## Native WSL2 (existing isolated distribution only)
From the extracted candidate directory on the WSL Linux filesystem:

```sh
node --version
node tools/verify-beta.mjs --expect wsl2 --workspace /home/isolated/doctor-review --attest-isolated
```

Do not enable WSL or install a distro for this check. WSL custom kernels without a clear WSL2 identity are conservatively rejected rather than silently credited.

## Linux (same procedure)
```sh
node tools/verify-beta.mjs --expect linux --workspace /path/to/existing/isolated/workspace --attest-isolated
```

## Evidence and interpretation
The verifier checks the observed platform/kernel against the requested runtime, requires a Node 24 version, verifies the SHA-256 of the exact candidate manifest files, and checks that the source is beneath the nominated workspace. It creates a new private verification subdirectory, temporary/fixture home and state directories, and uses an allowlisted subprocess environment without inherited Node options, account secrets, proxy settings or host home paths. It invokes the explicitly listed fixture tests using the existing Node executable (no shell, install, or network). It saves a TAP log, diagnostics and a structured receipt in that new directory. Logs may contain local fixture paths upon failure; keep them private. A receipt is tied to the candidate-manifest SHA-256 and OS category; it is not a cryptographic attestation of isolation.

The fixture gate passes only when all **66** tests pass, without failures, skipped tests, cancelled tests or TODOs. Unexpected OS, incompatible Node runtime, or candidate byte changes fail before test output is created. An actual Windows symlink test may skip due to permissions; this is a HOLD, not license to elevate or change permissions. Review the failure and ask the owner before any change.

| Required gate | Status as of 31 Dec 2026 |
|---|---|
| Linux fixture suite and clean cumulative patch | Verified locally |
| Windows native fixture suite | HOLD — no isolated Windows runner available |
| WSL2 native fixture suite | HOLD — no isolated WSL2 runner available |
| Real GPU/vendor paths and local-model inference | Not in fixture scope; separately approved |
| OpenClaw release/schema compatibility | Not certified |
| License and redistribution rights | Owner confirmed MIT scope; see LICENSE and NOTICE.md |
| npm publication | Not in source-beta scope; private flag remains |
| Publication authorization | Separate maintainer decision; not established by verifier |

No verifier outcome can itself authorize publication, installation, spending, real hardware probing, repair execution, signing or public submission. Run the remaining checks only in a confirmed isolated environment using existing resources.
