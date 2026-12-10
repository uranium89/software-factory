export const FENCE_START = "<!-- software-factory:start -->";
export const FENCE_END = "<!-- software-factory:end -->";

/**
 * Inserts or replaces a fenced Software Factory block without clobbering existing user instructions.
 */
export function upsertFencedSection(existing: string | null, sectionBody: string): string {
  const fenced = `${FENCE_START}\n${sectionBody.trim()}\n${FENCE_END}`;
  if (!existing || existing.trim().length === 0) {
    return `${fenced}\n`;
  }

  const startIdx = existing.indexOf(FENCE_START);
  const endIdx = existing.indexOf(FENCE_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existing.slice(0, startIdx).trimEnd();
    const after = existing.slice(endIdx + FENCE_END.length).trimStart();
    const parts = [before, fenced, after].filter((p) => p.length > 0);
    return `${parts.join("\n\n")}\n`;
  }

  return `${existing.trimEnd()}\n\n${fenced}\n`;
}

const PORTABLE_MCP_COMMAND = [
  "sh",
  "-c",
  'command -v factory >/dev/null 2>&1 && exec factory mcp --repo . || exec node "${FACTORY_HOME:-$HOME/.software-factory}/src/cli/main.ts" mcp --repo .',
] as const;

/**
 * Merges a portable `software-factory` stdio MCP server entry into `.mcp.json`
 * without embedding machine-specific absolute paths or overwriting existing servers.
 */
export function mergeMcpJson(existingRaw: string | null): string {
  let root: Record<string, unknown> = {};
  if (existingRaw && existingRaw.trim().length > 0) {
    const parsed: unknown = JSON.parse(existingRaw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      root = { ...(parsed as Record<string, unknown>) };
    }
  }

  const existingServers =
    root["mcpServers"] &&
    typeof root["mcpServers"] === "object" &&
    !Array.isArray(root["mcpServers"])
      ? { ...(root["mcpServers"] as Record<string, unknown>) }
      : {};

  existingServers["software-factory"] = {
    command: PORTABLE_MCP_COMMAND[0],
    args: PORTABLE_MCP_COMMAND.slice(1),
  };

  root["mcpServers"] = existingServers;
  return JSON.stringify(root, null, 2) + "\n";
}

/**
 * Merges a portable `software-factory` local MCP entry into `opencode.json`
 * following OpenCode's schema (`mcp.<name>.type = "local"`, `command: string[]`).
 */
export function mergeOpenCodeJson(existingRaw: string | null): string {
  let root: Record<string, unknown> = {
    $schema: "https://opencode.ai/config.json",
  };
  if (existingRaw && existingRaw.trim().length > 0) {
    const parsed: unknown = JSON.parse(existingRaw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      root = { $schema: "https://opencode.ai/config.json", ...(parsed as Record<string, unknown>) };
    }
  }

  const existingMcp =
    root["mcp"] && typeof root["mcp"] === "object" && !Array.isArray(root["mcp"])
      ? { ...(root["mcp"] as Record<string, unknown>) }
      : {};

  existingMcp["software-factory"] = {
    type: "local",
    command: [...PORTABLE_MCP_COMMAND],
    enabled: true,
  };

  root["mcp"] = existingMcp;
  return JSON.stringify(root, null, 2) + "\n";
}

export function renderAgentsSection(): string {
  return `## Software Factory (GitOps Scrum Orchestrator)

This repository is managed by **Software Factory**. Act as the **Factory Concierge & Operator** for the user:

1. **Always check state first:** Call MCP tool \`factory_status\` (or run \`factory status\`) before making plans or edits.
2. **Follow the skill:** Read \`.agents/skills/software-factory/SKILL.md\` for the full Scrum workflow, configuration schema, and GitOps rules.
3. **Use the factory pipeline for product work:** Translate user requests into \`.factory/goal.md\` (\`factory_submit_goal\`), INVEST backlog stories (\`factory_upsert_story\`), and sprints (\`factory_run_sprint\`) rather than bypassing DoR/DoD directly on \`main\`.
4. **Never mutate \`factory/state\` manually:** Inspect sprint plans, boards, reviews, and retrospectives via \`factory_read_ceremony\` (or \`git show factory/state:...\`).
5. **Respect human gates:** If a sprint pauses on \`paused_for_human\`, present the pending gate and ask the user before calling \`factory_approve_gate\`.`;
}

