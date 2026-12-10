import http from "node:http";
import path from "node:path";
import { z } from "zod";
import { GitOpsReleaseAdapter } from "../adapters/deploy/gitops-release.ts";
import { GitHubForge } from "../adapters/forge/github-forge.ts";
import { LocalGitForge } from "../adapters/forge/local-git-forge.ts";
import { GitApprovalGateStore } from "../adapters/git/git-approval-gate.ts";
import { GitOpsStateStore } from "../adapters/git/gitops-state-store.ts";
import { PluggableAgentRunner, type ScriptedHandler } from "../adapters/runner/agent-runner.ts";
import { WorktreeSandbox } from "../adapters/sandbox/worktree-sandbox.ts";
import { InMemoryEventBus } from "../application/event-bus.ts";
import { ScrumOrchestrator } from "../application/scrum-orchestrator.ts";
import { SafeIdSchema } from "../domain/schemas.ts";
import { redactSecrets } from "../domain/security.ts";

export interface FactoryRuntime {
  repoPath: string;
  stateStore: GitOpsStateStore;
  approvals: GitApprovalGateStore;
  events: InMemoryEventBus;
  orchestrator: ScrumOrchestrator;
}

export function createFactoryRuntime(options: {
  repoPath: string;
  forgeMode?: "local" | "github";
  baseBranch?: string;
  scriptedHandler?: ScriptedHandler;
}): FactoryRuntime {
  const repoPath = path.resolve(options.repoPath);
  const baseBranch = options.baseBranch ?? "main";
  const stateStore = new GitOpsStateStore(repoPath, baseBranch);
  const approvals = new GitApprovalGateStore(repoPath);
  const events = new InMemoryEventBus();
  const forge =
    options.forgeMode === "github" ? new GitHubForge(repoPath) : new LocalGitForge(repoPath);
  const sandbox = new WorktreeSandbox(repoPath);
  const deploy = new GitOpsReleaseAdapter(repoPath, baseBranch);
  const runner = new PluggableAgentRunner(
    options.scriptedHandler ? { scriptedHandler: options.scriptedHandler } : undefined,
  );

  const orchestrator = new ScrumOrchestrator({
    stateStore,
    forge,
    runner,
    sandbox,
    deploy,
    approvals,
    events,
    baseBranch,
  });

  return { repoPath, stateStore, approvals, events, orchestrator };
}

const ApproveBodySchema = z.object({
  sprintId: SafeIdSchema,
  gate: z.enum(["prd", "architecture", "pr_merge", "prod_deploy", "escalation"]),
  actor: z.string().min(1).max(100),
  reason: z.string().min(1).max(500).default("Approved via daemon API"),
});

export function createDaemonServer(runtime: FactoryRuntime): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    try {
      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, { ok: true, repoPath: runtime.repoPath });
        return;
      }

      if (req.method === "GET" && url.pathname === "/status") {
        const sprintId = url.searchParams.get("sprint") ?? "sprint-1";
        const parsedSprint = SafeIdSchema.safeParse(sprintId);
        if (!parsedSprint.success) {
          sendJson(res, 400, { error: "Invalid sprint id" });
          return;
        }
        const [team, goal, stories, board] = await Promise.all([
          runtime.stateStore.readTeamConfig().catch(() => null),
          runtime.stateStore.readGoal(),
          runtime.stateStore.listStories(),
          runtime.stateStore.readSprintBoard(parsedSprint.data),
        ]);
        sendJson(res, 200, {
          initialized: team !== null,
          projectName: team?.projectName ?? null,
          goal,
          stories,
          board,
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        for (const past of runtime.events.getHistory()) {
          res.write(`data: ${redactSecrets(JSON.stringify(past))}\n\n`);
        }
        const unsubscribe = runtime.events.subscribe((event) => {
          res.write(`data: ${redactSecrets(JSON.stringify(event))}\n\n`);
        });
        req.on("close", () => {
          unsubscribe();
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/approve") {
        const bodyRaw = await readRequestBody(req);
        const parsed = ApproveBodySchema.safeParse(JSON.parse(bodyRaw));
        if (!parsed.success) {
          sendJson(res, 400, { error: "Invalid approval payload" });
          return;
        }
        await runtime.approvals.grantApproval(
          {
            sprintId: parsed.data.sprintId,
            gate: parsed.data.gate,
            reason: parsed.data.reason,
          },
          parsed.data.actor,
        );
        sendJson(res, 200, { ok: true, approved: parsed.data });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, {
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readRequestBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buf.length;
    if (total > 64 * 1024) {
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}
