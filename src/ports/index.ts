import type {
  PolicyConfig,
  RetroProposal,
  RunEvent,
  RunnerKind,
  ScrumRole,
  SprintBoard,
  SprintPlan,
  StandupReport,
  Story,
  TeamConfig,
} from "../domain/schemas.ts";

export interface WorktreeHandle {
  storyId: string;
  branch: string;
  worktreePath: string;
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Isolates parallel agent file edits and command execution per ticket.
 */
export interface SandboxPort {
  createWorkspace(storyId: string, baseBranch: string): Promise<WorktreeHandle>;
  runCommand(workspace: WorktreeHandle, command: string, args: string[]): Promise<CommandResult>;
  listChangedFiles(workspace: WorktreeHandle, baseBranch: string): Promise<string[]>;
  getDiff(workspace: WorktreeHandle, baseBranch: string): Promise<string>;
  commitAll(workspace: WorktreeHandle, message: string): Promise<string | null>;
  cleanupWorkspace(workspace: WorktreeHandle): Promise<void>;
}

export interface AgentTurnRequest {
  agentId: string;
  role: ScrumRole;
  runner: RunnerKind;
  model: string;
  taskKind:
    | "refine_goal"
    | "plan_sprint"
    | "implement_story"
    | "architect_review"
    | "appsec_review"
    | "qa_verify"
    | "retro";
  prompt: string;
  workspace?: WorktreeHandle;
  story?: Story;
  context?: Record<string, unknown>;
}

export interface AgentTurnResult {
  agentId: string;
  tokensUsed: number;
  summary: string;
  approved?: boolean;
  findings?: string[];
  stories?: Story[];
  sprintGoal?: string;
  retroProposal?: {
    improvements: string[];
    proposedRuleChange: string;
  };
}

/**
 * Pluggable AI execution runtime (Claude Code CLI, Codex CLI, Gemini CLI, LLM API, or Scripted).
 */
export interface AgentRunnerPort {
  runTurn(request: AgentTurnRequest): Promise<AgentTurnResult>;
}

export interface PullRequestRef {
  number: number;
  branch: string;
  baseBranch: string;
  title: string;
  url: string;
  merged: boolean;
}

/**
 * Git forge boundary (GitHub first, local Git forge for offline/CI runs).
 */
export interface ForgePort {
  openPullRequest(input: {
    branch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestRef>;
  commentPullRequest(prNumber: number, body: string): Promise<void>;
  mergePullRequest(prNumber: number, commitMessage: string): Promise<void>;
}

/**
 * GitOps source-of-truth store: `.factory/` on `main` + telemetry on `factory/state`.
 */
export interface GitOpsStatePort {
  ensureInitialized(defaults: {
    team: TeamConfig;
    policy: PolicyConfig;
    rulesMarkdown: string;
  }): Promise<void>;
  ensureAgentOnboarding(options?: { agentShims?: boolean }): Promise<string[]>;
  readTeamConfig(): Promise<TeamConfig>;
  saveTeamConfig(team: TeamConfig): Promise<void>;
  readPolicyConfig(): Promise<PolicyConfig>;
  savePolicyConfig(policy: PolicyConfig): Promise<void>;
  readGoal(): Promise<string | null>;
  writeGoal(goalMarkdown: string): Promise<void>;
  listStories(): Promise<Story[]>;
  saveStory(story: Story): Promise<void>;
  readSprintPlan(sprintId: string): Promise<SprintPlan | null>;
  saveSprintPlan(plan: SprintPlan): Promise<void>;
  readSprintBoard(sprintId: string): Promise<SprintBoard | null>;
  saveSprintBoard(board: SprintBoard): Promise<void>;
  appendStandup(report: StandupReport): Promise<void>;
  readLatestStandup(sprintId: string): Promise<StandupReport | null>;
  saveSprintReview(sprintId: string, markdown: string): Promise<void>;
  readSprintReview(sprintId: string): Promise<string | null>;
  saveSprintRetro(proposal: RetroProposal, markdown: string): Promise<void>;
  readSprintRetro(sprintId: string): Promise<string | null>;
  appendRunEvent(event: RunEvent): Promise<void>;
  getHeadCommit(branch?: string): Promise<string>;
}

export interface ReleaseResult {
  versionTag: string;
  changelogUpdated: boolean;
  manifestCommit?: string;
}

/**
 * Automated GitOps CD & Release boundary.
 */
export interface DeployPort {
  publishRelease(input: {
    sprintId: string;
    versionTag: string;
    summaryMarkdown: string;
  }): Promise<ReleaseResult>;
}

export interface HumanApprovalRequest {
  sprintId: string;
  gate: "prd" | "architecture" | "pr_merge" | "prod_deploy" | "escalation";
  reason: string;
}

export interface ApprovalGatePort {
  isApproved(req: HumanApprovalRequest): Promise<{ approved: boolean; actor?: string }>;
  grantApproval(req: HumanApprovalRequest, actor: string): Promise<void>;
}

export interface EventBusPort {
  publish(event: RunEvent): void;
  subscribe(listener: (event: RunEvent) => void): () => void;
}
