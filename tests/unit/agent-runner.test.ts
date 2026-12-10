import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCliCommand, normalizeOpenCodeGoModel } from "../../src/adapters/runner/agent-runner.ts";
import type { AgentTurnRequest } from "../../src/ports/index.ts";

function makeReq(runner: AgentTurnRequest["runner"], model: string): AgentTurnRequest {
  return {
    agentId: "dev-1",
    role: "dev",
    runner,
    model,
    taskKind: "implement_story",
    prompt: "Implement feature X",
  };
}

describe("Unit: PluggableAgentRunner CLI Command Builder", () => {
  it("builds claude-cli, codex-cli, and gemini-cli invocations", () => {
    assert.deepEqual(buildCliCommand(makeReq("claude-cli", "claude-sonnet-4")), {
      bin: "claude",
      args: ["-p", "Implement feature X", "--model", "claude-sonnet-4"],
    });
    assert.deepEqual(buildCliCommand(makeReq("codex-cli", "gpt-5")), {
      bin: "codex",
      args: ["exec", "--model", "gpt-5", "Implement feature X"],
    });
    assert.deepEqual(buildCliCommand(makeReq("gemini-cli", "gemini-2.5-pro")), {
      bin: "gemini",
      args: ["-p", "Implement feature X", "-m", "gemini-2.5-pro"],
    });
  });

  it("builds opencode-cli invocation with opencode run --model --quiet", () => {
    assert.deepEqual(buildCliCommand(makeReq("opencode-cli", "anthropic/claude-sonnet-4")), {
      bin: "opencode",
      args: ["run", "--model", "anthropic/claude-sonnet-4", "--quiet", "Implement feature X"],
    });
  });

  it("builds opencode-go invocation and auto-prefixes opencode-go/ when needed", () => {
    assert.equal(normalizeOpenCodeGoModel("glm-5"), "opencode-go/glm-5");
    assert.equal(normalizeOpenCodeGoModel("opencode-go/kimi-k2.5"), "opencode-go/kimi-k2.5");

    assert.deepEqual(buildCliCommand(makeReq("opencode-go", "glm-5")), {
      bin: "opencode",
      args: ["run", "--model", "opencode-go/glm-5", "--quiet", "Implement feature X"],
    });
    assert.deepEqual(buildCliCommand(makeReq("opencode-go", "opencode-go/kimi-k2.5")), {
      bin: "opencode",
      args: ["run", "--model", "opencode-go/kimi-k2.5", "--quiet", "Implement feature X"],
    });
  });
});
