import type { AgentRunnerPort, AgentTurnRequest, AgentTurnResult } from "../../ports/index.ts";
import { runExecFile } from "../git/git-cli.ts";

export type ScriptedHandler = (request: AgentTurnRequest) => Promise<AgentTurnResult>;

export interface PluggableAgentRunnerOptions {
  scriptedHandler?: ScriptedHandler;
  llmEndpoint?: string;
  llmApiKey?: string;
}

export function normalizeOpenCodeGoModel(model: string): string {
  return model.includes("/") ? model : `opencode-go/${model}`;
}

export function buildCliCommand(request: AgentTurnRequest): { bin: string; args: string[] } {
  switch (request.runner) {
    case "claude-cli":
      return { bin: "claude", args: ["-p", request.prompt, "--model", request.model] };
    case "codex-cli":
      return { bin: "codex", args: ["exec", "--model", request.model, request.prompt] };
    case "gemini-cli":
      return { bin: "gemini", args: ["-p", request.prompt, "-m", request.model] };
    case "opencode-cli":
      return { bin: "opencode", args: ["run", "--model", request.model, "--quiet", request.prompt] };
    case "opencode-go":
      return {
        bin: "opencode",
        args: ["run", "--model", normalizeOpenCodeGoModel(request.model), "--quiet", request.prompt],
      };
    default:
      throw new Error(`Runner ${request.runner} does not use an external CLI binary`);
  }
}

/**
 * Pluggable AgentRunner supporting headless coding CLIs (Claude Code, Codex, Gemini, OpenCode, OpenCode Go),
 * direct LLM API calls, and deterministic scripted handlers.
 */
export class PluggableAgentRunner implements AgentRunnerPort {
  private readonly scriptedHandler: ScriptedHandler;
  private readonly llmEndpoint: string | undefined;
  private readonly llmApiKey: string | undefined;

  constructor(options?: PluggableAgentRunnerOptions) {
    this.scriptedHandler = options?.scriptedHandler ?? defaultScriptedHandler;
    this.llmEndpoint = options?.llmEndpoint ?? process.env["FACTORY_LLM_API_URL"];
    this.llmApiKey =
      options?.llmApiKey ??
      process.env["FACTORY_LLM_API_KEY"] ??
      process.env["OPENCODE_API_KEY"] ??
      process.env["OPENAI_API_KEY"];
  }

  async runTurn(request: AgentTurnRequest): Promise<AgentTurnResult> {
    switch (request.runner) {
      case "scripted":
        return this.scriptedHandler(request);
      case "claude-cli":
      case "codex-cli":
      case "gemini-cli":
      case "opencode-cli":
      case "opencode-go": {
        const { bin, args } = buildCliCommand(request);
        return this.runCli(bin, args, request);
      }
      case "llm-api":
        return this.runLlmApi(request);
    }
  }

  private async runCli(
    bin: string,
    args: string[],
    request: AgentTurnRequest,
  ): Promise<AgentTurnResult> {
    const cwd = request.workspace?.worktreePath ?? process.cwd();
    const res = await runExecFile(bin, args, cwd);
    if (res.exitCode !== 0) {
      throw new Error(`${bin} failed (exit ${res.exitCode}): ${res.stderr}`);
    }
    const output = res.stdout.trim();
    const approved =
      request.taskKind === "architect_review" ||
      request.taskKind === "appsec_review" ||
      request.taskKind === "qa_verify"
        ? !/\bCHANGES_REQUESTED\b|\bREJECTED\b|\bFAIL\b/i.test(output)
        : undefined;

    return {
      agentId: request.agentId,
      tokensUsed: Math.max(500, Math.ceil((request.prompt.length + output.length) / 4)),
      summary: output.slice(0, 500) || `${bin} completed ${request.taskKind}`,
      ...(approved !== undefined ? { approved } : {}),
    };
  }

  private async runLlmApi(request: AgentTurnRequest): Promise<AgentTurnResult> {
    if (!this.llmEndpoint || !this.llmApiKey) {
      throw new Error(
        "llm-api runner requires FACTORY_LLM_API_URL and FACTORY_LLM_API_KEY (or OPENCODE_API_KEY / OPENAI_API_KEY)",
      );
    }
    const resp = await fetch(this.llmEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.llmApiKey}`,
      },
      body: JSON.stringify({
        model: request.model,
        messages: [
          { role: "system", content: `You are ${request.role} (${request.agentId}).` },
          { role: "user", content: request.prompt },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`LLM API failed (${resp.status}): ${await resp.text()}`);
    }
    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };
    const content = json.choices?.[0]?.message?.content ?? "";
    return {
      agentId: request.agentId,
      tokensUsed: json.usage?.total_tokens ?? 1000,
      summary: content.slice(0, 500),
    };
  }
}

async function defaultScriptedHandler(request: AgentTurnRequest): Promise<AgentTurnResult> {
  if (request.taskKind === "refine_goal") {
    return {
      agentId: request.agentId,
      tokensUsed: 400,
      summary: "Refined goal into initial story",
      stories: [
        {
          id: "story-1",
          title: "Deliver initial capability",
          description: request.prompt,
          priority: "high",
          storyPoints: 2,
          dependsOn: [],
          investVerified: true,
          status: "backlog",
          acceptanceCriteria: [
            {
              id: "ac-1",
              given: "the project workspace exists",
              when: "the feature test suite runs",
              then: "all acceptance tests pass",
            },
          ],
        },
      ],
    };
  }
  return {
    agentId: request.agentId,
    tokensUsed: 300,
    approved: true,
    summary: `[${request.role}] completed ${request.taskKind}`,
  };
}
