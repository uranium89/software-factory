import fs from "node:fs/promises";
import path from "node:path";
import type { DeployPort, ReleaseResult } from "../../ports/index.ts";
import { git } from "../git/git-cli.ts";

/**
 * GitOps CD & Release adapter: updates CHANGELOG.md + release manifest in Git and creates an annotated semver tag.
 */
export class GitOpsReleaseAdapter implements DeployPort {
  private readonly repoPath: string;
  private readonly mainBranch: string;

  constructor(repoPath: string, mainBranch = "main") {
    this.repoPath = path.resolve(repoPath);
    this.mainBranch = mainBranch;
  }

  async publishRelease(input: {
    sprintId: string;
    versionTag: string;
    summaryMarkdown: string;
  }): Promise<ReleaseResult> {
    await git(this.repoPath, ["checkout", this.mainBranch]);

    const changelogPath = path.join(this.repoPath, "CHANGELOG.md");
    let existing = "";
    try {
      existing = await fs.readFile(changelogPath, "utf8");
    } catch {
      existing = "# Changelog\n\n";
    }
    const entry = `## ${input.versionTag} (${input.sprintId})\n\n${input.summaryMarkdown.trim()}\n\n`;
    const nextChangelog = existing.startsWith("# Changelog")
      ? existing.replace("# Changelog\n\n", `# Changelog\n\n${entry}`)
      : `# Changelog\n\n${entry}${existing}`;
    await fs.writeFile(changelogPath, nextChangelog, "utf8");

    const releaseManifestDir = path.join(this.repoPath, ".factory", "releases");
    await fs.mkdir(releaseManifestDir, { recursive: true });
    const manifestRel = `.factory/releases/${input.versionTag}.json`;
    await fs.writeFile(
      path.join(this.repoPath, manifestRel),
      JSON.stringify(
        {
          versionTag: input.versionTag,
          sprintId: input.sprintId,
          releasedAt: new Date().toISOString(),
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );

    await git(this.repoPath, ["add", "CHANGELOG.md", manifestRel]);
    await git(this.repoPath, ["commit", "-m", `chore(release): ${input.versionTag} (${input.sprintId})`]);
    const sha = await git(this.repoPath, ["rev-parse", "HEAD"]);
    await git(this.repoPath, ["tag", "-a", input.versionTag, "-m", `Release ${input.versionTag}`]);

    return {
      versionTag: input.versionTag,
      changelogUpdated: true,
      manifestCommit: sha,
    };
  }
}
