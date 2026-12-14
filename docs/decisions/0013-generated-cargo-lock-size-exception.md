# 0013. The Cargo lockfile is exempt from the file-size hook

Status: Accepted (2026-12-14)

## Context

The pre-commit hook rejects files over 20 KB so that hand-written files stay small. `contracts/Cargo.lock` is written by Cargo, is larger than that and must be committed whole for locked builds.

## Decision

The hook skips exactly `contracts/Cargo.lock`, as it already skips `bun.lock`. No other lockfile path, source, test or fixture is exempt.

## Consequences

- Locked builds use a complete, committed lockfile.
- A new generated lockfile needs its own explicit entry.
