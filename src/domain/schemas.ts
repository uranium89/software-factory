import { z } from "zod";

/**
 * Safe identifier used for story IDs, sprint IDs, ADR IDs, and branch segments.
 * Prevents path traversal and shell metacharacter injection.
 */
export const SafeIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-_]{0,62}$/, "Must be lowercase alphanumeric with hyphens/underscores (1-63 chars)");

export const ScrumRoleSchema = z.enum([
  "po",
  "scrum-master",
  "architect",
  "dev",
  "qa",
  "appsec",
  "sre",
]);

export type ScrumRole = z.infer<typeof ScrumRoleSchema>;

export const RunnerKindSchema = z.enum([
  "claude-cli",
  "codex-cli",
  "gemini-cli",
  "opencode-cli",
  "opencode-go",
  "llm-api",
  "scripted",
]);

export type RunnerKind = z.infer<typeof RunnerKindSchema>;

export const RoleBindingSchema = z.object({
  runner: RunnerKindSchema,
  model: z.string().min(1),
  maxConcurrency: z.number().int().min(1).max(16).default(1),
  systemRules: z.array(z.string().min(1)).default([]),
});

export type RoleBinding = z.infer<typeof RoleBindingSchema>;

export const TeamConfigSchema = z.object({
  version: z.literal(1),
  projectName: z.string().min(1).max(120),
  roles: z.object({
    po: RoleBindingSchema,
    "scrum-master": RoleBindingSchema,
    architect: RoleBindingSchema,
    dev: RoleBindingSchema,
    qa: RoleBindingSchema,
    appsec: RoleBindingSchema,
    sre: RoleBindingSchema,
  }),
});

export type TeamConfig = z.infer<typeof TeamConfigSchema>;

export const AutonomyModeSchema = z.enum(["balanced", "autonomous", "supervised"]);

export const PolicyConfigSchema = z.object({
  version: z.literal(1),
  autonomyMode: AutonomyModeSchema.default("balanced"),
  sprint: z.object({
    wipLimit: z.number().int().min(1).max(20).default(3),
    maxStoriesPerSprint: z.number().int().min(1).max(50).default(10),
  }),
  dor: z.object({
    requireInvestCheck: z.boolean().default(true),
    requireAcceptanceCriteria: z.boolean().default(true),
    minAcceptanceCriteria: z.number().int().min(1).max(20).default(1),
    requireDependencyCheck: z.boolean().default(true),
  }),
  dod: z.object({
    requireTests: z.boolean().default(true),
    requireLint: z.boolean().default(true),
    requireTypecheck: z.boolean().default(true),
    requireSecretScan: z.boolean().default(true),
    requireArchitectReview: z.boolean().default(true),
    requireAppSecReview: z.boolean().default(true),
    requireQaVerification: z.boolean().default(true),
    forbidSelfApproval: z.boolean().default(true),
    protectedPaths: z.array(z.string().min(1)).default([".factory/policy.yaml", ".factory/team.yaml"]),
  }),
  circuitBreakers: z.object({
    maxReviewRounds: z.number().int().min(1).max(20).default(3),
    maxTokensPerTicket: z.number().int().min(1000).default(250_000),
    maxSprintMinutes: z.number().int().min(5).default(180),
  }),
  humanGates: z.object({
    requirePrdApproval: z.boolean().default(false),
    requireArchitectureApproval: z.boolean().default(false),
    requirePrMergeApproval: z.boolean().default(false),
    requireProdDeployApproval: z.boolean().default(true),
  }),
});

export type PolicyConfig = z.infer<typeof PolicyConfigSchema>;

export const AcceptanceCriterionSchema = z.object({
  id: SafeIdSchema,
  given: z.string().min(1),
  when: z.string().min(1),
  then: z.string().min(1),
});

export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionSchema>;

export const StoryStatusSchema = z.enum([
  "backlog",
  "ready",
  "in_progress",
  "in_review",
  "qa_verify",
  "done",
  "blocked",
  "escalated",
]);

export type StoryStatus = z.infer<typeof StoryStatusSchema>;

