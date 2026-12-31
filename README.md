# MetadataKing / OpenClaw Doctor Pro 3.0.0-beta.1

**Experimental source beta — Linux Node 24 fixture-tested only.** Independent project by MetadataKing, licensed under MIT. Windows and WSL2 compatibility is explicitly unverified. This major beta is a safety-focused redesign, not a compatibility or security certification. Not affiliated with or endorsed by OpenClaw or Anthropic.

The CLI defaults to read-only local configuration inspection. It does not install tools, change credentials, repair configuration, change webhooks, terminate services, write environment variables or publish reports. Legacy repair and license-management actions remain disabled; they have not been unlocked or replaced.


The bundled fixture is intentionally synthetic and includes a legacy endpoint suffix; a diagnostic nonzero exit or proposed correction is expected. Do not use it as a deployment config.

## Fixture-oriented usage

Node.js 24 is the provisional supported test runtime. No package installation is required. The suite has been executed on Linux (Node.js v24.24.0). Windows and WSL2 behavior was simulated; real native OS validation is not completed. See BETA_VALIDATION.md for the offline verifier.

```sh
node src/index.js --version
node src/index.js --help
node src/index.js --config ./examples/fixture.json5 --json
node src/index.js --config ./examples/fixture.json5 --preview-repair --json
node src/index.js --config ./examples/fixture.json5 --html /path/to/new-report.html
node --test
```

Start with the bundled synthetic fixture in an isolated workspace; no real installation is required. Two separately opt-in diagnostics exist: `--probe-local` for fixed loopback Ollama catalogue/running-model GET requests outside detected WSL, and `--probe-gpu` for bounded GPU inventory. Combining them provides additional memory context where supported. `--preview-repair` is separately opt-in and strictly offline; it cannot be combined with either probe. Neither flag is used by default. All probe tests in this review use injected synthetic adapters, not a real model service or real GPU.

## Modern configuration support

- Precedence: explicit `--config PATH`, then `OPENCLAW_CONFIG_PATH`, then `OPENCLAW_STATE_DIR/openclaw.json`, then `--profile NAME` or `OPENCLAW_PROFILE` and a default home profile. Non-default profiles map to `~/.openclaw-NAME/openclaw.json`. Explicit path and profile flags cannot be combined. Profile names use a conservative ASCII allowlist; environment path overrides take precedence in this candidate.
- Read-only, dependency-free JSON/JSON5 reader accepts comments, single-quoted strings, unquoted identifier keys, trailing commas, escaped keys, and JSON5 finite numeric literals. Deliberately refuses duplicate keys, nonfinite numbers, invalid UTF-8, depth above 64, more than 50,000 values and files above 1 MiB. No evaluation, imports, include expansion or secret/environment interpolation. This is a bounded configuration parser, not a full upstream schema validator or certified JSON5 implementation.
- Missing configuration is incomplete, not necessarily a fault: OpenClaw can use defaults. Include directives and environment/secret references are detected without following files or resolving values. Unresolved includes prevent primary-model attribution.
- Native Ollama providers are distinguished from OpenAI-compatible endpoints. Limited checks also cover literal token weakness, exposed gateway authentication configuration, default sandbox mode and Telegram DM policy. No raw configuration keys, tokens, model names, URLs, paths, response text or command errors are printed. Repair preview may display fixed allowlisted configuration field names and static suggested values, never arbitrary input.

## Readiness diagnostics (explicit opt-in only)

- `--probe-local`: two allowlisted HTTP GET paths on fixed IPv4 loopback `127.0.0.1:11434`: `/api/tags` and `/api/ps`. No credentials, user-controlled path, redirect, POST, inference, warm-up, cloud calls or model download. At most two seconds and 256 KiB per request; an unsuccessful catalogue response stops the second GET. Detected WSL environments withhold these checks entirely because mirrored networking may cross from Linux into a Windows-hosted loopback service. No host-IP discovery or alternate destination is attempted.
- Model selection: inspect the default agent's primary model (string or primary object, including a uniquely identifiable alias). Attribute results only to a fixed compatible native Ollama endpoint or inferred default local endpoint. Remote, cloud-marked, ambiguous or unsupported provider choices are not attributed. Effective gateway, environment, per-agent and profile overrides are outside the scope. A successful GET cannot establish that the listening service is authentic or that model files are complete.
- Catalogue membership and loaded-model state are separate. Loaded-model context and GPU-resident memory fraction are reported only when returned fields are valid. A 16,384-token context threshold is an advisory onboarding reference, not a universal requirement. Tool-calling capability and inference remain explicitly unknown.
- `--probe-gpu`: existing NVIDIA `nvidia-smi` at fixed absolute Linux/WSL or Windows vendor/system paths only. Uses a fixed `memory.total,memory.free` CSV query, no shell, no elevation, no PATH-based executable search, minimal environment, 2.5-second execution timeout and 64 KiB output bound per attempt. Linux root is skipped for NVIDIA; Linux executable must be root-owned, not writable by group/others, regular and canonical. Windows ACL/signature trust is not verified; operation assumes an uncompromised OS/driver installation.
- Windows: fixed system PnPUtil display-class enumeration with connected-device filter and invariant PCI vendor IDs. NVIDIA, AMD and Intel vendor presence can be reported without device identifiers or localized names; no reliable AMD/Intel VRAM capacity is inferred. Hard-coded paths assume Windows is installed on C:; older Windows versions or inaccessible executables may yield unknown. No Windows shell commands or driver changes.
- Native Linux: bounded DRM card enumeration with canonical device paths under `/sys/devices/`. Vendor attributes identify NVIDIA, AMD or Intel presence. AMD total and used VRAM counters yield an approximate free-memory snapshot when available. Intel memory remains unknown; no shared-memory capacity or compute support is inferred. Only fixed attributes are read, at most 32 candidate cards, with 128-byte attribute buffers. Driver/sysfs reads are not guaranteed to have a kernel-level deadline.
- Detected WSL: inspect only `/dev/dxg` character-device metadata, not a device handle; separately allow the same explicit NVIDIA query. Do not run Windows executables, traverse mounted Windows drives or query a Windows host IP. Bridge detection is not proof of WSL2 GPU support or compute capability. Alternative WSL kernels that do not identify themselves as Microsoft/WSL may not be recognized.
- Catalogue artifact size versus largest measured GPU VRAM and that same device's free-memory estimate is only a heuristic, not runtime memory requirements. Quantization, KV cache, overhead, CPU RAM, shared memory, multi-GPU placement and workload can change actual fit. No capacity promises or automatic model recommendation/download.

