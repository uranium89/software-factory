import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { git } from "../../src/adapters/git/git-cli.ts";
import { createFactoryRuntime } from "../../src/daemon/server.ts";
import { handleMcpToolCall } from "../../src/mcp/server.ts";

const CLI_ENTRY = path.resolve(import.meta.dirname, "../../src/cli/main.ts");
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

async function createTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-mcp-test-"));
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "MCP Test"]);
  await git(dir, ["config", "user.email", "mcp@software-factory.test"]);
  await fs.writeFile(path.join(dir, "README.md"), "# MCP App\n", "utf8");
  await git(dir, ["add", "README.md"]);
  await git(dir, ["commit", "-m", "init"]);
  return dir;
}

describe("Component: Stdio MCP Server (`factory mcp`)", () => {
  it("handles initialize, tools/list, prompts/list, and executes full tool workflow over stdio", async () => {
    const repo = await createTempRepo();
    const proc = spawn("node", [CLI_ENTRY, "mcp", "--repo", repo], {
      cwd: REPO_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses = new Map<number, Record<string, unknown>>();
    let buffer = "";
    const waiters = new Map<number, (msg: Record<string, unknown>) => void>();

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let idx: number;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const id = typeof parsed["id"] === "number" ? parsed["id"] : undefined;
        if (id !== undefined) {
          responses.set(id, parsed);
          const w = waiters.get(id);
          if (w) {
            waiters.delete(id);
            w(parsed);
          }
        }
      }
    });

    let nextId = 1;
    function sendRpc(method: string, params?: unknown): Promise<Record<string, unknown>> {
      const id = nextId++;
      const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? {} }) + "\n";
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`RPC timeout for ${method}`)), 8000);
        waiters.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        proc.stdin.write(payload);
      });
    }

    try {
      const init = await sendRpc("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      });
      const initResult = init["result"] as { serverInfo?: { name?: string } };
      assert.equal(initResult.serverInfo?.name, "software-factory");

      const toolsList = await sendRpc("tools/list");
      const tools = (toolsList["result"] as { tools: Array<{ name: string }> }).tools;
      const toolNames = tools.map((t) => t.name);
      for (const expected of [
        "factory_status",
        "factory_configure_team",
        "factory_configure_policy",
        "factory_submit_goal",
        "factory_upsert_story",
        "factory_run_sprint",
        "factory_read_ceremony",
        "factory_approve_gate",
      ]) {
        assert.ok(toolNames.includes(expected), `Missing MCP tool: ${expected}`);
      }

      const promptsList = await sendRpc("prompts/list");
      const prompts = (promptsList["result"] as { prompts: Array<{ name: string }> }).prompts;
      assert.ok(prompts.some((p) => p.name === "software-factory-workflow"));

      // Initialize repo via CLI first, then call factory_status, factory_submit_goal, factory_run_sprint, factory_read_ceremony
      const initCli = await spawnAsync("node", [CLI_ENTRY, "init", "--repo", repo, "--name", "mcp-app"]);
      assert.equal(initCli, 0);

      const statusResp = await sendRpc("tools/call", {
        name: "factory_status",
        arguments: { sprintId: "sprint-1" },
      });
      const statusText = extractToolText(statusResp);
      const statusJson = JSON.parse(statusText) as { initialized: boolean; projectName: string };
      assert.equal(statusJson.initialized, true);
      assert.equal(statusJson.projectName, "mcp-app");

      const goalResp = await sendRpc("tools/call", {
        name: "factory_submit_goal",
        arguments: { goal: "Build a widget counter" },
      });
      assert.ok(extractToolText(goalResp).includes("story-1"));

      const sprintResp = await sendRpc("tools/call", {
        name: "factory_run_sprint",
        arguments: { sprintId: "sprint-1", versionTag: "v0.1.0" },
      });
      const sprintJson = JSON.parse(extractToolText(sprintResp)) as {
        status: string;
        releaseTag: string;
      };
      assert.equal(sprintJson.status, "completed");
      assert.equal(sprintJson.releaseTag, "v0.1.0");

      const reviewResp = await sendRpc("tools/call", {
        name: "factory_read_ceremony",
        arguments: { sprintId: "sprint-1", kind: "review" },
      });
      assert.ok(extractToolText(reviewResp).includes("# Sprint Review: sprint-1"));
    } finally {
      proc.stdin.end();
      proc.kill("SIGTERM");
      await fs.rm(repo, { recursive: true, force: true });
    }
  });

  it("executes all 8 MCP tools cleanly via handleMcpToolCall including configure, upsert, ceremonies, and approve", async () => {
    const repo = await createTempRepo();
    try {
      const runtime = createFactoryRuntime({ repoPath: repo });
      await runtime.orchestrator.initFactory("mcp-tools-app", { agentShims: true });

      const teamOut = JSON.parse(
        await handleMcpToolCall(runtime, "factory_configure_team", {
          role: "dev",
          runner: "scripted",
          model: "codex-custom",
          maxConcurrency: 3,
        }),
      ) as { config: { model: string; maxConcurrency: number } };
      assert.equal(teamOut.config.model, "codex-custom");
      assert.equal(teamOut.config.maxConcurrency, 3);

      const policyOut = JSON.parse(
        await handleMcpToolCall(runtime, "factory_configure_policy", {
          autonomyMode: "autonomous",
          wipLimit: 4,
          requireProdDeployApproval: false,
        }),
      ) as { autonomyMode: string; sprint: { wipLimit: number } };
      assert.equal(policyOut.autonomyMode, "autonomous");
      assert.equal(policyOut.sprint.wipLimit, 4);

      await handleMcpToolCall(runtime, "factory_upsert_story", {
        id: "story-custom",
        title: "Custom MCP Story",
        description: "Created directly via MCP tool",
        storyPoints: 1,
        acceptanceCriteria: [
          { id: "ac-1", given: "repo ready", when: "tests run", then: "passes" },
        ],
      });

      const sprintRes = JSON.parse(
        await handleMcpToolCall(runtime, "factory_run_sprint", {
          sprintId: "sprint-1",
          versionTag: "v0.1.0",
        }),
      ) as { status: string };
      assert.equal(sprintRes.status, "completed");

      for (const kind of ["plan", "board", "standup", "review", "retro"] as const) {
        const res = await handleMcpToolCall(runtime, "factory_read_ceremony", {
          sprintId: "sprint-1",
          kind,
        });
        assert.ok(res.length > 0 && res !== "null", `Expected ceremony content for ${kind}`);
      }

      const approveRes = JSON.parse(
        await handleMcpToolCall(runtime, "factory_approve_gate", {
          sprintId: "sprint-1",
          gate: "prod_deploy",
          actor: "vinhpham",
          reason: "Verified via MCP",
        }),
      ) as { ok: boolean };
      assert.equal(approveRes.ok, true);

      await assert.rejects(() => handleMcpToolCall(runtime, "nonexistent_tool", {}));
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});

function extractToolText(resp: Record<string, unknown>): string {
  const result = resp["result"] as { content?: Array<{ type: string; text?: string }>; isError?: boolean };
  assert.notEqual(result?.isError, true, `Unexpected MCP tool error: ${JSON.stringify(resp)}`);
  return result?.content?.[0]?.text ?? "";
}

function spawnAsync(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: "ignore" });
    p.on("error", reject);
    p.on("close", (code) => resolve(code ?? 1));
  });
}
