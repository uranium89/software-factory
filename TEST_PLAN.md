# Test Plan

Repository-level test plan covering all 20 test types from the Verification Matrix.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | Pure domain logic: Zod schemas, DoR/DoD gates, separation of duties, state machine, secret redaction |
| 2 | Component tests | run | `npm test` (includes `tests/component/**/*.test.ts`) | Real Git worktree + `factory/state` orphan branch store + sandbox adapter against temp Git repos |
| 3 | Functional tests | run | `npm run test:acceptance` (and daemon HTTP/SSE + CLI tests) | Real `factory` CLI binary + HTTP/SSE daemon endpoints exercised end-to-end |
| 4 | Contract tests | run | `npm test` (includes `tests/contract/**/*.test.ts`) | Schema contracts for `.factory/team.yaml`, `.factory/policy.yaml`, `.factory/backlog/*.yaml`, and `factory/state` JSON artifacts |
| 5 | Acceptance tests | run | `npm run test:acceptance` | Full Phase 1 Sprint 1 vertical slice (Given/When/Then): `init` → `goal` → PO/Architect plan → parallel Dev → Architect/AppSec/QA → PR merge + semver release tag → Review & Retro PR |
| 6 | Regression tests | run | `npm test` (includes `tests/regression/**/*.test.ts`) | Baseline regression directory seeded with edge-case reproductions |
| 7 | Smoke tests | run | `npm run test:smoke` | CLI `--help`, `factory init`, daemon boot + `/health` + `/status` under 10s |
| 8 | Fuzz tests | run | `npm run test:fuzz` | Time-boxed fuzzing of YAML/JSON config & CLI parsers with malformed/adversarial inputs + seed corpus |
| 9 | Property-based tests | run | `npm run test:property` | State machine invariants: author can never self-approve, circuit breakers always terminate loops, state transitions never regress illegally |
| 10 | Mutation tests | skip | none | No Stryker config yet in Phase 1 MVP; covered by property + boundary + unit assertion suite (planned for Phase 2) |
| 11 | Formal verification | covered | `npm run test:property` (`tests/property/state-machine.test.ts`) | Exhaustive transition-matrix & invariant property verification over Sprint and Ticket state machines |
| 12 | Static analysis | run | `npm run typecheck` | `tsc --noEmit` with `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true` |
| 13 | Lint tests | run | `npm run lint` | Custom repo linter checking formatting, forbidden `console.log` in domain, and hexagonal import boundaries |
| 14 | Coverage tests | run | `npm run test:coverage` | Node native coverage enforcement (`--test-coverage-lines=80`) across unit, component, contract, architecture, and acceptance suites |
| 15 | Performance tests | skip | none | Phase 1 CLI/orchestrator has no network latency SLO; agent execution is bounded by external LLM/CLI runtime |
| 16 | Benchmark tests | skip | none | No measured hot-path micro-benchmark target in Phase 1 control plane |
| 17 | Usability tests | skip | none | No web/GUI in Phase 1 MVP; CLI ergonomics verified via smoke & functional tests |
| 18 | UI/UX tests | skip | none | Project ships a CLI + HTTP/SSE JSON API only in Phase 1 (no frontend UI) |
| 19 | Penetration tests | run | `npm run test:unit` (`tests/unit/security-scan.test.ts`) + `tests/fuzz/config-parser.test.ts` | Secret redaction, path-traversal prevention, and protected-path tampering checks on local Git boundary |
| 20 | Threat modeling | run | `docs/THREAT_MODEL.md` | STRIDE threat model with 6 threats (T-1..T-6) each linked to covering automated tests |