export const StorySchema = z.object({
  id: SafeIdSchema,
  title: z.string().min(3).max(200),
  description: z.string().min(1),
  priority: z.enum(["critical", "high", "medium", "low"]).default("medium"),
  storyPoints: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(5),
    z.literal(8),
    z.literal(13),
  ]),
  dependsOn: z.array(SafeIdSchema).default([]),
  acceptanceCriteria: z.array(AcceptanceCriterionSchema).default([]),
  investVerified: z.boolean().default(false),
  status: StoryStatusSchema.default("backlog"),
  assignedAgentId: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  prNumber: z.number().int().positive().optional(),
});

export type Story = z.infer<typeof StorySchema>;

export const CheckResultSchema = z.object({
  passed: z.boolean(),
  summary: z.string().min(1),
  checkedAt: z.string().datetime(),
});

export type CheckResult = z.infer<typeof CheckResultSchema>;

export const ReviewVerdictSchema = z.object({
  role: z.enum(["architect", "appsec", "qa"]),
  reviewerAgentId: z.string().min(1),
  approved: z.boolean(),
  summary: z.string().min(1),
  findings: z.array(z.string()).default([]),
  reviewedAt: z.string().datetime(),
});

export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

export const TicketExecutionSchema = z.object({
  storyId: SafeIdSchema,
  status: StoryStatusSchema,
  authorAgentId: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  prNumber: z.number().int().positive().optional(),
  changedFiles: z.array(z.string()).default([]),
  reviewRound: z.number().int().min(0).default(0),
  tokensUsed: z.number().int().min(0).default(0),
  checks: z
    .object({
      tests: CheckResultSchema.optional(),
      lint: CheckResultSchema.optional(),
      typecheck: CheckResultSchema.optional(),
      secretScan: CheckResultSchema.optional(),
    })
    .default({}),
  reviews: z.array(ReviewVerdictSchema).default([]),
  blockerReason: z.string().optional(),
});

export type TicketExecution = z.infer<typeof TicketExecutionSchema>;

export const SprintStatusSchema = z.enum([
  "planning",
  "executing",
  "reviewing",
  "retro",
  "releasing",
  "completed",
  "paused_for_human",
  "failed",
]);

export type SprintStatus = z.infer<typeof SprintStatusSchema>;

export const SprintPlanSchema = z.object({
  sprintId: SafeIdSchema,
  goal: z.string().min(1),
  storyIds: z.array(SafeIdSchema).min(1),
  createdAt: z.string().datetime(),
  plannedBy: z.string().min(1),
});

export type SprintPlan = z.infer<typeof SprintPlanSchema>;

export const SprintBoardSchema = z.object({
  sprintId: SafeIdSchema,
  status: SprintStatusSchema,
  wipLimit: z.number().int().min(1),
  tickets: z.array(TicketExecutionSchema),
  pendingHumanGate: z
    .enum(["prd", "architecture", "pr_merge", "prod_deploy", "escalation"])
    .optional(),
  releaseTag: z.string().optional(),
  updatedAt: z.string().datetime(),
});

export type SprintBoard = z.infer<typeof SprintBoardSchema>;

export const StandupReportSchema = z.object({
  sprintId: SafeIdSchema,
  timestamp: z.string().datetime(),
  wipCount: z.number().int().min(0),
  blockedStories: z.array(SafeIdSchema),
  escalatedStories: z.array(SafeIdSchema),
  actionsTaken: z.array(z.string()),
});

export type StandupReport = z.infer<typeof StandupReportSchema>;

export const RetroProposalSchema = z.object({
  sprintId: SafeIdSchema,
  metrics: z.object({
    completedStories: z.number().int().min(0),
    blockedStories: z.number().int().min(0),
    totalReviewRounds: z.number().int().min(0),
    totalTokensUsed: z.number().int().min(0),
  }),
  improvements: z.array(z.string().min(1)).min(1),
  proposedRuleChange: z.string().min(1),
  retroPrNumber: z.number().int().positive().optional(),
});

export type RetroProposal = z.infer<typeof RetroProposalSchema>;

export const RunEventSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().datetime(),
  sprintId: SafeIdSchema.optional(),
  storyId: SafeIdSchema.optional(),
  role: ScrumRoleSchema.optional(),
  type: z.string().min(1),
  message: z.string().min(1),
  metadata: z.record(z.unknown()).optional(),
});

export type RunEvent = z.infer<typeof RunEventSchema>;
