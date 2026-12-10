import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DomainStateError, transitionSprint, transitionTicket } from "../../src/domain/state-machine.ts";
import { PolicyConfigSchema, TicketExecutionSchema } from "../../src/domain/schemas.ts";

const policy = PolicyConfigSchema.parse({
  version: 1,
  sprint: {},
  dor: {},
  dod: {},
  circuitBreakers: { maxReviewRounds: 2, maxTokensPerTicket: 10_000, maxSprintMinutes: 60 },
  humanGates: {},
});

describe("Unit: Ticket & Sprint State Machines", () => {
  it("transitions ticket along happy path ready -> in_progress -> in_review -> qa_verify -> done", () => {
    let t = TicketExecutionSchema.parse({ storyId: "s-1", status: "ready" });
    t = transitionTicket(t, "in_progress", policy);
    t = transitionTicket(t, "in_review", policy);
    t = transitionTicket(t, "qa_verify", policy);
    t = transitionTicket(t, "done", policy);
    assert.equal(t.status, "done");
  });

  it("rejects illegal direct jump from backlog to done", () => {
    const t = TicketExecutionSchema.parse({ storyId: "s-1", status: "backlog" });
    assert.throws(() => transitionTicket(t, "done", policy), DomainStateError);
  });

  it("escalates ticket when review rounds exceed circuit breaker (T-5)", () => {
    let t = TicketExecutionSchema.parse({
      storyId: "s-1",
      status: "in_review",
      reviewRound: 2,
    });
    t = transitionTicket(t, "in_progress", policy);
    assert.equal(t.status, "escalated");
    assert.ok(t.blockerReason?.includes("maxReviewRounds"));
  });

  it("escalates ticket when token budget exceeds circuit breaker (T-5)", () => {
    const t = TicketExecutionSchema.parse({
      storyId: "s-1",
      status: "in_progress",
      tokensUsed: 15_000,
    });
    const next = transitionTicket(t, "in_review", policy);
    assert.equal(next.status, "escalated");
    assert.ok(next.blockerReason?.includes("maxTokensPerTicket"));
  });

  it("enforces valid sprint transitions", () => {
    assert.equal(transitionSprint("planning", "executing"), "executing");
    assert.equal(transitionSprint("executing", "reviewing"), "reviewing");
    assert.equal(transitionSprint("reviewing", "retro"), "retro");
    assert.equal(transitionSprint("retro", "releasing"), "releasing");
    assert.equal(transitionSprint("releasing", "completed"), "completed");
    assert.throws(() => transitionSprint("planning", "completed"), DomainStateError);
  });
});
