import { PolicyConfigSchema, TeamConfigSchema, type PolicyConfig, type TeamConfig } from "../domain/schemas.ts";

export function createDefaultTeamConfig(projectName: string): TeamConfig {
  return TeamConfigSchema.parse({
    version: 1,
    projectName,
    roles: {
      po: {
        runner: "scripted",
        model: "gemini-2.5-pro",
        maxConcurrency: 1,
        systemRules: ["Write INVEST stories with Given/When/Then acceptance criteria."],
      },
      "scrum-master": {
        runner: "scripted",
        model: "gemini-2.5-flash",
        maxConcurrency: 1,
        systemRules: ["Enforce WIP limits, detect blockers, propose concrete retro rule PRs."],
      },
      architect: {
        runner: "scripted",
        model: "claude-sonnet-4",
        maxConcurrency: 1,
        systemRules: ["Enforce clean boundaries, ADRs, and maintainability."],
      },
      dev: {
        runner: "scripted",
        model: "codex",
        maxConcurrency: 2,
        systemRules: ["Follow TDD, keep diffs focused, never touch protected policy files."],
      },
      qa: {
        runner: "scripted",
        model: "gemini-2.5-pro",
        maxConcurrency: 2,
        systemRules: ["Verify every acceptance criterion independently against real artifacts."],
      },
      appsec: {
        runner: "scripted",
        model: "claude-sonnet-4",
        maxConcurrency: 1,
        systemRules: ["Check auth boundaries, injection risks, CVEs, and leaked secrets."],
      },
      sre: {
        runner: "scripted",
        model: "deterministic-sre",
        maxConcurrency: 1,
        systemRules: ["Cut semver tags, update CHANGELOG, verify GitOps rollout health."],
      },
    },
  });
}

export function createDefaultPolicyConfig(): PolicyConfig {
  return PolicyConfigSchema.parse({
    version: 1,
    autonomyMode: "balanced",
    sprint: {
      wipLimit: 3,
      maxStoriesPerSprint: 10,
    },
    dor: {
      requireInvestCheck: true,
      requireAcceptanceCriteria: true,
      minAcceptanceCriteria: 1,
      requireDependencyCheck: true,
    },
    dod: {
      requireTests: true,
      requireLint: true,
      requireTypecheck: true,
      requireSecretScan: true,
      requireArchitectReview: true,
      requireAppSecReview: true,
      requireQaVerification: true,
      forbidSelfApproval: true,
      protectedPaths: [".factory/policy.yaml", ".factory/team.yaml"],
    },
    circuitBreakers: {
      maxReviewRounds: 3,
      maxTokensPerTicket: 250_000,
      maxSprintMinutes: 180,
    },
    humanGates: {
      requirePrdApproval: false,
      requireArchitectureApproval: false,
      requirePrMergeApproval: false,
      requireProdDeployApproval: false,
    },
  });
}

export const DEFAULT_ENGINEERING_RULES = `# Engineering Rules (GitOps Source of Truth)

1. Every story must pass Definition of Ready (INVEST + Given/When/Then ACs) before entering a sprint.
2. Every implementation must include automated tests and pass lint, typecheck, and secret scanning.
3. Authors may never approve or merge their own pull requests.
4. Dev agents must not modify \`.factory/policy.yaml\` or \`.factory/team.yaml\`.
5. Retrospectives propose incremental updates to this file via Pull Request.
`;
