import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import type { Finding, TargetReport } from "../src/types.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

const scratch = realpathSync.native(
  mkdtempSync(join(tmpdir(), "lastcopy-test-")),
);
after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));

const globalConfig = join(scratch, "gitconfig");
await writeFile(
  globalConfig,
  `[user]
	name = Test
	email = test@example.com
[init]
	defaultBranch = main
[core]
	autocrlf = false
[advice]
	detachedHead = false
[protocol "file"]
	allow = always
`,
);

const env: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: globalConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_EDITOR: "true",
};
delete env.FORCE_COLOR;
delete env.NO_COLOR;

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function put(root: string, path: string, content = "content\n") {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  return writeFile(file, content);
}

export async function commit(root: string, path: string, message = path) {
  await put(root, path, `${message}\n`);
  git(root, "add", "--", path);
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

const template = join(scratch, "template");
let count = 0;

export interface Fixture {
  /** Folder that holds everything of this fixture. */
  base: string;
  remote: string;
  /** Clone with one pushed commit; ignores node_modules/, runs/ and *.log. */
  clone: string;
  /** Linked worktree on the pushed branch `feature`. */
  worktree: string;
}

async function createTemplate(): Promise<void> {
  const clone = join(template, "clone");
  mkdirSync(template);
  git(template, "init", "-q", "--bare", "remote.git");
  git(template, "init", "-q", "clone");
  git(clone, "remote", "add", "origin", "../remote.git");
  await put(clone, ".gitignore", "node_modules/\nruns/\n*.log\n");
  await put(clone, "app.txt", "one\n");
  git(clone, "add", ".");
  git(clone, "commit", "-q", "-m", "first");
  git(clone, "branch", "feature");
  git(clone, "push", "-q", "-u", "origin", "main", "feature");
}

export async function fixture(name = "work"): Promise<Fixture> {
  if (count === 0) await createTemplate();
  const base = join(scratch, String(count++));
  // The remote URL is relative, so the copy has a remote of its own.
  cpSync(template, base, { recursive: true });
  const clone = join(base, "clone");
  const worktree = join(base, name);
  git(clone, "worktree", "add", "-q", worktree, "feature");
  return { base, remote: join(base, "remote.git"), clone, worktree };
}

export interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function lastcopy(
  cwd: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; closeStdout?: boolean } = {},
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...env, ...options.env },
    });
    let stdout = "";
    let stderr = "";
    if (options.closeStdout) child.stdout.destroy();
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

export interface JsonReport {
  version: number;
  safe: boolean;
  removed?: boolean;
  targets: TargetReport[];
}

export async function report(cwd: string, args: string[], code: number) {
  const result = await lastcopy(cwd, [...args, "--json"]);
  if (result.code !== code) {
    throw new Error(
      `expected exit code ${code}, got ${result.code}\n${result.stdout}${result.stderr}`,
    );
  }
  return JSON.parse(result.stdout) as JsonReport;
}

/** Report of the only target. */
export async function check(cwd: string, args: string[], code: number) {
  const { targets } = await report(cwd, args, code);
  if (targets.length !== 1) throw new Error(`${targets.length} targets`);
  return targets[0] as TargetReport;
}

/** One short line per finding, for comparisons. */
export function brief(findings: readonly Finding[]): string[] {
  return findings.map((finding) => {
    switch (finding.kind) {
      case "uncommitted":
        return `uncommitted ${finding.path}: ${finding.state}`;
      case "untracked":
      case "ignored":
        return `${finding.kind} ${finding.path}: ${finding.files} files, ${finding.bytes} bytes`;
      case "commits":
        return `commits ${finding.source}: ${finding.commits.map((c) => c.subject).join(", ")}`;
      case "stash":
        return `stash ${finding.name}: ${finding.subject}`;
      case "linked-worktree":
        return "linked-worktree";
      case "submodule":
        return `submodule ${finding.name}`;
    }
    return "";
  });
}
