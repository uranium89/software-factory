# ADR 0001: Hexagonal Modular Monolith & Split GitOps State

- **Status:** Accepted
- **Date:** 2026-12-10
- **Context:** Software Factory must coordinate 7 distinct Scrum agent roles, integrate with external Git forges, invoke multiple AI coding CLIs/APIs, isolate parallel workspaces, and store all state in Git as the single source of truth.
- **Decision:**
  1. Structure the control plane as a **Hexagonal Modular Monolith** in TypeScript (Node.js) with explicit `domain/`, `ports/`, `application/`, and `adapters/` boundaries enforced by an import-direction test.
  2. Split GitOps state between durable versioned specs/config in `.factory/` on `main` and high-churn sprint execution telemetry on an orphan `factory/state` branch.
  3. Enforce separation of duties and DoR/DoD gates deterministically inside `domain/` and `application/` rather than relying on LLM prompt instructions alone.
- **Consequences:**
  - (+) Domain invariants (state transitions, DoR/DoD, separation of duties, circuit breakers) run deterministically in unit/property tests without LLM or network calls.
  - (+) App commit history on `main` stays clean while every sprint artifact remains auditable in Git.
  - (-) Requires maintaining a Git worktree/plumbing adapter to commit safely to `factory/state` without disturbing the user's checked-out working tree.
