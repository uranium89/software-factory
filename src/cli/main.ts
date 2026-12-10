#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { createDaemonServer, createFactoryRuntime } from "../daemon/server.ts";
import { SafeIdSchema } from "../domain/schemas.ts";
import { startMcpStdioServer } from "../mcp/server.ts";

function printHelp(): void {
  process.stdout.write(`Software Factory CLI (GitOps Multi-Agent Scrum Orchestrator)

Usage:
  factory init [--name <project>] [--agent-shims] [--repo <path>]
  factory goal "<product goal>" [--repo <path>]
  factory sprint run [--id <sprint-id>] [--version <tag>] [--forge local|github] [--repo <path>]
  factory status [--sprint <sprint-id>] [--repo <path>]
  factory approve --sprint <sprint-id> --gate <prd|architecture|pr_merge|prod_deploy|escalation> [--actor <name>] [--repo <path>]
  factory daemon [--port <number>] [--repo <path>]
  factory mcp [--forge local|github] [--repo <path>]
  factory --help
`);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h", default: false },
      repo: { type: "string", default: process.cwd() },
      name: { type: "string" },
      "agent-shims": { type: "boolean", default: false },
      id: { type: "string", default: "sprint-1" },
      sprint: { type: "string", default: "sprint-1" },
      version: { type: "string", default: "v0.1.0" },
      forge: { type: "string", default: "local" },
      gate: { type: "string" },
      actor: { type: "string", default: "human-operator" },
      port: { type: "string", default: "4317" },
    },
  });

  const [cmd, sub] = positionals;
  if (values.help || !cmd) {
    printHelp();
    return;
  }

  const repoPath = path.resolve(values.repo);
  const forgeMode = values.forge === "github" ? "github" : "local";
  const runtime = createFactoryRuntime({ repoPath, forgeMode });

  if (cmd === "init") {
    const projectName = values.name ?? path.basename(repoPath);
    await runtime.orchestrator.initFactory(projectName, { agentShims: values["agent-shims"] });
    process.stdout.write(
      `Initialized .factory/, factory/state, AGENTS.md, .agents/skills/software-factory/SKILL.md, and .mcp.json in ${repoPath}\n`,
    );
    return;
  }

  if (cmd === "goal") {
    const goalText = positionals.slice(1).join(" ").trim();
    if (!goalText) {
      throw new Error("Missing goal text: factory goal \"<product goal>\"");
    }
    const stories = await runtime.orchestrator.submitGoal(`# Product Goal\n\n${goalText}\n`);
    process.stdout.write(`Goal recorded and refined into ${stories.length} stories.\n`);
    return;
  }

  if (cmd === "sprint" && sub === "run") {
    const sprintId = SafeIdSchema.parse(values.id);
    const summary = await runtime.orchestrator.runSprint(sprintId, values.version);
    process.stdout.write(
      JSON.stringify(
        {
          sprintId,
          status: summary.board.status,
          completedStoryIds: summary.completedStoryIds,
          retroPrNumber: summary.retroPrNumber ?? null,
          releaseTag: summary.releaseTag ?? null,
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  if (cmd === "status") {
    const sprintId = SafeIdSchema.parse(values.sprint);
    const [team, stories, board] = await Promise.all([
      runtime.stateStore.readTeamConfig().catch(() => null),
      runtime.stateStore.listStories(),
      runtime.stateStore.readSprintBoard(sprintId),
    ]);
    process.stdout.write(
      JSON.stringify(
        {
          initialized: team !== null,
          projectName: team?.projectName ?? null,
          storyCount: stories.length,
          board,
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  if (cmd === "approve") {
    const sprintId = SafeIdSchema.parse(values.sprint);
    const gate = values.gate;
    if (
      gate !== "prd" &&
      gate !== "architecture" &&
      gate !== "pr_merge" &&
      gate !== "prod_deploy" &&
      gate !== "escalation"
    ) {
      throw new Error("Invalid --gate (expected prd|architecture|pr_merge|prod_deploy|escalation)");
    }
    await runtime.approvals.grantApproval(
      { sprintId, gate, reason: "Approved via CLI" },
      values.actor,
    );
    process.stdout.write(`Approved gate '${gate}' for ${sprintId} by ${values.actor}\n`);
    return;
  }

  if (cmd === "daemon") {
    const port = Number.parseInt(values.port, 10);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`Invalid port: ${values.port}`);
    }
    const server = createDaemonServer(runtime);
    await new Promise<void>((resolve) => {
      server.listen(port, "127.0.0.1", () => {
        process.stdout.write(`Software Factory daemon listening on http://127.0.0.1:${port}\n`);
        resolve();
      });
    });
    return;
  }

  if (cmd === "mcp") {
    startMcpStdioServer(runtime);
    return;
  }

  throw new Error(`Unknown command: ${positionals.join(" ")}`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
