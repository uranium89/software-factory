# Threat Model (STRIDE)

## Assets & Trust Boundaries
1. **Source Repository & `main` Branch:** Protected production code and `.factory/policy.yaml` rules.
2. **Git Credentials & LLM API Keys:** Tokens for GitHub (`GITHUB_TOKEN` / `gh`), LLM providers, and deploy targets.
3. **Host OS / Daemon Process:** Runs the orchestrator and spawns isolated agent workers.
4. **Untrusted Inputs:** External GitHub issues/PR comments, `.factory/*.yaml` files from forked/external repos, and LLM-generated code/commands.

| ID | Category | Component / Boundary | Threat | Mitigation | Covering Test |
| --- | --- | --- | --- | --- | --- |
| T-1 | Tampering | Policy & Separation of Duties | A Dev agent approves or merges its own PR or bypasses failed AppSec/QA checks | Deterministic domain gate `evaluateMergeEligibility()` rejects PRs where `author === reviewer` or any required role check failed | `tests/unit/gates.test.ts`, `tests/property/state-machine.test.ts` |
| T-2 | Tampering | Input Parsing (`.factory/*.yaml`, CLI args, Git refs) | Path traversal (`../../etc/passwd`), shell injection via branch/story IDs, or malformed YAML crashes orchestrator | Strict Zod regex validation on IDs/branches (`^[a-z0-9][a-z0-9-_]*$`), safe `execFile` (no shell interpolation), fuzz tests on parsers | `tests/fuzz/config-parser.test.ts`, `tests/unit/schemas.test.ts` |
| T-3 | Elevation of Privilege | Parallel Agent Execution | Agent worker modifies files outside its assigned worktree or tampers with `.factory/policy.yaml` during coding | Isolated Git worktree per ticket + container sandbox adapter + protected-path diff check rejecting unauthorized `.factory/policy.yaml` edits by `dev` | `tests/unit/gates.test.ts`, `tests/component/worktree-sandbox.test.ts` |
| T-4 | Information Disclosure | Logs & Git State (`factory/state`) | API keys or tokens accidentally committed to `factory/state` or printed to SSE/CLI logs | Secret redaction filter on run logs + AppSec secret scan gate on PR diffs | `tests/unit/security-scan.test.ts` |
| T-5 | Denial of Service | Autonomous Agent Loops | Infinite Dev ↔ Reviewer ping-pong or runaway token spend | Hard circuit breakers (`maxReviewRounds`, `maxTokensPerTicket`, `maxSprintMinutes`) enforced in sprint loop | `tests/unit/sprint-engine.test.ts`, `tests/property/state-machine.test.ts` |
| T-6 | Spoofing | Human Approval Gates | Unapproved production deploy or unauthorized approval via forged actor | Explicit actor recording in `ApprovalGatePort` + GitHub PR review / CLI signed approval check | `tests/acceptance/sprint-slice.test.ts` |
