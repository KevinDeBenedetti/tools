import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitEnv } from "../../shared/git-env";

/**
 * Runs git in a test's temporary repository. The environment drops GIT_DIR and
 * the other repository-pinning variables, so a run from a git hook never
 * touches the repository being pushed. It also leaves out the user's global
 * and system config (signing, hooks, templates): the tests pass every identity
 * they need, and give the same result on every machine (GIT_CONFIG_GLOBAL
 * needs git 2.32 or later).
 */
export function git(repoPath: string, args: string[], env?: Record<string, string>): string {
  return execFileSync("git", args, {
    cwd: repoPath,
    encoding: "utf-8",
    env: gitEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...env }),
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

/**
 * Creates an empty repository on `main` in a new temporary folder, and returns
 * its path. The code under test runs git with the user's config (it must, on
 * their real repositories), so the repository's own config turns signing off:
 * a signing key the process cannot reach would fail every commit it rewrites.
 */
export function initRepo(prefix: string): string {
  const repoPath = mkdtempSync(join(tmpdir(), prefix));
  git(repoPath, ["init", "-q", "-b", "main"]);
  git(repoPath, ["config", "commit.gpgsign", "false"]);
  git(repoPath, ["config", "tag.gpgsign", "false"]);
  return repoPath;
}
