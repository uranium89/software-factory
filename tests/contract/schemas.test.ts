import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PolicyConfigSchema,
  SafeIdSchema,
  SprintBoardSchema,
  StorySchema,
  TeamConfigSchema,
} from "../../src/domain/schemas.ts";

describe("Contract: GitOps Configuration & Artifact Schemas", () => {
  it("accepts a valid 7-role team.yaml contract", () => {
    const parsed = TeamConfigSchema.parse({
      version: 1,
      projectName: "acme-service",
      roles: {
        po: { runner: "llm-api", model: "gemini-2.5-pro", maxConcurrency: 1 },
        "scrum-master": { runner: "llm-api", model: "gemini-2.5-flash", maxConcurrency: 1 },
        architect: { runner: "claude-cli", model: "claude-sonnet-4", maxConcurrency: 1 },
        dev: { runner: "codex-cli", model: "gpt-5", maxConcurrency: 3 },
        qa: { runner: "gemini-cli", model: "gemini-2.5-pro", maxConcurrency: 2 },
        appsec: { runner: "opencode-cli", model: "anthropic/claude-sonnet-4", maxConcurrency: 1 },
        sre: { runner: "opencode-go", model: "opencode-go/glm-5", maxConcurrency: 1 },
      },
    });
    assert.equal(parsed.projectName, "acme-service");
    assert.equal(parsed.roles.dev.maxConcurrency, 3);
  });

  it("rejects team config missing any mandatory Scrum role", () => {
    assert.throws(() =>
      TeamConfigSchema.parse({
        version: 1,
        projectName: "broken",
        roles: {
          po: { runner: "scripted", model: "m" },
        },
      }),
    );
  });

  it("applies safe balanced policy defaults", () => {
    const policy = PolicyConfigSchema.parse({
      version: 1,
      sprint: {},
      dor: {},
      dod: {},
      circuitBreakers: {},
      humanGates: {},
    });
    assert.equal(policy.autonomyMode, "balanced");
    assert.equal(policy.dod.forbidSelfApproval, true);
    assert.equal(policy.humanGates.requireProdDeployApproval, true);
    assert.deepEqual(policy.dod.protectedPaths, [".factory/policy.yaml", ".factory/team.yaml"]);
  });

  it("rejects unsafe identifiers containing path traversal or shell characters (T-2)", () => {
    const badIds = ["../etc/passwd", "story;rm -rf", "StoryUpper", "a/b", "", "a b"];
    for (const id of badIds) {
      assert.equal(SafeIdSchema.safeParse(id).success, false, `Expected rejection for ${id}`);
    }
  });

  it("validates Story and SprintBoard contracts", () => {
    const story = StorySchema.parse({
      id: "story-1",
      title: "Add health endpoint",
      description: "Expose GET /health returning 200 OK",
      storyPoints: 2,
      investVerified: true,
      acceptanceCriteria: [
        {
          id: "ac-1",
          given: "the daemon is running",
          when: "GET /health is requested",
          then: "status 200 with { ok: true } is returned",
        },
      ],
    });
    assert.equal(story.status, "backlog");

    const board = SprintBoardSchema.parse({
      sprintId: "sprint-1",
      status: "executing",
      wipLimit: 3,
      tickets: [{ storyId: "story-1", status: "in_progress" }],
      updatedAt: new Date().toISOString(),
    });
    assert.equal(board.tickets[0]?.storyId, "story-1");
  });
});
