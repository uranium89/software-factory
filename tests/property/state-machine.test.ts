import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateMergeEligibility } from "../../src/domain/gates.ts";
import { DomainStateError, transitionTicket } from "../../src/domain/state-machine.ts";
import {
  PolicyConfigSchema,
  StoryStatusSchema,
  TicketExecutionSchema,
  type StoryStatus,
} from "../../src/domain/schemas.ts";

const policy = PolicyConfigSchema.parse({
  version: 1,
  sprint: {},
  dor: {},
  dod: {},
  circuitBreakers: { maxReviewRounds: 3, maxTokensPerTicket: 50_000, maxSprintMinutes: 60 },
  humanGates: {},
});

describe("Property / Exhaustive State-Space Verification (Test Types 9 & 11)", () => {
  it("invariant: no transition from any state ever bypasses circuit breakers when over budget", () => {
    const statuses: StoryStatus[] = StoryStatusSchema.options;
    for (const from of statuses) {
      for (const to of statuses) {
        const t = TicketExecutionSchema.parse({
          storyId: "s-prop",
          status: from,
          tokensUsed: 50_001,
        });
        try {
          const next = transitionTicket(t, to, policy);
          // Any valid transition while over token budget must land in escalated/blocked/done
          assert.ok(
            next.status === "escalated" || next.status === "blocked" || next.status === "done",
            `Expected escalation when over budget (${from} -> ${to} yielded ${next.status})`,
          );
        } catch (err) {
          assert.ok(err instanceof DomainStateError);
        }
      }
    }
  });

  it("invariant: self-approval can never satisfy merge eligibility regardless of role combination", () => {
    const now = new Date().toISOString();
    const roles = ["architect", "appsec", "qa"] as const;
    for (const selfRole of roles) {
      const ticket = TicketExecutionSchema.parse({
        storyId: "s-prop-2",
        status: "qa_verify",
        authorAgentId: "agent-same",
        changedFiles: ["src/file.ts"],
        checks: {
          tests: { passed: true, summary: "ok", checkedAt: now },
          lint: { passed: true, summary: "ok", checkedAt: now },
          typecheck: { passed: true, summary: "ok", checkedAt: now },
          secretScan: { passed: true, summary: "ok", checkedAt: now },
        },
        reviews: roles.map((role) => ({
          role,
          reviewerAgentId: role === selfRole ? "agent-same" : `${role}-other`,
          approved: true,
          summary: "ok",
          reviewedAt: now,
        })),
      });
      const res = evaluateMergeEligibility(ticket, policy);
      assert.equal(res.eligible, false, `Role ${selfRole} self-approval should be blocked`);
    }
  });
});
