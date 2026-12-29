import { isAbsolute, relative } from "node:path";
import type { AllowMatcher } from "./allow.ts";
import { canonical, exists } from "./files.ts";
import { git } from "./git.ts";
import { inspectWorktree, locate } from "./inspect.ts";
import { isSafe } from "./report.ts";
import type { TargetReport } from "./types.ts";

export interface RemoveOptions {
  force: boolean;
  strict: boolean;
  isAllowed: AllowMatcher;
  /** Shows what will be lost. Nothing is deleted unless this resolves. */
  announce: (report: TargetReport) => Promise<void>;
}

function contains(directory: string, path: string): boolean {
  const steps = relative(directory, path);
  return steps === "" || (!/^\.\.([\\/]|$)/.test(steps) && !isAbsolute(steps));
}

/** Removes a linked worktree. Resolves to false when it refused because of a loss. */
export async function removeWorktree(
  path: string,
  options: RemoveOptions,
): Promise<{ report: TargetReport; removed: boolean }> {
  const location = await locate(path);
  const { root, commonDir } = location;
  if ((await canonical(path)) !== root) {
    throw new Error(
      `${path} is not the root of a worktree. Did you mean ${root}?`,
    );
  }
  if (!location.linked) {
    throw new Error(
      `${root} is not a linked worktree. lastcopy only removes worktrees made by "git worktree add"`,
    );
  }
  if (contains(root, await canonical(process.cwd()))) {
    throw new Error(
      "The current directory is inside that worktree. Change to another directory first",
    );
  }

  const report = await inspectWorktree(
    root,
    { branches: new Set(), worktrees: new Set([root]) },
    options.isAllowed,
  );
  if (report.locked) {
    throw new Error(
      `${root} is locked. Run "git worktree unlock" first if you are sure`,
    );
  }

  await options.announce(report);
  if (!options.force && !isSafe(report, options.strict)) {
    return { report, removed: false };
  }

  try {
    await git(commonDir, [
      "worktree",
      "remove",
      ...(options.force ? ["--force"] : []),
      "--",
      root,
    ]);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${reason}\nThe worktree was not removed completely. Check what is left in ${root}`,
    );
  }
  if (await exists(root)) {
    throw new Error(
      `git unregistered the worktree but left files behind in ${root}`,
    );
  }
  return { report, removed: true };
}
