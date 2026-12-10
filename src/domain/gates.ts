import type { PolicyConfig, Story, TicketExecution } from "./schemas.ts";

export interface DoRResult {
  ready: boolean;
  reasons: string[];
}

export interface MergeEligibilityResult {
  eligible: boolean;
  blockers: string[];
}

/**
 * Evaluates Definition of Ready (DoR) before a story can enter a Sprint.
 */
export function evaluateDoR(
  story: Story,
  policy: PolicyConfig,
  completedStoryIds: ReadonlySet<string>,
): DoRResult {
  const reasons: string[] = [];

  if (policy.dor.requireInvestCheck && !story.investVerified) {
    reasons.push(`Story ${story.id} has not passed INVEST verification`);
  }

  if (policy.dor.requireAcceptanceCriteria) {
    if (story.acceptanceCriteria.length < policy.dor.minAcceptanceCriteria) {
      reasons.push(
        `Story ${story.id} requires at least ${policy.dor.minAcceptanceCriteria} acceptance criteria`,
      );
    }
  }

  if (policy.dor.requireDependencyCheck) {
    for (const dep of story.dependsOn) {
      if (!completedStoryIds.has(dep)) {
        reasons.push(`Story ${story.id} has unsatisfied dependency: ${dep}`);
      }
    }
  }

  return { ready: reasons.length === 0, reasons };
}

/**
 * Evaluates Definition of Done (DoD) and strict Separation of Duties before merge.
 */
export function evaluateMergeEligibility(
  ticket: TicketExecution,
  policy: PolicyConfig,
): MergeEligibilityResult {
  const blockers: string[] = [];

  if (ticket.status !== "qa_verify") {
    blockers.push(`Ticket ${ticket.storyId} must be in qa_verify state (found: ${ticket.status})`);
  }

  const requiredChecks: Array<[keyof TicketExecution["checks"], boolean, string]> = [
    ["tests", policy.dod.requireTests, "automated tests"],
    ["lint", policy.dod.requireLint, "linter"],
    ["typecheck", policy.dod.requireTypecheck, "typecheck"],
    ["secretScan", policy.dod.requireSecretScan, "secret scan"],
  ];

  for (const [key, required, label] of requiredChecks) {
    if (!required) continue;
    const res = ticket.checks[key];
    if (!res || !res.passed) {
      blockers.push(`Required DoD check failed or missing: ${label}`);
    }
  }

  // Protected path guard (T-3): Dev PRs cannot mutate factory policy/team config
  for (const file of ticket.changedFiles) {
    if (policy.dod.protectedPaths.some((p) => file === p || file.startsWith(`${p}/`))) {
      blockers.push(`Protected path modified without elevated gate: ${file}`);
    }
  }

  const requiredRoles: Array<["architect" | "appsec" | "qa", boolean]> = [
    ["architect", policy.dod.requireArchitectReview],
    ["appsec", policy.dod.requireAppSecReview],
    ["qa", policy.dod.requireQaVerification],
  ];

  for (const [role, required] of requiredRoles) {
    if (!required) continue;
    const latest = [...ticket.reviews].reverse().find((r) => r.role === role);
    if (!latest || !latest.approved) {
      blockers.push(`Missing approving sign-off from ${role}`);
      continue;
    }
    if (
      policy.dod.forbidSelfApproval &&
      ticket.authorAgentId &&
      latest.reviewerAgentId === ticket.authorAgentId
    ) {
      blockers.push(
        `Self-approval forbidden: ${role} reviewer (${latest.reviewerAgentId}) matches author`,
      );
    }
  }

  return { eligible: blockers.length === 0, blockers };
}
