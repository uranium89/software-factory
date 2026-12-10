import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { git, runExecFile } from "../../src/adapters/git/git-cli.ts";
import { parseTeamYaml } from "../../src/domain/config-parser.ts";

const execFileAsync = promisify(execFile);
const SETUP_SCRIPT = path.resolve(import.meta.dirname, "../../scripts/setup-project.sh");
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

describe("Smoke: setup-project.sh on an empty directory", () => {
  it("bootstraps an empty directory with onboarding files, bin shim, and initial goal", async () => {
    const tmpParent = await fs.mkdtemp(path.join(os.tmpdir(), "sf-setup-sh-"));
    const targetDir = path.join(tmpParent, "fresh-app");
    const binDir = path.join(tmpParent, "bin");

    try {
      const res = await runExecFile(
        SETUP_SCRIPT,
        [
          targetDir,
          "--name",
          "fresh-app",
          "--bin-dir",
          binDir,
          "--agent-shims",
          "--git-name",
          "Test User",
          "--git-email",
          "test@example.com",
          "--goal",
          "Build a todo API",
        ],
        REPO_ROOT,
      );
      assert.equal(res.exitCode, 0, `setup-project.sh failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("Setup complete for 'fresh-app'"));

      const branch = await git(targetDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
      assert.equal(branch, "main");

      const stateRef = await git(targetDir, ["show-ref", "--verify", "refs/heads/factory/state"]);
      assert.ok(stateRef.includes("refs/heads/factory/state"));

      // Verify universal onboarding files + agent shims
      const agentsMd = await fs.readFile(path.join(targetDir, "AGENTS.md"), "utf8");
      assert.ok(agentsMd.includes("<!-- software-factory:start -->"));
      const claudeMd = await fs.readFile(path.join(targetDir, "CLAUDE.md"), "utf8");
      assert.ok(claudeMd.includes("AGENTS.md"));
      const geminiMd = await fs.readFile(path.join(targetDir, "GEMINI.md"), "utf8");
      assert.ok(geminiMd.includes("AGENTS.md"));
      const skillMd = await fs.readFile(
        path.join(targetDir, ".agents", "skills", "software-factory", "SKILL.md"),
        "utf8",
      );
      assert.ok(skillMd.includes("factory_run_sprint"));
      const mcpJson = JSON.parse(await fs.readFile(path.join(targetDir, ".mcp.json"), "utf8")) as {
        mcpServers: Record<string, unknown>;
      };
      assert.ok(mcpJson.mcpServers["software-factory"]);

      const openCodeSkill = await fs.readFile(
        path.join(targetDir, ".opencode", "skills", "software-factory", "SKILL.md"),
        "utf8",
      );
      assert.ok(openCodeSkill.includes("factory_run_sprint"));
      const openCodeJson = JSON.parse(
        await fs.readFile(path.join(targetDir, "opencode.json"), "utf8"),
      ) as { mcp: Record<string, { type: string }> };
      assert.equal(openCodeJson.mcp["software-factory"]?.type, "local");

      // Verify launcher shim works directly
      const shimHelp = await runExecFile(path.join(binDir, "factory"), ["--help"], targetDir);
      assert.equal(shimHelp.exitCode, 0);
      assert.ok(shimHelp.stdout.includes("Software Factory CLI"));

      const teamRaw = await fs.readFile(path.join(targetDir, ".factory", "team.yaml"), "utf8");
      const team = parseTeamYaml(teamRaw);
      assert.equal(team.projectName, "fresh-app");
      assert.equal(team.roles.dev.runner, "scripted");

      const goalRaw = await fs.readFile(path.join(targetDir, ".factory", "goal.md"), "utf8");
      assert.ok(goalRaw.includes("Build a todo API"));

      const storyRaw = await fs.readFile(
        path.join(targetDir, ".factory", "backlog", "story-1.yaml"),
        "utf8",
      );
      assert.ok(storyRaw.includes("story-1"));
    } finally {
      await fs.rm(tmpParent, { recursive: true, force: true });
    }
  });

  it("configures custom --runner opencode-go with default opencode-go/glm-5 model in .factory/team.yaml", async () => {
    const tmpParent = await fs.mkdtemp(path.join(os.tmpdir(), "sf-setup-runner-"));
    const targetDir = path.join(tmpParent, "ai-app");
    const binDir = path.join(tmpParent, "bin");

    try {
      const res = await runExecFile(
        SETUP_SCRIPT,
        [targetDir, "--bin-dir", binDir, "--runner", "opencode-go"],
        REPO_ROOT,
      );
      assert.equal(res.exitCode, 0, `setup-project.sh failed: ${res.stderr}`);

      const teamRaw = await fs.readFile(path.join(targetDir, ".factory", "team.yaml"), "utf8");
      const team = parseTeamYaml(teamRaw);
      assert.equal(team.projectName, "ai-app");
      assert.equal(team.roles.po.runner, "opencode-go");
      assert.equal(team.roles.dev.runner, "opencode-go");
      assert.equal(team.roles.dev.model, "opencode-go/glm-5");
      assert.equal(team.roles.sre.runner, "scripted");
    } finally {
      await fs.rm(tmpParent, { recursive: true, force: true });
    }
  });

  it("works when piped via stdin (`curl ... | bash -s -- ...`) into a clean FACTORY_HOME", async () => {
    const tmpParent = await fs.mkdtemp(path.join(os.tmpdir(), "sf-setup-curl-"));
    const remoteSource = path.join(tmpParent, "remote-factory");
    const factoryHome = path.join(tmpParent, "factory-home");
    const targetDir = path.join(tmpParent, "curl-app");
    const binDir = path.join(tmpParent, "bin");

    try {
      await git(tmpParent, ["init", "-b", "main", remoteSource]);
      await git(remoteSource, ["config", "user.name", "Remote"]);
      await git(remoteSource, ["config", "user.email", "remote@example.com"]);
      await fs.cp(path.join(REPO_ROOT, "src"), path.join(remoteSource, "src"), { recursive: true });
      await fs.copyFile(path.join(REPO_ROOT, "package.json"), path.join(remoteSource, "package.json"));
      await fs.copyFile(path.join(REPO_ROOT, "tsconfig.json"), path.join(remoteSource, "tsconfig.json"));
      await git(remoteSource, ["add", "."]);
      await git(remoteSource, ["commit", "-m", "initial remote factory"]);

      // Pre-clone into factoryHome with symlinked node_modules so the stdin pipe test runs offline
      await fs.mkdir(factoryHome, { recursive: true });
      await git(tmpParent, ["clone", "--depth", "1", `file://${remoteSource}`, factoryHome]);
      await fs.symlink(path.join(REPO_ROOT, "node_modules"), path.join(factoryHome, "node_modules"));

      const scriptBytes = await fs.readFile(SETUP_SCRIPT, "utf8");
      const child = execFileAsync(
        "bash",
        [
          "-s",
          "--",
          targetDir,
          "--bin-dir",
          binDir,
          "--factory-home",
          factoryHome,
          "--factory-repo",
          `file://${remoteSource}`,
          "--goal",
          "Build piped app",
        ],
        { cwd: tmpParent },
      );
      child.child.stdin?.write(scriptBytes);
      child.child.stdin?.end();
      const res = await child;
      assert.ok(res.stdout.includes("Setup complete for 'curl-app'"));

      const goalRaw = await fs.readFile(path.join(targetDir, ".factory", "goal.md"), "utf8");
      assert.ok(goalRaw.includes("Build piped app"));
    } finally {
      await fs.rm(tmpParent, { recursive: true, force: true });
    }
  });
});
