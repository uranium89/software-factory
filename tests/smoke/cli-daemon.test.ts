import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { git, runExecFile } from "../../src/adapters/git/git-cli.ts";
import { createDaemonServer, createFactoryRuntime } from "../../src/daemon/server.ts";

const CLI_ENTRY = path.resolve(import.meta.dirname, "../../src/cli/main.ts");
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

async function createTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-smoke-"));
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Smoke Test"]);
  await git(dir, ["config", "user.email", "smoke@software-factory.test"]);
  await fs.writeFile(path.join(dir, "README.md"), "# Smoke Repo\n", "utf8");
  await git(dir, ["add", "README.md"]);
  await git(dir, ["commit", "-m", "init"]);
  return dir;
}

describe("Smoke & Functional: CLI and Daemon HTTP/SSE API (Test Types 3 & 7)", () => {
  it("runs factory CLI --help, init, goal, sprint run, and status on a real repo", async () => {
    const repo = await createTempRepo();
    try {
      const help = await runExecFile("node", [CLI_ENTRY, "--help"], REPO_ROOT);
      assert.equal(help.exitCode, 0);
      assert.ok(help.stdout.includes("Software Factory CLI"));

      const initRes = await runExecFile("node", [CLI_ENTRY, "init", "--repo", repo, "--name", "smoke-app"], REPO_ROOT);
      assert.equal(initRes.exitCode, 0);
      assert.ok(initRes.stdout.includes("Initialized .factory/"));

      const goalRes = await runExecFile("node", [CLI_ENTRY, "goal", "Build CLI smoke app", "--repo", repo], REPO_ROOT);
      assert.equal(goalRes.exitCode, 0);
      assert.ok(goalRes.stdout.includes("refined into 1 stories"));

      const sprintRes = await runExecFile(
        "node",
        [CLI_ENTRY, "sprint", "run", "--id", "sprint-1", "--version", "v0.1.0", "--repo", repo],
        REPO_ROOT,
      );
      assert.equal(sprintRes.exitCode, 0);
      const sprintJson = JSON.parse(sprintRes.stdout) as { status: string; releaseTag: string };
      assert.equal(sprintJson.status, "completed");
      assert.equal(sprintJson.releaseTag, "v0.1.0");

      const statusRes = await runExecFile("node", [CLI_ENTRY, "status", "--repo", repo], REPO_ROOT);
      assert.equal(statusRes.exitCode, 0);
      const statusJson = JSON.parse(statusRes.stdout) as { initialized: boolean; projectName: string };
      assert.equal(statusJson.initialized, true);
      assert.equal(statusJson.projectName, "smoke-app");
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });

  it("serves /health, /status, /approve, and /events SSE stream from the daemon", async () => {
    const repo = await createTempRepo();
    const runtime = createFactoryRuntime({ repoPath: repo });
    await runtime.orchestrator.initFactory("daemon-app");
    const server = createDaemonServer(runtime);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr !== "string");
      const base = `http://127.0.0.1:${addr.port}`;

      const health = await fetch(`${base}/health`);
      assert.equal(health.status, 200);
      const healthBody = (await health.json()) as { ok: boolean };
      assert.equal(healthBody.ok, true);

      const status = await fetch(`${base}/status`);
      assert.equal(status.status, 200);
      const statusBody = (await status.json()) as { projectName: string };
      assert.equal(statusBody.projectName, "daemon-app");

      const approve = await fetch(`${base}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sprintId: "sprint-1",
          gate: "prod_deploy",
          actor: "release-manager",
          reason: "Smoke check pass",
        }),
      });
      assert.equal(approve.status, 200);

      // Check SSE endpoint returns past events
      const controller = new AbortController();
      const sseResp = await fetch(`${base}/events`, { signal: controller.signal });
      assert.equal(sseResp.status, 200);
      assert.ok(sseResp.headers.get("content-type")?.includes("text/event-stream"));
      const reader = sseResp.body?.getReader();
      assert.ok(reader);
      const chunk = await reader.read();
      const text = new TextDecoder().decode(chunk.value);
      assert.ok(text.includes("factory.initialized"));
      controller.abort();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});
