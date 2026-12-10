import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { git } from "../../src/adapters/git/git-cli.ts";
import { WorktreeSandbox } from "../../src/adapters/sandbox/worktree-sandbox.ts";

async function createTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-wt-test-"));
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Worktree Test"]);
  await git(dir, ["config", "user.email", "wt@software-factory.test"]);
  await fs.writeFile(path.join(dir, "README.md"), "# WT\n", "utf8");
  await git(dir, ["add", "README.md"]);
  await git(dir, ["commit", "-m", "init"]);
  return dir;
}

describe("Component: WorktreeSandbox Parallel Isolation (T-3)", () => {
  it("isolates two concurrent story worktrees without colliding with each other or main", async () => {
    const repo = await createTempRepo();
    const sandbox = new WorktreeSandbox(repo);

    try {
      const [ws1, ws2] = await Promise.all([
        sandbox.createWorkspace("story-a", "main"),
        sandbox.createWorkspace("story-b", "main"),
      ]);

      await fs.writeFile(path.join(ws1.worktreePath, "a.txt"), "alpha\n", "utf8");
      await fs.writeFile(path.join(ws2.worktreePath, "b.txt"), "beta\n", "utf8");

      const [files1, files2] = await Promise.all([
        sandbox.listChangedFiles(ws1, "main"),
        sandbox.listChangedFiles(ws2, "main"),
      ]);

      assert.deepEqual(files1, ["a.txt"]);
      assert.deepEqual(files2, ["b.txt"]);

      await Promise.all([sandbox.cleanupWorkspace(ws1), sandbox.cleanupWorkspace(ws2)]);
      const mainFiles = await fs.readdir(repo);
      assert.equal(mainFiles.includes("a.txt"), false);
      assert.equal(mainFiles.includes("b.txt"), false);
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});
