# software-factory

GitOps-native multi-agent Scrum orchestrator (daemon + CLI) that helps you plan, build, review, verify, and ship software automatically while keeping **Git as the single source of truth**.

---

## Table of Contents

- [How It Works](#how-it-works)
- [Set Up With Any AI Agent (Copy-Paste Prompt)](#set-up-with-any-ai-agent-copy-paste-prompt)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Step-by-Step Walkthrough](#step-by-step-walkthrough)
  - [1. Prepare a Target Git Repository](#1-prepare-a-target-git-repository)
  - [2. Initialize the Factory (`init`)](#2-initialize-the-factory-init)
  - [3. Configure Your AI Team (`.factory/team.yaml`)](#3-configure-your-ai-team-factoryteamyaml)
  - [4. Configure Policies & Human Gates (`.factory/policy.yaml`)](#4-configure-policies--human-gates-factorypolicyyaml)
  - [5. Submit a Product Goal (`goal`)](#5-submit-a-product-goal-goal)
  - [6. Run a Goal-Boxed Sprint (`sprint run`)](#6-run-a-goal-boxed-sprint-sprint-run)
  - [7. Inspect Progress & State (`status` & `git show`)](#7-inspect-progress--state-status--git-show)
  - [8. Approve Human Gates (`approve`)](#8-approve-human-gates-approve)
- [Running the Live Daemon (HTTP + SSE)](#running-the-live-daemon-http--sse)
- [CLI Command Reference](#cli-command-reference)
- [GitOps Repository Layout](#gitops-repository-layout)
- [Scrum Team Roles & Quality Gates](#scrum-team-roles--quality-gates)
- [Development & Testing](#development--testing)
- [Architecture & Security Docs](#architecture--security-docs)

---

## How It Works

When you run a sprint, **Software Factory** executes a full Scrum lifecycle against your target Git repository:

1. **Refinement (`po`):** Turns your Product Goal into INVEST-verified user stories with Given/When/Then acceptance criteria under `.factory/backlog/<story-id>.yaml`.
2. **Sprint Planning (`po` + `scrum-master`):** Evaluates Definition of Ready (DoR) and dependencies, selects stories within sprint limits, and commits the plan to the `factory/state` branch.
3. **Parallel Implementation (`dev`):** Spawns concurrent Dev workers (bounded by `wipLimit` and `dev.maxConcurrency`), each in an **isolated Git worktree** on its own `factory/<story-id>-*` branch. Runs tests (`node --test`) and diff secret scanning, then opens a PR.
4. **Independent Review & QA (`architect`, `appsec`, `qa`):**
   - **Architect** and **AppSec** review the PR. If changes are requested, the ticket returns to `dev` (up to `maxReviewRounds` before escalating).
   - **QA/SDET** verifies acceptance criteria independently.
   - **Separation of Duties:** Authors can never approve or merge their own PRs, and Dev PRs cannot modify protected files (`.factory/policy.yaml`, `.factory/team.yaml`).
5. **Merge & Ceremonies (`scrum-master`, `po`):** Merges passing PRs to `main`, logs an async **Standup**, writes a **Sprint Review** (`review.md`), and writes a **Retrospective** (`retro.md`) plus a **Retro PR** proposing updates to `.factory/rules/engineering.md`.
6. **GitOps Release (`sre`):** Updates `CHANGELOG.md`, writes `.factory/releases/<version>.json`, and creates an annotated semver Git tag (e.g., `v0.1.0`) — pausing for human approval if `requireProdDeployApproval: true`.

---

## Set Up With Any AI Agent (Copy-Paste Prompt)

If you want another coding agent (Antigravity, Claude Code, Codex CLI, Gemini CLI, Cursor, etc.) to set everything up for you, paste one of the prompts below.

### 1. Bootstrap Any Empty or Existing Project

Open your AI agent inside your **target project directory** and paste:

````markdown
Set up Software Factory (GitOps multi-agent Scrum orchestrator) in this project directory.

Follow these steps carefully:
1. **Inspect Environment & Repo State:**
   - Check `node -v` (must be >= 24.0.0) and `git --version`.
   - Check `git status` and `git remote -v` to see whether this directory is empty, new, or an existing repository.
   - Detect which coding CLIs and tools are installed (`command -v claude codex gemini opencode gh`) and whether `FACTORY_LLM_API_URL` is set.
2. **Confirm Setup Choices With Me Before Running:**
   - Propose defaults based on what you found:
     - Project name (default: current directory basename)
     - Runner for `.factory/team.yaml` (`claude-cli`, `codex-cli`, `gemini-cli`, `opencode-cli`, `opencode-go`, `llm-api`, or `scripted` for offline dry runs)
     - Forge mode (`local` or `github` if `gh` + `origin` remote are configured)
     - Whether to include `CLAUDE.md` and `GEMINI.md` pointer shims (`--agent-shims`)
     - Whether `requireProdDeployApproval` in `.factory/policy.yaml` should be `true` or `false`
   - Ask me to confirm those choices and share my initial Product Goal.
3. **Install & Initialize:**
   - Run the curl setup script against `.`:
     ```bash
     curl -fsSL https://raw.githubusercontent.com/uranium89/software-factory/main/scripts/setup-project.sh | bash -s -- . --name "<PROJECT_NAME>" --runner "<RUNNER>"
     ```
     (Add `--model "<MODEL>"` or `--agent-shims` if confirmed.)
   - Update `.factory/policy.yaml` if any policy/human gate changes were requested, and commit changes cleanly on `main`.
   - Never put API keys or tokens into `.factory/` or Git commits.
4. **Verify & Hand Off:**
   - Confirm `.factory/team.yaml`, `.factory/policy.yaml`, `AGENTS.md`, `.agents/skills/software-factory/SKILL.md`, `.opencode/skills/software-factory/SKILL.md`, `.mcp.json`, `opencode.json`, and the `factory/state` Git branch all exist.
   - Run `factory status` (or `node ~/.software-factory/src/cli/main.ts status`) to verify initialization.
   - Once verified, read `.agents/skills/software-factory/SKILL.md`, submit my confirmed Product Goal with `factory goal "<GOAL>"` (or MCP `factory_submit_goal`), and ask me if I'm ready to run Sprint 1 (`factory sprint run --id sprint-1 --version v0.1.0 --forge <local|github>`).
````

### 2. Set Up the `software-factory` Repo Locally (Contributors / Self-Hosting)

Open your AI agent inside a clone of `software-factory` and paste:

````markdown
Set up this `software-factory` repository for local use and development:
1. Verify `node -v` (>= 24.0.0) and `git --version`.
2. Run `npm install`, `npm run typecheck`, `npm run lint`, and `npm test`.
3. Ask me whether I want `npm link` installed globally so `factory` is available on PATH.
4. Report test results and summarize how to run `factory init`, `factory goal`, `factory sprint run`, `factory daemon`, and `factory mcp`.
````

---

## Prerequisites

- **Node.js `>= 24.0.0`** (uses native TypeScript execution and `node:test`)
- **`git`** installed and configured (`user.name` and `user.email` set in the target repo)
- **Optional (for live AI / GitHub usage):**
  - One or more coding CLIs in your `PATH`: `claude` (`claude-cli`), `codex` (`codex-cli`), `gemini` (`gemini-cli`), or `opencode` (`opencode-cli` / `opencode-go`, using `opencode run --model ...`), **or** an OpenAI-compatible LLM endpoint (`FACTORY_LLM_API_URL` + `FACTORY_LLM_API_KEY` / `OPENCODE_API_KEY` / `OPENAI_API_KEY`) for `llm-api`.
  - GitHub CLI (`gh`) authenticated with an `origin` remote if you use `--forge github`.

---

## Installation

Clone this repository and install dependencies:

```bash
git clone <this-repo-url> software-factory
cd software-factory
npm install
```

You can run the CLI directly with Node 24+:

```bash
node /path/to/software-factory/src/cli/main.ts --help
```

Or link the `factory` binary globally so you can run `factory` from any repo:

```bash
npm link
factory --help
```

---

## Step-by-Step Walkthrough

### Quick Setup for an Empty Project (One Command / `curl`)

Run directly via `curl` without cloning first (installs into `~/.software-factory` automatically):

```bash
curl -fsSL https://raw.githubusercontent.com/uranium89/software-factory/main/scripts/setup-project.sh | bash -s -- /my-new-app --goal "Build a REST API"
```

Or run from your local clone using [`scripts/setup-project.sh`](scripts/setup-project.sh):

```bash
./scripts/setup-project.sh ~/projects/my-new-app --name my-new-app --goal "Build a REST API"
```

Optional flags:
- `--runner <scripted|claude-cli|codex-cli|gemini-cli|opencode-cli|opencode-go|llm-api>` — configure the default AI runner for `po`, `scrum-master`, `architect`, `dev`, `qa`, and `appsec`
- `--model <model-id>` — optional model override for configured roles (defaults to `opencode-go/glm-5` when `--runner opencode-go` is chosen)
- `--agent-shims` — also write `CLAUDE.md` and `GEMINI.md` pointers alongside `AGENTS.md`
- `--git-name "<name>"` / `--git-email "<email>"` — set repo-local Git identity if needed
- `--factory-home <dir>` / `--factory-repo <url>` / `--factory-branch <ref>` — customize install location or source fork when running via `curl`
- `--bin-dir <dir>` — directory for the `factory` launcher shim (default: `~/.local/bin`)

### Using With Your Own Coding Agent (OpenCode, Claude, Codex, Gemini, Antigravity)

When you run `factory init` (or `setup-project.sh`), Software Factory automatically configures the target repository so any coding agent knows how to operate it:

- **`AGENTS.md`** (and optional `CLAUDE.md` / `GEMINI.md` via `--agent-shims`): non-destructively upserts a fenced `<!-- software-factory:start -->` guide without overwriting your existing repo rules.
- **`.agents/skills/software-factory/SKILL.md` & `.opencode/skills/software-factory/SKILL.md`**: teaches OpenCode and other skill-aware agents the Concierge & Operator workflow.
- **`.mcp.json` & `opencode.json`**: registers the `software-factory` local stdio MCP server (`factory mcp`) for both standard `.mcp.json` clients and OpenCode (`opencode.json`), exposing:
  - `factory_status`
  - `factory_configure_team` & `factory_configure_policy`
  - `factory_submit_goal` & `factory_upsert_story`
  - `factory_run_sprint`
  - `factory_read_ceremony` (`plan`, `board`, `standup`, `review`, `retro`)
  - `factory_approve_gate`
  - `software-factory-workflow` prompt

Or follow the manual steps below:

### 1. Prepare a Target Git Repository

Create a new repo (greenfield) or pick an existing Git repo (brownfield) with at least one commit on `main`:

```bash
mkdir my-app && cd my-app
git init -b main
git config user.name "Your Name"
git config user.email "you@example.com"
echo "# My App" > README.md
git add README.md
git commit -m "chore: initial commit"
```

### 2. Initialize the Factory (`init`)

Run `init` pointing to your target repo (defaults to current working directory if `--repo` is omitted):

```bash
factory init --name my-app --repo /path/to/my-app
```

This creates and commits:
- `.factory/team.yaml` on `main`
- `.factory/policy.yaml` on `main`
- `.factory/rules/engineering.md` on `main`
- `.factory/backlog/` directory on `main`
- An orphan `factory/state` Git branch for operational sprint telemetry (keeping `main` clean)

### 3. Configure Your AI Team (`.factory/team.yaml`)

By default, `init` configures all roles with `runner: scripted` so you can test the entire workflow offline without spending API tokens.

To use real AI agents, edit `.factory/team.yaml` in your target repo and commit the change to `main`. Each role can use a different runner and model:

```yaml
version: 1
projectName: my-app
roles:
  po:
    runner: gemini-cli          # claude-cli | codex-cli | gemini-cli | opencode-cli | opencode-go | llm-api | scripted
    model: gemini-2.5-pro
    maxConcurrency: 1
    systemRules:
      - Write INVEST stories with Given/When/Then acceptance criteria.
  scrum-master:
    runner: opencode-go
    model: opencode-go/glm-5    # auto-prefixes opencode-go/ if omitted
    maxConcurrency: 1
  architect:
    runner: claude-cli
    model: claude-sonnet-4
    maxConcurrency: 1
  dev:
    runner: codex-cli
    model: gpt-5
    maxConcurrency: 2           # max parallel Dev worktrees
  qa:
    runner: gemini-cli
    model: gemini-2.5-pro
    maxConcurrency: 2
  appsec:
    runner: claude-cli
    model: claude-sonnet-4
    maxConcurrency: 1
  sre:
    runner: scripted
    model: deterministic-sre
    maxConcurrency: 1
```

If any role uses `runner: llm-api`, export:

```bash
export FACTORY_LLM_API_URL="https://api.openai.com/v1/chat/completions"
export FACTORY_LLM_API_KEY="sk-..."
```

> **Tip:** Commit your updated `.factory/team.yaml` to `main` so Git remains the source of truth:
> `git add .factory/team.yaml && git commit -m "chore(factory): configure live agent runners"`

### 4. Configure Policies & Human Gates (`.factory/policy.yaml`)

Edit `.factory/policy.yaml` on `main` to tune WIP limits, DoR/DoD checks, circuit breakers, and where human approval is required:

```yaml
version: 1
autonomyMode: balanced          # balanced | autonomous | supervised
sprint:
  wipLimit: 3                   # max concurrent in-progress stories
  maxStoriesPerSprint: 10
dor:
  requireInvestCheck: true
  requireAcceptanceCriteria: true
  minAcceptanceCriteria: 1
  requireDependencyCheck: true
dod:
  requireTests: true
  requireLint: true
  requireTypecheck: true
  requireSecretScan: true
  requireArchitectReview: true
  requireAppSecReview: true
  requireQaVerification: true
  forbidSelfApproval: true      # author cannot review/approve own PR
  protectedPaths:
    - .factory/policy.yaml
    - .factory/team.yaml
circuitBreakers:
  maxReviewRounds: 3            # escalates ticket after 3 review bounces
  maxTokensPerTicket: 250000
  maxSprintMinutes: 180
humanGates:
  requirePrdApproval: false
  requireArchitectureApproval: false
  requirePrMergeApproval: false
  requireProdDeployApproval: false
```

### 5. Submit a Product Goal (`goal`)

Give the factory a product goal or feature description:

```bash
factory goal "Build a Node.js CLI calculator with add/subtract commands and full tests" --repo /path/to/my-app
```

This writes `.factory/goal.md` and invokes the **Product Owner (`po`)** agent to generate INVEST stories under `.factory/backlog/<story-id>.yaml`.

You can also hand-edit or add story YAML files directly in `.factory/backlog/` and commit them to `main`:

```yaml
id: story-1
title: Implement add command
description: Support adding two numbers via CLI
priority: high
storyPoints: 2
dependsOn: []
investVerified: true
status: backlog
acceptanceCriteria:
  - id: ac-1
    given: two numbers 2 and 3
    when: add(2, 3) is called
    then: returns 5
```

### 6. Run a Goal-Boxed Sprint (`sprint run`)

Start Sprint 1:

- **Local Git mode (`--forge local`, default):** Creates branches, opens PR records, merges passing PRs with `git merge --no-ff`, cuts `CHANGELOG.md`, and creates the release tag locally — no GitHub account required.
  ```bash
  factory sprint run --id sprint-1 --version v0.1.0 --forge local --repo /path/to/my-app
  ```
- **GitHub mode (`--forge github`):** Pushes branches to `origin` and uses `gh pr create` / `gh pr comment` / `gh pr merge`.
  ```bash
  factory sprint run --id sprint-1 --version v0.1.0 --forge github --repo /path/to/my-app
  ```

Example JSON output on completion:

```json
{
  "sprintId": "sprint-1",
  "status": "completed",
  "completedStoryIds": ["story-1"],
  "retroPrNumber": 2,
  "releaseTag": "v0.1.0"
}
```

### 7. Inspect Progress & State (`status` & `git show`)

Check the current project and sprint board via CLI:

```bash
factory status --sprint sprint-1 --repo /path/to/my-app
```

Because **Git is the source of truth**, you can inspect any sprint ceremony directly in Git without touching `main`:

```bash
# List all operational telemetry on factory/state
git -C /path/to/my-app ls-tree -r --name-only factory/state

# Read the Sprint Plan, Board, Review, and Retrospective
git -C /path/to/my-app show factory/state:sprints/sprint-1/plan.json
git -C /path/to/my-app show factory/state:sprints/sprint-1/board.json
git -C /path/to/my-app show factory/state:sprints/sprint-1/review.md
git -C /path/to/my-app show factory/state:sprints/sprint-1/retro.md
```

### 8. Approve Human Gates (`approve`)

If `.factory/policy.yaml` has a human gate enabled (for example `requireProdDeployApproval: true` or `requirePrdApproval: true`), the sprint pauses with `"status": "paused_for_human"` and records `pendingHumanGate`.

Grant approval via CLI (recorded as an auditable commit on `factory/state`) and re-run the sprint:

```bash
factory approve --sprint sprint-1 --gate prod_deploy --actor "your-name" --repo /path/to/my-app
factory sprint run --id sprint-1 --version v0.1.0 --repo /path/to/my-app
```

Valid gates: `prd`, `architecture`, `pr_merge`, `prod_deploy`, `escalation`.

---

## Running the Live Daemon (HTTP + SSE)

Start the local status & approval server:

```bash
factory daemon --port 4317 --repo /path/to/my-app
```

Available endpoints on `http://127.0.0.1:4317`:

- **Health check:**
  ```bash
  curl http://127.0.0.1:4317/health
  ```
- **Current status (team, goal, backlog stories, sprint board):**
  ```bash
  curl "http://127.0.0.1:4317/status?sprint=sprint-1"
  ```
- **Live event stream (Server-Sent Events):**
  ```bash
  curl -N http://127.0.0.1:4317/events
  ```
- **Approve a human gate via API:**
  ```bash
  curl -X POST http://127.0.0.1:4317/approve \
    -H "Content-Type: application/json" \
    -d '{"sprintId":"sprint-1","gate":"prod_deploy","actor":"vinhpham","reason":"Verified staging"}'
  ```

---

## CLI Command Reference

| Command | Description | Options |
| --- | --- | --- |
| `factory init` | Initialize `.factory/`, `factory/state`, `AGENTS.md`, `SKILL.md`, `.mcp.json`, and `opencode.json` | `--name <project>`, `--agent-shims`, `--repo <path>` |
| `factory goal "<text>"` | Save `.factory/goal.md` and refine into backlog stories | `--repo <path>` |
| `factory sprint run` | Run full Scrum sprint pipeline through release & retro | `--id <sprint-id>` (`sprint-1`), `--version <tag>` (`v0.1.0`), `--forge local\|github` (`local`), `--repo <path>` |
| `factory status` | Print initialization state, story count, and sprint board | `--sprint <sprint-id>` (`sprint-1`), `--repo <path>` |
| `factory approve` | Record human approval on `factory/state` | `--sprint <id>`, `--gate <prd\|architecture\|pr_merge\|prod_deploy\|escalation>`, `--actor <name>`, `--repo <path>` |
| `factory daemon` | Start HTTP + SSE status and approval server | `--port <number>` (`4317`), `--repo <path>` |
| `factory mcp` | Start stdio MCP server for coding agents | `--forge local\|github`, `--repo <path>` |
| `factory --help` | Show CLI usage | `-h`, `--help` |

---

## GitOps Repository Layout

```text
main branch:
  .factory/
    team.yaml              # 7-role Scrum roster + runner/model bindings
    policy.yaml            # DoR/DoD gates, WIP limits, circuit breakers, human gates
    goal.md                # Active Product Goal / PRD
    backlog/<id>.yaml      # INVEST stories + Given/When/Then acceptance criteria
    adrs/                  # Architecture Decision Records
    rules/engineering.md   # Evolving team rules (updated via Retro PRs)
    releases/<tag>.json    # GitOps release manifests
  CHANGELOG.md             # Auto-updated on release

factory/state branch (orphan):
  sprints/<sprint-id>/
    plan.json              # Sprint Goal & committed story IDs
    board.json             # Ticket statuses, review rounds, token spend, release tag
    standups/<ts>.json     # Scrum Master async blocker & WIP checks
    review.md              # Sprint Review increment report
    retro.json / retro.md  # Retrospective metrics & Retro PR reference
  approvals/<sprint>-<gate>.json  # Human gate approval records
  runs/<YYYY-MM-DD>.jsonl         # Secret-redacted structured run event log
```

---

## Scrum Team Roles & Quality Gates

- **7 Roles:** `po`, `scrum-master`, `architect`, `dev`, `qa`, `appsec`, `sre`.
- **Enforced Invariants:**
  - **DoR:** Stories must pass INVEST verification, meet minimum acceptance criteria, and have all `dependsOn` stories `done`.
  - **DoD:** Requires passing tests, lint/typecheck checks, diff secret scan (`ghp_`, `sk-ant-`, `sk-`, `AKIA`, private keys), and approving sign-offs from `architect`, `appsec`, and `qa`.
  - **Separation of Duties:** `authorAgentId !== reviewerAgentId` (a Dev agent cannot approve or merge its own PR).
  - **Protected Paths:** PRs touching `.factory/policy.yaml` or `.factory/team.yaml` are blocked by the merge gate.
  - **Circuit Breakers:** Tickets automatically transition to `escalated` if `reviewRound > maxReviewRounds` or `tokensUsed > maxTokensPerTicket`.

---

## Development & Testing

Inside the `software-factory` repository:

```bash
npm run typecheck       # Strict TypeScript check (tsc --noEmit)
npm run lint            # Repo linter (no console.log or explicit any in src/)
npm test                # Unit, component, architecture, contract, and regression tests
npm run test:acceptance # Full Sprint 1 E2E vertical slice + human gate test
npm run test:smoke      # Real CLI + HTTP/SSE daemon smoke tests
npm run test:property   # State-machine & self-approval invariant tests
npm run test:fuzz       # Fuzz test against YAML config parsers
npm run test:coverage   # Coverage run (80% line threshold)
npm run test:all        # Run all test suites
```

---

## Architecture & Security Docs

- [Architecture Specification](docs/ARCHITECTURE.md)
- [ADR 0001: Hexagonal GitOps Architecture](docs/adrs/0001-hexagonal-gitops-architecture.md)
- [Threat Model (STRIDE)](docs/THREAT_MODEL.md)
- [Test Plan (20 Test Types)](TEST_PLAN.md)
