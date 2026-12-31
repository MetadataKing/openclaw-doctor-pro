# Security and safety notes — experimental source beta

This candidate is a local diagnostic tool, not a security boundary, validated repair engine, service authentication mechanism, or OpenClaw security certification.

## Appropriate use
- Review sanitized regular-file copies using Node 24 in a controlled workspace. Default inspection does not write files, launch subprocesses, or send requests.
- Optional GPU and loopback probes are separate from offline inspection. Do not run them against a real or untrusted machine without separate approval. Report output should be inspected before sharing.
- Do not pass production credentials or install this candidate globally. The package is deliberately private.
- The repair preview is advisory only. It neither applies edits nor creates a backup; actual future repair and rollback would need design, schema validation, testing, and explicit approval.

## Trust and limitations
- A supported configuration file is parsed but not resolved or schema-certified. Includes and secret references are not followed.
- Path checks are conservative and reject known device, network, host-mount and symlink paths. Mapped drives, unknown mount points, unusual reparse points, and races are not comprehensively detected. Use real OS isolation.
- Hardware metadata is not proof of compute capability, driver integrity, model performance, or runtime fit. Optional fixed system binaries assume a trusted driver/OS installation; Windows signatures and ACLs remain unverified. Native sysfs reads may lack an enforceable deadline.
- Loopback GET responses may come from an unexpected local service. Detected WSL environments withhold these probes because mirrored networking can reach a Windows host. No alternate endpoint is discovered.
- Reports redact raw configuration and probe values but can reveal generic configuration findings and hardware memory quantities. Treat reports as private unless deliberately reviewed for sharing.
- Reports and verification receipts are not signed attestations. SHA-256 identifies file bytes against the included manifest; it does not establish author identity or third-party trust.

## Reporting a concern
Use GitHub private vulnerability reporting if enabled for this repository, or a verified private contact route to MetadataKing. No public vulnerability-disclosure mailbox is claimed. If no private route is available, do not post sensitive details publicly; request a private contact route without disclosing the issue. Do not post secrets, private logs, actual home paths or device IDs publicly. Provide a sanitized fixture, version, reproducible steps, and expected vs observed behavior.

## Release requirements
Native Windows and WSL2 runtime receipts and separately scoped compatibility testing are required before making platform or live-service claims. The source beta is Linux fixture-tested only. Do not claim that a passed fixture suite certifies this project as secure.
