import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parsePolicyYaml, parseStoryYaml, parseTeamYaml, serializeYaml } from "../../domain/config-parser.ts";
import {
  RetroProposalSchema,
  SprintBoardSchema,
  SprintPlanSchema,
  type PolicyConfig,
  type RetroProposal,
  type RunEvent,
  type SprintBoard,
  type SprintPlan,
  type StandupReport,
  type Story,
  type TeamConfig,
} from "../../domain/schemas.ts";
import { redactSecrets } from "../../domain/security.ts";
import type { GitOpsStatePort } from "../../ports/index.ts";
import { git, gitTry } from "./git-cli.ts";

const FACTORY_DIR = ".factory";
const STATE_BRANCH = "factory/state";

export class GitOpsStateStore implements GitOpsStatePort {
  private readonly repoPath: string;
  private readonly mainBranch: string;
  private stateQueue: Promise<unknown> = Promise.resolve();

  constructor(repoPath: string, mainBranch = "main") {
    this.repoPath = path.resolve(repoPath);
    this.mainBranch = mainBranch;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.stateQueue.then(fn, fn);
    this.stateQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private factoryPath(...segments: string[]): string {
    return path.join(this.repoPath, FACTORY_DIR, ...segments);
  }

  private async commitMainFiles(relPaths: string[], message: string): Promise<void> {
    await git(this.repoPath, ["add", "--", ...relPaths]);
    const diff = await gitTry(this.repoPath, ["diff", "--cached", "--quiet"]);
    if (diff.exitCode !== 0) {
      await git(this.repoPath, ["commit", "-m", message]);
    }
  }

  private async ensureStateBranchExists(): Promise<void> {
    const refCheck = await gitTry(this.repoPath, ["show-ref", "--verify", `refs/heads/${STATE_BRANCH}`]);
    if (refCheck.exitCode === 0) return;

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "factory-state-init-"));
    try {
      await git(this.repoPath, ["worktree", "add", "--orphan", "-b", STATE_BRANCH, tmpDir]);
      await fs.writeFile(
        path.join(tmpDir, "README.md"),
        "# Software Factory Operational State\n\nManaged automatically on `factory/state`.\n",
        "utf8",
      );
      await git(tmpDir, ["add", "README.md"]);
      await git(tmpDir, ["commit", "-m", "chore(factory): initialize factory/state orphan branch"]);
    } finally {
      await gitTry(this.repoPath, ["worktree", "remove", "--force", tmpDir]);
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  private async withStateBranchWrite(
    commitMessage: string,
    writer: (worktreeDir: string) => Promise<void>,
  ): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureStateBranchExists();
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "factory-state-wt-"));
      try {
        await git(this.repoPath, ["worktree", "add", tmpDir, STATE_BRANCH]);
        await writer(tmpDir);
        await git(tmpDir, ["add", "-A"]);
        const diff = await gitTry(tmpDir, ["diff", "--cached", "--quiet"]);
        if (diff.exitCode !== 0) {
          await git(tmpDir, ["commit", "-m", redactSecrets(commitMessage)]);
        }
      } finally {
        await gitTry(this.repoPath, ["worktree", "remove", "--force", tmpDir]);
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });
  }

  private async readFromStateBranch(relPath: string): Promise<string | null> {
    const refCheck = await gitTry(this.repoPath, ["show-ref", "--verify", `refs/heads/${STATE_BRANCH}`]);
    if (refCheck.exitCode !== 0) return null;
    const res = await gitTry(this.repoPath, ["show", `${STATE_BRANCH}:${relPath}`]);
    if (res.exitCode !== 0) return null;
    return res.stdout;
  }

  async ensureInitialized(defaults: {
    team: TeamConfig;
    policy: PolicyConfig;
    rulesMarkdown: string;
  }): Promise<void> {
    await this.enqueue(async () => {
      await fs.mkdir(this.factoryPath("backlog"), { recursive: true });
      await fs.mkdir(this.factoryPath("adrs"), { recursive: true });
      await fs.mkdir(this.factoryPath("rules"), { recursive: true });

      const written: string[] = [];
      const teamFile = this.factoryPath("team.yaml");
      const policyFile = this.factoryPath("policy.yaml");
      const rulesFile = this.factoryPath("rules", "engineering.md");
      const backlogKeep = this.factoryPath("backlog", ".gitkeep");

      if (!(await fileExists(teamFile))) {
        await fs.writeFile(teamFile, serializeYaml(defaults.team), "utf8");
        written.push(".factory/team.yaml");
      }
      if (!(await fileExists(policyFile))) {
        await fs.writeFile(policyFile, serializeYaml(defaults.policy), "utf8");
        written.push(".factory/policy.yaml");
      }
      if (!(await fileExists(rulesFile))) {
        await fs.writeFile(rulesFile, defaults.rulesMarkdown, "utf8");
        written.push(".factory/rules/engineering.md");
      }
      if (!(await fileExists(backlogKeep))) {
        await fs.writeFile(backlogKeep, "", "utf8");
        written.push(".factory/backlog/.gitkeep");
      }

      if (written.length > 0) {
        await this.commitMainFiles(written, "chore(factory): initialize .factory GitOps workspace");
      }
      await this.ensureStateBranchExists();
    });
  }

  async readTeamConfig(): Promise<TeamConfig> {
    const raw = await fs.readFile(this.factoryPath("team.yaml"), "utf8");
    return parseTeamYaml(raw);
  }

  async readPolicyConfig(): Promise<PolicyConfig> {
    const raw = await fs.readFile(this.factoryPath("policy.yaml"), "utf8");
    return parsePolicyYaml(raw);
  }

  async readGoal(): Promise<string | null> {
    const p = this.factoryPath("goal.md");
    if (!(await fileExists(p))) return null;
    return fs.readFile(p, "utf8");
  }

  async writeGoal(goalMarkdown: string): Promise<void> {
    await this.enqueue(async () => {
      await fs.mkdir(this.factoryPath(), { recursive: true });
      await fs.writeFile(this.factoryPath("goal.md"), goalMarkdown, "utf8");
      await this.commitMainFiles([".factory/goal.md"], "docs(factory): update product goal");
    });
  }

  async listStories(): Promise<Story[]> {
    const dir = this.factoryPath("backlog");
    if (!(await fileExists(dir))) return [];
    const entries = await fs.readdir(dir);
    const stories: Story[] = [];
    for (const name of entries.sort()) {
      if (!name.endsWith(".yaml") && !name.endsWith(".yml")) continue;
      const raw = await fs.readFile(path.join(dir, name), "utf8");
      stories.push(parseStoryYaml(raw));
    }
    return stories;
  }

  async saveStory(story: Story): Promise<void> {
    await this.enqueue(async () => {
      await fs.mkdir(this.factoryPath("backlog"), { recursive: true });
      const rel = `.factory/backlog/${story.id}.yaml`;
      await fs.writeFile(this.factoryPath("backlog", `${story.id}.yaml`), serializeYaml(story), "utf8");
      await this.commitMainFiles([rel], `chore(backlog): upsert story ${story.id} [${story.status}]`);
    });
  }

  async readSprintPlan(sprintId: string): Promise<SprintPlan | null> {
    const raw = await this.readFromStateBranch(`sprints/${sprintId}/plan.json`);
    if (!raw) return null;
    return SprintPlanSchema.parse(JSON.parse(raw));
  }

  async saveSprintPlan(plan: SprintPlan): Promise<void> {
    await this.withStateBranchWrite(`chore(sprint): record plan for ${plan.sprintId}`, async (dir) => {
      const target = path.join(dir, "sprints", plan.sprintId, "plan.json");
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, JSON.stringify(plan, null, 2) + "\n", "utf8");
    });
  }

  async readSprintBoard(sprintId: string): Promise<SprintBoard | null> {
    const raw = await this.readFromStateBranch(`sprints/${sprintId}/board.json`);
    if (!raw) return null;
    return SprintBoardSchema.parse(JSON.parse(raw));
  }

  async saveSprintBoard(board: SprintBoard): Promise<void> {
    await this.withStateBranchWrite(
      `chore(sprint): update ${board.sprintId} board [${board.status}]`,
      async (dir) => {
        const target = path.join(dir, "sprints", board.sprintId, "board.json");
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, redactSecrets(JSON.stringify(board, null, 2) + "\n"), "utf8");
      },
    );
  }

  async appendStandup(report: StandupReport): Promise<void> {
    const safeTs = report.timestamp.replace(/[:.]/g, "-");
    await this.withStateBranchWrite(
      `chore(standup): ${report.sprintId} at ${report.timestamp}`,
      async (dir) => {
        const target = path.join(dir, "sprints", report.sprintId, "standups", `${safeTs}.json`);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, JSON.stringify(report, null, 2) + "\n", "utf8");
      },
    );
  }

  async saveSprintReview(sprintId: string, markdown: string): Promise<void> {
    await this.withStateBranchWrite(`docs(review): record sprint review for ${sprintId}`, async (dir) => {
      const target = path.join(dir, "sprints", sprintId, "review.md");
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, redactSecrets(markdown), "utf8");
    });
  }

  async saveSprintRetro(proposal: RetroProposal, markdown: string): Promise<void> {
    const valid = RetroProposalSchema.parse(proposal);
    await this.withStateBranchWrite(
      `docs(retro): record retrospective for ${valid.sprintId}`,
      async (dir) => {
        const base = path.join(dir, "sprints", valid.sprintId);
        await fs.mkdir(base, { recursive: true });
        await fs.writeFile(path.join(base, "retro.json"), JSON.stringify(valid, null, 2) + "\n", "utf8");
        await fs.writeFile(path.join(base, "retro.md"), redactSecrets(markdown), "utf8");
      },
    );
  }

  async appendRunEvent(event: RunEvent): Promise<void> {
    const datePrefix = event.timestamp.slice(0, 10);
    await this.withStateBranchWrite(`chore(telemetry): append run event ${event.type}`, async (dir) => {
      const target = path.join(dir, "runs", `${datePrefix}.jsonl`);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const line = redactSecrets(JSON.stringify(event)) + "\n";
      await fs.appendFile(target, line, "utf8");
    });
  }

  async getHeadCommit(branch = this.mainBranch): Promise<string> {
    return git(this.repoPath, ["rev-parse", branch]);
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
