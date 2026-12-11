# Domain docs

Delfos has one prediction market domain, described in the root `GLOSSARY.md`. Read it before exploring domain behavior and use its terms in code, contracts, events, tests, issues and PRs. Technical workspace packages do not define separate business contexts.

When a term is missing or ambiguous, compare it with the existing contracts and behavior, then resolve its meaning with the user. Keep glossary entries to domain definitions; implementation details belong beside the code.

Read the relevant records in `docs/decisions/` and `docs/spikes/` before changing contracts, resolution, the session policy or the anchor flow. Check claims against the implementation and surface conflicts.

When Marcelo closes a new architectural decision, record it in `docs/decisions/` using the format in `docs/decisions/README.md`. A record that changes an earlier one supersedes it; mark the earlier record's status instead of rewriting it.
