import { lstat, readdir, readlink, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { git, records } from "./git.ts";
import type { FileFinding, UncommittedFinding } from "./types.ts";

export function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

export async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

/** One spelling per directory, so paths from git and from the user can be compared. */
export async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (isMissing(error)) return resolve(path);
    throw error;
  }
}

export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

export interface Size {
  files: number;
  bytes: number;
  complete: boolean;
}

/** Counts files and bytes. Links count as one file and are never followed. */
export async function measure(path: string): Promise<Size> {
  const size: Size = { files: 0, bytes: 0, complete: true };
  const countFile = async (file: string) => {
    size.files += 1;
    try {
      const stats = await lstat(file);
      if (!stats.isSymbolicLink()) size.bytes += stats.size;
    } catch {
      size.complete = false;
    }
  };

  let isDirectory = false;
  try {
    isDirectory = (await lstat(path)).isDirectory();
  } catch {
    return { files: 1, bytes: 0, complete: false };
  }
  if (!isDirectory) {
    await countFile(path);
    return size;
  }

  const pending = [path];
  while (pending.length > 0) {
    const directories: string[] = [];
    await mapLimit(pending.splice(0, 64), 16, async (directory) => {
      try {
        const entries = await readdir(directory, { withFileTypes: true });
        const files: string[] = [];
        for (const entry of entries) {
          const child = join(directory, entry.name);
          (entry.isDirectory() ? directories : files).push(child);
        }
        await mapLimit(files, 16, countFile);
      } catch {
        size.complete = false;
      }
    });
    pending.push(...directories);
  }
  return size;
}

function describeState(xy: string): string {
  const names: Record<string, string> = {
    M: "modified",
    T: "type changed",
    A: "new",
    D: "deleted",
    R: "renamed",
    C: "copied",
  };
  const staged = xy[0] === "." ? undefined : names[xy[0] ?? ""];
  const unstaged = xy[1] === "." ? undefined : names[xy[1] ?? ""];
  if (staged && unstaged) return `${staged}, staged; then ${unstaged}`;
  if (staged) return `${staged}, staged`;
  return unstaged ?? "changed";
}

/** The path is the last of `count` space-separated fields and may hold spaces itself. */
function pathAfter(record: string, count: number): string {
  let index = 0;
  for (let i = 1; i < count; i++) index = record.indexOf(" ", index) + 1;
  return record.slice(index);
}

export interface Status {
  uncommitted: UncommittedFinding[];
  untracked: string[];
  ignored: string[];
}

export async function readStatus(root: string): Promise<Status> {
  const { stdout } = await git(root, [
    "status",
    "--porcelain=v2",
    "-z",
    "--untracked-files=all",
    "--ignored=matching",
    "--ignore-submodules=none",
  ]);
  const status: Status = { uncommitted: [], untracked: [], ignored: [] };
  const entries = records(stdout);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] as string;
    const [type, xy = "", submodule = ""] = entry.split(" ", 3);
    if (type === "?") status.untracked.push(entry.slice(2));
    else if (type === "!") status.ignored.push(entry.slice(2));
    else if (type === "u") {
      status.uncommitted.push({
        kind: "uncommitted",
        path: pathAfter(entry, 11),
        state: "merge conflict",
      });
    } else if (type === "1" || type === "2") {
      if (type === "2") i += 1; // the original path is a record of its own
      // Changes inside a submodule are reported by the check of that submodule.
      if (xy[0] === "." && /^S\.(M|.U)/.test(submodule)) continue;
      status.uncommitted.push({
        kind: "uncommitted",
        path: pathAfter(entry, type === "2" ? 10 : 9),
        state: submodule.startsWith("S")
          ? "submodule at another commit"
          : describeState(xy),
      });
    } else {
      throw new Error(`Could not read git status output: "${entry}"`);
    }
  }
  return status;
}

/** Changed files that git status leaves out because of assume-unchanged or skip-worktree. */
export async function readHiddenChanges(
  root: string,
): Promise<UncommittedFinding[]> {
  const { stdout: flags } = await git(root, ["ls-files", "-v", "-z"]);
  const hidden = new Map<string, string>();
  for (const entry of records(flags)) {
    const tag = entry[0] as string;
    const path = entry.slice(2);
    if (tag.toUpperCase() === "S") hidden.set(path, "skip-worktree");
    else if (tag !== tag.toUpperCase()) hidden.set(path, "assume-unchanged");
  }
  if (hidden.size === 0) return [];

  const { stdout: staged } = await git(root, ["ls-files", "-s", "-z"]);
  const changed: UncommittedFinding[] = [];
  const candidates = records(staged).flatMap((entry) => {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    const [mode = "", id = ""] = entry.slice(0, tab).split(" ");
    const flag = hidden.get(path);
    return flag && mode !== "160000" ? [{ path, id, flag }] : [];
  });
  await mapLimit(candidates, 8, async ({ path, id, flag }) => {
    const file = join(root, path);
    if (!(await exists(file))) return; // outside the sparse checkout
    const stats = await lstat(file);
    const { stdout } = stats.isSymbolicLink()
      ? await git(root, ["hash-object", "--stdin"], {
          input: await readlink(file),
        })
      : await git(root, ["hash-object", "--", path]);
    if (stdout.trim() !== id) {
      changed.push({
        kind: "uncommitted",
        path,
        state: `changed, hidden by ${flag}`,
      });
    }
  });
  return changed.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Sizes of untracked or ignored paths. Directories without any file are dropped. */
export async function measurePaths(
  root: string,
  kind: FileFinding["kind"],
  paths: readonly string[],
): Promise<FileFinding[]> {
  const findings = await mapLimit(paths, 8, async (path) => {
    const size = await measure(join(root, path));
    const repository =
      path.endsWith("/") && (await exists(join(root, path, ".git")));
    return { kind, path, ...size, repository };
  });
  return findings.filter((finding) => finding.files > 0 || !finding.complete);
}
