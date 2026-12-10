# Software Factory Architecture

## 1. Purpose & Forces

**Software Factory** is a standalone GitOps-native multi-agent Scrum orchestrator (daemon + CLI) that ships software automatically while enforcing software engineering best practices.

### Architectural Forces
- **Single deployable control plane:** One CLI + daemon process (`factory`) orchestrating concurrent agent workers.
- **Multiple external boundaries that must stay swappable:**
  - Git forges (GitHub first, GitLab/Gitea/local bare Git later)
  - Agent runtimes (Claude Code CLI, Codex CLI, Gemini CLI, native LLM APIs, deterministic test doubles)
  - Workspace isolation (Git worktrees + container sandbox vs local worktree mode)
  - GitOps CD deploy adapters (release tag + changelog, Helm/Kustomize/Docker/PaaS)
- **Git is the single source of truth:** All durable configuration, backlog items, policies, ADRs, and sprint telemetry are committed to Git.
- **Strict verification:** Domain state machines, DoR/DoD gates, and separation-of-duties invariants must be testable in milliseconds without spawning real containers, LLMs, or GitHub calls.

### Chosen Pattern: Hexagonal Modular Monolith
The system uses **Hexagonal Architecture (Ports & Adapters)** inside a single TypeScript modular monolith:

```text
src/
  domain/          # Pure entities, state machines, Zod schemas, DoR/DoD rules (zero external I/O)
  ports/           # Narrow TypeScript interfaces (ForgePort, AgentRunnerPort, SandboxPort, StateStorePort, DeployPort)
  application/     # Use cases: initFactory, refineGoal, planSprint, executeSprint, reviewTicket, releaseSprint, runRetro
  adapters/
    git/           # Real Git CLI worktree + orphan branch state store
    forge/         # GitHub adapter (gh/Octokit) + LocalGitForge (for pure-git / offline E2E)
    runner/        # Pluggable AgentRunner (CLI wrappers, LLM API loop, ScriptedRunner for tests)
    sandbox/       # Worktree + Container / LocalWorktree sandbox isolation
    deploy/        # Semver tag + CHANGELOG + GitOps manifest PR adapter
  daemon/          # Local HTTP/SSE server + event bus + sprint loop
  cli/             # `factory` CLI entrypoint
```

**Dependency Direction Invariant:**
- `domain/` imports ONLY `zod` and standard language types. Never `node:fs`, `node:child_process`, `adapters/`, or `application/`.
- `ports/` imports ONLY `domain/`.
- `application/` imports ONLY `domain/` and `ports/`.
- `adapters/`, `daemon/`, and `cli/` wire implementations to ports at the composition root.

This boundary is enforced by an automated **import-direction architecture test** in `tests/architecture/boundaries.test.ts`.

---

## 2. GitOps Source-of-Truth Layout

State is split cleanly between durable engineering truth on `main` and high-churn operational telemetry on an orphan `factory/state` branch:

### On `main` (`.factory/`)
```text
.factory/
  team.yaml              # 7-role Scrum roster + AgentRunner & model bindings
  policy.yaml            # DoR/DoD gates, WIP limits, circuit breakers, human approval gates
  goal.md                # Active Product Goal / PRD
  backlog/
    <story-id>.yaml      # Refined user stories (INVEST, Given/When/Then ACs, points, deps)
  adrs/
    <adr-id>.md          # Architecture Decision Records
  rules/
    engineering.md       # Evolving engineering rules (updated via Retro PRs)
```

### On `factory/state` (Orphan Branch)
```text
sprints/
  <sprint-id>/
    plan.json            # Sprint Goal, committed stories, dependency DAG
    board.json           # Live ticket states, PR links, gate check results, token spend
    standups/
      <timestamp>.json   # Scrum Master async blocker & WIP checks
    review.md            # Sprint Review increment validation & demo evidence
    retro.md             # Sprint Retrospective metrics + proposed .factory/rules/ PR link
runs/
  <run-id>.jsonl         # Structured agent execution & tool-call trace
```

---

## 3. Scrum Team Roles & Separation of Duties

| Role | ID | Responsibilities | Hard Constraints |
| --- | --- | --- | --- |
| Product Owner | `po` | Refines Product Goal into INVEST stories + Given/When/Then ACs; prioritizes backlog; accepts/rejects Sprint Review | Cannot write production code or override AppSec/QA failures |
| Scrum Master | `scrum-master` | Plans sprint capacity/WIP; runs async standups; detects loops/blockers; opens Retro PRs | Cannot author or approve code PRs |
| Tech Lead / Architect | `architect` | Writes ADRs; decomposes tasks & dependency DAG; reviews architecture & clean code | Cannot approve PRs they authored |
| Developer Pool | `dev` | Implements stories in isolated worktrees using TDD + tests + lint fixes | **Cannot approve or merge any PR** |
| QA / SDET | `qa` | Independent black-box verification of every AC; writes/runs acceptance & regression checks | Cannot author implementation code for tickets they verify |
| AppSec | `appsec` | Threat check, SAST, secret scan, dependency audit | Cannot waive critical findings without human gate |
| DevOps / SRE / Release | `sre` | CI/CD, GitOps deploy manifests, semver tag, CHANGELOG, smoke checks, rollback | Releases only when all DoD + PO/Human gates pass |

---

## 4. State Machines & Circuit Breakers

### Ticket Lifecycle
`backlog` → `ready` (passes DoR) → `in_progress` (Dev in isolated worktree) → `in_review` (Architect + AppSec) → `qa_verify` (QA independent AC verification) → `done` (merged to `main`)

Side transitions:
- `in_review` or `qa_verify` → `in_progress` (requested changes; increments `reviewRound`)
- Any active state → `blocked` / `escalated` when `reviewRound > policy.circuitBreakers.maxReviewRounds` or `tokensUsed > policy.circuitBreakers.maxTokensPerTicket`

### Goal-Boxed Sprint Lifecycle
`planning` → `executing` → `reviewing` → `retro` → `releasing` → `completed` (or `paused_for_human` when a configured approval gate triggers).