## Repair preview (offline, advisory only)

Use `--preview-repair` for an additive, redacted review object in JSON and a separate review section in text/HTML. It is not a machine-applicable JSON Patch, does not rewrite JSON5, and contains no apply engine. It refuses unresolved includes or secret/environment references and unreadable/unparsed configuration. It suggests only fixed allowlisted candidate values for the literal native IPv4-loopback Ollama endpoint suffix and loopback gateway binding, with compatibility and connectivity impact warnings. Sandbox, Telegram and weak token findings get manual-review guidance only. No arbitrary provider names, paths, credential values, commands or executable repair actions are emitted. An applicable candidate is not a repair authorization: installed schema checks, separately approved backup, and explicit owner approval remain necessary. Legacy `--fix`, `--repair`, `--apply`, `--apply-repair` and licensing/publishing commands remain disabled.

## Safety boundaries and reporting

- Default: no report file, subprocess or HTTP request. Bounded regular-file inspection rejects symlinks at the selected file, explicit UNC/network/device path syntax, non-regular files and oversized input. Windows path checks reject drive-relative and root-relative ambiguity, alternate data streams, reserved device names, trailing spaces/dots and case-only config/report aliases. Detected WSL rejects default Windows drive/interop mount paths. Config and report parents are checked from root for symlinks or non-directories. These are conservative checks, not a sandbox: Windows mapped drives, unusual reparse points, custom mounts and concurrent path replacement may escape detection; real Windows filesystem behavior and ACLs are unverified.
- `--json` writes one structured document (schema version 1, with additive productVersion and releaseState fields). Exit codes: 0 no failed or unknown checks (warnings/skips possible); 1 a failed check; 2 usage or operational error; 3 incomplete without failed checks. Opt-in local-model readiness will be incomplete because capability was not tested. Repair-preview state is separate from the diagnostic exit code; a warning or proposed candidate may still return 0.
- `--html PATH` creates a new offline HTML report by exclusive create, with escaping and no remote assets. Unix requests owner-only permissions; Windows ACLs are unverified. On I/O failure an attempted incomplete report may remain, but existing files are not overwritten.
- `--fix`, `--activate`, `--deactivate`, and `--publish` refuse execution before configuration, probe or report activity. Unknown/repeated options fail closed. This is not a license bypass; paid repair functionality is absent.
- Version 3.0.0-beta.1 is an experimental source beta. The manifest deliberately remains private to prevent npm publishing. The owner retained MIT licensing (see LICENSE and NOTICE.md); legacy paid repair and activation functionality remains disabled and absent from the beta.

## Compatibility limits

The Linux fixture suite exercised native local file behavior plus simulated Windows paths, WSL host isolation and GPU adapters. No actual Windows or WSL2 runtime, real GPU, real Ollama service, macOS, OpenClaw version/schema, inference/tool calling or real application/rollback was tested. Non-Ollama providers, Windows non-NVIDIA memory, Intel memory, Apple GPU support, and registry/release validation remain unsupported or unverified. Real-hardware and model testing require a separately reviewed environment. Do not claim this source beta is fully compatible or secure. Native OS receipts are required before claiming Windows or WSL2 compatibility; a Linux-only experimental source preview does not establish those claims. See CHANGELOG.md, SECURITY.md and BETA_VALIDATION.md.

Upstream references:
- https://docs.openclaw.ai/cli/config
- https://docs.openclaw.ai/gateway/configuration
- https://docs.openclaw.ai/providers/ollama
- https://spec.json5.org/
- https://docs.ollama.com/api/tags
- https://docs.ollama.com/api/ps
- https://docs.nvidia.com/deploy/nvidia-smi/
- https://learn.microsoft.com/windows/win32/fileio/naming-a-file
- https://learn.microsoft.com/windows-hardware/drivers/devtest/pnputil-command-syntax
- https://learn.microsoft.com/windows/wsl/faq
- https://learn.microsoft.com/windows/wsl/networking
- https://docs.kernel.org/gpu/amdgpu/driver-misc.html
- https://docs.openclaw.ai/gateway/security/network-exposure
