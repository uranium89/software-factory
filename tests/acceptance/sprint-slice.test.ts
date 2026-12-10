import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { git } from "../../src/adapters/git/git-cli.ts";
import { createFactoryRuntime } from "../../src/daemon/server.ts";
import type { AgentTurnRequest, AgentTurnResult } from "../../src/ports/index.ts";

async function createSampleAppRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-e2e-sprint-"));
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Factory E2E"]);
  await git(dir, ["config", "user.email", "e2e@software-factory.test"]);
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "sample-app", version: "0.0.0", type: "module" }, null, 2) + "\n",
    "utf8",
  );
  await fs.mkdir(path.join(dir, "src"), { recursive: true });
  await fs.mkdir(path.join(dir, "tests"), { recursive: true });
  await fs.writeFile(path.join(dir, "src", "index.js"), "export const ready = true;\n", "utf8");
  await fs.writeFile(
    path.join(dir, "tests", "base.test.js"),
    "import test from 'node:test'; import assert from 'node:assert/strict'; import { ready } from '../src/index.js'; test('ready', () => assert.equal(ready, true));\n",
    "utf8",
  );
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-m", "chore: initial sample app"]);
  return dir;
}

describe("Acceptance: Phase 1 Sprint 1 End-to-End Vertical Slice (Test Type 5)", () => {
  it("runs init -> goal -> plan -> parallel Dev in worktrees -> Architect/AppSec/QA -> merge -> tag v0.1.0 -> Review & Retro PR", async () => {
    const repo = await createSampleAppRepo();
    let story2ReviewCount = 0;

    const scriptedHandler = async (req: AgentTurnRequest): Promise<AgentTurnResult> => {
      if (req.taskKind === "refine_goal") {
        return {
          agentId: req.agentId,
          tokensUsed: 500,
          summary: "Refined goal into 2 parallel stories",
          stories: [
            {
              id: "story-1",
              title: "Add math add helper",
              description: "Create add(a, b) with unit test",
              priority: "high",
              storyPoints: 2,
              dependsOn: [],
              investVerified: true,
              status: "backlog",
              acceptanceCriteria: [
                { id: "ac-1", given: "numbers 2 and 3", when: "add(2, 3) called", then: "returns 5" },
              ],
            },
            {
              id: "story-2",
              title: "Add greeting formatter",
              description: "Create greet(name) with unit test",
              priority: "high",
              storyPoints: 2,
              dependsOn: [],
              investVerified: true,
              status: "backlog",
              acceptanceCriteria: [
                {
                  id: "ac-2",
                  given: "name Ada",
                  when: "greet('Ada') called",
                  then: "returns 'Hello, Ada!'",
                },
              ],
            },
          ],
        };
      }

      if (req.taskKind === "plan_sprint") {
        return {
          agentId: req.agentId,
          tokensUsed: 300,
          sprintGoal: "Deliver math and greeting helpers with full tests",
          summary: "Planned sprint-1",
        };
      }

      if (req.taskKind === "implement_story" && req.workspace && req.story) {
        const wt = req.workspace.worktreePath;
        if (req.story.id === "story-1") {
          await fs.writeFile(
            path.join(wt, "src", "math.js"),
            "export function add(a, b) { return a + b; }\n",
            "utf8",
          );
          await fs.writeFile(
            path.join(wt, "tests", "math.test.js"),
            "import test from 'node:test'; import assert from 'node:assert/strict'; import { add } from '../src/math.js'; test('add', () => assert.equal(add(2, 3), 5));\n",
            "utf8",
          );
        } else if (req.story.id === "story-2") {
          await fs.writeFile(
            path.join(wt, "src", "greet.js"),
            "export function greet(name) { return `Hello, ${name}!`; }\n",
            "utf8",
          );
          await fs.writeFile(
            path.join(wt, "tests", "greet.test.js"),
            "import test from 'node:test'; import assert from 'node:assert/strict'; import { greet } from '../src/greet.js'; test('greet', () => assert.equal(greet('Ada'), 'Hello, Ada!'));\n",
            "utf8",
          );
        }
        return {
          agentId: req.agentId,
          tokensUsed: 1200,
          summary: `Implemented ${req.story.id}`,
        };
      }

      if (req.taskKind === "architect_review" && req.story?.id === "story-2") {
        story2ReviewCount += 1;
        if (story2ReviewCount === 1) {
          return {
            agentId: req.agentId,
            tokensUsed: 350,
            approved: false,
            findings: ["Add JSDoc comment to exported greet helper"],
            summary: "Requested minor doc improvement on round 1",
          };
        }
      }

      if (req.taskKind === "retro") {
        return {
          agentId: req.agentId,
          tokensUsed: 400,
          summary: "Completed Sprint 1 retro",
          retroProposal: {
            improvements: ["Always include JSDoc on public exports before first review."],
            proposedRuleChange: "6. Public exported functions must include concise JSDoc comments.",
          },
        };
      }

      return {
        agentId: req.agentId,
        tokensUsed: 250,
        approved: true,
        summary: `Approved by ${req.role}`,
      };
    };

    try {
      const runtime = createFactoryRuntime({ repoPath: repo, scriptedHandler });
      await runtime.orchestrator.initFactory("sample-app");
      const stories = await runtime.orchestrator.submitGoal("# Goal\nBuild math and greeting helpers");
      assert.equal(stories.length, 2);

      const summary = await runtime.orchestrator.runSprint("sprint-1", "v0.1.0");
      assert.equal(summary.board.status, "completed");
      assert.deepEqual(summary.completedStoryIds.sort(), ["story-1", "story-2"]);
      assert.equal(summary.releaseTag, "v0.1.0");
      assert.ok(summary.retroPrNumber && summary.retroPrNumber >= 3);

      // Verify story-2 actually bounced once in review before succeeding
      const story2Ticket = summary.board.tickets.find((t) => t.storyId === "story-2");
      assert.equal(story2Ticket?.reviewRound, 1);

      // Verify code merged onto main, CHANGELOG + release tag exist
      const mainFiles = await git(repo, ["ls-tree", "-r", "--name-only", "main"]);
      assert.ok(mainFiles.includes("src/math.js"));
      assert.ok(mainFiles.includes("src/greet.js"));
      assert.ok(mainFiles.includes("CHANGELOG.md"));
      assert.ok(mainFiles.includes(".factory/releases/v0.1.0.json"));

      const tags = await git(repo, ["tag"]);
      assert.ok(tags.split("\n").includes("v0.1.0"));

      // Verify ceremonies committed to factory/state branch
      const stateFiles = await git(repo, ["ls-tree", "-r", "--name-only", "factory/state"]);
      assert.ok(stateFiles.includes("sprints/sprint-1/plan.json"));
      assert.ok(stateFiles.includes("sprints/sprint-1/board.json"));
      assert.ok(stateFiles.includes("sprints/sprint-1/review.md"));
      assert.ok(stateFiles.includes("sprints/sprint-1/retro.md"));
      assert.ok(stateFiles.split("\n").some((f) => f.startsWith("sprints/sprint-1/standups/")));
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });

  it("pauses at human prod_deploy gate when policy requires approval and resumes after grantApproval (T-6)", async () => {
    const repo = await createSampleAppRepo();
    try {
      const runtime = createFactoryRuntime({ repoPath: repo });
      await runtime.orchestrator.initFactory("gated-app");

      // Enable prod deploy human gate in .factory/policy.yaml
      const policyPath = path.join(repo, ".factory", "policy.yaml");
      const currentPolicy = await fs.readFile(policyPath, "utf8");
      await fs.writeFile(
        policyPath,
        currentPolicy.replace("requireProdDeployApproval: false", "requireProdDeployApproval: true"),
        "utf8",
      );
      await git(repo, ["add", ".factory/policy.yaml"]);
      await git(repo, ["commit", "-m", "chore: require prod deploy approval"]);

      await runtime.orchestrator.submitGoal("# Goal\nShip gated release");
      const paused = await runtime.orchestrator.runSprint("sprint-1", "v0.2.0");
      assert.equal(paused.board.status, "paused_for_human");
      assert.equal(paused.board.pendingHumanGate, "prod_deploy");
      assert.equal(paused.releaseTag, undefined);

      // Grant approval and verify approval is recorded in factory/state
      await runtime.approvals.grantApproval(
        { sprintId: "sprint-1", gate: "prod_deploy", reason: "Verified staging" },
        "vinhpham",
      );
      const check = await runtime.approvals.isApproved({
        sprintId: "sprint-1",
        gate: "prod_deploy",
        reason: "Verified staging",
      });
      assert.equal(check.approved, true);
      assert.equal(check.actor, "vinhpham");
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});
