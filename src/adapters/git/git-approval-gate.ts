import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ApprovalGatePort, HumanApprovalRequest } from "../../ports/index.ts";
import { git, gitTry } from "../git/git-cli.ts";

const STATE_BRANCH = "factory/state";

export class GitApprovalGateStore implements ApprovalGatePort {
  private readonly repoPath: string;

  constructor(repoPath: string) {
    this.repoPath = path.resolve(repoPath);
  }

  private approvalRelPath(sprintId: string, gate: string): string {
    return `approvals/${sprintId}-${gate}.json`;
  }

  async isApproved(req: HumanApprovalRequest): Promise<{ approved: boolean; actor?: string }> {
    const res = await gitTry(this.repoPath, [
      "show",
      `${STATE_BRANCH}:${this.approvalRelPath(req.sprintId, req.gate)}`,
    ]);
    if (res.exitCode !== 0) return { approved: false };
    try {
      const parsed = JSON.parse(res.stdout) as { approved?: boolean; actor?: string };
      return {
        approved: Boolean(parsed.approved),
        ...(parsed.actor ? { actor: parsed.actor } : {}),
      };
    } catch {
      return { approved: false };
    }
  }

  async grantApproval(req: HumanApprovalRequest, actor: string): Promise<void> {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-approval-"));
    try {
      await git(this.repoPath, ["worktree", "add", tmpDir, STATE_BRANCH]);
      const target = path.join(tmpDir, this.approvalRelPath(req.sprintId, req.gate));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(
        target,
        JSON.stringify(
          {
            sprintId: req.sprintId,
            gate: req.gate,
            actor,
            reason: req.reason,
            approved: true,
            approvedAt: new Date().toISOString(),
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      await git(tmpDir, ["add", "-A"]);
      await git(tmpDir, ["commit", "-m", `chore(approval): ${actor} approved ${req.gate} for ${req.sprintId}`]);
    } finally {
      await gitTry(this.repoPath, ["worktree", "remove", "--force", tmpDir]);
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}
