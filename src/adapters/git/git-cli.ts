import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export class GitCommandError extends Error {
  readonly args: string[];
  readonly stderr: string;
  readonly exitCode: number;

  constructor(args: string[], exitCode: number, stderr: string) {
    super(`git ${args.join(" ")} failed (exit ${exitCode}): ${stderr.trim()}`);
    this.name = "GitCommandError";
    this.args = args;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export async function runExecFile(
  command: string,
  args: string[],
  cwd: string,
): Promise<ExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return { exitCode: 0, stdout, stderr };
  } catch (err: unknown) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string };
    return {
      exitCode: typeof e.code === "number" ? e.code : 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? (err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function git(cwd: string, args: string[]): Promise<string> {
  const res = await runExecFile("git", args, cwd);
  if (res.exitCode !== 0) {
    throw new GitCommandError(args, res.exitCode, res.stderr);
  }
  return res.stdout.trim();
}

export async function gitTry(cwd: string, args: string[]): Promise<ExecResult> {
  return runExecFile("git", args, cwd);
}
