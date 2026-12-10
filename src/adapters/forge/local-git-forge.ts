import path from "node:path";
import type { ForgePort, PullRequestRef } from "../../ports/index.ts";
import { git } from "../git/git-cli.ts";

/**
 * Pure-Git Forge adapter for local GitOps workflows, offline tests, and forge-agnostic repos.
 * Serializes merges to baseBranch so parallel ticket completions never race on git checkout/merge.
 */
export class LocalGitForge implements ForgePort {
  private readonly repoPath: string;
  private readonly prs = new Map<number, PullRequestRef>();
  private readonly comments = new Map<number, string[]>();
  private nextPrNumber = 1;
  private mergeQueue: Promise<unknown> = Promise.resolve();

  constructor(repoPath: string) {
    this.repoPath = path.resolve(repoPath);
  }

  async openPullRequest(input: {
    branch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestRef> {
    const num = this.nextPrNumber++;
    const pr: PullRequestRef = {
      number: num,
      branch: input.branch,
      baseBranch: input.baseBranch,
      title: input.title,
      url: `git://local/pr/${num}`,
      merged: false,
    };
    this.prs.set(num, pr);
    this.comments.set(num, [input.body]);
    return pr;
  }

  async commentPullRequest(prNumber: number, body: string): Promise<void> {
    const list = this.comments.get(prNumber) ?? [];
    list.push(body);
    this.comments.set(prNumber, list);
  }

  async mergePullRequest(prNumber: number, commitMessage: string): Promise<void> {
    const run = this.mergeQueue.then(async () => {
      const pr = this.prs.get(prNumber);
      if (!pr) {
        throw new Error(`PR #${prNumber} not found`);
      }
      await git(this.repoPath, ["checkout", pr.baseBranch]);
      await git(this.repoPath, ["merge", "--no-ff", pr.branch, "-m", commitMessage]);
      this.prs.set(prNumber, { ...pr, merged: true });
    });
    this.mergeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  getPullRequest(prNumber: number): PullRequestRef | undefined {
    return this.prs.get(prNumber);
  }

  getComments(prNumber: number): readonly string[] {
    return this.comments.get(prNumber) ?? [];
  }
}
