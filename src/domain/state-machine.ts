import type { PolicyConfig, SprintStatus, StoryStatus, TicketExecution } from "./schemas.ts";

export class DomainStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainStateError";
  }
}

const ALLOWED_TICKET_TRANSITIONS: Record<StoryStatus, readonly StoryStatus[]> = {
  backlog: ["ready", "blocked"],
  ready: ["in_progress", "blocked"],
  in_progress: ["in_review", "blocked", "escalated"],
  in_review: ["qa_verify", "in_progress", "blocked", "escalated"],
  qa_verify: ["done", "in_progress", "blocked", "escalated"],
  done: [],
  blocked: ["ready", "in_progress", "escalated"],
  escalated: ["ready", "in_progress", "blocked"],
};

const ALLOWED_SPRINT_TRANSITIONS: Record<SprintStatus, readonly SprintStatus[]> = {
  planning: ["executing", "paused_for_human", "failed"],
  executing: ["reviewing", "paused_for_human", "failed"],
  reviewing: ["retro", "executing", "paused_for_human", "failed"],
  retro: ["releasing", "completed", "paused_for_human", "failed"],
  releasing: ["completed", "paused_for_human", "failed"],
  completed: [],
  paused_for_human: ["planning", "executing", "reviewing", "retro", "releasing", "failed"],
  failed: [],
};

/**
 * Transitions a ticket while enforcing valid edges and circuit breakers.
 */
export function transitionTicket(
  ticket: TicketExecution,
  target: StoryStatus,
  policy: PolicyConfig,
): TicketExecution {
  const allowed = ALLOWED_TICKET_TRANSITIONS[ticket.status];
  if (!allowed.includes(target)) {
    throw new DomainStateError(
      `Illegal ticket transition for ${ticket.storyId}: ${ticket.status} -> ${target}`,
    );
  }

  if (ticket.status === "done") {
    return ticket;
  }

  // Token circuit breaker (T-5)
  if (
    target !== "escalated" &&
    target !== "blocked" &&
    target !== "done" &&
    ticket.tokensUsed > policy.circuitBreakers.maxTokensPerTicket
  ) {
    return {
      ...ticket,
      status: "escalated",
      blockerReason: `Circuit breaker triggered: maxTokensPerTicket (${ticket.tokensUsed} > ${policy.circuitBreakers.maxTokensPerTicket})`,
    };
  }

  // Review bounce circuit breaker (T-5)
  const isBounceBack =
    (ticket.status === "in_review" || ticket.status === "qa_verify") && target === "in_progress";
  const nextReviewRound = isBounceBack ? ticket.reviewRound + 1 : ticket.reviewRound;

  if (isBounceBack && nextReviewRound > policy.circuitBreakers.maxReviewRounds) {
    return {
      ...ticket,
      reviewRound: nextReviewRound,
      status: "escalated",
      blockerReason: `Circuit breaker triggered: maxReviewRounds (${nextReviewRound} > ${policy.circuitBreakers.maxReviewRounds})`,
    };
  }

  return {
    ...ticket,
    status: target,
    reviewRound: nextReviewRound,
  };
}

export function transitionSprint(from: SprintStatus, to: SprintStatus): SprintStatus {
  const allowed = ALLOWED_SPRINT_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new DomainStateError(`Illegal sprint transition: ${from} -> ${to}`);
  }
  return to;
}