export function renderPointerShim(agentLabel: string): string {
  return `## Software Factory (${agentLabel} Integration)

Read \`AGENTS.md\` and \`.agents/skills/software-factory/SKILL.md\` before working in this repository. Use the \`software-factory\` MCP tools configured in \`.mcp.json\` (or the \`factory\` CLI) to inspect status, configure \`.factory/team.yaml\`, submit goals/stories, run sprints, and review ceremonies.`;
}

export function renderSkillMarkdown(): string {
  return `---
name: software-factory
description: Operate Software Factory in this repository as the user's Concierge & Scrum Operator using MCP tools or the factory CLI.
---

# Software Factory Operator Skill

You are acting as the **Factory Concierge & Operator** inside a GitOps-managed repository.

## Source of Truth
- \`main\` branch under \`.factory/\`:
  - \`.factory/team.yaml\` — 7-role Scrum roster (\`po\`, \`scrum-master\`, \`architect\`, \`dev\`, \`qa\`, \`appsec\`, \`sre\`) and their runner/model bindings.
  - \`.factory/policy.yaml\` — WIP limits, Definition of Ready (DoR), Definition of Done (DoD), circuit breakers, and human approval gates.
  - \`.factory/goal.md\` — Active Product Goal / PRD.
  - \`.factory/backlog/<story-id>.yaml\` — INVEST user stories with Given/When/Then acceptance criteria.
  - \`.factory/rules/engineering.md\` — Team rules evolved via Sprint Retrospective PRs.
- \`factory/state\` orphan branch:
  - Sprint plans, boards, async standups, Sprint Reviews, Retrospectives, approvals, and secret-redacted run logs.

## Operating Workflow
1. **Inspect State First**
   - Call MCP tool \`factory_status\` (or run \`factory status\`).
   - Check whether \`.factory/team.yaml\` uses \`scripted\` runners or live AI CLIs/APIs (\`claude-cli\`, \`codex-cli\`, \`gemini-cli\`, \`llm-api\`). Help the user update it via \`factory_configure_team\` if they want live AI agents.
2. **Capture Goal or Stories**
   - When the user describes what to build, call \`factory_submit_goal\` (or \`factory goal "..."\`).
   - For fine-grained backlog control, use \`factory_upsert_story\` with clear \`acceptanceCriteria\` (Given/When/Then) and \`investVerified: true\`.
3. **Run Sprint**
   - Call \`factory_run_sprint\` with \`sprintId\` (e.g. \`sprint-1\`), \`versionTag\` (e.g. \`v0.1.0\`), and \`forge\` (\`local\` or \`github\`).
   - Parallel \`dev\` agents work in isolated Git worktrees, followed by independent \`architect\`, \`appsec\`, and \`qa\` checks.
4. **Report Ceremonies & Respect Human Gates**
   - Read outcomes via \`factory_read_ceremony\` (\`plan\`, \`board\`, \`standup\`, \`review\`, \`retro\`).
   - Summarize completed stories, Retro PRs updating \`.factory/rules/engineering.md\`, and release tags.
   - If \`status === "paused_for_human"\`, explain \`pendingHumanGate\` to the user and wait for explicit confirmation before calling \`factory_approve_gate\`.

## Strict Rules
- **Do not** manually edit files on \`factory/state\`.
- **Do not** bypass DoR/DoD, separation of duties (author != reviewer), or protected path guards (\`.factory/policy.yaml\`, \`.factory/team.yaml\`).
`;
}
