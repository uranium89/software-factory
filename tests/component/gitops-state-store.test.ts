import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { git } from "../../src/adapters/git/git-cli.ts";
import { GitOpsStateStore } from "../../src/adapters/git/gitops-state-store.ts";
import { PolicyConfigSchema, StorySchema, TeamConfigSchema } from "../../src/domain/schemas.ts";

async function createTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-gitops-test-"));
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Factory Test"]);
  await git(dir, ["config", "user.email", "factory@example.test"]);
  await fs.writeFile(path.join(dir, "README.md"), "# Temp App\n", "utf8");
  await git(dir, ["add", "README.md"]);
  await git(dir, ["commit", "-m", "initial commit"]);
  return dir;
}

describe("Component: GitOpsStateStore (.factory/ on main + factory/state orphan branch)", () => {
  it("initializes .factory/ on main and commits sprint telemetry to factory/state without polluting main", async () => {
    const repo = await createTempRepo();
    try {
      const store = new GitOpsStateStore(repo, "main");
      const team = TeamConfigSchema.parse({
        version: 1,
        projectName: "demo",
        roles: {
          po: { runner: "scripted", model: "test" },
          "scrum-master": { runner: "scripted", model: "test" },
          architect: { runner: "scripted", model: "test" },
          dev: { runner: "scripted", model: "test", maxConcurrency: 2 },
          qa: { runner: "scripted", model: "test" },
          appsec: { runner: "scripted", model: "test" },
          sre: { runner: "scripted", model: "test" },
        },
      });
      const policy = PolicyConfigSchema.parse({
        version: 1,
        sprint: {},
        dor: {},
        dod: {},
        circuitBreakers: {},
        humanGates: {},
      });

      await store.ensureInitialized({ team, policy, rulesMarkdown: "# Rules\n" });
      await store.ensureAgentOnboarding({ agentShims: true });
      await store.saveTeamConfig({ ...team, projectName: "demo-updated" });
      await store.savePolicyConfig({ ...policy, autonomyMode: "autonomous" });
      assert.equal((await store.readTeamConfig()).projectName, "demo-updated");
      assert.equal((await store.readPolicyConfig()).autonomyMode, "autonomous");
      await store.writeGoal("# Goal\nBuild a counter CLI\n");
      const story = StorySchema.parse({
        id: "story-1",
        title: "Add counter module",
        description: "Increment counter",
        storyPoints: 2,
        investVerified: true,
        acceptanceCriteria: [
          { id: "ac-1", given: "counter 0", when: "incremented", then: "returns 1" },
        ],
      });
      await store.saveStory(story);

      const now = new Date().toISOString();
      await store.saveSprintPlan({
        sprintId: "sprint-1",
        goal: "Ship counter",
        storyIds: ["story-1"],
        createdAt: now,
        plannedBy: "po-1",
      });

      const loadedStories = await store.listStories();
      assert.equal(loadedStories.length, 1);
      assert.equal(loadedStories[0]?.id, "story-1");

      const loadedPlan = await store.readSprintPlan("sprint-1");
      assert.equal(loadedPlan?.goal, "Ship counter");

      // Confirm sprint telemetry is on factory/state, NOT on main
      const currentBranch = await git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]);
      assert.equal(currentBranch, "main");

      const stateFiles = await git(repo, ["ls-tree", "-r", "--name-only", "factory/state"]);
      assert.ok(stateFiles.includes("sprints/sprint-1/plan.json"));

      const mainFiles = await git(repo, ["ls-tree", "-r", "--name-only", "main"]);
      assert.equal(mainFiles.includes("sprints/sprint-1/plan.json"), false);
      assert.ok(mainFiles.includes(".factory/team.yaml"));
      assert.ok(mainFiles.includes(".factory/backlog/story-1.yaml"));
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});
