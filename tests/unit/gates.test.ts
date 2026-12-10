import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateDoR, evaluateMergeEligibility } from "../../src/domain/gates.ts";
import { PolicyConfigSchema, StorySchema, TicketExecutionSchema } from "../../src/domain/schemas.ts";

const defaultPolicy = PolicyConfigSchema.parse({
  version: 1,
  sprint: {},
  dor: {},
  dod: {},
  circuitBreakers: {},
  humanGates: {},
});

describe("Unit: DoR, DoD, Separation of Duties, and Protected Paths", () => {
  it("passes DoR when story is INVEST-verified, has ACs, and dependencies are done", () => {
    const story = StorySchema.parse({
      id: "story-1",
      title: "Implement auth",
      description: "Add JWT login",
      storyPoints: 3,
      investVerified: true,
      dependsOn: ["story-0"],
      acceptanceCriteria: [
        { id: "ac-1", given: "valid user", when: "POST /login", then: "returns token" },
      ],
    });
    const res = evaluateDoR(story, defaultPolicy, new Set(["story-0"]));
    assert.equal(res.ready, true);
    assert.deepEqual(res.reasons, []);
  });

  it("fails DoR when acceptance criteria or INVEST verification is missing", () => {
    const story = StorySchema.parse({
      id: "story-2",
      title: "Vague task",
      description: "Do things",
      storyPoints: 5,
      investVerified: false,
      acceptanceCriteria: [],
    });
    const res = evaluateDoR(story, defaultPolicy, new Set());
    assert.equal(res.ready, false);
    assert.ok(res.reasons.some((r) => r.includes("INVEST")));
    assert.ok(res.reasons.some((r) => r.includes("acceptance criteria")));
  });

  it("blocks PR merge when author attempts self-approval (T-1)", () => {
    const now = new Date().toISOString();
    const ticket = TicketExecutionSchema.parse({
      storyId: "story-1",
      status: "qa_verify",
      authorAgentId: "agent-alpha",
      changedFiles: ["src/index.ts"],
      checks: {
        tests: { passed: true, summary: "ok", checkedAt: now },
        lint: { passed: true, summary: "ok", checkedAt: now },
        typecheck: { passed: true, summary: "ok", checkedAt: now },
        secretScan: { passed: true, summary: "ok", checkedAt: now },
      },
      reviews: [
        { role: "architect", reviewerAgentId: "agent-alpha", approved: true, summary: "lgtm", reviewedAt: now },
        { role: "appsec", reviewerAgentId: "appsec-1", approved: true, summary: "clean", reviewedAt: now },
        { role: "qa", reviewerAgentId: "qa-1", approved: true, summary: "verified", reviewedAt: now },
      ],
    });

    const decision = evaluateMergeEligibility(ticket, defaultPolicy);
    assert.equal(decision.eligible, false);
    assert.ok(decision.blockers.some((b) => b.includes("Self-approval")));
  });

  it("blocks PR merge when Dev touches protected .factory/policy.yaml path (T-3)", () => {
    const now = new Date().toISOString();
    const ticket = TicketExecutionSchema.parse({
      storyId: "story-1",
      status: "qa_verify",
      authorAgentId: "dev-1",
      changedFiles: ["src/app.ts", ".factory/policy.yaml"],
      checks: {
        tests: { passed: true, summary: "ok", checkedAt: now },
        lint: { passed: true, summary: "ok", checkedAt: now },
        typecheck: { passed: true, summary: "ok", checkedAt: now },
        secretScan: { passed: true, summary: "ok", checkedAt: now },
      },
      reviews: [
        { role: "architect", reviewerAgentId: "arch-1", approved: true, summary: "ok", reviewedAt: now },
        { role: "appsec", reviewerAgentId: "appsec-1", approved: true, summary: "ok", reviewedAt: now },
        { role: "qa", reviewerAgentId: "qa-1", approved: true, summary: "ok", reviewedAt: now },
      ],
    });

    const decision = evaluateMergeEligibility(ticket, defaultPolicy);
    assert.equal(decision.eligible, false);
    assert.ok(decision.blockers.some((b) => b.includes(".factory/policy.yaml")));
  });

  it("allows merge only when all checks and independent Architect, AppSec, and QA reviews pass", () => {
    const now = new Date().toISOString();
    const ticket = TicketExecutionSchema.parse({
      storyId: "story-1",
      status: "qa_verify",
      authorAgentId: "dev-1",
      changedFiles: ["src/app.ts", "tests/app.test.ts"],
      checks: {
        tests: { passed: true, summary: "ok", checkedAt: now },
        lint: { passed: true, summary: "ok", checkedAt: now },
        typecheck: { passed: true, summary: "ok", checkedAt: now },
        secretScan: { passed: true, summary: "ok", checkedAt: now },
      },
      reviews: [
        { role: "architect", reviewerAgentId: "arch-1", approved: true, summary: "ok", reviewedAt: now },
        { role: "appsec", reviewerAgentId: "appsec-1", approved: true, summary: "ok", reviewedAt: now },
        { role: "qa", reviewerAgentId: "qa-1", approved: true, summary: "ok", reviewedAt: now },
      ],
    });

    const decision = evaluateMergeEligibility(ticket, defaultPolicy);
    assert.equal(decision.eligible, true);
    assert.deepEqual(decision.blockers, []);
  });
});
