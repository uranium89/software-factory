import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mergeMcpJson,
  mergeOpenCodeJson,
  renderAgentsSection,
  renderSkillMarkdown,
  upsertFencedSection,
} from "../../src/domain/agent-onboarding.ts";

describe("Unit: Agent Onboarding Templates & Non-Destructive Upserts", () => {
  it("creates AGENTS.md cleanly when file does not exist", () => {
    const out = upsertFencedSection(null, renderAgentsSection());
    assert.ok(out.includes("<!-- software-factory:start -->"));
    assert.ok(out.includes("<!-- software-factory:end -->"));
    assert.ok(out.includes("factory_status"));
  });

  it("preserves existing user instructions and updates fenced block idempotently", () => {
    const existing = "# My Project Rules\n\nAlways use strict TypeScript.\n";
    const first = upsertFencedSection(existing, renderAgentsSection());
    assert.ok(first.startsWith("# My Project Rules"));
    assert.ok(first.includes("Always use strict TypeScript."));

    // Mutate inside fenced block and re-upsert -> replaced cleanly without duplication
    const mutated = first.replace("factory_status", "OLD_STALE_TEXT");
    const second = upsertFencedSection(mutated, renderAgentsSection());
    assert.equal(second.includes("OLD_STALE_TEXT"), false);
    assert.equal(second.split("<!-- software-factory:start -->").length - 1, 1);
    assert.ok(second.includes("Always use strict TypeScript."));
  });

  it("merges software-factory into .mcp.json while preserving existing MCP servers", () => {
    const existing = JSON.stringify(
      {
        mcpServers: {
          postgres: { command: "npx", args: ["-y", "pg-mcp"] },
        },
      },
      null,
      2,
    );
    const mergedRaw = mergeMcpJson(existing);
    const merged = JSON.parse(mergedRaw) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    assert.deepEqual(merged.mcpServers["postgres"], { command: "npx", args: ["-y", "pg-mcp"] });
    const sf = merged.mcpServers["software-factory"];
    assert.ok(sf);
    assert.equal(sf.command, "sh");
    // Must never embed user-specific home paths
    assert.equal(mergedRaw.includes("/Users/"), false);
    assert.equal(mergedRaw.includes("/home/"), false);
  });

  it("merges software-factory into opencode.json preserving existing config and servers", () => {
    const existing = JSON.stringify(
      {
        $schema: "https://opencode.ai/config.json",
        model: "opencode-go/glm-5",
        mcp: {
          context7: { type: "remote", url: "https://mcp.context7.com/mcp", enabled: true },
        },
      },
      null,
      2,
    );
    const mergedRaw = mergeOpenCodeJson(existing);
    const merged = JSON.parse(mergedRaw) as {
      $schema: string;
      model: string;
      mcp: Record<string, { type: string; command?: string[]; enabled: boolean }>;
    };
    assert.equal(merged.$schema, "https://opencode.ai/config.json");
    assert.equal(merged.model, "opencode-go/glm-5");
    assert.ok(merged.mcp["context7"]);
    const sf = merged.mcp["software-factory"];
    assert.ok(sf);
    assert.equal(sf.type, "local");
    assert.equal(sf.enabled, true);
    assert.equal(sf.command?.[0], "sh");
    assert.equal(mergedRaw.includes("/Users/"), false);
  });

  it("renders SKILL.md teaching the Concierge & Operator workflow", () => {
    const skill = renderSkillMarkdown();
    assert.ok(skill.includes("name: software-factory"));
    assert.ok(skill.includes("factory_status"));
    assert.ok(skill.includes("factory_run_sprint"));
    assert.ok(skill.includes("factory/state"));
  });
});
