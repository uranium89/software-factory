import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  mergeMcpJson,
  mergeOpenCodeJson,
  renderAgentsSection,
  renderPointerShim,
  renderSkillMarkdown,
  upsertFencedSection,
} from "../../domain/agent-onboarding.ts";
import { parsePolicyYaml, parseStoryYaml, parseTeamYaml, serializeYaml } from "../../domain/config-parser.ts";
import {
  PolicyConfigSchema,
  RetroProposalSchema,
  SprintBoardSchema,
  SprintPlanSchema,
  StandupReportSchema,
  TeamConfigSchema,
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

  async ensureAgentOnboarding(options?: { agentShims?: boolean }): Promise<string[]> {
    return this.enqueue(async () => {
      const touched: string[] = [];

      const agentsPath = path.join(this.repoPath, "AGENTS.md");
      const existingAgents = (await fileExists(agentsPath)) ? await fs.readFile(agentsPath, "utf8") : null;
      const nextAgents = upsertFencedSection(existingAgents, renderAgentsSection());
      if (nextAgents !== existingAgents) {
        await fs.writeFile(agentsPath, nextAgents, "utf8");
        touched.push("AGENTS.md");
      }

      const nextSkill = renderSkillMarkdown();
      for (const skillRel of [
        path.join(".agents", "skills", "software-factory", "SKILL.md"),
        path.join(".opencode", "skills", "software-factory", "SKILL.md"),
      ]) {
        const skillPath = path.join(this.repoPath, skillRel);
        await fs.mkdir(path.dirname(skillPath), { recursive: true });
        const existingSkill = (await fileExists(skillPath)) ? await fs.readFile(skillPath, "utf8") : null;
        if (nextSkill !== existingSkill) {
          await fs.writeFile(skillPath, nextSkill, "utf8");
          touched.push(skillRel.replaceAll(path.sep, "/"));
        }
      }

      const mcpPath = path.join(this.repoPath, ".mcp.json");
      const existingMcp = (await fileExists(mcpPath)) ? await fs.readFile(mcpPath, "utf8") : null;
      const nextMcp = mergeMcpJson(existingMcp);
      if (nextMcp !== existingMcp) {
        await fs.writeFile(mcpPath, nextMcp, "utf8");
        touched.push(".mcp.json");
      }

      const openCodePath = path.join(this.repoPath, "opencode.json");
      const existingOpenCode = (await fileExists(openCodePath))
        ? await fs.readFile(openCodePath, "utf8")
        : null;
      const nextOpenCode = mergeOpenCodeJson(existingOpenCode);
      if (nextOpenCode !== existingOpenCode) {
        await fs.writeFile(openCodePath, nextOpenCode, "utf8");
        touched.push("opencode.json");
      }

      if (options?.agentShims) {
        for (const [filename, label] of [
          ["CLAUDE.md", "Claude Code"],
          ["GEMINI.md", "Gemini / Antigravity"],
        ] as const) {
          const shimPath = path.join(this.repoPath, filename);
          const existingShim = (await fileExists(shimPath)) ? await fs.readFile(shimPath, "utf8") : null;
          const nextShim = upsertFencedSection(existingShim, renderPointerShim(label));
          if (nextShim !== existingShim) {
            await fs.writeFile(shimPath, nextShim, "utf8");
            touched.push(filename);
          }
        }
      }

      if (touched.length > 0) {
        await this.commitMainFiles(
          touched,
          "chore(factory): configure agent onboarding (AGENTS.md, skill, .mcp.json)",
        );
      }

      return touched;
    });
  }

  async readTeamConfig(): Promise<TeamConfig> {
    const raw = await fs.readFile(this.factoryPath("team.yaml"), "utf8");
    return parseTeamYaml(raw);
  }

  async saveTeamConfig(team: TeamConfig): Promise<void> {
    const valid = TeamConfigSchema.parse(team);
    await this.enqueue(async () => {
      await fs.writeFile(this.factoryPath("team.yaml"), serializeYaml(valid), "utf8");
      await this.commitMainFiles([".factory/team.yaml"], "chore(factory): update team.yaml");
    });
  }

  async readPolicyConfig(): Promise<PolicyConfig> {
    const raw = await fs.readFile(this.factoryPath("policy.yaml"), "utf8");
    return parsePolicyYaml(raw);
  }

  async savePolicyConfig(policy: PolicyConfig): Promise<void> {
    const valid = PolicyConfigSchema.parse(policy);
    await this.enqueue(async () => {
      await fs.writeFile(this.factoryPath("policy.yaml"), serializeYaml(valid), "utf8");
      await this.commitMainFiles([".factory/policy.yaml"], "chore(factory): update policy.yaml");
    });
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

  async readLatestStandup(sprintId: string): Promise<StandupReport | null> {
    const refCheck = await gitTry(this.repoPath, ["show-ref", "--verify", `refs/heads/${STATE_BRANCH}`]);
    if (refCheck.exitCode !== 0) return null;
    const listRes = await gitTry(this.repoPath, [
      "ls-tree",
      "--name-only",
      `${STATE_BRANCH}:sprints/${sprintId}/standups`,
    ]);
    if (listRes.exitCode !== 0) return null;
    const files = listRes.stdout
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.endsWith(".json"))
      .sort();
    const latest = files.at(-1);
    if (!latest) return null;
    const raw = await this.readFromStateBranch(`sprints/${sprintId}/standups/${latest}`);
    if (!raw) return null;
    return StandupReportSchema.parse(JSON.parse(raw));
  }

  async saveSprintReview(sprintId: string, markdown: string): Promise<void> {
    await this.withStateBranchWrite(`docs(review): record sprint review for ${sprintId}`, async (dir) => {
      const target = path.join(dir, "sprints", sprintId, "review.md");
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, redactSecrets(markdown), "utf8");
    });
  }

  async readSprintReview(sprintId: string): Promise<string | null> {
    return this.readFromStateBranch(`sprints/${sprintId}/review.md`);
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

  async readSprintRetro(sprintId: string): Promise<string | null> {
    return this.readFromStateBranch(`sprints/${sprintId}/retro.md`);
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
