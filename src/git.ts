import { spawn } from "node:child_process";

export class GitError extends Error {
  readonly code: number | null;
  constructor(args: readonly string[], code: number | null, stderr: string) {
    const reason = stderr.trim() || `exit code ${code ?? "unknown"}`;
    super(`git ${args[0]} failed: ${reason}`);
    this.name = "GitError";
    this.code = code;
  }
}

/** Set inside git hooks. They would point every command at another repository. */
const REDIRECTING_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
];

const CONFIG = [
  // Would run a program named by the repository, and may serve stale results.
  "core.fsmonitor=false",
  "core.untrackedCache=false",
  "core.longpaths=true",
  "log.showSignature=false",
].flatMap((setting) => ["-c", setting]);

export interface GitOptions {
  input?: string;
  /** Exit codes besides 0 that are an answer and not a failure. */
  accept?: readonly number[];
}

export interface GitResult {
  stdout: string;
  code: number;
}

/** Runs git and rejects on any unexpected exit code, so a failure is never read as "nothing found". */
export function git(
  cwd: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<GitResult> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
  };
  for (const name of REDIRECTING_VARIABLES) delete env[name];

  return new Promise((resolve, reject) => {
    const child = spawn("git", [...CONFIG, "--no-pager", ...args], {
      cwd,
      env,
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "ENOENT"
          ? new Error("Could not run git. Is it installed and on PATH?")
          : error,
      );
    });
    // git may exit before it has read all of its input; the exit code reports that.
    child.stdin.on("error", () => {});
    child.on("close", (code) => {
      if (code !== null && (code === 0 || options.accept?.includes(code))) {
        resolve({ stdout: Buffer.concat(stdout).toString("utf8"), code });
      } else {
        reject(
          new GitError(args, code, Buffer.concat(stderr).toString("utf8")),
        );
      }
    });
    child.stdin.end(options.input ?? "");
  });
}

/** Splits NUL-terminated output. */
export function records(output: string): string[] {
  const parts = output.split("\0");
  if (parts.at(-1) === "") parts.pop();
  return parts;
}

export function lines(output: string): string[] {
  return output.split("\n").filter((line) => line !== "");
}
