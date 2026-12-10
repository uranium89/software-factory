import path from "node:path";
import type { ForgePort, PullRequestRef } from "../../ports/index.ts";
import { git, runExecFile } from "../git/git-cli.ts";

/**
 * GitHub Forge adapter powered by `gh` CLI (pluggable behind ForgePort).
 */
export class GitHubForge implements ForgePort {
  private readonly repoPath: string;

  constructor(repoPath: string) {
    this.repoPath = path.resolve(repoPath);
  }

  async openPullRequest(input: {
    branch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestRef> {
    await git(this.repoPath, ["push", "-u", "origin", input.branch]);
    const res = await runExecFile(
      "gh",
      [
        "pr",
        "create",
        "--base",
        input.baseBranch,
        "--head",
        input.branch,
        "--title",
        input.title,
        "--body",
        input.body,
      ],
      this.repoPath,
    );
    if (res.exitCode !== 0) {
      throw new Error(`gh pr create failed: ${res.stderr}`);
    }
    const url = res.stdout.trim();
    const match = /\/pull\/(\d+)/.exec(url);
    const prNumber = match?.[1] ? Number.parseInt(match[1], 10) : 0;
    return {
      number: prNumber,
      branch: input.branch,
      baseBranch: input.baseBranch,
      title: input.title,
      url,
      merged: false,
    };
  }

  async commentPullRequest(prNumber: number, body: string): Promise<void> {
    const res = await runExecFile(
      "gh",
      ["pr", "comment", String(prNumber), "--body", body],
      this.repoPath,
    );
    if (res.exitCode !== 0) {
      throw new Error(`gh pr comment failed: ${res.stderr}`);
    }
  }

  async mergePullRequest(prNumber: number, commitMessage: string): Promise<void> {
    const res = await runExecFile(
      "gh",
      ["pr", "merge", String(prNumber), "--merge", "--subject", commitMessage],
      this.repoPath,
    );
    if (res.exitCode !== 0) {
      throw new Error(`gh pr merge failed: ${res.stderr}`);
    }
  }
}
