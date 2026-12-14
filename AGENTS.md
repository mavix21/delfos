# Project rules

Use Bun for package management and scripts.

After every change, run `bun run lint` and fix every error in the source before continuing. Before committing, run `bun run format:check`, `bun run lint` and `bun run typecheck` (or `bun run check`, which runs all three); all must pass. Once a package defines `build` or `test`, those join the list.

The configured anti-slop and no-comments rules are mandatory. Fix code rather than bypassing checks: never add oxlint-disable comments, lower severity, edit lint configuration to evade a finding, or add overrides or ignores. Preserve the existing authorized exceptions for vendored and generated files.

Use official documentation and installed package APIs. Do not introduce any/unknown, type assertions, suppression comments, or library patches to silence errors.

## Hackathon scope

Delfos is built for Stellar Hacks: Full Orbit. Only work done from December 14, 2026 (16:00 UTC) to December 29, 2026 (20:00 UTC) is scored, and judges run what is in the repository at the deadline. Treat the decisions in `docs/decisions/` as closed unless Marcelo reopens one. Build on the facts in `docs/spikes/` instead of re-validating them.

## Documentation

Keep no temporary records in any tracked file: no test results, command outputs, review rounds or dated status notes. Results go in the PR description.

Docs describe only code that exists. Keep docs minimal and update them in place; delete a doc that goes stale instead of growing it. Exceptions:

- The product sections of the root `README.md` (everything before "How to run") describe the finished product and its roadmap.
- `docs/decisions/` holds one short record per closed product, ABI or architecture decision, never a tooling or config tweak. Add a record when Marcelo closes such a decision; supersede a record with a new one instead of rewriting history.
- `docs/spikes/` holds the verified results of pre-hackathon validation spikes. They are frozen facts; correct them only when a fact is proven wrong.

Create a new Markdown file only with Marcelo's approval. A spec file is temporary: the PR that implements it deletes it.

Never write code comments, including JSDoc, inline explanations, TODOs, or commented-out code. Convey meaning through precise names, domain language from `GLOSSARY.md`, and clear code structure. Preserve executable shebangs and machine-required migration separators. Generated files are exempt from this rule and from linting and formatting; keep them exactly as their generators write them.

Write user-facing copy in plain everyday words for people new to crypto: say dollars, Cash, cash out, a bank or local account. Show an asset id, address, oracle feed, transaction or other blockchain detail only on a screen whose job is to show it, such as a result receipt or the judge inspector. `GLOSSARY.md` names code, not copy.

## Safety

Never open, read or print any `.env*`, `.dev.vars`, secret key or other secret, and never commit one.

Use only the Neon `dev` branch; never touch the `main` database branch.

Never deploy or change Cloudflare resources; Marcelo deploys.

Never bypass hooks with `--no-verify`, force-push, push to `main` or expose a service through Tailscale Funnel.

## Tests

Extend an existing case at the lowest public boundary that exposes the regression. Add a case only for a distinct observable failure. For logic bugs, reproduce the failure before fixing it. For visual fixes, capture before and after screenshots. Keep copy, static markup, trivial wiring and type guarantees out of tests. Apply the testing table in `CODING_STANDARDS.md` when adding, changing or reviewing coverage.

## How to run

```sh
bun install
bun run check
```

## Agent skills

### Issue tracker

Use GitHub Issues for tickets and specs. Read `docs/agents/issue-tracker.md` before tracker operations.

Work each change on its own branch named `<type>/<name>` after its commit type, such as `feat/market-pool`, cut from `main` before the first change, and end it in a pull request from that branch. Agents never merge.

Keep design references (Figma, Mobbin) out of issue bodies; they are for implementers.

### Triage labels

Use the five canonical roles in `docs/agents/triage-labels.md` when triaging issues.

### Domain docs

Use the single-context `GLOSSARY.md`. Read `docs/agents/domain.md` before domain exploration or terminology changes.

### Coding standards and pull requests

Read `CODING_STANDARDS.md` before implementation or code review. Read `docs/agents/pull-requests.md` before preparing a PR.

Repository rules take precedence over installed skill defaults. Keep research, handoffs, plans and review evidence outside tracked files; put durable work requirements in GitHub Issues, results in PR descriptions, and closed decisions in `docs/decisions/`.
