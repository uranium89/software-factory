import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandResult, SandboxPort, WorktreeHandle } from "../../ports/index.ts";
import { git, gitTry, runExecFile } from "../git/git-cli.ts";

export interface WorktreeSandboxOptions {
  containerImage?: string;
}

export class WorktreeSandbox implements SandboxPort {
  private readonly repoPath: string;
  private readonly containerImage: string | undefined;

  constructor(repoPath: string, options?: WorktreeSandboxOptions) {
    this.repoPath = path.resolve(repoPath);
    this.containerImage = options?.containerImage;
  }

  async createWorkspace(storyId: string, baseBranch: string): Promise<WorktreeHandle> {
    const branch = `factory/${storyId}-${Date.now()}`;
    const worktreePath = await fs.mkdtemp(path.join(os.tmpdir(), `sf-wt-${storyId}-`));
    await git(this.repoPath, ["worktree", "add", "-b", branch, worktreePath, baseBranch]);
    return { storyId, branch, worktreePath };
  }

  async runCommand(
    workspace: WorktreeHandle,
    command: string,
    args: string[],
  ): Promise<CommandResult> {
    if (this.containerImage) {
      return runExecFile(
        "docker",
        [
          "run",
          "--rm",
          "-v",
          `${workspace.worktreePath}:/workspace`,
          "-w",
          "/workspace",
          this.containerImage,
          command,
          ...args,
        ],
        workspace.worktreePath,
      );
    }
    return runExecFile(command, args, workspace.worktreePath);
  }

  async listChangedFiles(workspace: WorktreeHandle, baseBranch: string): Promise<string[]> {
    const committed = await git(workspace.worktreePath, [
      "diff",
      "--name-only",
      `${baseBranch}...HEAD`,
    ]);
    const status = await git(workspace.worktreePath, ["status", "--porcelain"]);
    const files = new Set<string>();
    for (const line of committed.split("\n")) {
      if (line.trim()) files.add(line.trim());
    }
    for (const line of status.split("\n")) {
      if (line.trim().length > 3) {
        files.add(line.slice(3).trim());
      }
    }
    return [...files].sort();
  }

  async getDiff(workspace: WorktreeHandle, baseBranch: string): Promise<string> {
    const committedDiff = await git(workspace.worktreePath, ["diff", `${baseBranch}...HEAD`]);
    const workingDiff = await git(workspace.worktreePath, ["diff"]);
    return `${committedDiff}\n${workingDiff}`.trim();
  }

  async commitAll(workspace: WorktreeHandle, message: string): Promise<string | null> {
    await git(workspace.worktreePath, ["add", "-A"]);
    const diff = await gitTry(workspace.worktreePath, ["diff", "--cached", "--quiet"]);
    if (diff.exitCode === 0) return null;
    await git(workspace.worktreePath, ["commit", "-m", message]);
    return git(workspace.worktreePath, ["rev-parse", "HEAD"]);
  }

  async cleanupWorkspace(workspace: WorktreeHandle): Promise<void> {
    await gitTry(this.repoPath, ["worktree", "remove", "--force", workspace.worktreePath]);
    await fs.rm(workspace.worktreePath, { recursive: true, force: true });
  }
}
