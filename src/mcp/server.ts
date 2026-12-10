import readline from "node:readline";
import { z } from "zod";
import { createFactoryRuntime, type FactoryRuntime } from "../daemon/server.ts";
import { renderSkillMarkdown } from "../domain/agent-onboarding.ts";
import {
  AcceptanceCriterionSchema,
  AutonomyModeSchema,
  RunnerKindSchema,
  SafeIdSchema,
  ScrumRoleSchema,
  StorySchema,
} from "../domain/schemas.ts";
import { redactSecrets } from "../domain/security.ts";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const TOOLS: McpToolDef[] = [
  {
    name: "factory_status",
    description:
      "Inspect Software Factory status: initialization, team config, policy config, goal, backlog stories, and sprint board.",
    inputSchema: {
      type: "object",
      properties: {
        sprintId: { type: "string", default: "sprint-1" },
      },
    },
  },
  {
    name: "factory_configure_team",
    description: "Update runner, model, or maxConcurrency for a Scrum role in .factory/team.yaml.",
    inputSchema: {
      type: "object",
      required: ["role"],
      properties: {
        role: { type: "string", enum: ScrumRoleSchema.options },
        runner: { type: "string", enum: RunnerKindSchema.options },
        model: { type: "string" },
        maxConcurrency: { type: "integer", minimum: 1, maximum: 16 },
      },
    },
  },
  {
    name: "factory_configure_policy",
    description: "Update autonomyMode, wipLimit, or human approval gates in .factory/policy.yaml.",
    inputSchema: {
      type: "object",
      properties: {
        autonomyMode: { type: "string", enum: AutonomyModeSchema.options },
        wipLimit: { type: "integer", minimum: 1, maximum: 20 },
        requirePrdApproval: { type: "boolean" },
        requireArchitectureApproval: { type: "boolean" },
        requirePrMergeApproval: { type: "boolean" },
        requireProdDeployApproval: { type: "boolean" },
      },
    },
  },
  {
    name: "factory_submit_goal",
    description: "Save a Product Goal into .factory/goal.md and refine it into backlog stories.",
    inputSchema: {
      type: "object",
      required: ["goal"],
      properties: {
        goal: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "factory_upsert_story",
    description: "Create or update an INVEST backlog story with Given/When/Then acceptance criteria.",
    inputSchema: {
      type: "object",
      required: ["id", "title", "description", "storyPoints", "acceptanceCriteria"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        priority: { type: "string", enum: ["critical", "high", "medium", "low"] },
        storyPoints: { type: "integer", enum: [1, 2, 3, 5, 8, 13] },
        dependsOn: { type: "array", items: { type: "string" } },
        investVerified: { type: "boolean", default: true },
        acceptanceCriteria: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "given", "when", "then"],
            properties: {
              id: { type: "string" },
              given: { type: "string" },
              when: { type: "string" },
              then: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "factory_run_sprint",
    description:
      "Execute a full Scrum sprint (plan -> parallel Dev in worktrees -> Architect/AppSec/QA -> PR merge -> Review/Retro PR -> GitOps release).",
    inputSchema: {
      type: "object",
      properties: {
        sprintId: { type: "string", default: "sprint-1" },
        versionTag: { type: "string", default: "v0.1.0" },
        forge: { type: "string", enum: ["local", "github"], default: "local" },
      },
    },
  },
  {
    name: "factory_read_ceremony",
    description: "Read a sprint ceremony artifact from factory/state (plan, board, standup, review, retro).",
    inputSchema: {
      type: "object",
      required: ["kind"],
      properties: {
        sprintId: { type: "string", default: "sprint-1" },
        kind: { type: "string", enum: ["plan", "board", "standup", "review", "retro"] },
      },
    },
  },
  {
    name: "factory_approve_gate",
    description: "Record explicit human approval for a paused gate on factory/state.",
    inputSchema: {
      type: "object",
      required: ["sprintId", "gate", "actor"],
      properties: {
        sprintId: { type: "string" },
        gate: { type: "string", enum: ["prd", "architecture", "pr_merge", "prod_deploy", "escalation"] },
        actor: { type: "string" },
        reason: { type: "string", default: "Approved via MCP tool" },
      },
    },
  },
];

const StatusArgs = z.object({ sprintId: SafeIdSchema.default("sprint-1") });
const ConfigureTeamArgs = z.object({
  role: ScrumRoleSchema,
  runner: RunnerKindSchema.optional(),
  model: z.string().min(1).optional(),
  maxConcurrency: z.number().int().min(1).max(16).optional(),
});
const ConfigurePolicyArgs = z.object({
  autonomyMode: AutonomyModeSchema.optional(),
  wipLimit: z.number().int().min(1).max(20).optional(),
  requirePrdApproval: z.boolean().optional(),
  requireArchitectureApproval: z.boolean().optional(),
  requirePrMergeApproval: z.boolean().optional(),
  requireProdDeployApproval: z.boolean().optional(),
});
const SubmitGoalArgs = z.object({ goal: z.string().min(1) });
const UpsertStoryArgs = z.object({
  id: SafeIdSchema,
  title: z.string().min(3).max(200),
  description: z.string().min(1),
  priority: z.enum(["critical", "high", "medium", "low"]).default("medium"),
  storyPoints: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(5),
    z.literal(8),
    z.literal(13),
  ]),
  dependsOn: z.array(SafeIdSchema).default([]),
  investVerified: z.boolean().default(true),
  acceptanceCriteria: z.array(AcceptanceCriterionSchema).min(1),
});
const RunSprintArgs = z.object({
  sprintId: SafeIdSchema.default("sprint-1"),
  versionTag: z.string().min(1).default("v0.1.0"),
  forge: z.enum(["local", "github"]).default("local"),
});
const ReadCeremonyArgs = z.object({
  sprintId: SafeIdSchema.default("sprint-1"),
  kind: z.enum(["plan", "board", "standup", "review", "retro"]),
});
const ApproveGateArgs = z.object({
  sprintId: SafeIdSchema,
  gate: z.enum(["prd", "architecture", "pr_merge", "prod_deploy", "escalation"]),
  actor: z.string().min(1),
  reason: z.string().min(1).default("Approved via MCP tool"),
});

export async function handleMcpToolCall(
  runtime: FactoryRuntime,
  name: string,
  rawArgs: Record<string, unknown>,
): Promise<string> {
  switch (name) {
    case "factory_status": {
      const args = StatusArgs.parse(rawArgs);
      const [team, policy, goal, stories, board] = await Promise.all([
        runtime.stateStore.readTeamConfig().catch(() => null),
        runtime.stateStore.readPolicyConfig().catch(() => null),
        runtime.stateStore.readGoal(),
        runtime.stateStore.listStories(),
        runtime.stateStore.readSprintBoard(args.sprintId),
      ]);
      return JSON.stringify(
        {
          initialized: team !== null,
          projectName: team?.projectName ?? null,
          team,
          policy,
          goal,
          stories,
          board,
        },
        null,
        2,
      );
    }

    case "factory_configure_team": {
      const args = ConfigureTeamArgs.parse(rawArgs);
      const team = await runtime.stateStore.readTeamConfig();
      const current = team.roles[args.role];
      team.roles[args.role] = {
        ...current,
        ...(args.runner !== undefined ? { runner: args.runner } : {}),
        ...(args.model !== undefined ? { model: args.model } : {}),
        ...(args.maxConcurrency !== undefined ? { maxConcurrency: args.maxConcurrency } : {}),
      };
      await runtime.stateStore.saveTeamConfig(team);
      return JSON.stringify({ updatedRole: args.role, config: team.roles[args.role] }, null, 2);
    }

    case "factory_configure_policy": {
      const args = ConfigurePolicyArgs.parse(rawArgs);
      const policy = await runtime.stateStore.readPolicyConfig();
      const next = {
        ...policy,
        ...(args.autonomyMode !== undefined ? { autonomyMode: args.autonomyMode } : {}),
        sprint: {
          ...policy.sprint,
          ...(args.wipLimit !== undefined ? { wipLimit: args.wipLimit } : {}),
        },
        humanGates: {
          ...policy.humanGates,
          ...(args.requirePrdApproval !== undefined
            ? { requirePrdApproval: args.requirePrdApproval }
            : {}),
          ...(args.requireArchitectureApproval !== undefined
            ? { requireArchitectureApproval: args.requireArchitectureApproval }
            : {}),
          ...(args.requirePrMergeApproval !== undefined
            ? { requirePrMergeApproval: args.requirePrMergeApproval }
            : {}),
          ...(args.requireProdDeployApproval !== undefined
            ? { requireProdDeployApproval: args.requireProdDeployApproval }
            : {}),
        },
      };
      await runtime.stateStore.savePolicyConfig(next);
      return JSON.stringify(next, null, 2);
    }

    case "factory_submit_goal": {
      const args = SubmitGoalArgs.parse(rawArgs);
      const goalMd = args.goal.startsWith("#") ? args.goal : `# Product Goal\n\n${args.goal}\n`;
      const stories = await runtime.orchestrator.submitGoal(goalMd);
      return JSON.stringify({ refinedStories: stories }, null, 2);
    }

    case "factory_upsert_story": {
      const args = UpsertStoryArgs.parse(rawArgs);
      const story = StorySchema.parse({ ...args, status: "backlog" });
      await runtime.stateStore.saveStory(story);
      return JSON.stringify(story, null, 2);
    }

    case "factory_run_sprint": {
      const args = RunSprintArgs.parse(rawArgs);
      const targetRuntime =
        args.forge === "github"
          ? createFactoryRuntime({ repoPath: runtime.repoPath, forgeMode: "github" })
          : runtime;
      const summary = await targetRuntime.orchestrator.runSprint(args.sprintId, args.versionTag);
      return JSON.stringify(
        {
          sprintId: args.sprintId,
          status: summary.board.status,
          pendingHumanGate: summary.board.pendingHumanGate ?? null,
          completedStoryIds: summary.completedStoryIds,
          retroPrNumber: summary.retroPrNumber ?? null,
          releaseTag: summary.releaseTag ?? null,
        },
        null,
        2,
      );
    }

    case "factory_read_ceremony": {
      const args = ReadCeremonyArgs.parse(rawArgs);
      switch (args.kind) {
        case "plan":
          return JSON.stringify(await runtime.stateStore.readSprintPlan(args.sprintId), null, 2);
        case "board":
          return JSON.stringify(await runtime.stateStore.readSprintBoard(args.sprintId), null, 2);
        case "standup":
          return JSON.stringify(await runtime.stateStore.readLatestStandup(args.sprintId), null, 2);
        case "review":
          return (await runtime.stateStore.readSprintReview(args.sprintId)) ?? "No sprint review recorded yet.";
        case "retro":
          return (await runtime.stateStore.readSprintRetro(args.sprintId)) ?? "No retrospective recorded yet.";
      }
    }

    case "factory_approve_gate": {
      const args = ApproveGateArgs.parse(rawArgs);
      await runtime.approvals.grantApproval(
        { sprintId: args.sprintId, gate: args.gate, reason: args.reason },
        args.actor,
      );
      return JSON.stringify({ ok: true, approved: args }, null, 2);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export function startMcpStdioServer(runtime: FactoryRuntime): void {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  const writeMsg = (msg: Record<string, unknown>): void => {
    process.stdout.write(JSON.stringify(msg) + "\n");
  };

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      writeMsg({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }

    if (req.id === undefined) {
      // JSON-RPC notification (e.g. notifications/initialized) requires no response
      return;
    }

    try {
      if (req.method === "initialize") {
        writeMsg({
          jsonrpc: "2.0",
          id: req.id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {}, prompts: {} },
            serverInfo: { name: "software-factory", version: "0.1.0" },
          },
        });
        return;
      }

      if (req.method === "ping") {
        writeMsg({ jsonrpc: "2.0", id: req.id, result: {} });
        return;
      }

      if (req.method === "tools/list") {
        writeMsg({ jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } });
        return;
      }

      if (req.method === "tools/call") {
        const params = req.params ?? {};
        const name = typeof params["name"] === "string" ? params["name"] : "";
        const toolArgs =
          params["arguments"] && typeof params["arguments"] === "object"
            ? (params["arguments"] as Record<string, unknown>)
            : {};
        try {
          const text = await handleMcpToolCall(runtime, name, toolArgs);
          writeMsg({
            jsonrpc: "2.0",
            id: req.id,
            result: { content: [{ type: "text", text: redactSecrets(text) }] },
          });
        } catch (err) {
          writeMsg({
            jsonrpc: "2.0",
            id: req.id,
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: redactSecrets(err instanceof Error ? err.message : String(err)),
                },
              ],
            },
          });
        }
        return;
      }

      if (req.method === "prompts/list") {
        writeMsg({
          jsonrpc: "2.0",
          id: req.id,
          result: {
            prompts: [
              {
                name: "software-factory-workflow",
                description: "Step-by-step operator workflow for Software Factory",
              },
            ],
          },
        });
        return;
      }

      if (req.method === "prompts/get") {
        writeMsg({
          jsonrpc: "2.0",
          id: req.id,
          result: {
            description: "Software Factory Operator Workflow",
            messages: [
              {
                role: "user",
                content: { type: "text", text: renderSkillMarkdown() },
              },
            ],
          },
        });
        return;
      }

      writeMsg({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      });
    } catch (err) {
      writeMsg({
        jsonrpc: "2.0",
        id: req.id,
        error: {
          code: -32603,
          message: redactSecrets(err instanceof Error ? err.message : String(err)),
        },
      });
    }
  });
}
